import { spawn } from "node:child_process";
import type { CanonFinding, ToolResult } from "../types.js";

interface TruffleHit {
  SourceMetadata?: {
    Data?: {
      Filesystem?: {
        file?: string;
        line?: number;
      };
    };
  };
  DetectorName?: string;
  DecoderName?: string;
  Verified?: boolean;
  Raw?: string;
  Redacted?: string;
}

// trufflehog emits NDJSON. Some lines are log lines ({"level":"info-0",...}),
// some are findings (presence of `DetectorName`). We filter for findings.
// --no-verification skips the live-API check so we get unverified shape
// matches too (apples-to-apples with getdebug + gitleaks). For the
// "verified-only" comparison we'd flip this flag.
export async function runTrufflehog(repoPath: string): Promise<ToolResult> {
  const start = Date.now();
  const { stdout, stderr, code } = await execCapture("trufflehog", [
    "filesystem",
    "--no-update",
    "--no-verification",
    "--json",
    "--results=verified,unverified,unknown",
    repoPath,
  ]);
  const durationMs = Date.now() - start;

  const findings: CanonFinding[] = [];
  for (const line of stdout.split("\n")) {
    if (!line.trim() || !line.startsWith("{")) continue;
    let hit: TruffleHit;
    try {
      hit = JSON.parse(line) as TruffleHit;
    } catch {
      continue;
    }
    // Filter out log lines (no DetectorName = not a finding).
    if (!hit.DetectorName) continue;
    const fsRef = hit.SourceMetadata?.Data?.Filesystem;
    const filePath = relStrip(fsRef?.file ?? "", repoPath);
    const lineNum = fsRef?.line ?? 0;
    // Prefer Raw — Redacted is only populated for detectors with a
    // verifier that defines a redaction strategy, so it's empty for
    // most unverified hits. Without this, the snippet half of the
    // overlap key was always empty for trufflehog → 0% agreement
    // with the other tools even on the same line.
    const snippetPreview = (hit.Raw ?? hit.Redacted ?? "").slice(0, 80);
    findings.push({
      filePath,
      line: lineNum,
      severity: hit.Verified ? "verified" : "unverified",
      rule: hit.DetectorName,
      snippetPreview,
      key: `${filePath}:${lineNum}:${snippetPreview}`,
    });
  }

  return {
    tool: "trufflehog",
    toolVersion: await detectVersion("trufflehog", "--version"),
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
    // trufflehog --version prints to stderr (annoying); merge.
    const { stdout, stderr } = await execCapture(binary, [flag]);
    return (stdout || stderr).trim().split("\n")[0] ?? "unknown";
  } catch {
    return "unknown";
  }
}

function relStrip(path: string, repoPath: string): string {
  if (path.startsWith(repoPath)) return path.slice(repoPath.length + 1);
  return path;
}
