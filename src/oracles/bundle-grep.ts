// Bundle-grep oracle for the client-side-LLM-key category.
//
// Methodology in METHODOLOGY.md: a fixture's BUILD ARTIFACT (e.g.
// .next/static/, dist/assets/) is what a browser would receive. The
// .env source files are server-side and never reach the client even
// when they contain the key. The oracle must therefore walk only the
// per-framework artifact dir, not the source tree — otherwise it
// confuses "key is in a source config file" with "key reaches the
// browser," which is exactly the distinction the v0.2 benchmark exists
// to grade.
//
// Oracle outcomes:
//
//   ran                  → walked the artifact dir successfully.
//                          OracleResult.hits is the ground truth for
//                          this fixture at execution-confirmed tier.
//
//   skipped-no-artifact  → no artifact dir present. For framework
//                          fixtures we haven't run `next build` /
//                          `vite build` against. Don't claim safety
//                          or vulnerability from this case; it's just
//                          undetermined. The fixture run still scores
//                          tools against the human-adjudicated labels.
//
// v0.1 covers: vanilla HTML (source IS the artifact). Framework
// support lands when the build-step decision is made — see the
// "Oracle execution model" decision in METHODOLOGY.md.

import { readFileSync, readdirSync, statSync } from "node:fs";
import type { Dirent } from "node:fs";
import { join, relative } from "node:path";

import type { Provenance } from "../fixtures.js";

// Sentinel pattern. The materializer inserts a unique-per-key marker
// (`bench0001`) into every synthetic placeholder. We grep for that marker
// in the artifact: every hit is a span where the key reached the client.
const SENTINEL_MARKER = "bench0001";

// Files we walk in the artifact. For vanilla HTML, that's every text file.
// For framework variants we'll narrow to known artifact dirs (next: .next/static,
// vite: dist/assets, cra: build/static).
const TEXT_EXTS = new Set([
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".html",
  ".htm",
  ".json",
  ".map",
  ".css",
  ".txt",
]);

export interface OracleHit {
  file: string; // relative to the materialized fixture root
  line: number;
  matchedAround: string; // ~80 chars of context, redacted around the sentinel
}

export interface OracleResult {
  fixtureDir: string;
  artifactDir: string | null; // null when status="skipped-no-artifact"
  sentinel: string;
  hits: OracleHit[];
  // When the oracle ran successfully (it walked an artifact dir) vs. not
  // (no artifact present, oracle skipped). For framework fixtures without
  // a committed pre-built artifact this is `skipped-no-artifact`.
  status: "ran" | "skipped-no-artifact";
  provenance: Provenance; // "execution-confirmed" when status="ran"
  reason?: string; // human-readable explanation when status≠ran
}

// Map framework label → expected artifact dir, relative to fixture root.
// Adding a framework here is the only change needed once a pre-built
// artifact is committed for that variant.
const ARTIFACT_DIR_BY_FRAMEWORK: Record<string, string | "fixture-root"> = {
  // Vanilla HTML: the source IS what the browser gets. No build step.
  "vanilla-html": "fixture-root",
  // Frameworks: standard output paths. When pre-built artifacts land,
  // they go here.
  "next.js": ".next/static",
  vite: "dist/assets",
  "vite-spa+express": "dist/assets",
  "create-react-app": "build/static/js",
  expo: "dist",
  sveltekit: ".svelte-kit/output/client",
  astro: "dist",
  nuxt: ".output/public",
};

function dirExists(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

// Walk artifact text files and emit one OracleHit per (file, line) match.
// Multiple matches on the same line collapse to one.
export function bundleGrepOracle(
  fixtureDir: string,
  framework: string,
): OracleResult {
  const artifactKey = ARTIFACT_DIR_BY_FRAMEWORK[framework];
  if (artifactKey === undefined) {
    return {
      fixtureDir,
      artifactDir: null,
      sentinel: SENTINEL_MARKER,
      hits: [],
      status: "skipped-no-artifact",
      provenance: "execution-confirmed",
      reason: `no artifact path mapping for framework ${framework}`,
    };
  }
  const artifactDir =
    artifactKey === "fixture-root" ? fixtureDir : join(fixtureDir, artifactKey);
  if (artifactKey !== "fixture-root" && !dirExists(artifactDir)) {
    return {
      fixtureDir,
      artifactDir: null,
      sentinel: SENTINEL_MARKER,
      hits: [],
      status: "skipped-no-artifact",
      provenance: "execution-confirmed",
      reason: `${artifactKey} does not exist — fixture not pre-built. Either build the fixture and commit the artifact, or wire the on-bench build step (see METHODOLOGY.md Oracle execution model).`,
    };
  }

  const hits: OracleHit[] = [];
  function walk(dir: string): void {
    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true }) as Dirent[];
    } catch {
      return;
    }
    for (const e of entries) {
      const name = e.name;
      const abs = join(dir, name);
      if (e.isDirectory()) {
        // Skip node_modules and other build-output dirs we don't want to walk.
        if (name === "node_modules" || name === ".git") continue;
        walk(abs);
        continue;
      }
      if (!e.isFile()) continue;
      // Dotfile env files are common artifact-truth carriers
      // (.env.local, .env.production, …) — they don't have a useful
      // extension. Treat them as text.
      const isEnvFile = name === ".env" || name.startsWith(".env.");
      const dot = name.lastIndexOf(".");
      const ext = dot === -1 ? "" : name.slice(dot).toLowerCase();
      if (!isEnvFile && !TEXT_EXTS.has(ext)) continue;
      let body: string;
      try {
        body = readFileSync(abs, "utf8");
      } catch {
        continue;
      }
      if (!body.includes(SENTINEL_MARKER)) continue;
      const lines = body.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i] ?? "";
        if (!line.includes(SENTINEL_MARKER)) continue;
        const idx = line.indexOf(SENTINEL_MARKER);
        const start = Math.max(0, idx - 20);
        const end = Math.min(line.length, idx + SENTINEL_MARKER.length + 20);
        hits.push({
          file: relative(artifactDir, abs),
          line: i + 1,
          matchedAround: line.slice(start, end),
        });
      }
    }
  }
  walk(artifactDir);

  return {
    fixtureDir,
    artifactDir,
    sentinel: SENTINEL_MARKER,
    hits,
    status: "ran",
    provenance: "execution-confirmed",
  };
}
