import { randomInt } from "node:crypto";
import { join } from "node:path";
import type { Verified } from "./casefile.ts";
import type { Command, Config } from "./config.ts";
import type { Evidence } from "./evidence.ts";
import { chancePassing, luckSentence, planRuns } from "./luck.ts";
import { within } from "./paths.ts";
import { runSuite, type Setting, type SuiteResult } from "./suite.ts";

export interface Verify {
  config: Config;
  evidence: Evidence;
  worktree: string;
  /** Where the reports and outputs of the runs go. */
  reports: string;
  /** Tests the ledger had marked flaky on the base commit: they may fail in a suite run. */
  knownFlaky: ReadonlySet<string>;
}

export type Verification = { verified: Verified } & (
  | { passed: true; runs: string; knownFailures: string[] }
  | { passed: false; reason: string }
);

/** `-t` and its like take a pattern, so the name is escaped to stand for itself. */
const escapePattern = (name: string): string => name.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");

function describe(setting: Setting): string {
  return `${setting.timeZone}, load ${setting.load ? "on" : "off"}${setting.shuffled ? ", shuffled" : ""}`;
}

/** `tolerated` are tests whose failure does not count; the case's own test is never one. */
export function problem(result: SuiteResult, testId: string, tolerated: ReadonlySet<string>): string | undefined {
  if (result.reportError !== undefined) return result.reportError;
  const failed = result.tests.filter((test) => test.status === "failed");
  const counted = failed.filter((test) => test.id === testId || !tolerated.has(test.id));
  if (counted.length > 0) return counted.map((test) => `${test.id} failed: ${test.message}`).join("; ");
  // A filter that matches nothing reports a green run.
  if (result.tests.find((test) => test.id === testId)?.status !== "passed") return `${testId} did not run`;
  // A tolerated failure explains a failing exit code.
  if (result.exitCode === 0 || failed.length > 0) return undefined;
  return `every test passed but the exit code is ${result.exitCode}`;
}

/** What `test.one` is filled with to run one test of a worktree. */
export function oneTest(worktree: string, { file, name }: { file: string; name: string }) {
  // The file comes from the test's report: it must not lead out of the worktree.
  within(worktree, file);
  return { file, name: escapePattern(name) };
}

export interface WorktreeRun {
  config: Config;
  worktree: string;
  template: Command;
  values: Record<string, string>;
  setting: Setting;
  /** The report and the output are written to this path, with `.xml` and `.log` added. */
  files: string;
}

/** One run in a worktree under a setting, with a new seed. */
export async function runInWorktree({ config, worktree, template, values, setting, files }: WorktreeRun) {
  const seed = String(randomInt(1, 2 ** 31));
  const result = await runSuite({
    template,
    values: { ...values, seed: setting.shuffled ? seed : "" },
    cwd: worktree,
    setting,
    junit: `${files}.xml`,
    outputFile: `${files}.log`,
    timeoutMs: config.budgets.runTimeoutSeconds * 1000,
  });
  return { result, seed };
}

/** The one test, many times, under the settings it failed with; then the whole suite. */
export async function verifyFix({ config, evidence, worktree, reports, knownFlaky }: Verify): Promise<Verification> {
  const knownFailures = new Set<string>();
  const settings = evidence.failingSettings;
  const one = oneTest(worktree, evidence);
  // Evidence checkpointed by an earlier version has no `failingRate`; the overall rate asks for more runs.
  const rate = evidence.failingRate ?? evidence.rate;
  const plan = planRuns(rate, config.verify);
  const stages = [
    { label: "test", template: config.test.one, runs: plan.runs, values: one, tolerated: new Set<string>() },
    { label: "suite", template: config.test, runs: config.verify.suiteRuns, values: {}, tolerated: knownFlaky },
  ];
  let done = 0;
  const verified = (): Verified => {
    const { needed, capped } = plan;
    const chance = chancePassing(rate, done);
    const summary = luckSentence(rate, done, config.verify.maxLuck);
    const { file, name } = evidence;
    return { rate, needed, done, chance, capped, summary, file, name, settings };
  };
  for (const stage of stages) {
    for (let run = 1; run <= stage.runs; run += 1) {
      const setting = settings[(run - 1) % settings.length]!;
      const files = join(reports, `${stage.label}-${run}`);
      const { template, values } = stage;
      const { result, seed } = await runInWorktree({ config, worktree, template, values, setting, files });
      const found = problem(result, evidence.testId, stage.tolerated);
      if (found !== undefined) {
        const where = `${stage.label} run ${run} of ${stage.runs} (${describe(setting)}, seed ${seed})`;
        return { passed: false, reason: `${where}: ${found}`, verified: verified() };
      }
      if (stage.label === "test") done += 1;
      for (const test of result.tests) {
        if (test.status === "failed") knownFailures.add(test.id);
      }
    }
  }
  const runs = `${plan.runs} test runs, ${config.verify.suiteRuns} suite runs`;
  const known = [...knownFailures].sort((a, b) => a.localeCompare(b));
  return { passed: true, runs, knownFailures: known, verified: verified() };
}
