import { randomInt } from "node:crypto";
import { join } from "node:path";
import type { Config } from "./config.ts";
import type { Evidence } from "./evidence.ts";
import { within } from "./paths.ts";
import { runSuite, type Setting, type SuiteResult } from "./suite.ts";

export interface Verify {
  config: Config;
  evidence: Evidence;
  worktree: string;
  /** Where the reports and outputs of the runs go. */
  reports: string;
}

export type Verification = { passed: true; runs: string } | { passed: false; reason: string };

/** `-t` and its like take a pattern, so the name is escaped to stand for itself. */
const escapePattern = (name: string): string => name.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");

function describe(setting: Setting): string {
  return `${setting.timeZone}, load ${setting.load ? "on" : "off"}${setting.shuffled ? ", shuffled" : ""}`;
}

function problem(result: SuiteResult, testId: string): string | undefined {
  if (result.reportError !== undefined) return result.reportError;
  const failed = result.tests.filter((test) => test.status === "failed");
  if (failed.length > 0) return failed.map((test) => `${test.id} failed: ${test.message}`).join("; ");
  // A filter that matches nothing reports a green run.
  if (result.tests.find((test) => test.id === testId)?.status !== "passed") return `${testId} did not run`;
  return result.exitCode === 0 ? undefined : `every test passed but the exit code is ${result.exitCode}`;
}

/** The one test, many times, under the settings it failed with; then the whole suite. */
export async function verifyFix({ config, evidence, worktree, reports }: Verify): Promise<Verification> {
  const settings = evidence.failingSettings;
  // The file comes from the test's report: it must not lead out of the worktree.
  within(worktree, evidence.file);
  const one = { file: evidence.file, name: escapePattern(evidence.name) };
  const stages = [
    { label: "test", template: config.test.one, runs: config.verify.testRuns, values: one },
    { label: "suite", template: config.test, runs: config.verify.suiteRuns, values: {} },
  ];
  for (const stage of stages) {
    for (let run = 1; run <= stage.runs; run += 1) {
      const setting = settings[(run - 1) % settings.length]!;
      const seed = String(randomInt(1, 2 ** 31));
      const result = await runSuite({
        template: stage.template,
        values: { ...stage.values, seed: setting.shuffled ? seed : "" },
        cwd: worktree,
        setting,
        junit: join(reports, `${stage.label}-${run}.xml`),
        outputFile: join(reports, `${stage.label}-${run}.log`),
        timeoutMs: config.budgets.runTimeoutSeconds * 1000,
      });
      const found = problem(result, evidence.testId);
      if (found !== undefined) {
        const where = `${stage.label} run ${run} of ${stage.runs} (${describe(setting)}, seed ${seed})`;
        return { passed: false, reason: `${where}: ${found}` };
      }
    }
  }
  return { passed: true, runs: `${config.verify.testRuns} test runs, ${config.verify.suiteRuns} suite runs` };
}
