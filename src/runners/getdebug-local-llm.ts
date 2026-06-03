// CodeSecBench runner — getdebug with --local-llm.
//
// Sibling of runners/getdebug.ts that invokes `analyze --local-llm` so
// the bench can score the AI-app LLM-driven detection path against the
// fixture corpus. Requires Ollama running with the default model
// (qwen2.5-coder:7b) — gated by the caller via env (e.g. an opt-in
// `pnpm scan-local-llm` script).
//
// Shape is intentionally identical to runGetdebug so swapping it in is
// a one-line change in fixtures.ts / index.ts. Reports its tool name
// as "getdebug" (same canonical bucket) — the difference is captured
// in toolVersion ("local-llm@<model>") so the report knows which
// detection path produced the results.
//
// Why this isn't wired into the default 3-tool dispatch:
//   - The default bench run must not require Ollama. Most CI / first-
//     run environments don't have it.
//   - Adding a 4th tool surface across types.ts, fixtures.ts,
//     aggregate.ts, and the web page would churn ~10 files for an
//     enrichment that only fires when Ollama is present. Cleaner to
//     swap getdebug ↔ getdebug-local-llm at the call site when the
//     operator wants the LLM measurements.
//
// To use:
//   GETDEBUG_LOCAL_LLM_MODEL=qwen2.5-coder:7b \
//     pnpm tsx -e 'import { runGetdebugLocalLlm } from "./src/runners/getdebug-local-llm.js"; …'
// Or swap `runGetdebug → runGetdebugLocalLlm` in the fixture dispatch
// for one scoring run.

import { spawn } from "node:child_process";
import type { CanonFinding, ToolResult } from "../types.js";

interface GetdebugFinding {
  filePath: string;
  lineStart: number;
  severity: string;
  pattern?: string;
  detection?: string;
  snippet?: string;
  category?: string;
}

export async function runGetdebugLocalLlm(
  binary: string,
  repoPath: string,
): Promise<ToolResult> {
  const model = process.env.GETDEBUG_LOCAL_LLM_MODEL ?? "qwen2.5-coder:7b";
  const start = Date.now();
  const { stdout, stderr, code } = await execCapture(binary, [
    "analyze",
    repoPath,
    "--quiet",
    "--json",
    "--local-llm",
    "--local-llm-model",
    model,
  ]);
  const durationMs = Date.now() - start;

  const findings: CanonFinding[] = [];
  for (const line of stdout.split("\n")) {
    if (!line.trim() || !line.startsWith("{")) continue;
    try {
      const f = JSON.parse(line) as GetdebugFinding;
      const filePath = relStrip(f.filePath, repoPath);
      const snippetPreview = (f.snippet ?? "").slice(0, 80);
      findings.push({
        filePath,
        line: f.lineStart,
        severity: f.severity,
        rule: f.category ?? f.pattern ?? f.detection ?? "llm",
        snippetPreview,
        key: `${filePath}:${f.lineStart}:${snippetPreview}`,
      });
    } catch {
      // Skip malformed lines — the harness shouldn't see them, but a
      // model can occasionally emit non-JSON on stdout when an Ollama
      // error surfaces mid-stream.
    }
  }

  return {
    tool: "getdebug",
    toolVersion: `local-llm@${model}`,
    durationMs,
    exitCode: code,
    findingsCount: findings.length,
    findings,
    stderrPreview: code === 0 ? "" : stderr.slice(0, 500),
  };
}

async function execCapture(
  cmd: string,
  args: string[],
): Promise<{ stdout: string; stderr: string; code: number }> {
  return new Promise((resolve) => {
    const proc = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (b) => {
      stdout += b.toString();
    });
    proc.stderr.on("data", (b) => {
      stderr += b.toString();
    });
    proc.on("close", (code) => {
      resolve({ stdout, stderr, code: code ?? -1 });
    });
    proc.on("error", () => {
      resolve({ stdout, stderr, code: -1 });
    });
  });
}

function relStrip(path: string, repoPath: string): string {
  if (path.startsWith(repoPath)) return path.slice(repoPath.length + 1);
  return path;
}
