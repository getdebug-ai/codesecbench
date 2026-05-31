import type { BenchRun, ToolResult } from "./types.js";
import { corpusOverlap, perToolSummary, repoOverlap } from "./aggregate.js";

export function renderMarkdown(run: BenchRun): string {
  const lines: string[] = [];
  lines.push("# getdebug bench — comparison report");
  lines.push("");
  lines.push(`- **Started:** ${run.startedAt}`);
  lines.push(`- **Finished:** ${run.finishedAt}`);
  lines.push(`- **Repos:** ${run.repos.length}`);
  lines.push(
    `- **Tools:** ${run.tools.map((t) => `${t.name} ${t.version}`).join(", ")}`,
  );
  lines.push("");

  lines.push("## Per-tool summary");
  lines.push("");
  lines.push("| Tool | Repos ran | Failed | Total findings | Mean ms | Median ms |");
  lines.push("|---|---:|---:|---:|---:|---:|");
  for (const s of perToolSummary(run)) {
    lines.push(
      `| \`${s.tool}\` | ${s.reposRan} | ${s.reposFailed} | ${s.totalFindings} | ${s.meanDurationMs} | ${s.medianDurationMs} |`,
    );
  }
  lines.push("");

  lines.push("## Corpus-wide overlap");
  lines.push("");
  lines.push(
    "Two findings are considered the same when they share `<file>:<line>:<snippet>`. " +
      "Imperfect — different tools redact slightly differently — but a useful first cut.",
  );
  lines.push("");
  const overlap = corpusOverlap(run);
  lines.push(`- **All three tools agree on:** ${overlap.allTools} findings`);
  for (const [pair, n] of Object.entries(overlap.pairs)) {
    lines.push(`- **${pair}:** ${n} findings`);
  }
  lines.push("- **Unique to a single tool:**");
  for (const [t, n] of Object.entries(overlap.uniquePerTool)) {
    lines.push(`  - \`${t}\`: ${n}`);
  }
  lines.push("");

  lines.push("## Per-repo");
  lines.push("");
  lines.push(
    "| Repo | Files | getdebug | gitleaks | trufflehog | 3-way overlap | Times (gd / gl / th) ms |",
  );
  lines.push("|---|---:|---:|---:|---:|---:|---|");
  for (const r of run.repos) {
    if (r.cloneError) {
      lines.push(`| ${r.repo.name} | — | clone failed: \`${r.cloneError.slice(0, 60)}\` | | | | |`);
      continue;
    }
    const ms = (tool: ToolResult["tool"]) =>
      r.results.find((x) => x.tool === tool)?.durationMs ?? "—";
    const ct = (tool: ToolResult["tool"]) =>
      r.results.find((x) => x.tool === tool)?.findingsCount ?? "—";
    const o = repoOverlap(r);
    lines.push(
      `| ${r.repo.name} | ${r.fileCount} | ${ct("getdebug")} | ${ct("gitleaks")} | ${ct("trufflehog")} | ${o.allTools} | ${ms("getdebug")} / ${ms("gitleaks")} / ${ms("trufflehog")} |`,
    );
  }
  lines.push("");

  lines.push("## Notes");
  lines.push("");
  lines.push(
    "- `trufflehog` runs with `--no-verification --results=verified,unverified,unknown`. " +
      "Apples-to-apples with the other two; defaults would only emit live-API-verified hits.",
  );
  lines.push(
    "- `gitleaks` runs with `--no-git --no-banner --exit-code 0`. Filesystem mode, " +
      "no history walk.",
  );
  lines.push(
    "- `getdebug` runs with `--quiet --json`. Default detector set — no `--local-llm`.",
  );
  lines.push("");
  return lines.join("\n");
}
