// Fixture rebuild + drift check.
//
// For each framework fixture with a `_build/` harness, this:
//   1. Stitches fixture sources + the `_build/` overlay into a temp dir
//      (skipping the committed artifact and harness metadata).
//   2. Renames `dotenv*` → `.env*` so the build sees real env vars.
//   3. Runs `pnpm install && pnpm build`.
//   4. Greps the rebuilt artifact for the literal placeholder token —
//      same placeholder string the materializer rewrites at scan time.
//      Verdict-vulnerable fixtures must have ≥1 hit; verdict-safe
//      fixtures must have 0.
//   5. Optionally byte-diffs the rebuilt artifact tree against the
//      committed `dotnext/static/` or `dotdist/assets/`.
//
// Two outcomes the nightly CI workflow can fail on:
//   - "verdict-drift": the rebuilt artifact contradicts the fixture
//     verdict (framework behavior changed: a previously-safe pattern
//     now exposes the key, or vice versa).
//   - "artifact-drift": the rebuilt bytes differ from the committed
//     bytes (artifact got stale; commit a refresh).
//
// Verdict-drift is always a hard failure. Artifact-drift is a soft
// failure today (we accept platform/dep-version skew between local +
// CI Linux builds); promote to hard once we pin a build container.

import { execSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from "node:fs";
import type { Dirent } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";

import type { FixtureExpected } from "./fixtures.js";

// Placeholder tokens the materializer also recognizes. We grep the
// rebuilt artifact for these directly (no materialize step in the
// rebuild path — that step is only for scoring scanners).
const PLACEHOLDER_TOKENS = [
  "<<PLACEHOLDER_OPENAI_PROJECT_KEY>>",
  "<<PLACEHOLDER_ANTHROPIC_KEY>>",
];

// Files we never copy into the rebuild workspace.
const SKIP_TOP_LEVEL = new Set([
  "_build",
  "dotnext",
  "dotdist",
  "dotsvelte-kit",
  "dotoutput",
  "README.md",
  "expected.json",
]);

// dotenv* → .env*: same convention as the materializer.
function rehydrateEnvName(name: string): string {
  if (name === "dotenv") return ".env";
  if (name.startsWith("dotenv.")) return `.env.${name.slice("dotenv.".length)}`;
  return name;
}

// Map framework → (committed artifact rel path, rebuilt artifact rel path).
// Committed lives under the dot-prefix; rebuilt lives under the real name
// (because pnpm build runs in the temp dir with rehydrated names).
interface ArtifactPaths {
  committedRelPath: string; // relative to fixture root
  rebuiltRelPath: string; // relative to build tmpdir
}
const ARTIFACT_PATHS: Record<string, ArtifactPaths | undefined> = {
  "next.js": { committedRelPath: "dotnext/static", rebuiltRelPath: ".next/static" },
  vite: { committedRelPath: "dotdist/assets", rebuiltRelPath: "dist/assets" },
  "vite-spa+express": {
    committedRelPath: "dotdist/assets",
    rebuiltRelPath: "dist/assets",
  },
};

export interface FixtureRebuildResult {
  fixture: string;
  framework: string;
  verdict: "vulnerable" | "safe";
  skipped: boolean;
  skipReason?: string;
  installSeconds?: number;
  buildSeconds?: number;
  rebuiltArtifactHits: number;
  verdictDrift: boolean;
  artifactDrift: boolean;
  artifactDiff?: ArtifactDiff;
  errorMessage?: string;
}

interface ArtifactDiff {
  filesOnlyInCommitted: string[];
  filesOnlyInRebuilt: string[];
  filesChanged: string[];
  filesIdentical: number;
}

function copyTree(srcDir: string, dstDir: string, skipTop: Set<string>): void {
  mkdirSync(dstDir, { recursive: true });
  for (const entry of readdirSync(srcDir, { withFileTypes: true })) {
    if (skipTop.has(entry.name)) continue;
    const s = join(srcDir, entry.name);
    const targetName = rehydrateEnvName(entry.name);
    const d = join(dstDir, targetName);
    if (entry.isDirectory()) copyTree(s, d, new Set());
    else if (entry.isFile()) {
      mkdirSync(dirname(d), { recursive: true });
      copyFileSync(s, d);
    }
  }
}

// Copy _build/* overlay on top of an already-populated dst dir.
function overlayTree(srcDir: string, dstDir: string): void {
  for (const entry of readdirSync(srcDir, { withFileTypes: true })) {
    const s = join(srcDir, entry.name);
    const d = join(dstDir, entry.name);
    if (entry.isDirectory()) {
      mkdirSync(d, { recursive: true });
      overlayTree(s, d);
    } else if (entry.isFile()) {
      mkdirSync(dirname(d), { recursive: true });
      copyFileSync(s, d);
    }
  }
}

function countPlaceholderHits(artifactDir: string): number {
  let hits = 0;
  function walk(dir: string): void {
    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true }) as Dirent[];
    } catch {
      return;
    }
    for (const e of entries) {
      const abs = join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name === "node_modules" || e.name === ".git") continue;
        walk(abs);
        continue;
      }
      if (!e.isFile()) continue;
      let body: string;
      try {
        body = readFileSync(abs, "utf8");
      } catch {
        continue;
      }
      for (const tok of PLACEHOLDER_TOKENS) {
        let idx = 0;
        while ((idx = body.indexOf(tok, idx)) !== -1) {
          hits++;
          idx += tok.length;
        }
      }
    }
  }
  walk(artifactDir);
  return hits;
}

