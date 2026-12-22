/** One unattended night: recover, then hunt and open cases until the time is up. */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { constants } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { openCase, resumeCases, type CaseOptions } from "./case.ts";
import { listCases, readCase, slugFor, type Case } from "./casefile.ts";
import type { Config } from "./config.ts";
import { batchRunner, ledgerFile } from "./hunt.ts";
import { openLedger, type Ledger } from "./ledger.ts";
import { lockNight } from "./lock.ts";
import { createLogger, localDate, nightLog, timestamp, type Log } from "./logger.ts";
import { within } from "./paths.ts";
import { observe, openRegistry, refreshPullRequests, type Registry } from "./registry.ts";
import { headCommit, syncTarget } from "./target.ts";
import { triage, type TestStats } from "./triage.ts";

export interface NightState {
  night: string;
  startedAt: string;
  deadline: string;
  finished: boolean;
  workerSessions: number;
  /** When the night was started again after being stopped. */
  restarts: string[];
  regressions: string[];
  /** Cases that stopped on an error, and why. */
  errors: string[];
  /** Tests the log has already said get no new case tonight. */
  passedOver: string[];
}

const stateFile = (root: string): string => within(root, join("state", "night.json"));

export function readNight(root: string): NightState | undefined {
  try {
    return JSON.parse(readFileSync(stateFile(root), "utf8")) as NightState;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

function writeNight(root: string, state: NightState): void {
  const file = stateFile(root);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, `${JSON.stringify(state, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
}

/** The night that was stopped with time left, or a new one of `hours`. */
function startNight(root: string, hours: number, now: Date): NightState {
  const saved = readNight(root);
  if (saved && !saved.finished && Date.parse(saved.deadline) > now.getTime()) {
    return { ...saved, passedOver: saved.passedOver ?? [], restarts: [...saved.restarts, now.toISOString()] };
  }
  return {
    night: localDate(now),
    startedAt: now.toISOString(),
    deadline: new Date(now.getTime() + hours * 3_600_000).toISOString(),
    finished: false,
    workerSessions: 0,
    restarts: [],
    regressions: [],
    errors: [],
    passedOver: [],
  };
}

/**
 * Writes are synchronous, so a signal is handled between two of them. A command or worker that is
 * running has its own handler, which stops it and then sends the signal again: only then exit.
 */
function exitOnSignal(log: Log): () => void {
  const signals = ["SIGINT", "SIGTERM"] as const;
  const stop = (signal: NodeJS.Signals): void => {
    if (process.listenerCount(signal) > 1) return;
    log("night", `received ${signal}, stopping`);
    process.exit(128 + constants.signals[signal]);
  };
  for (const signal of signals) process.on(signal, stop);
  return () => {
    for (const signal of signals) process.off(signal, stop);
  };
}

/** A detective, a fixer and a reviewer. */
const SESSIONS_PER_CASE = 3;
/** A target whose suite gives no results this many batches in a row will not get better tonight. */
const MAX_EMPTY_BATCHES = 3;

interface Shift {
  config: Config;
  state: NightState;
  ledger: Ledger;
  registry: Registry;
  log: Log;
  options: CaseOptions;
  save(): void;
}

/** The flaky tests of the current commit, highest failure rate first, noted in the registry. */
async function candidates({ config, state, ledger, registry, log, save }: Shift): Promise<TestStats[]> {
  const commit = headCommit(config.target);
  const eligible: TestStats[] = [];
  for (const test of triage(ledger.read(), commit, config.thresholds).flaky) {
    const seen = await observe(registry, config.target, test, state.night);
    if (seen.regression) {
      log("registry", `regression: ${test.id} is flaky again after its fix was merged`);
      state.regressions.push(test.id);
      save();
    }
    const existing = readCase(config.root, slugFor(test.id));
    // One case per test and night, and none twice for the same commit.
    const taken = existing !== undefined && (existing.commit === commit || existing.updatedAt >= state.startedAt);
    if (seen.eligible && !taken) eligible.push(test);
  }
  return eligible;
}

async function openNextCase(shift: Shift): Promise<void> {
  const { config, state, log, options, save } = shift;
  const [best] = await candidates(shift);
  if (!best) return;
  const left = Date.parse(state.deadline) - Date.now();
  let why: string | undefined;
  if (left < config.budgets.reserveMinutes * 60_000) why = `less than ${config.budgets.reserveMinutes} minutes left`;
  else if (config.budgets.workerSessions - state.workerSessions < SESSIONS_PER_CASE) why = "worker session budget used up";
  if (why) {
    // Asked again after every batch, said once.
    if (state.passedOver.includes(best.id)) return;
    log("night", `${why}, no new case for ${best.id}`);
    state.passedOver.push(best.id);
    save();
    return;
  }
  try {
    await openCase(config, best.id, options);
  } catch (error) {
    log("night", `case for ${best.id} stopped: ${(error as Error).message}`);
    state.errors.push(`${best.id}: ${(error as Error).message}`);
    save();
  }
}

async function loop(shift: Shift): Promise<void> {
  const { config, state, ledger, log } = shift;
  const deadline = Date.parse(state.deadline);
  const batch = batchRunner({ config, ledger, night: state.night, log, deadline });
  let empty = 0;
  while (Date.now() < deadline) {
    try {
      await batch(config.batchSize);
      empty = 0;
      await openNextCase(shift);
    } catch (error) {
      log("night", `batch failed: ${(error as Error).message}`);
      empty += 1;
      if (empty >= MAX_EMPTY_BATCHES) throw error;
    }
    const pause = Math.min(config.budgets.pauseSeconds * 1000, deadline - Date.now());
    if (pause > 0) await sleep(pause);
  }
}

export const reportFile = (root: string, night: string): string =>
  within(root, join("runs", night, "morning-report.md"));

function caseLines(cases: Case[]): string[] {
  if (cases.length === 0) return ["None."];
  return cases.map(({ testId, status, step, reason, pr }) => {
    const detail = [pr?.url, reason].filter(Boolean).join(" ");
    return `- ${status} (${step}): \`${testId}\`${detail ? ` ${detail}` : ""}`;
  });
}

