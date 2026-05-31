import { spawn } from "node:child_process";
import type { CanonFinding, ToolResult } from "../types.js";

interface GetdebugFinding {
  filePath: string;
  lineStart: number;
  severity: string;
  pattern?: string;
  detection?: string;
  snippet?: string;
}

export async function runGetdebug(
  binary: string,
  repoPath: string,
): Promise<ToolResult> {
  const start = Date.now();
  const { stdout, stderr, code } = await execCapture(binary, [
    "analyze",
    repoPath,
    "--quiet",
    "--json",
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
        rule: f.pattern ?? f.detection ?? "secret",
        snippetPreview,
        key: `${filePath}:${f.lineStart}:${snippetPreview}`,
      });
    } catch {
      // Skip malformed lines — getdebug shouldn't emit them, but better
      // than killing the whole run if one slips through.
    }
  }

  return {
    tool: "getdebug",
    toolVersion: await detectVersion(binary, "--version"),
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

async function detectVersion(binary: string, flag: string): Promise<string> {
  try {
    const { stdout } = await execCapture(binary, [flag]);
    return stdout.trim().split("\n")[0] ?? "unknown";
  } catch {
    return "unknown";
  }
}

function relStrip(path: string, repoPath: string): string {
  // getdebug emits paths relative to its workdir, but be defensive in case
  // it ever changes to absolute.
  if (path.startsWith(repoPath)) return path.slice(repoPath.length + 1);
  return path;
}