function diffArtifacts(committedDir: string, rebuiltDir: string): ArtifactDiff {
  const committed = new Map<string, Buffer>();
  const rebuilt = new Map<string, Buffer>();
  function read(dir: string, base: string, into: Map<string, Buffer>): void {
    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true }) as Dirent[];
    } catch {
      return;
    }
    for (const e of entries) {
      const abs = join(dir, e.name);
      const rel = relative(base, abs);
      if (e.isDirectory()) read(abs, base, into);
      else if (e.isFile()) into.set(rel, readFileSync(abs));
    }
  }
  if (existsSync(committedDir)) read(committedDir, committedDir, committed);
  if (existsSync(rebuiltDir)) read(rebuiltDir, rebuiltDir, rebuilt);
  const filesOnlyInCommitted: string[] = [];
  const filesOnlyInRebuilt: string[] = [];
  const filesChanged: string[] = [];
  let filesIdentical = 0;
  for (const [path, body] of committed) {
    const r = rebuilt.get(path);
    if (!r) filesOnlyInCommitted.push(path);
    else if (!body.equals(r)) filesChanged.push(path);
    else filesIdentical++;
  }
  for (const path of rebuilt.keys()) {
    if (!committed.has(path)) filesOnlyInRebuilt.push(path);
  }
  return { filesOnlyInCommitted, filesOnlyInRebuilt, filesChanged, filesIdentical };
}