/** What the night's state, ledger and cases say about it. */
function summary(config: Config, state: NightState) {
  const runs = openLedger(ledgerFile(config))
    .read()
    .filter((record) => record.startedAt >= state.startedAt);
  const commit = headCommit(config.target);
  const flaky = triage(openLedger(ledgerFile(config)).read(), commit, config.thresholds).flaky;
  const cases = listCases(config.root).filter(
    (record) => record.status === "open" || record.updatedAt >= state.startedAt,
  );
  return { runs, commit, flaky, cases };
}

/** A plain report; the next milestone replaces it. */
export function writeReport(config: Config, state: NightState): string {
  const { runs, commit, flaky, cases } = summary(config, state);
  const list = (items: string[]): string[] => (items.length > 0 ? items.map((item) => `- ${item}`) : ["None."]);
  const lines = [
    `# Nightjar morning report, ${state.night}`,
    "",
    `${config.target.repo} at ${commit.slice(0, 12)}. Started ${timestamp(new Date(state.startedAt))}, ended ${timestamp(new Date())}.`,
    "",
    `Runs: ${runs.length}. Worker sessions: ${state.workerSessions}. Restarts: ${state.restarts.length}.`,
    "",
    "## Flaky tests",
    "",
    ...list(flaky.map((test) => `\`${test.id}\`: ${test.failures} failures in ${test.runs} runs`)),
    "",
    "## Cases",
    "",
    ...caseLines(cases),
    "",
    "## Regressions",
    "",
    ...list(state.regressions),
    "",
    "## Restarts and errors",
    "",
    ...list([...state.restarts.map((at) => `restarted ${timestamp(new Date(at))}`), ...state.errors]),
  ];
  const file = reportFile(config.root, state.night);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${lines.join("\n")}\n`);
  return file;
}

/** Refuses to start while another night is alive in this folder. */
export async function runNight(config: Config, hours: number): Promise<void> {
  const lock = lockNight(config.root);
  // A signal ends the process without returning here.
  process.on("exit", lock.release);
  try {
    await runShift(config, hours, lock.takenFrom);
  } finally {
    process.off("exit", lock.release);
    lock.release();
  }
}

async function runShift(config: Config, hours: number, takenFrom?: string): Promise<void> {
  const state = startNight(config.root, hours, new Date());
  const save = (): void => writeNight(config.root, state);
  save();
  const log = createLogger(nightLog(config.root, state.night));
  const release = exitOnSignal(log);
  const beforeSession = (): void => {
    if (state.workerSessions >= config.budgets.workerSessions) {
      throw new Error(`the night's budget of ${config.budgets.workerSessions} worker sessions is used up`);
    }
    state.workerSessions += 1;
    save();
  };
  const options = { log, night: state.night, beforeSession };
  const registry = openRegistry(config.root);
  const ledger = openLedger(ledgerFile(config));
  try {
    if (takenFrom) log("night", `took over the lock of a night that is no longer running: ${takenFrom}`);
    const restarted = state.restarts.length > 0 ? `restarted, ${state.restarts.length} so far` : "started";
    log("night", `${restarted}; ends ${timestamp(new Date(state.deadline))}; next run ${ledger.nextRun()}`);
    syncTarget(config.target);
    await refreshPullRequests(registry, (message) => log("registry", message));
    log("registry", `${(await registry.list()).length} known flaky tests`);
    try {
      await resumeCases(config, options);
    } catch (error) {
      log("night", `resume failed: ${(error as Error).message}`);
      state.errors.push(...(error as Error).message.split("\n"));
      save();
    }
    await loop({ config, state, ledger, registry, log, options, save });
    state.finished = true;
    save();
    log("report", writeReport(config, state));
    log("night", "done");
  } finally {
    release();
  }
}

/** The night's progress, for `nightjar status`. */
export function formatStatus(config: Config, now = new Date()): string {
  const state = readNight(config.root);
  if (!state) return "No night has run.";
  const { runs, flaky, cases } = summary(config, state);
  const minutes = Math.max(0, Math.round((Date.parse(state.deadline) - now.getTime()) / 60_000));
  return [
    `night ${state.night}: ${state.finished ? "finished" : `${minutes} minutes left`}`,
    `runs done: ${runs.length}`,
    `flaky tests found: ${flaky.length}`,
    ...flaky.map((test) => `  ${test.failures}/${test.runs}  ${test.id}`),
    `cases: ${cases.length}`,
    ...cases.map(({ status, step, testId }) => `  ${status.padEnd(11)}  ${step.padEnd(16)}  ${testId}`),
  ].join("\n");
}

export async function formatRegistry(config: Config): Promise<string> {
  const entries = await openRegistry(config.root).list();
  if (entries.length === 0) return "No known flaky tests.";
  return entries
    .map(({ testId, status, rate, firstSeen, lastSeen, cause, pr }) =>
      [
        `${status.padEnd(12)}  ${(rate * 100).toFixed(0).padStart(3)}%  ${firstSeen} to ${lastSeen}  ${testId}`,
        ...(cause ? [`    ${cause}`] : []),
        ...(pr ? [`    ${pr.url} (${pr.state})`] : []),
      ].join("\n"),
    )
    .join("\n");
}
