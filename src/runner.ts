import { randomInt } from "node:crypto";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { runCommand, type CommandResult } from "./command.ts";
import type { Config } from "./config.ts";
import { parseJUnit, type TestRecord } from "./junit.ts";
import type { Ledger, RunRecord } from "./ledger.ts";
import { startLoad } from "./load.ts";

export interface Setting {
  timeZone: string;
  load: boolean;
}

/** Run numbers walk every pair: the time zone changes each run, the load after each round of zones. */
export function settingFor(settings: Config["settings"], run: number): Setting {
  const { timeZones, load } = settings;
  const index = run - 1;
  return {
    timeZone: timeZones[index % timeZones.length]!,
    load: load[Math.floor(index / timeZones.length) % load.length]!,
  };
}

function fill(template: string, values: Record<string, string>): string {
  return template.replaceAll(/\{(seed|junit)\}/g, (_, name: string) => values[name]!);
}

/** Only what the command needs: no variable of the parent's reaches the target's tests. */
function cleanEnv(extra: Record<string, string>): Record<string, string> {
  const { PATH = "", HOME = "", TMPDIR = "/tmp" } = process.env;
  return { PATH: `${dirname(process.execPath)}${delimiter}${PATH}`, HOME, TMPDIR, ...extra };
}

function readReport(junit: string, result: CommandResult): { tests: TestRecord[]; error?: string } {
  if (result.timedOut) return { tests: [], error: "timed out" };
  try {
    return { tests: parseJUnit(readFileSync(junit, "utf8")) };
  } catch (error) {
    const missing = (error as NodeJS.ErrnoException).code === "ENOENT";
    const reason = missing ? `no report written, exit code ${result.exitCode}` : (error as Error).message;
    return { tests: [], error: result.error ?? reason };
  }
}

export interface RunOnce {
  config: Config;
  ledger: Ledger;
  night: string;
  commit: string;
}

export async function runOnce({ config, ledger, night, commit }: RunOnce): Promise<RunRecord> {
  const run = ledger.nextRun();
  const setting = settingFor(config.settings, run);
  const seed = randomInt(1, 2 ** 31);
  const reports = join(config.root, "state", "reports");
  const junit = join(reports, `run-${run}.xml`);
  mkdirSync(reports, { recursive: true });
  // A killed attempt at this run number may have left a report behind.
  rmSync(junit, { force: true });

  const values = { seed: String(seed), junit };
  const env = Object.fromEntries(Object.entries(config.test.env).map(([name, value]) => [name, fill(value, values)]));
  const startedAt = new Date();
  const stopLoad = setting.load ? startLoad() : undefined;
  let result: CommandResult;
  try {
    result = await runCommand({
      command: config.test.command.map((part) => fill(part, values)),
      cwd: config.target.path,
      env: cleanEnv({ ...env, TZ: setting.timeZone }),
      outputFile: join(reports, `run-${run}.log`),
      timeoutMs: config.budgets.runTimeoutSeconds * 1000,
    });
  } finally {
    await stopLoad?.();
  }

  const record: RunRecord = {
    run,
    night,
    commit,
    startedAt: startedAt.toISOString(),
    durationMs: Date.now() - startedAt.getTime(),
    seed,
    ...setting,
    exitCode: result.exitCode,
    timedOut: result.timedOut,
    ...readReport(junit, result),
  };
  ledger.append(record);
  return record;
}
