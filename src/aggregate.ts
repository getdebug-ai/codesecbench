import type {
  BenchRun,
  Overlap,
  RepoResult,
  ToolResult,
  ToolSummary,
} from "./types.js";

const TOOLS: ToolResult["tool"][] = ["getdebug", "gitleaks", "trufflehog"];

export function perToolSummary(run: BenchRun): ToolSummary[] {
  return TOOLS.map((tool) => {
    const ranOn: ToolResult[] = [];
    let reposFailed = 0;
    let totalFindings = 0;
    for (const r of run.repos) {
      if (r.cloneError) continue;
      const hit = r.results.find((x) => x.tool === tool);
      if (!hit) continue;
      if (hit.exitCode !== 0 && hit.exitCode !== 1) {
        // gitleaks uses 1 for "leaks found" — that's a happy path. Other
        // non-zeros are real failures.
        reposFailed++;
        continue;
      }
      ranOn.push(hit);
      totalFindings += hit.findingsCount;
    }
    const durations = ranOn.map((x) => x.durationMs).sort((a, b) => a - b);
    return {
      tool,
      reposRan: ranOn.length,
      reposFailed,
      totalFindings,
      meanDurationMs: mean(durations),
      medianDurationMs: median(durations),
    };
  });
}

// Per-repo overlap: how many findings are seen by all tools, by each pair,
// and how many are unique to one tool. Uses CanonFinding.key, which is
// `${filePath}:${line}:${snippetPreview}`. Imperfect — two tools might
// report the same secret with slightly different redaction — but good
// enough for an honest first comparison. The report calls out this caveat.
export function repoOverlap(repo: RepoResult): Overlap {
  const keys: Record<ToolResult["tool"], Set<string>> = {
    getdebug: new Set(),
    gitleaks: new Set(),
    trufflehog: new Set(),
  };
  for (const r of repo.results) {
    for (const f of r.findings) keys[r.tool].add(f.key);
  }

  const allTools = intersection([keys.getdebug, keys.gitleaks, keys.trufflehog]).size;
  const pairs: Record<string, number> = {
    "getdebug+gitleaks": intersection([keys.getdebug, keys.gitleaks]).size,
    "getdebug+trufflehog": intersection([keys.getdebug, keys.trufflehog]).size,
    "gitleaks+trufflehog": intersection([keys.gitleaks, keys.trufflehog]).size,
  };
  const uniquePerTool: Record<ToolResult["tool"], number> = {
    getdebug: diff(keys.getdebug, union([keys.gitleaks, keys.trufflehog])).size,
    gitleaks: diff(keys.gitleaks, union([keys.getdebug, keys.trufflehog])).size,
    trufflehog: diff(keys.trufflehog, union([keys.getdebug, keys.gitleaks])).size,
  };
  return { allTools, pairs, uniquePerTool };
}

// Corpus-wide overlap: sum per-repo overlap. Less rigorous than computing
// distinct global keys (a finding present in two repos counts twice), but
// matches what users care about — "how often do tools agree on a per-repo
// basis."
export function corpusOverlap(run: BenchRun): Overlap {
  const totals: Overlap = {
    allTools: 0,
    pairs: {
      "getdebug+gitleaks": 0,
      "getdebug+trufflehog": 0,
      "gitleaks+trufflehog": 0,
    },
    uniquePerTool: { getdebug: 0, gitleaks: 0, trufflehog: 0 },
  };
  for (const repo of run.repos) {
    if (repo.cloneError) continue;
    const o = repoOverlap(repo);
    totals.allTools += o.allTools;
    for (const k of Object.keys(totals.pairs)) {
      totals.pairs[k] = (totals.pairs[k] ?? 0) + (o.pairs[k] ?? 0);
    }
    for (const t of TOOLS) totals.uniquePerTool[t] += o.uniquePerTool[t];
  }
  return totals;
}

function intersection<T>(sets: Set<T>[]): Set<T> {
  if (sets.length === 0) return new Set();
  const [first, ...rest] = sets;
  const out = new Set<T>();
  for (const v of first ?? new Set<T>()) {
    if (rest.every((s) => s.has(v))) out.add(v);
  }
  return out;
}

function union<T>(sets: Set<T>[]): Set<T> {
  const out = new Set<T>();
  for (const s of sets) for (const v of s) out.add(v);
  return out;
}

function diff<T>(a: Set<T>, b: Set<T>): Set<T> {
  const out = new Set<T>();
  for (const v of a) if (!b.has(v)) out.add(v);
  return out;
}

function mean(xs: number[]): number {
  if (xs.length === 0) return 0;
  return Math.round(xs.reduce((a, b) => a + b, 0) / xs.length);
}

function median(xs: number[]): number {
  if (xs.length === 0) return 0;
  const mid = Math.floor(xs.length / 2);
  if (xs.length % 2 === 1) return xs[mid] ?? 0;
  return Math.round(((xs[mid - 1] ?? 0) + (xs[mid] ?? 0)) / 2);
}
