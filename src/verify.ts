/**
 * Verification measures what the ledger measures: how often the test fails in a run of the whole
 * suite, across the settings the hunt cycles through.
 */
import { randomInt } from "node:crypto";
import { join } from "node:path";
import { addCount, type Verified } from "./casefile.ts";
import type { Config } from "./config.ts";
import type { Baseline } from "./evidence.ts";
import type { TestRecord } from "./junit.ts";
import { assumedRate, chancePassing, luckSentence, planRuns } from "./luck.ts";
import { settingFor } from "./runner.ts";
import { runSuite, type Setting, type SuiteResult } from "./suite.ts";

/** Times a run is repeated when a test not known to be flaky fails in it. */
const REPEATS = 3;

export interface Verify {
  config: Config;
  testId: string;
  base: Baseline;
  worktree: string;
  /** Where the reports and outputs of the runs go. */
  reports: string;
}

export type Verification = { verified: Verified } & (
  | { passed: true; runs: string; knownFailures: string[]; brokenFailures: string[] }
  | { passed: false; reason: string }
);

function describe(setting: Setting): string {
  return `${setting.timeZone}, load ${setting.load ? "on" : "off"}${setting.shuffled ? ", shuffled" : ""}`;
}

const failedTests = (result: SuiteResult): TestRecord[] => result.tests.filter((test) => test.status === "failed");

/** Why a run does not show the case's test passing. Other tests are judged apart. */
export function ownProblem(result: SuiteResult, testId: string): string | undefined {
  if (result.reportError !== undefined) return result.reportError;
  const own = result.tests.find((test) => test.id === testId);
  if (own?.status === "failed") return `${testId} failed: ${own.message}`;
  if (own?.status !== "passed") return `${testId} did not run`;
  // A failed test explains a failing exit code.
  if (result.exitCode === 0 || failedTests(result).length > 0) return undefined;
  return `every test passed but the exit code is ${result.exitCode}`;
}

/** The other tests that failed and that are not expected to: known as neither flaky nor broken. */
export function unknownFailures(result: SuiteResult, testId: string, expected: ReadonlySet<string>): string[] {
  return failedTests(result)
    .map((test) => test.id)
    .filter((id) => id !== testId && !expected.has(id));
}

export interface WorktreeRun {
  config: Config;
  worktree: string;
  setting: Setting;
  seed: string;
  /** The report and the output are written to this path, with `.xml` and `.log` added. */
  files: string;
}

export const newSeed = (): string => String(randomInt(1, 2 ** 31));

/** One run of the whole suite in a worktree. */
export function runInWorktree({ config, worktree, setting, seed, files }: WorktreeRun): Promise<SuiteResult> {
  return runSuite({
    template: config.test,
    // An empty seed tells the suite not to shuffle.
    values: { seed: setting.shuffled ? seed : "" },
    cwd: worktree,
    setting,
    junit: `${files}.xml`,
    outputFile: `${files}.log`,
    timeoutMs: config.budgets.runTimeoutSeconds * 1000,
  });
}

interface Suspects {
  testId: string;
  expected: ReadonlySet<string>;
  /** The tests that failed in the run that is repeated. */
  failed: string[];
}

const statusIn = (result: SuiteResult, id: string) => result.tests.find((test) => test.id === id)?.status;

/** The same run of the suite on the base commit: in the target's folder, not the fix's worktree. */
const runOnBase = (run: WorktreeRun): Promise<SuiteResult> =>
  runInWorktree({ ...run, worktree: run.config.target.path, files: `${run.files}-base` });

/**
 * Repeats a run with the same seed and settings. A test that fails only in a repeat passed in the
 * same run before, so it is flaky. A suspect that does not pass every repeat was broken by the fix,
 * unless it fails on the base commit with this seed too: an order-dependent flake does.
 */
async function repeatRun(run: WorktreeRun, { testId, expected, failed }: Suspects) {
  const flaky = new Set(failed);
  const onBase = new Set<string>();
  let base: SuiteResult | undefined;
  for (let again = 1; again <= REPEATS; again += 1) {
    const result = await runInWorktree({ ...run, files: `${run.files}-repeat-${again}` });
    const own = ownProblem(result, testId);
    if (own !== undefined) return { reason: `repeat ${again}: ${own}`, flaky, onBase };
    const missed = failed.filter((id) => !onBase.has(id) && statusIn(result, id) !== "passed");
    if (missed.length > 0) {
      base ??= await runOnBase(run);
      const charged: string[] = [];
      for (const id of missed) {
        if (statusIn(base, id) === "failed") onBase.add(id);
        else charged.push(id);
      }
      if (charged.length > 0) {
        const names = charged.join(", ");
        return { reason: `${names} failed, and did not pass when the run was repeated: the fix broke it`, flaky, onBase };
      }
    }
    for (const id of unknownFailures(result, testId, expected)) flaky.add(id);
  }
  for (const id of onBase) flaky.delete(id);
  return { reason: undefined, flaky, onBase };
}

const sorted = (ids: Iterable<string>): string[] => [...ids].sort((a, b) => a.localeCompare(b));

/** The whole suite, many times in a row, under the hunt's settings in the hunt's order. */
export async function verifyFix({ config, testId, base, worktree, reports }: Verify): Promise<Verification> {
  const { knownFlaky, broken, failures, runs: baseRuns } = base;
  // Grows with the tests that turn out to fail on the base commit too.
  const expected = new Set([...knownFlaky, ...broken]);
  const alsoOnBase = new Set<string>();
  const brokenFailures = new Set<string>();
  const sample = { failures, runs: baseRuns };
  const rate = assumedRate(sample);
  const { needed, runs, capped } = planRuns(rate, config.verify);
  const knownFailures = new Set<string>();
  const repeatPassed: Record<string, number> = {};
  let done = 0;
  const verified = (): Verified => {
    let summary = luckSentence(sample, done, config.verify.maxLuck);
    if (capped) summary += ` Verification stops at ${config.verify.maxRuns} runs (verify.maxRuns).`;
    const chance = chancePassing(rate, done);
    const onBase = sorted(alsoOnBase);
    return { base: sample, rate, needed, done, chance, capped, summary, repeatPassed, alsoOnBase: onBase };
  };
  for (let number = 1; number <= runs; number += 1) {
    const setting = settingFor(config.settings, number);
    const seed = newSeed();
    const run = { config, worktree, setting, seed, files: join(reports, `run-${number}`) };
    const result = await runInWorktree(run);
    let reason = ownProblem(result, testId);
    const failed = unknownFailures(result, testId, expected);
    if (reason === undefined && failed.length > 0) {
      const repeated = await repeatRun(run, { testId, expected, failed });
      reason = repeated.reason;
      for (const id of repeated.onBase) {
        alsoOnBase.add(id);
        expected.add(id);
      }
      if (reason === undefined) for (const id of repeated.flaky) addCount(repeatPassed, id);
    }
    if (reason !== undefined) {
      const where = `suite run ${number} of ${runs} (${describe(setting)}, seed ${seed})`;
      return { passed: false, reason: `${where}: ${reason}`, verified: verified() };
    }
    done += 1;
    for (const { id } of failedTests(result)) {
      if (knownFlaky.has(id)) knownFailures.add(id);
      if (broken.has(id)) brokenFailures.add(id);
    }
  }
  const lists = { knownFailures: sorted(knownFailures), brokenFailures: sorted(brokenFailures) };
  return { passed: true, runs: `${runs} suite runs`, ...lists, verified: verified() };
}
