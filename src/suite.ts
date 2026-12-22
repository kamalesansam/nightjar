import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { delimiter, dirname } from "node:path";
import { runCommand, type CommandResult } from "./command.ts";
import type { Command } from "./config.ts";
import { parseJUnit, type TestRecord } from "./junit.ts";
import { startLoad } from "./load.ts";

export interface Setting {
  timeZone: string;
  load: boolean;
  shuffled: boolean;
}

export interface SuiteRun {
  template: Command;
  values: Record<string, string>;
  cwd: string;
  setting: Setting;
  junit: string;
  outputFile: string;
  timeoutMs: number;
}

export type SuiteResult = CommandResult & { tests: TestRecord[]; reportError?: string };

/** The only variables of Nightjar's own environment that a target's commands get. */
export function cleanEnv(extra: Record<string, string>): Record<string, string> {
  const { PATH = "", HOME = "", TMPDIR = "/tmp" } = process.env;
  return { PATH: `${dirname(process.execPath)}${delimiter}${PATH}`, HOME, TMPDIR, ...extra };
}

export function fill(template: string, values: Record<string, string>): string {
  return template.replaceAll(/\{(\w+)\}/g, (match, name: string) => values[name] ?? match);
}

function readReport(junit: string, result: CommandResult): { tests: TestRecord[]; reportError?: string } {
  if (result.timedOut) return { tests: [], reportError: "timed out" };
  try {
    return { tests: parseJUnit(readFileSync(junit, "utf8")) };
  } catch (error) {
    const missing = (error as NodeJS.ErrnoException).code === "ENOENT";
    const reason = missing ? `no report written, exit code ${result.exitCode}` : (error as Error).message;
    return { tests: [], reportError: result.error ?? reason };
  }
}

/** One run of a test command under a setting, with its JUnit report read. */
export async function runSuite(run: SuiteRun): Promise<SuiteResult> {
  mkdirSync(dirname(run.junit), { recursive: true });
  // A killed attempt may have left a report behind.
  rmSync(run.junit, { force: true });
  const values = { ...run.values, junit: run.junit };
  const env = Object.fromEntries(Object.entries(run.template.env).map(([name, value]) => [name, fill(value, values)]));
  const stopLoad = run.setting.load ? startLoad() : undefined;
  let result: CommandResult;
  try {
    result = await runCommand({
      command: run.template.command.map((part) => fill(part, values)),
      cwd: run.cwd,
      env: cleanEnv({ ...env, TZ: run.setting.timeZone }),
      outputFile: run.outputFile,
      timeoutMs: run.timeoutMs,
    });
  } finally {
    await stopLoad?.();
  }
  return { ...result, ...readReport(run.junit, result) };
}
