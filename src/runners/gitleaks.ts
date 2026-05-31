import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { CanonFinding, ToolResult } from "../types.js";

interface GitleaksFinding {
  RuleID: string;
  File: string;
  StartLine: number;
  Match: string;
  Secret?: string;
}

// gitleaks 8.x emits its report to a file (the --report-path=- trick only
// half-works depending on flags). We write to a tmpfile and read it back.
export async function runGitleaks(repoPath: string): Promise<ToolResult> {
  const reportFile = join(mkdtempSync(join(tmpdir(), "bench-gl-")), "gl.json");
  const start = Date.now();
  // `--no-git` disables git-history walk so we measure a filesystem scan
  // (apples-to-apples with getdebug + trufflehog filesystem mode).
  // gitleaks exit codes: 0 = no leaks, 1 = leaks found, other = error.
  const { stderr, code } = await execCapture("gitleaks", [
    "detect",
    "--source",
    repoPath,
    "--report-format",
    "json",
    "--report-path",
    reportFile,
    "--no-banner",
    "--no-git",
    "--exit-code",
    "0", // don't fail the runner just because findings exist
  ]);
  const durationMs = Date.now() - start;

  let raw: GitleaksFinding[] = [];
  try {
    raw = JSON.parse(readFileSync(reportFile, "utf8")) as GitleaksFinding[];
  } catch {
    raw = [];
  }
  try {
    unlinkSync(reportFile);
  } catch {
    // best-effort cleanup
  }

  const findings: CanonFinding[] = raw.map((f) => {
    const filePath = relStrip(f.File, repoPath);
    const snippetPreview = (f.Secret ?? f.Match ?? "").slice(0, 80);
    return {
      filePath,
      line: f.StartLine,
      severity: "unknown", // gitleaks doesn't emit severity per finding
      rule: f.RuleID,
      snippetPreview,
      key: `${filePath}:${f.StartLine}:${snippetPreview}`,
    };
  });

  return {
    tool: "gitleaks",
    toolVersion: await detectVersion("gitleaks", "version"),
    durationMs,
    exitCode: code,
    findingsCount: findings.length,
    findings,
    // gitleaks writes its noisy banner + INF logs to stderr even on
    // happy paths; only capture on hard failure (non-0, non-1 exits).
    stderrPreview: code <= 1 ? "" : stderr.slice(0, 500),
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

async function detectVersion(binary: string, sub: string): Promise<string> {
  try {
    const { stdout } = await execCapture(binary, [sub]);
    return stdout.trim().split("\n")[0] ?? "unknown";
  } catch {
    return "unknown";
  }
}

function relStrip(path: string, repoPath: string): string {
  if (path.startsWith(repoPath)) return path.slice(repoPath.length + 1);
  return path;
}
