import type { Thresholds } from "./config.ts";
import type { TestRecord } from "./junit.ts";
import type { RunRecord } from "./ledger.ts";

export interface Tally {
  runs: number;
  failures: number;
  rate: number;
}

/**
 * `flaky`: passed and failed, with enough evidence. `broken`: failed every time.
 * `unproven`: has failed, but not yet enough to say which. `stable`: never failed.
 */
export type Verdict = "flaky" | "broken" | "unproven" | "stable";

export interface TestStats extends Tally {
  id: string;
  verdict: Verdict;
  byTimeZone: Record<string, Tally>;
  byLoad: Record<string, Tally>;
  /** Settings that every failure was seen under, such as "America/Los_Angeles" or "load on". */
  onlyWith: string[];
}

export interface Triage {
  commit: string;
  runs: number;
  runsWithoutResults: number;
  flaky: TestStats[];
  broken: TestStats[];
  unproven: TestStats[];
}

/** A couple of failures share a setting by chance, so "only with" needs this much evidence. */
const MIN_FAILURES_FOR_ONLY = 3;
const MIN_PASSES_FOR_ONLY = 3;

export interface Outcome {
  failed: boolean;
  timeZone: string;
  load: string;
}

function tally(outcomes: Outcome[]): Tally {
  const failures = outcomes.filter((outcome) => outcome.failed).length;
  return { runs: outcomes.length, failures, rate: outcomes.length === 0 ? 0 : failures / outcomes.length };
}

export function tallyBy(outcomes: Outcome[], key: "timeZone" | "load"): Record<string, Tally> {
  const groups = Map.groupBy(outcomes, (outcome) => outcome[key]);
  return Object.fromEntries([...groups].map(([value, group]) => [value, tally(group)]));
}

/** The one setting with every failure, if each other setting has passed often enough to rule it out. */
function soleFailing(groups: Record<string, Tally>): string[] {
  const entries = Object.entries(groups);
  const failing = entries.filter(([, group]) => group.failures > 0);
  const others = entries.filter(([, group]) => group.failures === 0);
  const proven = others.length > 0 && others.every(([, group]) => group.runs >= MIN_PASSES_FOR_ONLY);
  return failing.length === 1 && proven ? [failing[0]![0]] : [];
}

export function verdictOf({ runs, failures, rate }: Tally, thresholds: Thresholds): Verdict {
  const passes = runs - failures;
  if (failures === 0) return "stable";
  if (passes === 0) return "broken";
  const seenBoth = failures >= thresholds.minFailures && passes >= thresholds.minPasses;
  const rateInRange = runs >= thresholds.minRuns && rate >= thresholds.minRate && rate <= thresholds.maxRate;
  return seenBoth || rateInRange ? "flaky" : "unproven";
}

function statsFor(id: string, outcomes: Outcome[], thresholds: Thresholds): TestStats {
  const total = tally(outcomes);
  const byTimeZone = tallyBy(outcomes, "timeZone");
  const byLoad = tallyBy(outcomes, "load");
  const onlyWith =
    total.failures >= MIN_FAILURES_FOR_ONLY ? [...soleFailing(byTimeZone), ...soleFailing(byLoad)] : [];
  return { id, ...total, verdict: verdictOf(total, thresholds), byTimeZone, byLoad, onlyWith };
}

function outcomesByTest(records: RunRecord[]): Map<string, Outcome[]> {
  const byTest = new Map<string, Outcome[]>();
  const add = (record: RunRecord, test: TestRecord): void => {
    const outcomes = byTest.get(test.id) ?? [];
    const load = record.load ? "load on" : "load off";
    outcomes.push({ failed: test.status === "failed", timeZone: record.timeZone, load });
    byTest.set(test.id, outcomes);
  };
  for (const record of records) {
    for (const test of record.tests.filter((test) => test.status !== "skipped")) add(record, test);
  }
  return byTest;
}

/** Statistics over the runs of one commit, the worst failure rate first. */
export function triage(records: RunRecord[], commit: string, thresholds: Thresholds): Triage {
  const current = records.filter((record) => record.commit === commit);
  const stats = [...outcomesByTest(current)]
    .map(([id, outcomes]) => statsFor(id, outcomes, thresholds))
    .sort((a, b) => b.rate - a.rate || a.id.localeCompare(b.id));
  const only = (verdict: Verdict): TestStats[] => stats.filter((test) => test.verdict === verdict);
  return {
    commit,
    runs: current.length,
    runsWithoutResults: current.filter((record) => record.tests.length === 0).length,
    flaky: only("flaky"),
    broken: only("broken"),
    unproven: only("unproven"),
  };
}
