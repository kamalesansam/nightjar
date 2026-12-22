import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import type { Config } from "./config.ts";
import { resolveTool, toolEnv } from "./tools.ts";

function git(path: string, ...args: string[]): string {
  return execFileSync(resolveTool("git"), args, {
    cwd: path,
    encoding: "utf8",
    env: toolEnv(),
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

export function headCommit(target: Config["target"]): string {
  return git(target.path, "rev-parse", "HEAD");
}

/**
 * The commit the runs will be filed under. Nightjar does not check out or pull: that would edit the
 * target's files, so a target that is not ready is an error for its owner to fix.
 */
export function syncTarget(target: Config["target"]): string {
  // A working folder that is not there would read as git being missing.
  if (!existsSync(target.path)) throw new Error(`target ${target.path} does not exist`);
  const branch = git(target.path, "branch", "--show-current");
  if (branch !== target.branch) {
    throw new Error(`target ${target.path} is on "${branch}", not "${target.branch}"`);
  }
  // Tool state in top-level dot folders is not part of what the tests run.
  const changed = git(target.path, "status", "--porcelain", "--untracked-files=no", "--", ".", ":(exclude).*");
  if (changed) throw new Error(`target ${target.path} has uncommitted changes:\n${changed}`);
  return headCommit(target);
}
