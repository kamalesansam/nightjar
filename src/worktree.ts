import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runCommand } from "./command.ts";
import type { Config } from "./config.ts";
import type { Change } from "./guard.ts";
import { cleanEnv } from "./suite.ts";
import { resolveTool, toolEnv } from "./tools.ts";

export interface Worktree {
  path: string;
  branch: string;
  /** The commit the branch was cut from: the diff of a fix is against it. */
  base: string;
}

export function git(path: string, ...args: string[]): string {
  return execFileSync(resolveTool("git"), ["-C", path, ...args], {
    encoding: "utf8",
    env: toolEnv(),
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
    timeout: 120_000,
  });
}

export function succeeds(path: string, ...args: string[]): boolean {
  try {
    git(path, ...args);
    return true;
  } catch {
    return false;
  }
}

/** Whether `path` is a whole checkout of `branch`, not a leftover of a killed `worktree add`. */
function isCheckout(path: string, branch: string): boolean {
  if (!existsSync(join(path, ".git"))) return false;
  return succeeds(path, "rev-parse", "--verify", "HEAD") && git(path, "branch", "--show-current").trim() === branch;
}

export function prepareWorktree(target: Config["target"], path: string, branch: string): Worktree {
  if (!isCheckout(path, branch)) {
    // The path is Nightjar's own, under state/worktrees.
    rmSync(path, { recursive: true, force: true });
    git(target.path, "worktree", "prune");
    const exists = succeeds(target.path, "rev-parse", "--verify", `refs/heads/${branch}`);
    const from = exists ? ["--", path, branch] : ["-b", branch, "--", path, target.branch];
    git(target.path, "worktree", "add", "--force", ...from);
  }
  return { path, branch, base: git(path, "merge-base", "--", target.branch, "HEAD").trim() };
}

export interface Install {
  command: string[];
  worktree: string;
  /** Exists while an install is under way, so that a half-done one is done again. */
  marker: string;
  outputFile: string;
  timeoutMs: number;
}

export async function installDependencies(install: Install): Promise<boolean> {
  const modules = join(install.worktree, "node_modules");
  if (existsSync(install.marker)) rmSync(modules, { recursive: true, force: true });
  else if (existsSync(modules)) return false;
  writeFileSync(install.marker, "");
  const result = await runCommand({
    command: install.command,
    cwd: install.worktree,
    env: cleanEnv({}),
    outputFile: install.outputFile,
    timeoutMs: install.timeoutMs,
  });
  if (result.exitCode !== 0) {
    const why = result.timedOut ? "timed out" : (result.error ?? `exit code ${result.exitCode}`);
    throw new Error(`install "${install.command.join(" ")}" failed (${why}); see ${install.outputFile}`);
  }
  rmSync(install.marker);
  return true;
}

/** Removes the worktree and local branch of an earlier case, so that a new one starts from the target. */
export function discardWorktree(target: Config["target"], path: string, branch: string): void {
  rmSync(path, { recursive: true, force: true });
  git(target.path, "worktree", "prune");
  if (succeeds(target.path, "rev-parse", "--verify", `refs/heads/${branch}`)) {
    git(target.path, "branch", "--quiet", "-D", "--", branch);
  }
}

/** The whole change against the base as text, new files included. */
export function diffText(worktree: Worktree): string {
  const { path, base } = worktree;
  const tracked = git(path, "diff", "--no-renames", base, "--");
  const added = readChanges(worktree).filter(
    (change) => change.before === null && !succeeds(path, "ls-files", "--error-unmatch", "--", change.path),
  );
  return tracked + added.map((change) => `\nnew file ${change.path}\n${change.after ?? ""}`).join("");
}

/**
 * Puts the worktree back to `commit`, by default its base, keeping installed dependencies, so a fix
 * attempt starts clean.
 */
export function resetWorktree({ path, base }: Worktree, commit = base): void {
  git(path, "reset", "--quiet", "--hard", commit, "--");
  git(path, "clean", "--quiet", "-fd", "-e", "node_modules");
}

function contentNow(file: string): string | null {
  try {
    return lstatSync(file).isSymbolicLink() ? readlinkSync(file) : readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/** Every file that differs from the base, committed or not. */
export function readChanges({ path, base }: Worktree): Change[] {
  const list = (...args: string[]): string[] => git(path, ...args).split("\0").filter(Boolean);
  const tracked = list("diff", "--name-only", "--no-renames", "-z", base, "--");
  const untracked = list("ls-files", "--others", "--exclude-standard", "-z").filter(
    (file) => !file.split("/").includes("node_modules"),
  );
  return [...new Set([...tracked, ...untracked])].map((file) => ({
    path: file,
    before: succeeds(path, "cat-file", "-e", `${base}:${file}`) ? git(path, "show", `${base}:${file}`) : null,
    after: contentNow(join(path, file)),
  }));
}
