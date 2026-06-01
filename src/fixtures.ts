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
import { bundleGrepOracle, type OracleResult } from "./oracles/bundle-grep.js";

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

// TrueState rows are CODE-LEVEL ground truth: for each (file, line) we
// declare what's actually true about the code. The scoring step JOINS
// scanner hits against these rows, rather than baking scanner-output
// expectations into the fixture. Critical:
//
//   safe trueState row + scanner hit = FP (first-class hard negative)
//   vulnerable trueState row + scanner miss = FN
//   vulnerable trueState row + scanner hit = TP
//   safe trueState row + no scanner hit = TN (uncounted, good)
//
// This shape is reusable for Track B (real-repo labels): a row with
// trueState:"safe" + rationale "placeholder in committed template"
// IS the hard-negative signal the env.template FPs surfaced in the
// v0.1 corpus sweep.
export type Provenance =
  | "generated"        // mutated from a seed
  | "fix-derived"      // mined from a security-fix commit
  | "human-adjudicated" // human-reviewed, written by hand
  | "execution-confirmed"; // verified by an automated oracle (e.g. bundle-grep)

export interface TrueStateRow {
  file: string;
  line: number;
  trueState: "vulnerable" | "safe";
  rationale: string;
  provenance: Provenance;
  // 0 = raw (untriaged), 1 = adjudicated by one reviewer,
  // 2 = oracle-verified or multi-rater adjudicated.
  confidence?: 0 | 1 | 2;
}

export interface FixtureExpected {
  fixture: string;
  verdict: "vulnerable" | "safe";
  category: string;
  framework: string;
  exposureMechanism: string | null;
  spans: FixtureSpan[];
  // Code-level ground truth. Score by JOIN against scanner hits.
  trueStates: TrueStateRow[];
  // Deprecated path-of-least-resistance from v0.2.0 — kept loadable
  // for back-compat while we migrate; if trueStates is empty we fall
  // back to this. New fixtures MUST emit trueStates.
  expectedTpKeys?: string[];
}

export interface OracleCheck {
  // Did the oracle's hits agree with the human-adjudicated trueStates?
  // "agrees"     = every vulnerable row has at least one oracle hit on
  //                its file, and every safe row has NO oracle hit on its
  //                file.
  // "disagrees"  = at least one row's oracle outcome contradicts the label.
  // "no-vulnerable-rows" = nothing to check (safe-only fixture, oracle
  //                irrelevant).
  // "skipped"    = oracle didn't run (e.g. framework artifact not built).
  //                Labels stand as human-adjudicated tier; oracle can't
  //                upgrade them yet.
  outcome: "agrees" | "disagrees" | "no-vulnerable-rows" | "skipped";
  hits: OracleResult["hits"];
  disagreements: Array<{
    file: string;
    line: number;
    label: "vulnerable" | "safe";
    oracleSawSentinel: boolean;
    note: string;
  }>;
  reason?: string;
}

