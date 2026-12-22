/** Proposing a verified fix: commit, push, pull request, SonarQube. Every function is safe to repeat. */
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { countLines, type Counts } from "./casefile.ts";
import type { Config } from "./config.ts";
import type { Evidence } from "./evidence.ts";
import type { Log } from "./logger.ts";
import { resolveTool, toolEnv } from "./tools.ts";
import type { Tally } from "./triage.ts";
import { git, remoteHead, succeeds, type Worktree } from "./worktree.ts";

export interface PullRequest {
  number: number;
  url: string;
}

export type SonarOutcome = "passed" | "failed" | "timed-out" | "absent";

export interface SonarResult {
  outcome: SonarOutcome;
  link?: string;
  summary?: string;
}

export function gh(args: string[]): string {
  return execFileSync(resolveTool("gh"), args, {
    encoding: "utf8",
    env: toolEnv(),
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 120_000,
  }).trim();
}

export interface Retry {
  /** The pause before each further try. */
  pausesSeconds: number[];
  log: Log;
}

/** Runs a step that talks to GitHub again after a failure: the network drops now and then. */
export async function persist<T>(step: () => T, { pausesSeconds, log }: Retry): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return step();
    } catch (error) {
      const pause = pausesSeconds[attempt];
      if (pause === undefined) throw error;
      const why = (error as Error).message.trim();
      log("github", `retrying in ${pause}s, try ${attempt + 2} of ${pausesSeconds.length + 1}: ${why}`);
      await sleep(pause * 1000);
    }
  }
}

/**
 * Commits what the worktree holds of `paths` and pushes the branch, never by force. Does nothing
 * when the branch is already on the remote at that commit.
 */
export function commitAndPush(worktree: Worktree, paths: string[], message: string): { sha: string } {
  const { path, branch, base } = worktree;
  const pathspecs = paths.map((file) => `:(literal)${file}`);
  if (paths.length > 0 && git(path, "status", "--porcelain", "--", ...pathspecs).trim() !== "") {
    git(path, "add", "--all", "--", ...pathspecs);
    if (!succeeds(path, "diff", "--cached", "--quiet")) git(path, "commit", "--quiet", "-m", message);
  }
  const sha = git(path, "rev-parse", "HEAD").trim();
  if (sha === base) throw new Error("there is nothing to commit on the branch");
  if (remoteHead(path, branch) !== sha) git(path, "push", "--quiet", "origin", `HEAD:refs/heads/${branch}`);
  return { sha };
}

export interface NewPullRequest {
  branch: string;
  title: string;
  body: string;
  /** Where the body is written for `gh` to read. */
  bodyFile: string;
}

/** The open pull request of the branch, created only when there is none. */
export function openPullRequest(config: Config, request: NewPullRequest): PullRequest {
  const { repo, branch: base } = config.target;
  const { branch, title, body, bodyFile } = request;
  const list = ["pr", "list", "-R", repo, "--head", branch, "--state", "open", "--json", "number,url"];
  const [existing] = JSON.parse(gh(list)) as PullRequest[];
  if (existing) return existing;
  writeFileSync(bodyFile, body);
  gh(["pr", "create", "-R", repo, "--head", branch, "--base", base, "--title", title, "--body-file", bodyFile]);
  const [created] = JSON.parse(gh(list)) as PullRequest[];
  if (!created) throw new Error(`no open pull request on ${branch} after creating one`);
  return created;
}

interface Check {
  name: string;
  state: string;
  bucket: string;
  link: string;
}

/** `gh pr checks` exits non-zero while checks are pending or when one failed, and still prints them. */
function checksOf(repo: string, number: number): Check[] {
  try {
    return JSON.parse(gh(["pr", "checks", String(number), "-R", repo, "--json", "name,state,bucket,link"])) as Check[];
  } catch (error) {
    const printed = (error as { stdout?: string }).stdout?.trim();
    return printed ? (JSON.parse(printed) as Check[]) : [];
  }
}

/** The pull request may show an earlier commit's checks for a moment after a push. */
function headOf(repo: string, number: number): string {
  const view = gh(["pr", "view", String(number), "-R", repo, "--json", "headRefOid"]);
  return (JSON.parse(view) as { headRefOid: string }).headRefOid;
}

/** What the check says about itself; the link alone when that cannot be read. */
function summaryOf(repo: string, sha: string): string {
  try {
    const query = '.check_runs[] | select(.name | ascii_downcase | contains("sonar")) | .output | [.title, .summary] | join("\\n")';
    return gh(["api", `repos/${repo}/commits/${sha}/check-runs`, "--jq", query]).slice(0, 4000);
  } catch {
    return "";
  }
}

