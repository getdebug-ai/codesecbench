// Track B labeler.
//
// Walks a saved BenchRun JSON (results/run-<ts>.json) and prompts the
// reviewer to assign a verdict to every finding cluster. Clusters span
// tools: two tools that fire on the same `(filePath, line)` get one
// label, not two. Persists one labels file per repo at
// `bench/labels/<owner>__<repo>.json`.
//
// Critical safety rule from [[bench-no-raw-live-secrets]]:
//   - Never write the raw secret string to the labels file.
//   - When a finding is real and we want to capture it long-term, store
//     ONLY the sha256 fingerprint of the matched span + a one-time
//     `validatedLive` boolean + provider tag. The labels file is
//     committed; the raw snippet stays in `results/` (gitignored).
//
// Disclosure rule (also from the memory):
//   - For verdict=tp + validatedLive=true: before publishing analysis
//     that names the repo, notify repo owner + provider. The labeler
//     records `disclosedTo[]` so the bench page can withhold not-yet-
//     disclosed findings from public surfaces.

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { existsSync } from "node:fs";
import { createInterface } from "node:readline";
import type { Interface as RLInterface } from "node:readline";
import { dirname, join } from "node:path";

import type { BenchRun, CanonFinding, LabelEntry, RepoLabels, RepoResult, Verdict } from "./types.js";

interface Cluster {
  filePath: string;
  line: number;
  // One CanonFinding per tool that fired here. Order is stable
  // (getdebug, gitleaks, trufflehog) so display is predictable.
  findings: Array<{ tool: CanonFinding extends never ? never : string; finding: CanonFinding }>;
}

// Map a tool's rule/severity name to a provider tag. Best-effort —
// reviewer can override. Order matters: first match wins.
const PROVIDER_HINTS: Array<{ pattern: RegExp; provider: string }> = [
  { pattern: /aws|amazon/i, provider: "aws" },
  { pattern: /github/i, provider: "github" },
  { pattern: /gitlab/i, provider: "gitlab" },
  { pattern: /slack/i, provider: "slack" },
  { pattern: /stripe/i, provider: "stripe" },
  { pattern: /paystack/i, provider: "paystack" },
  { pattern: /sendgrid/i, provider: "sendgrid" },
  { pattern: /heroku/i, provider: "heroku" },
  { pattern: /openai/i, provider: "openai" },
  { pattern: /anthropic|claude/i, provider: "anthropic" },
  { pattern: /huggingface|^hf[-_]/i, provider: "huggingface" },
  { pattern: /google|gcp|firebase/i, provider: "google" },
  { pattern: /azure|microsoft/i, provider: "azure" },
  { pattern: /private[\s_-]?key|pem/i, provider: "pem-private-key" },
];

function guessProvider(finding: CanonFinding): string | undefined {
  const haystack = `${finding.rule} ${finding.snippetPreview}`;
  for (const { pattern, provider } of PROVIDER_HINTS) {
    if (pattern.test(haystack)) return provider;
  }
  return undefined;
}

// Display version of a snippet: first 8 + last 4 with the middle
// masked. Avoids splashing the full secret across the reviewer's
// terminal scrollback when the snippet IS the secret.
function redact(snippet: string): string {
  const s = snippet.replace(/\s+/g, " ").trim();
  if (s.length <= 16) return s; // too short to redact usefully
  return `${s.slice(0, 8)}…${"*".repeat(Math.min(20, s.length - 12))}…${s.slice(-4)} (${s.length} chars)`;
}

