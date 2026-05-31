import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import type { RepoSpec } from "./types.js";

export interface CloneResult {
  path: string;
  sha: string;
  fileCount: number;
}

export async function cloneRepo(spec: RepoSpec, root: string): Promise<CloneResult> {
  const safeName = spec.name.replace(/\//g, "__");
  const path = join(root, safeName);
  mkdirSync(root, { recursive: true });

  await run("git", ["clone", "--depth=1", spec.cloneUrl, path]);
  const sha = (await run("git", ["rev-parse", "HEAD"], { cwd: path })).trim();
  // Walk count — informational only; matches what getdebug reports as
  // `scanned N files`. We use plain `find` to keep the dependency surface
  // tiny.
  const fileCount = Number(
    (await run("bash", ["-lc", `find "${path}" -type f -not -path '*/.git/*' | wc -l`]))
      .trim(),
  );

  return { path, sha, fileCount };
}

async function run(cmd: string, args: string[], opts?: { cwd?: string }): Promise<string> {
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, args, { cwd: opts?.cwd, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (b) => {
      stdout += b.toString();
    });
    proc.stderr.on("data", (b) => {
      stderr += b.toString();
    });
    proc.on("close", (code) => {
      if (code === 0) resolve(stdout);
      else reject(new Error(`${cmd} ${args.join(" ")} exited ${code}: ${stderr.slice(0, 500)}`));
    });
    proc.on("error", reject);
  });
}
