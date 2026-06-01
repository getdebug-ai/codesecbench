// Fixture pipeline.
//
// Fixtures live under bench/fixtures/<category>/(vulnerable|safe)/<name>/.
// They're committed with placeholder tokens like <<PLACEHOLDER_OPENAI_PROJECT_KEY>>
// to keep GitHub push-protection happy and to avoid our own CI flagging the
// benchmark on itself. At scan time the materializer copies each fixture
// to a tmpdir and rewrites placeholders into shape-valid synthetic keys
// the detectors-under-test will actually flag.
//
// Each fixture has an expected.json declaring its verdict (`vulnerable` |
// `safe`) plus span-level labels. After running every tool we tally per-tool
// precision and recall against the labels.

import { copyFileSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";

import type { ToolResult } from "./types.js";
import { runGetdebug } from "./runners/getdebug.js";
import { runGitleaks } from "./runners/gitleaks.js";
import { runTrufflehog } from "./runners/trufflehog.js";

// Synthetic shape-valid keys — chosen to match the major-provider regex
// shapes used by getdebug, gitleaks, and trufflehog WITHOUT containing
// any of the dummy markers (`example`, `dummy`, `placeholder`, etc.) that
// would trip isLikelyDummy filters. The string `bench0001` is the
// per-key uniqueness marker; tests can match on it.
const PLACEHOLDERS: Record<string, string> = {
  "<<PLACEHOLDER_OPENAI_PROJECT_KEY>>":
    "sk-proj-bench0001Wq8N3vXxR2pK5L9aZ7tY4mC1nB6sD8gH0jF2eIQrTu",
  "<<PLACEHOLDER_ANTHROPIC_KEY>>":
    "sk-ant-api03-bench0001Wq8N3vXxR2pK5L9aZ7tY4mC1nB6sD8gH0jF2eIQrTu",
};

export interface FixtureSpan {
  file: string;
  line: number;
  verdict: "exposed-client" | "server-only" | "placeholder";
  variable?: string;
  tier?: string;
  note?: string;
}

export interface FixtureExpected {
  fixture: string;
  verdict: "vulnerable" | "safe";
  category: string;
  framework: string;
  exposureMechanism: string | null;
  spans: FixtureSpan[];
  // The subset of spans we expect a scanner to flag as a "true positive."
  // Currently just file:line keys for the secret-bearing line.
  expectedTpKeys: string[];
}

export interface FixtureRun {
  expected: FixtureExpected;
  toolResults: ToolResult[];
  // Per-tool {tp, fp, fn} against expectedTpKeys.
  perTool: Record<
    ToolResult["tool"],
    { tp: number; fp: number; fn: number; flaggedKeys: string[] }
  >;
}

export interface FixturesReport {
  startedAt: string;
  finishedAt: string;
  runs: FixtureRun[];
  perTool: Record<
    ToolResult["tool"],
    { tp: number; fp: number; fn: number; precision: number; recall: number }
  >;
}

const SCAN_TOOLS = ["getdebug", "gitleaks", "trufflehog"] as const;

// Walks bench/fixtures and returns every directory that has an expected.json.
export function discoverFixtures(root: string): string[] {
  const out: string[] = [];
  function walk(dir: string): void {
    let names: string[];
    try {
      names = readdirSync(dir) as string[];
    } catch {
      return;
    }
    if (names.includes("expected.json")) {
      out.push(dir);
      return; // don't descend further from inside a fixture
    }
    for (const e of names) {
      const abs = join(dir, e);
      if (statSync(abs).isDirectory()) walk(abs);
    }
  }
  walk(root);
  return out.sort();
}

// Rename rule: committed fixtures use `dotenv` / `dotenv.local` /
// `dotenv.<suffix>` so the root .gitignore's `.env.*` block doesn't
// reject them. At materialize time we restore the leading dot so the
// detectors see a real `.env.local` / `.env.<suffix>` file on disk.
// Without this the safety net would have to be weakened — and we
// rely on it to keep real secrets out of the repo.
function rehydrateDotEnv(name: string): string {
  if (name === "dotenv") return ".env";
  if (name.startsWith("dotenv.")) return `.env.${name.slice("dotenv.".length)}`;
  return name;
}

// Copy `src` into `dst` (created if needed), rewriting any placeholder
// token in any text file as we go AND restoring leading-dot env names.
// Binary files are skipped entirely (the fixtures are all text today;
// defensive in case that changes).
function materializeDir(src: string, dst: string): void {
  mkdirSync(dst, { recursive: true });
  for (const entry of readdirSync(src, { withFileTypes: true })) {
    const s = join(src, entry.name);
    const targetName = rehydrateDotEnv(entry.name);
    const d = join(dst, targetName);
    if (entry.isDirectory()) {
      materializeDir(s, d);
      continue;
    }
    if (!entry.isFile()) continue;
    // expected.json never goes to the tmpdir — it's harness metadata,
    // not part of the corpus under test.
    if (entry.name === "expected.json") continue;
    const raw = readFileSync(s, "utf8");
    let swapped = raw;
    for (const [placeholder, real] of Object.entries(PLACEHOLDERS)) {
      swapped = swapped.split(placeholder).join(real);
    }
    mkdirSync(dirname(d), { recursive: true });
    writeFileSync(d, swapped);
  }
}

// Hand-build a copy-of-the-fixture under a fresh tmpdir, swap placeholders,
// return the path. Caller is responsible for cleanup.
export function materializeFixture(fixtureDir: string): string {
  const dst = mkdtempSync(join(tmpdir(), "bench-fixture-"));
  materializeDir(fixtureDir, dst);
  return dst;
}

export async function runFixture(
  fixtureDir: string,
  getdebugBin: string,
): Promise<FixtureRun> {
  const expectedPath = join(fixtureDir, "expected.json");
  const expected = JSON.parse(readFileSync(expectedPath, "utf8")) as FixtureExpected;

  const materialized = materializeFixture(fixtureDir);
  const [gd, gl, th] = await Promise.allSettled([
    runGetdebug(getdebugBin, materialized),
    runGitleaks(materialized),
    runTrufflehog(materialized),
  ]);
  const toolResults: ToolResult[] = [];
  for (const r of [gd, gl, th]) if (r.status === "fulfilled") toolResults.push(r.value);

  // Convert tool findings to file:line keys for comparison with expectedTpKeys.
  const perTool = {
    getdebug: scoreOne(toolResults, "getdebug", expected),
    gitleaks: scoreOne(toolResults, "gitleaks", expected),
    trufflehog: scoreOne(toolResults, "trufflehog", expected),
  } as FixtureRun["perTool"];

  return { expected, toolResults, perTool };
}

function scoreOne(
  toolResults: ToolResult[],
  tool: ToolResult["tool"],
  expected: FixtureExpected,
): FixtureRun["perTool"][ToolResult["tool"]] {
  const r = toolResults.find((x) => x.tool === tool);
  const flaggedKeys = r ? r.findings.map((f) => `${f.filePath}:${f.line}`) : [];
  const flaggedSet = new Set(flaggedKeys);
  const expectedSet = new Set(expected.expectedTpKeys);

  let tp = 0;
  let fp = 0;
  let fn = 0;
  for (const k of expectedSet) {
    if (flaggedSet.has(k)) tp++;
    else fn++;
  }
  for (const k of flaggedSet) {
    if (!expectedSet.has(k)) fp++;
  }
  return { tp, fp, fn, flaggedKeys };
}

export async function runAllFixtures(
  fixturesRoot: string,
  getdebugBin: string,
): Promise<FixturesReport> {
  const startedAt = new Date().toISOString();
  const dirs = discoverFixtures(fixturesRoot);
  const runs: FixtureRun[] = [];
  for (let i = 0; i < dirs.length; i++) {
    const d = dirs[i];
    if (!d) continue;
    const rel = relative(fixturesRoot, d);
    process.stderr.write(`[${i + 1}/${dirs.length}] ${rel} … `);
    const run = await runFixture(d, getdebugBin);
    runs.push(run);
    process.stderr.write(
      `gd=${run.perTool.getdebug.tp}tp/${run.perTool.getdebug.fp}fp ` +
        `gl=${run.perTool.gitleaks.tp}tp/${run.perTool.gitleaks.fp}fp ` +
        `th=${run.perTool.trufflehog.tp}tp/${run.perTool.trufflehog.fp}fp\n`,
    );
  }

  // Roll up.
  const perTool: FixturesReport["perTool"] = {
    getdebug: { tp: 0, fp: 0, fn: 0, precision: 0, recall: 0 },
    gitleaks: { tp: 0, fp: 0, fn: 0, precision: 0, recall: 0 },
    trufflehog: { tp: 0, fp: 0, fn: 0, precision: 0, recall: 0 },
  };
  for (const r of runs) {
    for (const t of SCAN_TOOLS) {
      perTool[t].tp += r.perTool[t].tp;
      perTool[t].fp += r.perTool[t].fp;
      perTool[t].fn += r.perTool[t].fn;
    }
  }
  for (const t of SCAN_TOOLS) {
    const { tp, fp, fn } = perTool[t];
    perTool[t].precision = tp + fp === 0 ? 0 : tp / (tp + fp);
    perTool[t].recall = tp + fn === 0 ? 0 : tp / (tp + fn);
  }

  return {
    startedAt,
    finishedAt: new Date().toISOString(),
    runs,
    perTool,
  };
}

export function renderFixturesMarkdown(report: FixturesReport): string {
  const lines: string[] = [];
  lines.push("# bench fixtures — precision / recall");
  lines.push("");
  lines.push(`- **Started:** ${report.startedAt}`);
  lines.push(`- **Finished:** ${report.finishedAt}`);
  lines.push(`- **Fixtures:** ${report.runs.length}`);
  lines.push("");
  lines.push("## Per-tool");
  lines.push("");
  lines.push("| Tool | TP | FP | FN | Precision | Recall |");
  lines.push("|---|---:|---:|---:|---:|---:|");
  for (const t of SCAN_TOOLS) {
    const s = report.perTool[t];
    lines.push(
      `| \`${t}\` | ${s.tp} | ${s.fp} | ${s.fn} | ${(s.precision * 100).toFixed(0)}% | ${(s.recall * 100).toFixed(0)}% |`,
    );
  }
  lines.push("");
  lines.push("## Per-fixture");
  lines.push("");
  lines.push("| Fixture | Verdict | gd tp/fp | gl tp/fp | th tp/fp |");
  lines.push("|---|---|---|---|---|");
  for (const r of report.runs) {
    lines.push(
      `| ${r.expected.fixture} | ${r.expected.verdict} | ${r.perTool.getdebug.tp}/${r.perTool.getdebug.fp} | ${r.perTool.gitleaks.tp}/${r.perTool.gitleaks.fp} | ${r.perTool.trufflehog.tp}/${r.perTool.trufflehog.fp} |`,
    );
  }
  lines.push("");
  lines.push("## Notes");
  lines.push("");
  lines.push(
    "- For `vulnerable` fixtures, `expectedTpKeys` lists the `file:line` " +
      "pairs the scanner SHOULD flag. TP = scanner agrees; FN = scanner missed.",
  );
  lines.push(
    "- For `safe` fixtures, `expectedTpKeys` is empty. Any flag is an FP " +
      "by definition (the key is present but not reachable in the browser).",
  );
  lines.push(
    "- v0.2 grades scanners on whether they can distinguish exposure from " +
      "existence. Today every tool fires on the safe variants; that's the gap.",
  );
  return lines.join("\n");
}