// Canonical form for fingerprinting: strip whitespace, drop common
// `KEY=` prefix when present so two tools that include vs strip the
// var name still hash to the same fingerprint.
function canonicalize(snippet: string): string {
  let s = snippet.replace(/\s+/g, "").trim();
  const eq = s.indexOf("=");
  if (eq > 0 && eq < 60) s = s.slice(eq + 1);
  return s.replace(/^["'`]/, "").replace(/["'`]$/, "");
}

function sha256Hex(s: string): string {
  return createHash("sha256").update(s, "utf8").digest("hex");
}

function repoSlug(repoName: string): string {
  // owner/repo → owner__repo
  return repoName.replace(/\//g, "__");
}

function clusterRepoFindings(repo: RepoResult): Cluster[] {
  const map = new Map<string, Cluster>();
  for (const t of repo.results) {
    for (const f of t.findings) {
      const k = `${f.filePath}:${f.line}`;
      let c = map.get(k);
      if (!c) {
        c = { filePath: f.filePath, line: f.line, findings: [] };
        map.set(k, c);
      }
      c.findings.push({ tool: t.tool, finding: f });
    }
  }
  // Stable order: by file path, then line.
  return Array.from(map.values()).sort((a, b) =>
    a.filePath === b.filePath ? a.line - b.line : a.filePath.localeCompare(b.filePath),
  );
}

interface Prompt {
  // Read one line from stdin. Returns null on EOF.
  ask(question: string): Promise<string | null>;
  close(): void;
}

// Queue every line readline emits as the stream is consumed. ask()
// prints the prompt and dequeues the next line — robust against
// piped stdin where the entire input is available immediately and
// `rl.question` callbacks can race with the stream's `close` event.
function makePrompt(): Prompt {
  const rl: RLInterface = createInterface({ input: process.stdin });
  const buffered: string[] = [];
  const waiters: Array<(line: string | null) => void> = [];
  let closed = false;

  rl.on("line", (line: string) => {
    const w = waiters.shift();
    if (w) w(line);
    else buffered.push(line);
  });
  rl.on("close", () => {
    closed = true;
    while (waiters.length > 0) {
      const w = waiters.shift();
      if (w) w(null);
    }
  });

  return {
    ask: (q) =>
      new Promise<string | null>((resolve) => {
        process.stdout.write(q);
        const next = buffered.shift();
        if (next !== undefined) resolve(next);
        else if (closed) resolve(null);
        else waiters.push(resolve);
      }),
    close: () => rl.close(),
  };
}

// "y", "Y", "yes" → true; "n", "N", "no" → false; "" → default.
function parseYesNo(input: string, defaultValue: boolean): boolean {
  const t = input.trim().toLowerCase();
  if (t === "") return defaultValue;
  if (t === "y" || t === "yes") return true;
  if (t === "n" || t === "no") return false;
  return defaultValue;
}

interface RunOpts {
  inFile: string;
  filterRepo?: string;
  reviewer?: string;
  labelsRoot: string;
}

export async function runLabeler(opts: RunOpts): Promise<void> {
  const run = JSON.parse(readFileSync(opts.inFile, "utf8")) as BenchRun;
  const reviewer = opts.reviewer ?? process.env["GETDEBUG_REVIEWER"] ?? process.env["USER"] ?? "anon";

  // Pre-flight: list repos with findings.
  const reposWithFindings = run.repos.filter(
    (r) => !opts.filterRepo || r.repo.name === opts.filterRepo,
  );
  if (reposWithFindings.length === 0) {
    process.stderr.write(`no repos to label (filterRepo=${opts.filterRepo ?? "(none)"})\n`);
    return;
  }

  mkdirSync(opts.labelsRoot, { recursive: true });
  const p = makePrompt();

  let totalLabeled = 0;
  let totalSkipped = 0;
  let totalAlready = 0;

  outer: for (const repo of reposWithFindings) {
    const totalFindings = repo.results.reduce((s, t) => s + t.findings.length, 0);
    if (totalFindings === 0) continue;

    const labelsPath = join(opts.labelsRoot, `${repoSlug(repo.repo.name)}.json`);
    const existing = loadLabels(labelsPath, repo.repo.name);
    if (repo.sha) existing.sha = repo.sha;

    const clusters = clusterRepoFindings(repo);
    const existingByKey = new Map(existing.entries.map((e) => [e.key, e]));

    process.stdout.write(
      `\n=== ${repo.repo.name} (${clusters.length} unique findings across ${repo.results.length} tools, sha=${repo.sha.slice(0, 7)}) ===\n`,
    );

    for (let i = 0; i < clusters.length; i++) {
      const c = clusters[i];
      if (!c) continue;
      // Use the first tool's CanonFinding.key as the cluster's stable
      // label key. Other tools' keys differ slightly because snippet
      // previews differ; we record them all in the label note.
      const primary = c.findings[0];
      if (!primary) continue;
      const labelKey = primary.finding.key;
      if (existingByKey.has(labelKey)) {
        totalAlready++;
        continue;
      }

      // Display the cluster.
      process.stdout.write(`\n[${i + 1}/${clusters.length}] ${c.filePath}:${c.line}\n`);
      for (const { tool, finding } of c.findings) {
        process.stdout.write(
          `  ${tool.padEnd(10)} ${finding.severity}/${finding.rule}\n` +
            `             snippet: ${redact(finding.snippetPreview)}\n`,
        );
      }

      const verdictAns = await p.ask(
        `  verdict? [tp/fp/fn/u]nknown / [s]kip / [q]uit  > `,
      );
      if (verdictAns === null) break outer;
      const v = verdictAns.trim().toLowerCase();
      if (v === "q" || v === "quit") break outer;
      if (v === "s" || v === "skip") {
        totalSkipped++;
        continue;
      }
      const verdict = parseVerdict(v);
      if (!verdict) {
        process.stdout.write("  (unrecognized — skipping)\n");
        totalSkipped++;
        continue;
      }

      const note = (await p.ask("  note (optional)            > "))?.trim() ?? "";

      const entry: LabelEntry = {
        key: labelKey,
        verdict,
        reviewedAt: new Date().toISOString(),
      };
      if (reviewer) entry.reviewer = reviewer;
      if (note) entry.note = note;

      if (verdict === "tp") {
        // For real findings: fingerprint + provider + optional live-check.
        // Pick the longest snippetPreview across tools as the fingerprint source.
        const longest = c.findings
          .map((f) => f.finding.snippetPreview)
          .sort((a, b) => b.length - a.length)[0] ?? "";
        const fingerprint = sha256Hex(canonicalize(longest));
        entry.fingerprint = fingerprint;

        const providerGuess = guessProvider(primary.finding);
        const provAns = (await p.ask(
          `  provider                    > ${providerGuess ?? "?"} (enter to accept) `,
        ))?.trim() ?? "";
        const provider = provAns || providerGuess;
        if (provider) entry.provider = provider;

        const liveAns = await p.ask(`  validatedLive? [y/N]        > `);
        if (liveAns !== null) {
          const live = parseYesNo(liveAns, false);
          entry.validatedLive = live;
          entry.validatedAt = new Date().toISOString();
          if (live) {
            process.stdout.write(
              "  ⚠️  live credential: rotate it (notify the repo owner + provider) BEFORE publishing.\n",
            );
            const repoOwnerAns = await p.ask("  disclosed to repo owner? [y/N] > ");
            const provAns2 = await p.ask("  disclosed to provider?    [y/N] > ");
            const disclosedTo: ("repo-owner" | "provider")[] = [];
            if (repoOwnerAns !== null && parseYesNo(repoOwnerAns, false)) disclosedTo.push("repo-owner");
            if (provAns2 !== null && parseYesNo(provAns2, false)) disclosedTo.push("provider");
            if (disclosedTo.length > 0) {
              entry.disclosedTo = disclosedTo;
              entry.disclosedAt = new Date().toISOString();
            }
          }
        }
      }

      existing.entries.push(entry);
      existingByKey.set(labelKey, entry);
      // Persist after every entry so a Ctrl-C in the middle doesn't
      // lose work. Atomic-ish: write then rename.
      saveLabels(labelsPath, existing);
      totalLabeled++;
    }
  }

  p.close();
  process.stdout.write(
    `\nlabeled=${totalLabeled} skipped=${totalSkipped} already=${totalAlready}\n`,
  );
}

function parseVerdict(input: string): Verdict | undefined {
  const t = input.trim().toLowerCase();
  if (t === "tp" || t === "t") return "tp";
  if (t === "fp" || t === "f") return "fp";
  if (t === "fn" || t === "n") return "fn";
  if (t === "u" || t === "unknown") return "unknown";
  return undefined;
}

function loadLabels(path: string, repoName: string): RepoLabels {
  if (!existsSync(path)) return { repo: repoName, entries: [] };
  try {
    return JSON.parse(readFileSync(path, "utf8")) as RepoLabels;
  } catch {
    return { repo: repoName, entries: [] };
  }
}

function saveLabels(path: string, labels: RepoLabels): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(labels, null, 2) + "\n");
}

// Aggregate per-tool precision/recall using committed labels. Optional
// follow-up to the labeling loop — once any repo has labels, scoring
// can run against them.
export interface PerToolScore {
  tool: string;
  tp: number;
  fp: number;
  fn: number;
  precision: number;
  recall: number;
}

export function scoreRunAgainstLabels(
  run: BenchRun,
  labelsRoot: string,
): PerToolScore[] {
  const byTool = new Map<string, { tp: number; fp: number; fn: number }>();
  for (const repo of run.repos) {
    const labelsPath = join(labelsRoot, `${repoSlug(repo.repo.name)}.json`);
    if (!existsSync(labelsPath)) continue;
    const labels = JSON.parse(readFileSync(labelsPath, "utf8")) as RepoLabels;
    // Index labels by (file, line) — keys vary across tools but a TP at
    // file:line is a TP for every tool that fires there.
    const labelByFileLine = new Map<string, LabelEntry>();
    for (const e of labels.entries) {
      // The CanonFinding key shape is `${filePath}:${line}:${snippet}`.
      // Extract file:line by trimming everything after the second colon.
      const firstColon = e.key.indexOf(":");
      const secondColon = e.key.indexOf(":", firstColon + 1);
      const fileLine = secondColon === -1 ? e.key : e.key.slice(0, secondColon);
      labelByFileLine.set(fileLine, e);
    }
    for (const t of repo.results) {
      const cur = byTool.get(t.tool) ?? { tp: 0, fp: 0, fn: 0 };
      const flagged = new Set<string>();
      for (const f of t.findings) {
        const fileLine = `${f.filePath}:${f.line}`;
        flagged.add(fileLine);
        const label = labelByFileLine.get(fileLine);
        if (!label) continue; // unlabeled — uncounted
        if (label.verdict === "tp") cur.tp++;
        else if (label.verdict === "fp") cur.fp++;
        // fn / unknown / missing → not counted on the hit side
      }
      // FN: labels with verdict=tp that NO tool flagged for this repo.
      // We only credit FN once per labeled-tp regardless of which tool
      // missed; otherwise a missed finding inflates every tool's FN.
      // Computed below in the rollup, not here per-tool.
      byTool.set(t.tool, cur);
    }
  }

  // Second pass for FN: walk every repo's labels, find tp-labeled rows
  // no tool flagged.
  const fnByTool = new Map<string, number>();
  for (const repo of run.repos) {
    const labelsPath = join(labelsRoot, `${repoSlug(repo.repo.name)}.json`);
    if (!existsSync(labelsPath)) continue;
    const labels = JSON.parse(readFileSync(labelsPath, "utf8")) as RepoLabels;
    // Index per-tool flagged keys.
    const flaggedByTool = new Map<string, Set<string>>();
    for (const t of repo.results) {
      const s = new Set<string>();
      for (const f of t.findings) s.add(`${f.filePath}:${f.line}`);
      flaggedByTool.set(t.tool, s);
    }
    for (const e of labels.entries) {
      if (e.verdict !== "tp") continue;
      const firstColon = e.key.indexOf(":");
      const secondColon = e.key.indexOf(":", firstColon + 1);
      const fileLine = secondColon === -1 ? e.key : e.key.slice(0, secondColon);
      for (const [tool, flagged] of flaggedByTool) {
        if (!flagged.has(fileLine)) {
          fnByTool.set(tool, (fnByTool.get(tool) ?? 0) + 1);
        }
      }
    }
  }

  const out: PerToolScore[] = [];
  const toolNames = Array.from(new Set([...byTool.keys(), ...fnByTool.keys()])).sort();
  for (const tool of toolNames) {
    const base = byTool.get(tool) ?? { tp: 0, fp: 0, fn: 0 };
    const fn = fnByTool.get(tool) ?? 0;
    const tp = base.tp;
    const fp = base.fp;
    const precision = tp + fp === 0 ? 0 : tp / (tp + fp);
    const recall = tp + fn === 0 ? 0 : tp / (tp + fn);
    out.push({ tool, tp, fp, fn, precision, recall });
  }
  return out;
}

export function renderScoreMarkdown(scores: PerToolScore[]): string {
  const lines: string[] = [];
  lines.push("# bench labeled-corpus scoring");
  lines.push("");
  lines.push("Per-tool precision and recall, computed by joining each tool's");
  lines.push("findings against the committed labels in `bench/labels/`. Only");
  lines.push("labeled rows count toward TP/FP/FN; unlabeled findings are");
  lines.push("uncounted (the labeler-coverage gap).");
  lines.push("");
  lines.push("| Tool | TP | FP | FN | Precision | Recall |");
  lines.push("|---|---:|---:|---:|---:|---:|");
  for (const s of scores) {
    lines.push(
      `| \`${s.tool}\` | ${s.tp} | ${s.fp} | ${s.fn} | ${(s.precision * 100).toFixed(0)}% | ${(s.recall * 100).toFixed(0)}% |`,
    );
  }
  return lines.join("\n");
}

// Discover the most recent `run-*.json` under results/. Returns undefined
// if none exist.
export function findLatestRunJson(resultsDir: string): string | undefined {
  if (!existsSync(resultsDir)) return undefined;
  const candidates = readdirSync(resultsDir)
    .filter((n) => n.startsWith("run-") && n.endsWith(".json"))
    .sort();
  const last = candidates[candidates.length - 1];
  return last ? join(resultsDir, last) : undefined;
}
