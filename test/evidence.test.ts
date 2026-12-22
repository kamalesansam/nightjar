import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parseAnswer, type Schema } from "../src/answer.ts";
import { slugFor } from "../src/casefile.ts";
import { collectEvidence } from "../src/evidence.ts";
import type { RunRecord } from "../src/ledger.ts";
import { runRecord } from "./helpers.ts";

/** Ten runs: every second one in file order, `t` failing in the shuffled runs 3, 5, 7 and 9. */
function runs(failedRuns = [3, 5, 7, 9]): RunRecord[] {
  return Array.from({ length: 10 }, (_, index) => {
    const run = index + 1;
    const failed = failedRuns.includes(run);
    const record = runRecord({ t: failed ? "failed" : "passed" }, { run, shuffled: run % 2 === 1, load: run === 5 });
    if (failed) Object.assign(record.tests[0]!, { message: `boom ${run}`, output: "trace" });
    return record;
  });
}

test("collects what the ledger knows about one test on one commit", () => {
  const other = runRecord({ t: "failed" }, { commit: "old" });
  const evidence = collectEvidence([other, ...runs()], "abc", "t");
  assert.deepEqual([evidence.passes, evidence.failures, evidence.rate, evidence.file], [6, 4, 0.4, "a.test.ts"]);
  assert.deepEqual(evidence.byLoad["load on"], { runs: 1, failures: 1, rate: 1 });
  assert.equal(evidence.onlyWhenShuffled, true);
  assert.deepEqual(evidence.lastFailures.map((failure) => failure.message), ["boom 5", "boom 7", "boom 9"]);
  assert.deepEqual(evidence.failingSettings, [
    { timeZone: "UTC", load: false, shuffled: true },
    { timeZone: "UTC", load: true, shuffled: true },
  ]);
});

test("does not blame shuffling after a failure in file order, or without runs in file order", () => {
  assert.equal(collectEvidence(runs([2]), "abc", "t").onlyWhenShuffled, false);
  // A record from before the setting existed was shuffled.
  const old = runRecord({ t: "failed" });
  assert.equal(collectEvidence([old], "abc", "t").onlyWhenShuffled, null);
  assert.throws(() => collectEvidence([old], "abc", "u"), /no failure of "u"/);
});

test("the schema files use only the keywords `tirion --output-schema` accepts", () => {
  const supported = ["type", "properties", "required", "additionalProperties", "items", "enum", "anyOf"];
  const check = (schema: Record<string, any>): void => {
    assert.deepEqual(Object.keys(schema).filter((key) => !supported.includes(key)), []);
    for (const child of [...Object.values(schema.properties ?? {}), schema.items ?? []].flat()) check(child as object);
  };
  for (const role of ["detective", "fixer"]) check(JSON.parse(readFileSync(`prompts/${role}.schema.json`, "utf8")));
});

test("makes a distinct, safe slug", () => {
  const slug = slugFor("test/a.test.ts::suite > does (it)");
  assert.match(slug, /^test-a-test-ts-suite-does-it-[0-9a-f]{8}$/);
  assert.notEqual(slugFor("x::a b"), slugFor("x::a-b"));
});

test("reads an answer with text around it and refuses one that misses the schema", () => {
  const schema: Schema = {
    type: "object",
    required: ["kind", "files", "confidence"],
    properties: {
      kind: { type: "string", enum: ["a"] },
      files: { type: "array", items: { type: "string" } },
      confidence: { type: "number", minimum: 0, maximum: 1 },
    },
  };
  const good = { kind: "a", files: ["x"], confidence: 1 };
  assert.deepEqual(parseAnswer(`Here:\n\`\`\`json\n${JSON.stringify(good)}\n\`\`\``, schema), good);
  const twice = `${JSON.stringify({ ...good, files: [] })}\n\n${JSON.stringify(good)}\n`;
  assert.deepEqual(parseAnswer(twice, schema), good);
  const bad: [object | string, RegExp][] = [
    ["no", /not JSON/],
    [{ ...good, kind: "b" }, /kind must be one of a/],
    [{ ...good, files: [1] }, /files\[0\] must be of type string/],
    [{ ...good, confidence: 2 }, /confidence is above 1/],
    [{ ...good, confidence: -1 }, /confidence is below 0/],
    [{ kind: "a", files: [] }, /confidence must be of type number/],
  ];
  for (const [answer, message] of bad) {
    assert.throws(() => parseAnswer(typeof answer === "string" ? answer : JSON.stringify(answer), schema), message);
  }
});
