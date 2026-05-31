// Shared types for the comparison harness. Each tool runner produces a
// CanonFinding (canonical, cross-tool shape) so aggregation can treat them
// uniformly; the original tool output is captured separately when we need
// to drill in.

export interface RepoSpec {
  // GitHub `owner/repo` (or `gitlab/owner/repo` if we extend later).
  name: string;
  cloneUrl: string;
  // Optional label so the report can group by class.
  category?: "leaky-repo-baseline" | "ai-starter" | "popular-reference" | "other";
}

export interface CanonFinding {
  filePath: string;
  line: number;
  // Tool-specific severity if provided; otherwise "unknown".
  severity: string;
  // Tool-specific category/rule label.
  rule: string;
  // The matched string (truncated to ~80 chars) when the tool exposes it,
  // otherwise empty. We never store more than a preview.
  snippetPreview: string;
  // Stable cross-tool key: `${filePath}:${line}:${snippetPreview}` — used
  // for overlap analysis. Two findings with the same key are considered
  // "the same finding" across tools, even when the labels disagree.
  // (Imperfect; the report calls out this caveat.)
  key: string;
}

export interface ToolResult {
  tool: "getdebug" | "gitleaks" | "trufflehog";
  toolVersion: string;
  durationMs: number;
  exitCode: number;
  findingsCount: number;
  findings: CanonFinding[];
  // First N chars of stderr on non-zero exit — captured for debugging.
  stderrPreview: string;
}

export interface RepoResult {
  repo: RepoSpec;
  sha: string; // cloned commit hash; empty string if clone failed.
  fileCount: number;
  results: ToolResult[];
  // Non-empty when something went wrong before any tool could run.
  cloneError?: string;
}

export interface BenchRun {
  startedAt: string;
  finishedAt: string;
  tools: Array<{ name: ToolResult["tool"]; version: string }>;
  repos: RepoResult[];
}

export interface Overlap {
  allTools: number; // findings shared by all tools that ran the repo
  pairs: Record<string, number>; // "getdebug+gitleaks" etc.
  uniquePerTool: Record<ToolResult["tool"], number>;
}

export interface ToolSummary {
  tool: ToolResult["tool"];
  reposRan: number;
  reposFailed: number;
  totalFindings: number;
  meanDurationMs: number;
  medianDurationMs: number;
}
