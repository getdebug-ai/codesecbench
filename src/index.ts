#!/usr/bin/env node
// CodeSecBench — comparison harness for AI-app code-security scanners.
// Code-side / scanner-side scope. Distinct from aisecbench.com, which
// is editorial coverage of model-side evaluation (jailbreak, safety
// benchmarks). See bench/METHODOLOGY.md for the full scope statement.
//
//   pnpm scan [--limit N] [--workdir /path] [--keep-clones]
//     Clones each repo in src/repos.ts, runs every tool against it,
//     writes results/run-<ts>.json + results/run-<ts>.md, then deletes
//     clones unless --keep-clones is passed.
//
//   pnpm report [--in results/run-<ts>.json]
//     Re-renders the markdown report from a saved JSON. Useful for
//     iterating on the report shape without re-running scans.
//
// Tools must be on PATH: gitleaks, trufflehog, and a getdebug binary.
// The getdebug path can be overridden via $GETDEBUG_BIN; default is to
// look for `getdebug` on PATH, falling back to the in-tree dev build at
// /tmp/getdebug-bench (the one the build scripts produce).

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { renderMarkdown } from "./report.js";
import { REPOS } from "./repos.js";
import { cloneRepo } from "./clone.js";
import { runGetdebug } from "./runners/getdebug.js";
import { runGitleaks } from "./runners/gitleaks.js";
import { runTrufflehog } from "./runners/trufflehog.js";
import { renderFixturesMarkdown, runAllFixtures } from "./fixtures.js";
import {
  exitCodeForRebuild,
  rebuildAll,
  renderRebuildMarkdown,
} from "./rebuild.js";
import {
  findLatestRunJson,
  renderScoreMarkdown,
  runLabeler,
  scoreRunAgainstLabels,
} from "./label.js";
import type { BenchRun, RepoResult } from "./types.js";

interface Args {
  command: "scan" | "report" | "fixtures" | "rebuild" | "label" | "score";
  limit?: number;
  workdir?: string;
  keepClones: boolean;
  inFile?: string;
  byteDiff: boolean;
  filterRepo?: string;
  reviewer?: string;
}

function parseArgs(argv: string[]): Args {
  const [command, ...rest] = argv;
  if (
    command !== "scan" &&
    command !== "report" &&
    command !== "fixtures" &&
    command !== "rebuild" &&
    command !== "label" &&
    command !== "score"
  ) {
    throw new Error(
      `unknown command: ${command ?? "(none)"} — use 'scan', 'fixtures', 'rebuild', 'label', 'score', or 'report'`,
    );
  }
  const args: Args = { command, keepClones: false, byteDiff: false };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === "--limit") args.limit = Number(rest[++i]);
    else if (a === "--workdir") args.workdir = rest[++i];
    else if (a === "--keep-clones") args.keepClones = true;
    else if (a === "--in") args.inFile = rest[++i];
    else if (a === "--byte-diff") args.byteDiff = true;
    else if (a === "--repo") args.filterRepo = rest[++i];
    else if (a === "--reviewer") args.reviewer = rest[++i];
    else throw new Error(`unknown flag: ${a}`);
  }
  return args;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.command === "scan") await cmdScan(args);
  else if (args.command === "fixtures") await cmdFixtures(args);
  else if (args.command === "rebuild") await cmdRebuild(args);
  else if (args.command === "label") await cmdLabel(args);
  else if (args.command === "score") await cmdScore(args);
  else await cmdReport(args);
}

async function cmdLabel(args: Args): Promise<void> {
  const resultsDir = join(import.meta.dirname ?? "", "..", "results");
  const inFile = args.inFile ?? findLatestRunJson(resultsDir);
  if (!inFile) {
    process.stderr.write(
      "no scan results to label. Run `pnpm scan` first, or pass --in <path>.\n",
    );
    process.exit(1);
  }
  const labelsRoot = join(import.meta.dirname ?? "", "..", "labels");
  process.stderr.write(`bench label: in=${inFile}, labels=${labelsRoot}\n`);
  const opts: {
    inFile: string;
    filterRepo?: string;
    reviewer?: string;
    labelsRoot: string;
  } = { inFile, labelsRoot };
  if (args.filterRepo) opts.filterRepo = args.filterRepo;
  if (args.reviewer) opts.reviewer = args.reviewer;
  await runLabeler(opts);
}

