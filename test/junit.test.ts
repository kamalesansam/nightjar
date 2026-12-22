import assert from "node:assert/strict";
import { test } from "node:test";
import { parseJUnit } from "../src/junit.ts";

const suite = (cases: string): string =>
  `<?xml version="1.0"?><testsuites><testsuite name="test/a.test.ts">${cases}</testsuite></testsuites>`;

test("returns one record per test with status, duration, message and output", () => {
  const records = parseJUnit(
    suite(`
      <testcase classname="test/a.test.ts" name="a &gt; passes" time="0.0125"/>
      <testcase classname="test/a.test.ts" name="a &gt; fails" time="1">
        <failure message="expected 1 to be &quot;2&quot;" type="AssertionError">at a.test.ts:3</failure>
        <system-out>printed</system-out>
      </testcase>
      <testcase classname="test/a.test.ts" name="a &gt; errors"><error>boom&#10;at x</error></testcase>
      <testcase classname="test/a.test.ts" name="a &gt; skipped"><skipped/></testcase>`),
  );
  assert.deepEqual(records[0], {
    id: "test/a.test.ts::a > passes",
    file: "test/a.test.ts",
    name: "a > passes",
    status: "passed",
    durationMs: 12.5,
  });
  assert.equal(records[1]!.status, "failed");
  assert.equal(records[1]!.message, 'expected 1 to be "2"');
  assert.equal(records[1]!.output, "at a.test.ts:3\nprinted");
  assert.equal(records[2]!.status, "failed");
  assert.equal(records[2]!.message, "boom");
  assert.equal(records[3]!.status, "skipped");
});

test("reads nested suites and a single testsuite root, preferring the file attribute", () => {
  const records = parseJUnit(
    `<testsuite name="outer"><testsuite name="inner"><testcase file="b.js" classname="B" name="x"/></testsuite>
     <testcase name="y"/></testsuite>`,
  );
  const nested = parseJUnit(`<testsuites>${`<testsuite name="s"><testcase file="b.js" classname="B" name="x"/></testsuite>`}</testsuites>`);
  assert.equal(nested[0]!.id, "b.js::x");
  assert.deepEqual(records.map((record) => record.id).sort(), ["b.js::x", "outer::y"]);
});

test("counts a failure when two cases share a name", () => {
  const records = parseJUnit(suite(`<testcase name="x"><failure/></testcase><testcase name="x"/>`));
  assert.deepEqual(records.map((record) => record.status), ["failed"]);
});

test("cuts long output and copes with many escaped characters", () => {
  const records = parseJUnit(suite(`<testcase name="x"><failure>${"&lt;div&gt;".repeat(20_000)}</failure></testcase>`));
  assert.equal(records[0]!.output!.length, 4000);
  assert.equal(records[0]!.message!.length, 1000);
});

test("rejects a cut-off report and a report without tests", () => {
  assert.throws(() => parseJUnit("<testsuites><testsuite>"), /junit: invalid XML/);
  assert.throws(() => parseJUnit("<testsuites/>"), /no test cases/);
});