export async function rebuildOne(
  fixtureDir: string,
  opts: { keepWorkdir?: boolean; doByteDiff?: boolean } = {},
): Promise<FixtureRebuildResult> {
  const expected = JSON.parse(
    readFileSync(join(fixtureDir, "expected.json"), "utf8"),
  ) as FixtureExpected;
  const fixture = expected.fixture;
  const framework = expected.framework;
  const verdict = expected.verdict;

  const hasBuild = existsSync(join(fixtureDir, "_build"));
  if (!hasBuild) {
    return {
      fixture,
      framework,
      verdict,
      skipped: true,
      skipReason: "no _build/ harness (e.g. vanilla-html — source IS the artifact)",
      rebuiltArtifactHits: 0,
      verdictDrift: false,
      artifactDrift: false,
    };
  }

  const paths = ARTIFACT_PATHS[framework];
  if (!paths) {
    return {
      fixture,
      framework,
      verdict,
      skipped: true,
      skipReason: `no ARTIFACT_PATHS entry for framework=${framework}`,
      rebuiltArtifactHits: 0,
      verdictDrift: false,
      artifactDrift: false,
    };
  }

  const workdir = mkdtempSync(join(tmpdir(), "bench-rebuild-"));
  try {
    copyTree(fixtureDir, workdir, SKIP_TOP_LEVEL);
    overlayTree(join(fixtureDir, "_build"), workdir);

    const t0 = Date.now();
    execSync("pnpm install --silent", { cwd: workdir, stdio: ["ignore", "ignore", "pipe"] });
    const t1 = Date.now();
    execSync("pnpm build", { cwd: workdir, stdio: ["ignore", "ignore", "pipe"] });
    const t2 = Date.now();

    const rebuiltArtifactDir = join(workdir, paths.rebuiltRelPath);
    if (!existsSync(rebuiltArtifactDir)) {
      return {
        fixture,
        framework,
        verdict,
        skipped: false,
        installSeconds: Math.round((t1 - t0) / 1000),
        buildSeconds: Math.round((t2 - t1) / 1000),
        rebuiltArtifactHits: 0,
        verdictDrift: true,
        artifactDrift: false,
        errorMessage: `build produced no artifact at ${paths.rebuiltRelPath}`,
      };
    }

    const hits = countPlaceholderHits(rebuiltArtifactDir);
    const verdictDrift =
      (verdict === "vulnerable" && hits === 0) || (verdict === "safe" && hits > 0);

    let artifactDiff: ArtifactDiff | undefined;
    let artifactDrift = false;
    if (opts.doByteDiff) {
      const committedArtifactDir = join(fixtureDir, paths.committedRelPath);
      artifactDiff = diffArtifacts(committedArtifactDir, rebuiltArtifactDir);
      artifactDrift =
        artifactDiff.filesOnlyInCommitted.length > 0 ||
        artifactDiff.filesOnlyInRebuilt.length > 0 ||
        artifactDiff.filesChanged.length > 0;
    }

    return {
      fixture,
      framework,
      verdict,
      skipped: false,
      installSeconds: Math.round((t1 - t0) / 1000),
      buildSeconds: Math.round((t2 - t1) / 1000),
      rebuiltArtifactHits: hits,
      verdictDrift,
      artifactDrift,
      artifactDiff,
    };
  } catch (err) {
    return {
      fixture,
      framework,
      verdict,
      skipped: false,
      rebuiltArtifactHits: 0,
      verdictDrift: false,
      artifactDrift: false,
      errorMessage: err instanceof Error ? err.message : String(err),
    };
  } finally {
    if (!opts.keepWorkdir) {
      try {
        rmSync(workdir, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    }
  }
}

export async function rebuildAll(
  fixturesRoot: string,
  opts: { doByteDiff?: boolean } = {},
): Promise<FixtureRebuildResult[]> {
  const dirs = discoverFixturesWithBuild(fixturesRoot);
  const results: FixtureRebuildResult[] = [];
  for (let i = 0; i < dirs.length; i++) {
    const d = dirs[i];
    if (!d) continue;
    const rel = relative(fixturesRoot, d);
    process.stderr.write(`[${i + 1}/${dirs.length}] rebuild ${rel} … `);
    const r = await rebuildOne(d, opts);
    results.push(r);
    if (r.skipped) {
      process.stderr.write(`skipped (${r.skipReason})\n`);
    } else if (r.errorMessage) {
      process.stderr.write(`ERROR: ${r.errorMessage}\n`);
    } else {
      const v = r.verdictDrift ? "VERDICT-DRIFT" : "verdict-ok";
      const a = r.artifactDrift ? "ARTIFACT-DRIFT" : "artifact-ok";
      process.stderr.write(
        `install=${r.installSeconds}s build=${r.buildSeconds}s hits=${r.rebuiltArtifactHits} ${v} ${a}\n`,
      );
    }
  }
  return results;
}

function discoverFixturesWithBuild(root: string): string[] {
  const out: string[] = [];
  function walk(dir: string): void {
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    if (names.includes("expected.json")) {
      if (names.includes("_build")) out.push(dir);
      return;
    }
    for (const e of names) {
      const abs = join(dir, e);
      if (statSync(abs).isDirectory()) walk(abs);
    }
  }
  walk(root);
  return out.sort();
}

export function renderRebuildMarkdown(results: FixtureRebuildResult[]): string {
  const lines: string[] = [];
  lines.push("# bench fixtures — rebuild + drift check");
  lines.push("");
  lines.push("| Fixture | Framework | Verdict | Hits | Verdict | Artifact |");
  lines.push("|---|---|---|---:|---|---|");
  for (const r of results) {
    if (r.skipped) {
      lines.push(
        `| ${r.fixture} | ${r.framework} | ${r.verdict} | — | skipped | ${r.skipReason ?? ""} |`,
      );
      continue;
    }
    if (r.errorMessage) {
      lines.push(
        `| ${r.fixture} | ${r.framework} | ${r.verdict} | — | ERROR | ${r.errorMessage} |`,
      );
      continue;
    }
    const v = r.verdictDrift ? "✗ DRIFT" : "✓";
    const a = r.artifactDrift
      ? `✗ DRIFT (changed=${r.artifactDiff?.filesChanged.length ?? 0}, +new=${r.artifactDiff?.filesOnlyInRebuilt.length ?? 0}, -gone=${r.artifactDiff?.filesOnlyInCommitted.length ?? 0})`
      : r.artifactDiff
        ? `✓ (${r.artifactDiff.filesIdentical} files identical)`
        : "(not diffed)";
    lines.push(
      `| ${r.fixture} | ${r.framework} | ${r.verdict} | ${r.rebuiltArtifactHits} | ${v} | ${a} |`,
    );
  }
  lines.push("");
  lines.push("**Verdict-drift** = the rebuilt artifact contradicts the fixture's");
  lines.push("`verdict`. This is a hard failure: framework behavior changed.");
  lines.push("");
  lines.push("**Artifact-drift** = the rebuilt bytes differ from the committed");
  lines.push("artifact. Soft failure today (platform / dep skew between local +");
  lines.push("CI Linux builds is expected) — commit a refresh when it shows up.");
  return lines.join("\n");
}

export function exitCodeForRebuild(results: FixtureRebuildResult[]): number {
  // Hard fail on verdict drift or errors. Artifact drift is informational.
  for (const r of results) {
    if (r.skipped) continue;
    if (r.errorMessage) return 1;
    if (r.verdictDrift) return 1;
  }
  return 0;
}