async function cmdScore(args: Args): Promise<void> {
  const resultsDir = join(import.meta.dirname ?? "", "..", "results");
  const inFile = args.inFile ?? findLatestRunJson(resultsDir);
  if (!inFile) {
    process.stderr.write("no scan results to score. Run `pnpm scan` first.\n");
    process.exit(1);
  }
  const labelsRoot = join(import.meta.dirname ?? "", "..", "labels");
  const run = JSON.parse(readFileSync(inFile, "utf8")) as BenchRun;
  const scores = scoreRunAgainstLabels(run, labelsRoot);

  const outDir = resultsDir;
  mkdirSync(outDir, { recursive: true });
  const ts = new Date().toISOString().replace(/[:.]/g, "-");
  const mdPath = join(outDir, `score-${ts}.md`);
  const md = renderScoreMarkdown(scores);
  writeFileSync(mdPath, md);
  writeFileSync(join(outDir, "score-latest.md"), md);
  process.stdout.write(md + "\n");
  process.stderr.write(`\nwrote ${mdPath}\n`);
}

async function cmdRebuild(args: Args): Promise<void> {
  const fixturesRoot = join(import.meta.dirname ?? "", "..", "fixtures");
  process.stderr.write(
    `bench rebuild: root=${fixturesRoot}, byte-diff=${args.byteDiff}\n`,
  );

  const results = await rebuildAll(fixturesRoot, { doByteDiff: args.byteDiff });

  const outDir = join(import.meta.dirname ?? "", "..", "results");
  mkdirSync(outDir, { recursive: true });
  const ts = new Date().toISOString().replace(/[:.]/g, "-");
  const jsonPath = join(outDir, `rebuild-${ts}.json`);
  const mdPath = join(outDir, `rebuild-${ts}.md`);
  writeFileSync(jsonPath, JSON.stringify(results, null, 2));
  writeFileSync(mdPath, renderRebuildMarkdown(results));
  writeFileSync(join(outDir, "rebuild-latest.json"), JSON.stringify(results, null, 2));
  writeFileSync(join(outDir, "rebuild-latest.md"), renderRebuildMarkdown(results));
  process.stderr.write(`\nwrote ${jsonPath}\n     ${mdPath}\n`);

  const code = exitCodeForRebuild(results);
  if (code !== 0) {
    process.stderr.write("\nFAIL — verdict-drift or build error. See report.\n");
    process.exit(code);
  }
}

async function cmdFixtures(_args: Args): Promise<void> {
  const getdebugBin = process.env["GETDEBUG_BIN"] ?? findGetdebug();
  const fixturesRoot = join(import.meta.dirname ?? "", "..", "fixtures");
  process.stderr.write(`bench fixtures: root=${fixturesRoot}\n`);

  const report = await runAllFixtures(fixturesRoot, getdebugBin);

  const outDir = join(import.meta.dirname ?? "", "..", "results");
  mkdirSync(outDir, { recursive: true });
  const ts = report.startedAt.replace(/[:.]/g, "-");
  const jsonPath = join(outDir, `fixtures-${ts}.json`);
  const mdPath = join(outDir, `fixtures-${ts}.md`);
  writeFileSync(jsonPath, JSON.stringify(report, null, 2));
  writeFileSync(mdPath, renderFixturesMarkdown(report));
  writeFileSync(join(outDir, "fixtures-latest.json"), JSON.stringify(report, null, 2));
  writeFileSync(join(outDir, "fixtures-latest.md"), renderFixturesMarkdown(report));

  process.stderr.write(`\nwrote ${jsonPath}\n     ${mdPath}\n`);
}

