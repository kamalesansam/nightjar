import assert from "node:assert/strict";
import { test } from "node:test";
import { parseConfig } from "../src/config.ts";
import type { RunRecord } from "../src/ledger.ts";
import { formatTriage } from "../src/table.ts";
import { triage, verdictOf } from "../src/triage.ts";
import { rawConfig, runRecord } from "./helpers.ts";

const { thresholds, settings } = parseConfig(rawConfig(), "/root");

test("applies the flaky rule from the design", () => {
  const of = (failures: number, runs: number) => verdictOf({ failures, runs, rate: failures / runs }, thresholds);
  assert.equal(of(0, 30), "stable");
  assert.equal(of(3, 3), "broken");
  assert.equal(of(1, 6), "flaky");
  assert.equal(of(1, 5), "unproven");
  assert.equal(of(17, 20), "flaky");
  assert.equal(of(16, 19), "unproven");
});

/** Twelve runs, alternating zones; `zonal` fails in Los Angeles only, `dead` always fails. */
function night(): RunRecord[] {
  return Array.from({ length: 12 }, (_, index) => {
    const angeles = index % 2 === 1;
    const tests = {
      zonal: angeles ? "failed" : "passed",
      once: index === 0 ? "failed" : "passed",
      dead: "failed",
      solid: "passed",
      off: "skipped",
    } as const;
    return runRecord(tests, { run: index + 1, timeZone: angeles ? "America/Los_Angeles" : "UTC" });
  });
}

test("sorts tests into flaky and broken and names the setting they fail under", () => {
  const result = triage(night(), "abc", thresholds);
  assert.deepEqual(result.flaky.map((entry) => entry.id), ["zonal", "once"]);
  assert.deepEqual(result.broken.map((entry) => entry.id), ["dead"]);
  assert.deepEqual(result.unproven, []);
  const [zonal, once] = result.flaky;
  assert.deepEqual(zonal!.byTimeZone["America/Los_Angeles"], { runs: 6, failures: 6, rate: 1 });
  assert.deepEqual(zonal!.byLoad, { "load off": { runs: 12, failures: 6, rate: 0.5 } });
  assert.deepEqual(zonal!.onlyWith, ["America/Los_Angeles"]);
  assert.deepEqual(once!.onlyWith, [], "one failure is not enough to say 'only'");
});

test("says 'fails only with' from three failures and three passing runs elsewhere", () => {
  const noted = (zones: string[], failures: number) => {
    const records = zones.map((timeZone, index) =>
      runRecord({ t: index < failures ? "failed" : "passed" }, { run: index + 1, timeZone }),
    );
    const result = triage(records, "abc", thresholds);
    return [...result.flaky, ...result.unproven][0]!.onlyWith;
  };
  assert.deepEqual(noted(["A", "A", "A", "B", "B", "B"], 3), ["A"]);
  assert.deepEqual(noted(["A", "A", "B", "B", "B"], 2), []);
  assert.deepEqual(noted(["A", "A", "A", "B", "B"], 3), []);
  assert.deepEqual(noted(["A", "A", "A", "B", "B", "B", "C", "C"], 3), []);
});

test("counts only the runs of the given commit", () => {
  const records = [...night(), runRecord({ solid: "failed" }, { commit: "new" }), runRecord({}, { commit: "new" })];
  const result = triage(records, "new", thresholds);
  assert.equal(result.runs, 2);
  assert.equal(result.runsWithoutResults, 1);
  assert.deepEqual(result.broken.map((entry) => entry.id), ["solid"]);
});

test("prints a row for each test that failed", () => {
  const table = formatTriage(triage(night(), "abc", thresholds), settings);
  assert.match(table, /^commit abc: 12 runs\nstatus +failed +rate/);
  assert.match(table, /flaky +6\/12 +50% +0\/6 +6\/6 +6\/12 +- +fails only with America\/Los_Angeles +zonal/);
  assert.doesNotMatch(table, /solid/);
  const empty = formatTriage(triage([runRecord({}, { commit: "x" })], "x", thresholds), settings);
  assert.equal(empty, "commit x: 1 runs, 1 without results\nNo test has failed.");
});
