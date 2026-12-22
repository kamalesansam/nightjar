import assert from "node:assert/strict";
import { test } from "node:test";
import { chancePassing, luckSentence, percent, planRuns, runsNeeded } from "../src/luck.ts";
import { relativePaths } from "../src/paths.ts";
import { assertOnOneLine } from "./helpers.ts";

const LIMITS = { testRuns: 40, maxTestRuns: 600, maxLuck: 0.05 };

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

test("says it in plain words", () => {
  assert.equal(
    luckSentence(0.021, 142, 0.05),
    "The test used to fail on 2.1% of runs. It passed 142 runs in a row. " +
      "If nothing had changed, that would happen about 1 time in 20.",
  );
  assert.match(
    luckSentence(0.001, 600, 0.05),
    /about 55% of the time\. Bringing that chance under 5% takes 2995 runs in a row\.$/,
  );
  assertOnOneLine(luckSentence(1, 40, 0.05), "fail on 100% of runs", /that could not happen\.$/);
  assert.match(luckSentence(0.5, 40, 0.05), /less than 1 time in a million\.$/);
  assert.equal(percent(2 / 3), "67%");
});
