import { randomInt } from "node:crypto";
import { join } from "node:path";
import type { Config } from "./config.ts";
import type { Ledger, RunRecord } from "./ledger.ts";
import { within } from "./paths.ts";
import { runSuite, type Setting } from "./suite.ts";

/** Run numbers walk every combination: zone changes each run, then load, then shuffle. */
export function settingFor(settings: Config["settings"], run: number): Setting {
  const { timeZones, load, shuffle } = settings;
  const index = run - 1;
  const rounds = Math.floor(index / timeZones.length);
  return {
    timeZone: timeZones[index % timeZones.length]!,
    load: load[rounds % load.length]!,
    shuffled: shuffle[Math.floor(rounds / load.length) % shuffle.length]!,
  };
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
  const reports = within(config.root, join("state", "reports"));
  const startedAt = new Date();
  const { exitCode, timedOut, tests, reportError } = await runSuite({
    template: config.test,
    // An empty seed tells the suite not to shuffle.
    values: { seed: setting.shuffled ? String(seed) : "" },
    cwd: config.target.path,
    setting,
    junit: join(reports, `run-${run}.xml`),
    outputFile: join(reports, `run-${run}.log`),
    timeoutMs: config.budgets.runTimeoutSeconds * 1000,
  });

  const record: RunRecord = {
    run,
    night,
    commit,
    startedAt: startedAt.toISOString(),
    durationMs: Date.now() - startedAt.getTime(),
    seed,
    ...setting,
    exitCode,
    timedOut,
    tests,
    ...(reportError !== undefined ? { error: reportError } : {}),
  };
  ledger.append(record);
  return record;
}
