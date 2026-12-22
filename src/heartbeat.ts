/**
 * A summary line in the log every `heartbeatMinutes`, counted from the night's start. The log itself
 * says which lines are written, so a restart neither repeats one nor leaves one out.
 */
import type { Log } from "./logger.ts";
import { many } from "./values.ts";

export interface Counts {
  runs: number;
  flaky: number;
  openPullRequests: number;
  needHuman: number;
  soakRuns: number;
  soakFailures: number;
  sessions: number;
  sessionBudget: number;
}

export interface Heartbeat {
  startedAt: number;
  deadline: number;
  intervalMs: number;
  /** The night's log as it is when the heartbeat starts. */
  written: string;
  log: Log;
  count: () => Promise<Counts>;
}

const CHECK_MS = 1000;

function duration(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export function heartbeatLine(elapsed: number, left: number, counts: Counts): string {
  const parts = [
    many(counts.runs, "run"),
    many(counts.flaky, "flaky test"),
    `${many(counts.openPullRequests, "pull request")} open`,
    `${many(counts.needHuman, "case needs", "cases need")} a human`,
    `${many(counts.soakRuns, "soak run")} with ${many(counts.soakFailures, "failure")}`,
    `${counts.sessions} of ${counts.sessionBudget} worker sessions used`,
  ];
  return `${duration(elapsed)} in, ${duration(left)} left: ${parts.join(", ")}`;
}

/** How many heartbeat lines of the night that started at `startedAt` the log holds. */
export function linesWritten(log: string, startedAt: number): number {
  return log.split("\n").filter((line) => {
    const [at = "", step] = line.split(" ", 2);
    return step === "[heartbeat]" && Date.parse(at) >= startedAt;
  }).length;
}

/** Writes each line as it falls due, also while a case is at work. */
export function startHeartbeat({ startedAt, deadline, intervalMs, written, log, count }: Heartbeat) {
  let done = linesWritten(written, startedAt);
  const due = (): number => Math.floor((Math.min(Date.now(), deadline) - startedAt) / intervalMs);
  const write = async (): Promise<void> => {
    while (done < due()) {
      const counts = await count();
      done += 1;
      const elapsed = done * intervalMs;
      log("heartbeat", heartbeatLine(elapsed, deadline - startedAt - elapsed, counts));
    }
  };
  let writing: Promise<void> | undefined;
  /** One writer at a time. A count that fails is tried again at the next check. */
  const beat = (): Promise<void> => {
    writing ??= write()
      .catch((error: Error) => log("night", `no heartbeat: ${error.message}`))
      .finally(() => (writing = undefined));
    return writing;
  };
  const timer = setInterval(beat, Math.min(CHECK_MS, intervalMs));
  timer.unref();
  return { beat, stop: () => clearInterval(timer) };
}