/** The outcome once every SonarQube check has finished, or undefined while one has not. */
function finished(checks: Check[]): SonarResult | undefined {
  if (checks.length === 0 || checks.some((check) => check.bucket === "pending")) return undefined;
  const failed = checks.find((check) => check.bucket === "fail" || check.bucket === "cancel");
  if (failed) return { outcome: "failed", link: failed.link };
  const passed = checks.find((check) => check.bucket === "pass");
  return passed ? { outcome: "passed", link: passed.link } : { outcome: "absent", link: checks[0]!.link };
}

export async function sonarCheck(config: Config, number: number, sha: string): Promise<SonarResult> {
  const { repo } = config.target;
  const deadline = Date.now() + config.sonar.waitMinutes * 60_000;
  let seen: Check | undefined;
  for (;;) {
    try {
      if (headOf(repo, number) === sha) {
        const checks = checksOf(repo, number).filter((check) => check.name.toLowerCase().includes("sonar"));
        seen = checks[0] ?? seen;
        const result = finished(checks);
        if (result?.outcome === "failed") return { ...result, summary: summaryOf(repo, sha) };
        if (result) return result;
      }
    } catch {
      // GitHub did not answer: ask again until the wait runs out.
    }
    const left = deadline - Date.now();
    if (left <= 0) return seen ? { outcome: "timed-out", link: seen.link } : { outcome: "absent" };
    await sleep(Math.min(config.sonar.pollSeconds * 1000, left));
  }
}

export interface Proof {
  evidence: Evidence;
  diagnosis: Record<string, unknown>;
  /** What the Fixer says it changed. */
  changed: string;
  paths: string[];
  /** Such as "40 suite runs". */
  runs: string;
  knownFailures: string[];
  /** Tests broken on the base commit that failed in these runs. */
  brokenFailures?: string[];
  /** Tests that failed in a run and, with the same seed, on the base commit too. */
  alsoOnBase?: string[];
  /** Other tests that failed in a run and passed when it was repeated. */
  repeatPassed?: Counts;
  /** What the runs prove, in plain words. Absent for a fix verified by an earlier version. */
  luck?: string;
}

export function commitMessage({ evidence, diagnosis, runs }: Proof): string {
  return [
    `Fix flaky test: ${evidence.name}`,
    `Test: ${evidence.testId}`,
    `Cause: ${String(diagnosis.rootCause)}`,
    `Proof: the test passed in ${runs}`,
  ].join("\n\n");
}

/** One cell of a Markdown table: no pipe or newline may end it early. */
const cell = (value: string): string => value.replaceAll("|", "\\|").replaceAll(/\s+/g, " ");

function row(label: string, { runs, failures, rate }: Tally): string {
  return `| ${cell(label)} | ${runs} | ${failures} | ${(rate * 100).toFixed(0)}% |`;
}

export function pullRequestBody(proof: Proof): string {
  const { evidence, diagnosis, changed, paths, runs, knownFailures, luck } = proof;
  const all = { runs: evidence.passes + evidence.failures, failures: evidence.failures, rate: evidence.rate };
  const listed = (ids: string[] = []): string => ids.map((id) => `- \`${id}\``).join("\n");
  const known = listed(knownFailures);
  const broken = listed(proof.brokenFailures);
  const onBase = listed(proof.alsoOnBase);
  const repeated = countLines(proof.repeatPassed ?? {}).join("\n");
  const notes = [
    luck,
    known && `These tests, already known to be flaky on the base commit, failed in some runs:\n\n${known}`,
    broken && `These tests fail in every run on the base commit:\n\n${broken}`,
    onBase && `These tests failed in a run and also fail on the base commit with the same seed:\n\n${onBase}`,
    repeated && `These tests failed once in these runs and passed when the run was repeated:\n\n${repeated}`,
  ];
  return `A coding agent made this change. A human should review it before merging.

## The flaky test

\`${evidence.testId}\`, on commit \`${evidence.commit.slice(0, 12)}\`.

| Setting | Runs | Failures | Failure rate |
| --- | --- | --- | --- |
${[
  row("all", all),
  ...Object.entries(evidence.byTimeZone).map(([zone, tally]) => row(zone, tally)),
  ...Object.entries(evidence.byLoad).map(([load, tally]) => row(load, tally)),
].join("\n")}

## Diagnosis

**${String(diagnosis.category)}.** ${String(diagnosis.rootCause)}

## What changed

${changed}

Files: ${paths.map((path) => `\`${path}\``).join(", ")}

## Verification

${runs} of the whole suite, under the hunt's mix of settings: the test passed in every one.
${notes.filter(Boolean).map((note) => `\n${note}\n`).join("")}`;
}
