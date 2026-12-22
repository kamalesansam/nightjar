/** One unattended night: recover, then hunt and open cases until the time is up. */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { constants } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { openCase, resumeCases, resumeStranded, type CaseOptions } from "./case.ts";
import { startHeartbeat, type Counts as HeartbeatCounts } from "./heartbeat.ts";
import { listCases, readCase, slugFor, soakLine, type Case } from "./casefile.ts";
import type { Config } from "./config.ts";
import { batchRunner, ledgerFile } from "./hunt.ts";
import { openLedger, type Ledger } from "./ledger.ts";
import { lockNight } from "./lock.ts";
import { createLogger, localDate, nightLog, timestamp, type Log } from "./logger.ts";
import { within } from "./paths.ts";
import { observe, openRegistry, refreshPullRequests, type Registry } from "./registry.ts";
import { postIssue, writeReport } from "./report.ts";
import { postSoakComments, soakBatch } from "./soak.ts";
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
  /** The commit the log has already said the survey is done for. */
  surveyed?: string;
  endedAt?: string;
  /** The scheduled start this night is for, when `nightjar tick` started it. */
  slot?: string;
  /** The error that ended the night before its time. */
  stoppedEarly?: { at: string; reason: string };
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

export function writeNight(root: string, state: NightState): void {
  const file = stateFile(root);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, `${JSON.stringify(state, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
}

/** The night that was stopped with time left, or a new one of `hours`. */
export function startNight(root: string, hours: number, now: Date): NightState {
  const saved = readNight(root);
  if (saved && !saved.finished && Date.parse(saved.deadline) > now.getTime()) {
    const restarts = [...saved.restarts, now.toISOString()];
    return { ...saved, passedOver: saved.passedOver ?? [], restarts, stoppedEarly: undefined };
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

/** A detective, and a fixer and a reviewer for each of two attempts. */
const SESSIONS_PER_CASE = 5;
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

/** Whether the ledger has seen enough of the commit to judge a fix by. Says so once. */
function surveyed({ config, state, ledger, log, save }: Shift): boolean {
  const commit = headCommit(config.target);
  if (state.surveyed === commit) return true;
  const records = ledger.read();
  const runs = records.filter((record) => record.commit === commit && record.tests.length > 0).length;
  if (runs < config.thresholds.surveyRuns) return false;
  const { flaky } = triage(records, commit, config.thresholds);
  log("night", `survey done: ${runs} runs of ${commit.slice(0, 12)}, ${flaky.length} flaky tests`);
  state.surveyed = commit;
  save();
  return true;
}

/** Opens a case when there is one to open. Answers false while the survey goes on. */
async function openNextCase(shift: Shift): Promise<boolean> {
  // Also during the survey: the registry learns of every flaky test, and of regressions.
  const [best] = await candidates(shift);
  if (!surveyed(shift)) return false;
  if (best) await takeUp(shift, best);
  return true;
}

/** Opens the case of a test, unless the night has too little left for it. */
async function takeUp({ config, state, log, options, save }: Shift, best: TestStats): Promise<void> {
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

/** Runs a part of the night whose failure is its own: it is logged, and the night goes on. */
async function apart<T>({ state, log, save }: Shift, what: string, step: () => Promise<T>): Promise<T | undefined> {
  try {
    return await step();
  } catch (error) {
    log("night", `${what} failed: ${(error as Error).message}`);
    state.errors.push(`${what}: ${(error as Error).message}`);
    save();
    return undefined;
  }
}

async function loop(shift: Shift): Promise<void> {
  const { config, state, ledger, log } = shift;
  const deadline = Date.parse(state.deadline);
  const batch = batchRunner({ config, ledger, night: state.night, log, deadline });
  const soaking = { config, registry: shift.registry, log, deadline, unsoakable: new Set<string>() };
  let empty = 0;
  let surveying = false;
  while (Date.now() < deadline) {
    try {
      await batch(config.batchSize);
      empty = 0;
    } catch (error) {
      log("night", `batch failed: ${(error as Error).message}`);
      empty += 1;
      if (empty >= MAX_EMPTY_BATCHES) throw error;
    }
    if (empty === 0) {
      await apart(shift, "stranded case", () => resumeStranded(config, shift.options));
      surveying = (await apart(shift, "case step", () => openNextCase(shift))) === false;
      await apart(shift, "soak", () => soakBatch(soaking));
    }
    // The survey does not wait between batches. A batch that failed always does.
    const rest = surveying && empty === 0 ? 0 : config.budgets.pauseSeconds * 1000;
    const pause = Math.min(rest, deadline - Date.now());
    if (pause > 0) await sleep(pause);
  }
}

/** What the night's state, ledger and cases say about it. */
function summary(config: Config, state: NightState) {
  const runs = openLedger(ledgerFile(config))
    .read()
    .filter((record) => record.startedAt >= state.startedAt);
  const commit = headCommit(config.target);
  const flaky = triage(openLedger(ledgerFile(config)).read(), commit, config.thresholds).flaky;
  const cases = listCases(config.root).filter(
    (record) =>
      record.status === "open" ||
      record.updatedAt >= state.startedAt ||
      (record.soak?.lastAt ?? "") >= state.startedAt,
  );
  return { runs, flaky, cases };
}

/** What a heartbeat line says of the night so far. */
async function counts({ config, state, registry }: Shift): Promise<HeartbeatCounts> {
  const { runs, flaky, cases } = summary(config, state);
  const open = (await registry.list()).filter((entry) => entry.pr?.state === "open");
  const soaks = cases.flatMap(({ soak }) => (soak && soak.lastAt >= state.startedAt ? soak : []));
  return {
    runs: runs.length,
    flaky: flaky.length,
    openPullRequests: open.length,
    needHuman: cases.filter((record) => record.status === "needs-human").length,
    soakRuns: soaks.reduce((total, soak) => total + soak.runs, 0),
    soakFailures: soaks.reduce((total, soak) => total + soak.failures, 0),
    sessions: state.workerSessions,
    sessionBudget: config.budgets.workerSessions,
  };
}

function heartbeat(shift: Shift) {
  const { config, state, log } = shift;
  return startHeartbeat({
    startedAt: Date.parse(state.startedAt),
    deadline: Date.parse(state.deadline),
    intervalMs: config.heartbeatMinutes * 60_000,
    written: readFileSync(nightLog(config.root, state.night), "utf8"),
    log,
    count: () => counts(shift),
  });
}

/** Posts the morning report where the config asks for it. A failure is logged and ends nothing. */
async function postReport(config: Config, night: string, log: Log): Promise<void> {
  if (!config.report.issue) return;
  try {
    log("report", `issue: ${await postIssue(config, night, log)}`);
  } catch (error) {
    log("report", `cannot post the issue: ${(error as Error).message}`);
  }
}

/** Refuses to start while another night is alive in this folder. */
export async function withNightLock(config: Config, shift: (takenFrom?: string) => Promise<void>): Promise<void> {
  const lock = lockNight(config.root);
  // A signal ends the process without returning here.
  process.on("exit", lock.release);
  try {
    await shift(lock.takenFrom);
  } finally {
    process.off("exit", lock.release);
    lock.release();
  }
}

export async function runNight(config: Config, hours: number): Promise<void> {
  await withNightLock(config, (takenFrom) => runShift(config, startNight(config.root, hours, new Date()), takenFrom));
}

/** Runs a night to its end. The caller holds the night's lock. */
export async function runShift(config: Config, state: NightState, takenFrom?: string): Promise<void> {
  const save = (): void => writeNight(config.root, state);
  save();
  const log = createLogger(config.root, state.night);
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
  const shift = { config, state, ledger, registry, log, options, save };
  try {
    let failure: unknown;
    try {
      await work(shift, takenFrom);
    } catch (error) {
      failure = error;
      state.stoppedEarly = { at: new Date().toISOString(), reason: (error as Error).message };
      log("night", `stopped early: ${(error as Error).message}`);
      save();
    }
    await endNight(shift);
    // Thrown only now, so that the process still exits with an error.
    if (failure) throw failure;
  } finally {
    release();
  }
}

/** Recovers, then hunts and opens cases until the time is up. */
async function work(shift: Shift, takenFrom?: string): Promise<void> {
  const { config, state, ledger, registry, log, options, save } = shift;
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
  const pulse = heartbeat(shift);
  try {
    await pulse.beat();
    await loop(shift);
    await pulse.beat();
  } finally {
    pulse.stop();
  }
}

/** The soak comments, the report and its issue. */
async function endNight({ config, state, log, save }: Shift): Promise<void> {
  await postSoakComments(config, state.night, state.startedAt, log);
  state.finished = true;
  state.endedAt = new Date().toISOString();
  save();
  log("report", await writeReport(config, state));
  await postReport(config, state.night, log);
  log("night", "done");
}

function caseLines(record: Case): string[] {
  const { status, step, testId } = record;
  const soak = soakLine(record);
  return [`  ${status.padEnd(13)}  ${step.padEnd(16)}  ${testId}`, ...(soak ? [`      ${soak}`] : [])];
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
    ...cases.flatMap(caseLines),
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