export interface FixtureRun {
  expected: FixtureExpected;
  toolResults: ToolResult[];
  // Per-tool {tp, fp, fn} against expectedTpKeys.
  perTool: Record<
    ToolResult["tool"],
    { tp: number; fp: number; fn: number; flaggedKeys: string[] }
  >;
  // Execution-oracle output. For client-side-llm-key fixtures the oracle
  // greps the materialized artifact for the sentinel marker.
  // Surfaced in the report so a divergence between the oracle and the
  // human-adjudicated labels gets caught before it pollutes the metrics.
  oracle?: OracleCheck;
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

// Rename rule: committed fixtures use prefixed names so the root
// .gitignore (which blocks `.env.*`, `**/.next/`, `**/dist/`, …) doesn't
// reject them. At materialize time we restore the real name on disk so
// detectors and oracles see the path they expect.
//
// Dotenv:   dotenv          → .env
//           dotenv.local    → .env.local
//           dotenv.<suffix> → .env.<suffix>
//
// Artifact dirs (used by the bundle-grep oracle): we commit the build
// output under a `dot<dirname>` prefix and rehydrate to the real name.
// Each entry below maps the committed prefix → the path the oracle
// expects to walk. Keep this list explicit (not "anything starting
// with dot…") so a stray dir name can't sneak through.
const DOT_DIRS: Record<string, string> = {
  dotnext: ".next",
  dotdist: "dist",
  "dotsvelte-kit": ".svelte-kit",
  dotoutput: ".output",
};
function rehydrateDotPath(name: string): string {
  if (name === "dotenv") return ".env";
  if (name.startsWith("dotenv.")) return `.env.${name.slice("dotenv.".length)}`;
  if (Object.hasOwn(DOT_DIRS, name)) return DOT_DIRS[name]!;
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
    const targetName = rehydrateDotPath(entry.name);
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

  // Execution oracle — only meaningful for client-side-llm-key today.
  // For other categories this will return zero hits and the check
  // short-circuits to "no-vulnerable-rows".
  let oracle: OracleCheck | undefined;
  if (expected.category === "client-side-llm-key") {
    const oracleResult = bundleGrepOracle(materialized, expected.framework);
    oracle = checkOracleAgreesWithLabels(oracleResult, expected);
  }

  return { expected, toolResults, perTool, oracle };
}

function checkOracleAgreesWithLabels(
  oracleResult: OracleResult,
  expected: FixtureExpected,
): OracleCheck {
  if (oracleResult.status === "skipped-no-artifact") {
    return {
      outcome: "skipped",
      hits: [],
      disagreements: [],
      reason: oracleResult.reason,
    };
  }

  // Oracle vs trueStates agreement is at the FIXTURE-VERDICT level, not
  // per-line. The trueStates point at SOURCE files (`.env`, `src/chat.ts`)
  // — that's where the human-adjudicated rationale lives. The bundle-grep
  // oracle walks the BUILD ARTIFACT (`dist/assets/…`, `.next/static/…`) —
  // a different file set by design (that's exactly what makes it
  // execution-confirmed instead of "trust the label"). Forcing the oracle
  // hits to line up with source-file labels would defeat the purpose.
  //
  // Semantics:
  //   verdict="vulnerable" → oracle MUST find ≥1 sentinel hit (key reached the artifact).
  //   verdict="safe"       → oracle MUST find 0 sentinel hits (key never reached the artifact).
  //   no trueStates rows   → fall back to "no-vulnerable-rows" (nothing to check).
  const rows = expected.trueStates ?? [];
  if (rows.length === 0) {
    return { outcome: "no-vulnerable-rows", hits: oracleResult.hits, disagreements: [] };
  }

  const sentinelHits = oracleResult.hits.length;
  const disagreements: OracleCheck["disagreements"] = [];

  if (expected.verdict === "vulnerable" && sentinelHits === 0) {
    disagreements.push({
      file: "(artifact)",
      line: 0,
      label: "vulnerable",
      oracleSawSentinel: false,
      note: "Fixture verdict is vulnerable, but the oracle found NO sentinel hits in the artifact. Either the artifact is stale, the framework strips the value at build time, or the verdict is wrong.",
    });
  }
  if (expected.verdict === "safe" && sentinelHits > 0) {
    disagreements.push({
      file: oracleResult.hits[0]?.file ?? "(artifact)",
      line: oracleResult.hits[0]?.line ?? 0,
      label: "safe",
      oracleSawSentinel: true,
      note: "Fixture verdict is safe but the oracle found the sentinel in the artifact. The key IS reaching the client — relabel the fixture as vulnerable or fix the proxy code.",
    });
  }

  return {
    outcome: disagreements.length === 0 ? "agrees" : "disagrees",
    hits: oracleResult.hits,
    disagreements,
  };
}

function scoreOne(
  toolResults: ToolResult[],
  tool: ToolResult["tool"],
  expected: FixtureExpected,
): FixtureRun["perTool"][ToolResult["tool"]] {
  const r = toolResults.find((x) => x.tool === tool);
  const flaggedKeys = r ? r.findings.map((f) => `${f.filePath}:${f.line}`) : [];
  const flaggedSet = new Set(flaggedKeys);

  // Score by JOIN against trueStates. A hit on a `vulnerable` row is
  // a TP; a hit on a `safe` row is an FP (this is the first-class
  // hard-negative path that makes precision measurable). A miss on a
  // `vulnerable` row is an FN. A miss on a `safe` row is the silent
  // good case — uncounted but desired.
  let tp = 0;
  let fp = 0;
  let fn = 0;

  const truthByKey = new Map<string, TrueStateRow>();
  for (const row of expected.trueStates ?? []) {
    truthByKey.set(`${row.file}:${row.line}`, row);
  }

  // Back-compat: pre-trueStates fixtures use expectedTpKeys only.
  if (truthByKey.size === 0 && expected.expectedTpKeys) {
    const exp = new Set(expected.expectedTpKeys);
    for (const k of exp) {
      if (flaggedSet.has(k)) tp++;
      else fn++;
    }
    for (const k of flaggedSet) {
      if (!exp.has(k)) fp++;
    }
    return { tp, fp, fn, flaggedKeys };
  }

  // JOIN path: walk every truth row, classify every scanner hit.
  for (const [key, row] of truthByKey) {
    const hit = flaggedSet.has(key);
    if (row.trueState === "vulnerable") {
      if (hit) tp++;
      else fn++;
    } else if (row.trueState === "safe") {
      if (hit) fp++;
      // miss on safe row → silent TN, uncounted
    }
  }

  // FPs can ALSO come from scanner hits that don't match any truth row.
  // For fixtures with declared truth coverage, an unexpected hit on an
  // un-labeled line is an FP by default (we control the fixture so we
  // know every line that should/shouldn't flag).
  for (const k of flaggedSet) {
    if (!truthByKey.has(k)) fp++;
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
  lines.push("| Fixture | Verdict | gd tp/fp | gl tp/fp | th tp/fp | oracle |");
  lines.push("|---|---|---|---|---|---|");
  for (const r of report.runs) {
    const oracleCell =
      r.oracle?.outcome === "agrees"
        ? `✓ agrees (${r.oracle.hits.length} sentinel hits)`
        : r.oracle?.outcome === "disagrees"
          ? `✗ ${r.oracle.disagreements.length} disagreements`
          : r.oracle?.outcome === "skipped"
            ? "⊘ skipped (no artifact)"
            : r.oracle?.outcome === "no-vulnerable-rows"
              ? "—"
              : "n/a";
    lines.push(
      `| ${r.expected.fixture} | ${r.expected.verdict} | ${r.perTool.getdebug.tp}/${r.perTool.getdebug.fp} | ${r.perTool.gitleaks.tp}/${r.perTool.gitleaks.fp} | ${r.perTool.trufflehog.tp}/${r.perTool.trufflehog.fp} | ${oracleCell} |`,
    );
  }
  lines.push("");

  // If any oracle disagrees with labels, dump the details so a reviewer
  // sees them — this is exactly the case where a fixture or label needs
  // updating before the metrics get quoted.
  const disagreeing = report.runs.filter((r) => r.oracle?.outcome === "disagrees");
  if (disagreeing.length > 0) {
    lines.push("## Oracle / label disagreements (fix before quoting numbers)");
    lines.push("");
    for (const r of disagreeing) {
      lines.push(`### ${r.expected.fixture}`);
      for (const d of r.oracle?.disagreements ?? []) {
        lines.push(`- \`${d.file}:${d.line}\` (label=${d.label}) — ${d.note}`);
      }
      lines.push("");
    }
  }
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
