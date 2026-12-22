import type { RunRecord } from "./ledger.ts";
import type { Setting } from "./suite.ts";
import { tallyBy, type Outcome, type Tally } from "./triage.ts";

export interface Failure {
  run: number;
  seed: number;
  timeZone: string;
  load: boolean;
  shuffled: boolean;
  message: string;
  output: string;
}

export interface Evidence {
  testId: string;
  file: string;
  name: string;
  commit: string;
  passes: number;
  failures: number;
  rate: number;
  /** The failure rate of the runs under `failingSettings` alone. */
  failingRate: number;
  byTimeZone: Record<string, Tally>;
  byLoad: Record<string, Tally>;
  /** Null when the runs cannot say: too few of them were in file order. */
  onlyWhenShuffled: boolean | null;
  /** Each combination of settings a failure was seen under. */
  failingSettings: Setting[];
  lastFailures: Failure[];
}

const LAST_FAILURES = 3;
/** This many passes in file order, with no failure there, before shuffling is blamed. */
const MIN_UNSHUFFLED_RUNS = 3;

function onlyWhenShuffled(seen: { failed: boolean; shuffled: boolean }[]): boolean | null {
  const inOrder = seen.filter((outcome) => !outcome.shuffled);
  if (inOrder.some((outcome) => outcome.failed)) return false;
  return inOrder.length >= MIN_UNSHUFFLED_RUNS ? true : null;
}

/** What the ledger knows about one test on one commit. */
export function collectEvidence(records: RunRecord[], commit: string, testId: string): Evidence {
  const seen = records
    .filter((record) => record.commit === commit)
    .flatMap((record) => {
      const test = record.tests.find((entry) => entry.id === testId && entry.status !== "skipped");
      return test ? [{ record, test, failed: test.status === "failed", shuffled: record.shuffled ?? true }] : [];
    });
  const failed = seen.filter((entry) => entry.failed);
  if (failed.length === 0) throw new Error(`no failure of "${testId}" is recorded on commit ${commit.slice(0, 12)}`);

  const outcomes: Outcome[] = seen.map(({ record, failed }) => ({
    failed,
    timeZone: record.timeZone,
    load: record.load ? "load on" : "load off",
  }));
  const settingOf = ({ record, shuffled }: (typeof seen)[number]): Setting => {
    return { timeZone: record.timeZone, load: record.load, shuffled };
  };
  const failing = new Map(failed.map((entry) => [JSON.stringify(settingOf(entry)), settingOf(entry)]));
  const underFailing = seen.filter((entry) => failing.has(JSON.stringify(settingOf(entry))));
  return {
    testId,
    file: failed[0]!.test.file,
    name: failed[0]!.test.name,
    commit,
    passes: seen.length - failed.length,
    failures: failed.length,
    rate: failed.length / seen.length,
    failingRate: failed.length / underFailing.length,
    byTimeZone: tallyBy(outcomes, "timeZone"),
    byLoad: tallyBy(outcomes, "load"),
    onlyWhenShuffled: onlyWhenShuffled(seen),
    failingSettings: [...failing.values()],
    lastFailures: failed.slice(-LAST_FAILURES).map(({ record, test, shuffled }) => ({
      run: record.run,
      seed: record.seed,
      timeZone: record.timeZone,
      load: record.load,
      shuffled,
      message: test.message ?? "",
      output: test.output ?? "",
    })),
  };
}