async function cmdScan(args: Args): Promise<void> {
  const getdebugBin = process.env["GETDEBUG_BIN"] ?? findGetdebug();
  const workdir = args.workdir ?? mkdtempSync(join(tmpdir(), "getdebug-bench-"));
  mkdirSync(workdir, { recursive: true });
  const repos = args.limit ? REPOS.slice(0, args.limit) : REPOS;

  const startedAt = new Date().toISOString();
  const run: BenchRun = {
    startedAt,
    finishedAt: "",
    tools: [],
    repos: [],
  };

  process.stderr.write(`bench: ${repos.length} repos, workdir=${workdir}\n`);

  for (let i = 0; i < repos.length; i++) {
    const spec = repos[i];
    if (!spec) continue;
    process.stderr.write(`[${i + 1}/${repos.length}] ${spec.name} … `);

    const repoResult: RepoResult = {
      repo: spec,
      sha: "",
      fileCount: 0,
      results: [],
    };

    let path: string;
    try {
      const cloned = await cloneRepo(spec, workdir);
      path = cloned.path;
      repoResult.sha = cloned.sha;
      repoResult.fileCount = cloned.fileCount;
    } catch (err) {
      repoResult.cloneError = err instanceof Error ? err.message : String(err);
      run.repos.push(repoResult);
      process.stderr.write(`CLONE FAIL\n`);
      continue;
    }

    // Run all three tools sequentially so a misbehaving one (e.g.
    // trufflehog can pin a core) doesn't skew the others' timings.
    const [gd, gl, th] = await Promise.allSettled([
      runGetdebug(getdebugBin, path),
      runGitleaks(path),
      runTrufflehog(path),
    ]);

    for (const r of [gd, gl, th]) {
      if (r.status === "fulfilled") repoResult.results.push(r.value);
    }
    run.repos.push(repoResult);

    const fc = (n: string): string =>
      String(repoResult.results.find((x) => x.tool === n)?.findingsCount ?? "-");
    process.stderr.write(`gd=${fc("getdebug")} gl=${fc("gitleaks")} th=${fc("trufflehog")}\n`);
  }

  // Stamp tool versions from the first successful result of each tool.
  const seenVersions = new Map<string, string>();
  for (const r of run.repos) {
    for (const t of r.results) {
      if (!seenVersions.has(t.tool)) seenVersions.set(t.tool, t.toolVersion);
    }
  }
  for (const [name, version] of seenVersions) {
    run.tools.push({ name: name as BenchRun["tools"][number]["name"], version });
  }
  run.finishedAt = new Date().toISOString();

  const outDir = join(import.meta.dirname ?? "", "..", "results");
  mkdirSync(outDir, { recursive: true });
  const ts = startedAt.replace(/[:.]/g, "-");
  const jsonPath = join(outDir, `run-${ts}.json`);
  const mdPath = join(outDir, `run-${ts}.md`);
  writeFileSync(jsonPath, JSON.stringify(run, null, 2));
  writeFileSync(mdPath, renderMarkdown(run));
  writeFileSync(join(outDir, "latest.json"), JSON.stringify(run, null, 2));
  writeFileSync(join(outDir, "latest.md"), renderMarkdown(run));

  process.stderr.write(`\nwrote ${jsonPath}\n     ${mdPath}\n`);

  if (!args.keepClones) {
    try {
      rmSync(workdir, { recursive: true, force: true });
    } catch (err) {
      process.stderr.write(`cleanup warning: ${err instanceof Error ? err.message : err}\n`);
    }
  } else {
    process.stderr.write(`clones kept at: ${workdir}\n`);
  }
}

async function cmdReport(args: Args): Promise<void> {
  const inFile =
    args.inFile ?? join(import.meta.dirname ?? "", "..", "results", "latest.json");
  const run = JSON.parse(readFileSync(inFile, "utf8")) as BenchRun;
  process.stdout.write(renderMarkdown(run));
}

function findGetdebug(): string {
  // Prefer the fast prebuilt binary from earlier scans; fall back to PATH.
  for (const candidate of ["/tmp/getdebug-bench", "getdebug"]) {
    return candidate;
  }
  return "getdebug";
}

main().catch((err) => {
  process.stderr.write(`bench failed: ${err instanceof Error ? err.stack ?? err.message : err}\n`);
  process.exit(1);
});
