import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { timestamp } from "./logger.ts";
import type { Sample } from "./luck.ts";
import { fileName, isFileName, relativePaths, within } from "./paths.ts";
import type { Setting } from "./suite.ts";

/** `fix-regressed`: a verified fix whose test failed again in the soak. */
export type CaseStatus = "open" | "verified" | "needs-human" | "fix-regressed";

/** How often each test failed, by test id. */
export type Counts = Record<string, number>;

export function addCount(counts: Counts, id: string): void {
  counts[id] = (counts[id] ?? 0) + 1;
}

/** One Markdown list item for each test. */
export const countLines = (counts: Counts): string[] =>
  Object.entries(counts).map(([id, runs]) => `- \`${id}\`: ${runs} ${runs === 1 ? "run" : "runs"}`);

/** What the suite runs of a fix proved. */
export interface Verified {
  /** The suite runs of the base commit that `rate` was taken from. Absent from an earlier version. */
  base?: Sample;
  /** The assumed failure rate before the fix. */
  rate: number;
  /** Runs in a row it takes to get under `verify.maxLuck`. */
  needed: number;
  /** Suite runs that passed in a row during verification. */
  done: number;
  /** The chance that a test still failing at `rate` would have passed them all. */
  chance: number;
  /** `verify.maxRuns` allowed fewer runs than `needed`. */
  capped: boolean;
  summary: string;
  /** Other tests that failed in a run and passed when it was repeated. */
  repeatPassed?: Counts;
  /** Other tests that failed in a run and, with the same seed, on the base commit too. */
  alsoOnBase?: string[];
}

export interface Soak {
  /** Runs of the whole suite. */
  runs: number;
  failures: number;
  lastAt: string;
  /** What the verification runs and the soak runs say together. */
  summary: string;
  /**
   * Other tests that failed and are not known to be flaky. Absent from totals of an earlier version,
   * which ran the test alone: those runs prove nothing and are not counted on.
   */
  others?: Counts;
  /** The run that showed the fix did not hold. */
  failure?: { run: number; setting: Setting; seed: string; message: string; output: string };
}

export interface Case {
  id: string;
  testId: string;
  commit: string;
  status: CaseStatus;
  /** The step that is running, or that ran last. */
  step: string;
  reason?: string;
  /** The night that opened the case, when one did. */
  night?: string;
  pr?: { number: number; url: string };
  /** The fix's branch, once `prepare_worktree` has chosen it. */
  branch?: string;
  /** Times a night resumed the case after a step stopped it. */
  resumes?: number;
  /** How the SonarQube check on the pull request ended. */
  sonar?: "passed" | "failed" | "timed-out" | "absent";
  /** Known flaky tests that failed during the verification of the fix. */
  knownFlakyFailures?: string[];
  /** Of the last attempt that was verified. */
  verification?: Verified;
  soak?: Soak;
  updatedAt: string;
}

/** Readable, safe as a folder and a branch name, and distinct for tests with similar names. */
export function slugFor(testId: string): string {
  const words = testId.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-").slice(0, 60).replaceAll(/^-|-$/g, "");
  const hash = createHash("sha256").update(testId).digest("hex").slice(0, 8);
  // A test id with no letter or digit must not give a name that starts with a hyphen.
  return words ? `${words}-${hash}` : hash;
}

export const casesDir = (root: string): string => within(root, join("state", "cases"));

export const caseDir = (root: string, id: string): string => within(casesDir(root), fileName(id));

export const worktreeDir = (root: string, id: string): string =>
  within(root, join("state", "worktrees", fileName(id)));

/** The soak totals of a case on one line, or undefined when it has not been soaked. */
export function soakLine({ soak }: Case): string | undefined {
  if (!soak) return undefined;
  const last = timestamp(new Date(soak.lastAt));
  return `soak: ${soak.runs} runs, ${soak.failures} failures, last ${last}`;
}

export function readCase(root: string, id: string): Case | undefined {
  try {
    const saved = JSON.parse(readFileSync(within(caseDir(root, id), "case.json"), "utf8")) as Case;
    // The folder names the case, whatever the file says.
    return { ...saved, id };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

/** `updatedAt` says when the case itself last moved: a soak keeps it, so it stays with its night. */
export function writeCase(root: string, record: Omit<Case, "updatedAt">, updatedAt = new Date().toISOString()): Case {
  const reason = record.reason === undefined ? undefined : relativePaths(record.reason, root);
  const saved = { ...record, reason, updatedAt };
  const dir = caseDir(root, record.id);
  mkdirSync(dir, { recursive: true });
  const file = within(dir, "case.json");
  writeFileSync(`${file}.tmp`, `${JSON.stringify(saved, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
  return saved;
}

export function listCases(root: string): Case[] {
  let ids: string[];
  try {
    ids = readdirSync(casesDir(root), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && isFileName(entry.name))
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  return ids.flatMap((id) => readCase(root, id) ?? []);
}
