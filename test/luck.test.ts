import assert from "node:assert/strict";
import { test } from "node:test";
import { assumedRate, chancePassing, luckSentence, percent, planRuns, runsNeeded } from "../src/luck.ts";
import { relativePaths } from "../src/paths.ts";
import { assertOnOneLine } from "./helpers.ts";

const LIMITS = { minRuns: 40, maxRuns: 600, maxLuck: 0.05 };

test("assumes the low end of what the runs allow", () => {
  assert.equal(percent(assumedRate({ failures: 73, runs: 276 })), "22%");
  assert.equal(assumedRate({ failures: 0, runs: 50 }), 0);
  assert.equal(assumedRate({ failures: 0, runs: 0 }), 0);
  // Every run failed: still below 1, and the lower the fewer runs there were.
  assert.ok(assumedRate({ failures: 1, runs: 1 }) < assumedRate({ failures: 10, runs: 10 }));
  assert.ok(Math.abs(assumedRate({ failures: 1, runs: 1 }) - 1 / (1 + 1.645 ** 2)) < 1e-12);
  assert.ok(Math.abs(assumedRate({ failures: 1, runs: 2 }) - 0.1217) < 1e-3);
});

test("never assumes a rate above the share of failures", () => {
  for (const runs of [1, 2, 3, 5, 10, 100, 100_000]) {
    for (let failures = 0; failures <= Math.min(runs, 100); failures += 1) {
      const rate = assumedRate({ failures, runs });
      assert.ok(rate >= 0 && rate <= failures / runs, `${failures}/${runs}`);
    }
    assert.ok(assumedRate({ failures: runs, runs }) <= 1);
  }
});

test("needs the fewest runs that leave less than the allowed chance", () => {
  for (const rate of [0.5, 0.1, 0.021, 0.001]) {
    const needed = runsNeeded(rate, 0.05);
    assert.ok(chancePassing(rate, needed) <= 0.05, `${rate}`);
    assert.ok(chancePassing(rate, needed - 1) > 0.05, `${rate}`);
  }
  assert.equal(runsNeeded(0.02, 0.05), 149);
});

test("handles a rate near 0, of 0 and of 1", () => {
  assert.equal(runsNeeded(1e-12, 0.05), 2_995_732_273_553);
  assert.equal(runsNeeded(0, 0.05), Number.POSITIVE_INFINITY);
  assert.equal(runsNeeded(1, 0.05), 1);
  assert.deepEqual([chancePassing(1, 40), chancePassing(0, 40), chancePassing(0.5, 0)], [0, 1, 1]);
  assert.deepEqual(planRuns(1, LIMITS), { needed: 1, runs: 40, capped: false });
});

test("keeps the runs between the floor and the cap, and says when the cap bites", () => {
  assert.deepEqual(planRuns(0.5, LIMITS), { needed: 5, runs: 40, capped: false });
  assert.deepEqual(planRuns(0.02, LIMITS), { needed: 149, runs: 149, capped: false });
  assert.deepEqual(planRuns(0.001, LIMITS), { needed: 2995, runs: 600, capped: true });
  assert.equal(planRuns(0, LIMITS).runs, 600);
});

test("writes this machine's folders relative to the config folder", () => {
  const shown = relativePaths("/w/nightjar/state/cases/a at /w/nightjar-sample-shop/src", "/w/nightjar");
  assert.equal(shown, "state/cases/a at ../nightjar-sample-shop/src");
  assert.equal(relativePaths("in /w/nightjar", "/w/nightjar"), "in .");
  assert.equal(relativePaths("/usr/bin/git", "/"), "/usr/bin/git");
});

test("says it in plain words, with the counts", () => {
  assert.equal(
    luckSentence({ failures: 73, runs: 276 }, 40, 0.05),
    "Before the fix the test failed in 73 of 276 suite runs (26%). The true rate could be as low as 22%, " +
      "so that is the rate this check assumes. After the fix it passed in 40 suite runs in a row, " +
      "under the same mix of time zones, load and test order. " +
      "If the fix had changed nothing, that would happen about 1 time in 24488.",
  );
  assertOnOneLine(
    luckSentence({ failures: 1, runs: 1000 }, 600, 0.05),
    "of the time.",
    /Bringing that chance under 5% takes \d+ runs in a row\.$/,
  );
  assert.match(luckSentence({ failures: 50, runs: 100 }, 100, 0.05), /less than 1 time in a million\.$/);
  assert.equal(percent(2 / 3), "67%");
});
