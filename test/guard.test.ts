import assert from "node:assert/strict";
import { test } from "node:test";
import { checkGuard, stripComments, type Change, type GuardInput, type Rule } from "../src/guard.ts";

const BEFORE = `import { it, expect } from "vitest";
describe("cart", () => {
  it("adds up", async () => {
    await sleep(45);
    expect(total()).toBe(3);
    expect(count(")")).toBe(1);
  });
  it("empties", () => {
    expect(total()).toBe(0);
  });
});
`;

const edit = (from: string, to: string): Change => {
  assert.ok(BEFORE.includes(from), `the fixture has no ${from}`);
  return { path: "test/cart.test.ts", before: BEFORE, after: BEFORE.replace(from, to) };
};

function judge(...changes: Change[]) {
  const input: GuardInput = {
    changes,
    testFile: "test/cart.test.ts",
    testName: "cart > adds up",
    source: ["src"],
    tests: ["test/"],
    maxTimeoutMs: 10_000,
  };
  return checkGuard(input);
}

const SOURCE: Change = { path: "src/cart.ts", before: "const a = 1;\n", after: "const a = 2;\n" };

const accepted: [string, Change][] = [
  ["a change to the source", SOURCE],
  ["a new file in the tests", { path: "test/helpers.ts", before: null, after: "export const x = 1;\n" }],
  ["a changed wait in the test", edit("await sleep(45);", "await vi.advanceTimersByTimeAsync(45);")],
  ["a replaced assertion", edit("expect(total()).toBe(3);", "expect(total()).toEqual(3);")],
  ["a timeout under the cap", edit("await sleep(45);", "await vi.waitFor(check, { timeout: 5_000 });")],
  ["the words in a string or a comment", edit("await sleep(45);", 'log("retry: it.skip( timeout: 99999"); // .only retry(')],
];

for (const [name, change] of accepted) {
  test(`guard accepts ${name}`, () => assert.deepEqual(judge(change), { passed: true }));
}

const rejected: [string, Rule, Change[]][] = [
  ["no change at all", "no-change", []],
  ["a config file", "outside-folders", [SOURCE, { path: "vitest.config.ts", before: "a", after: "b" }]],
  ["a folder that only starts like the source", "outside-folders", [{ ...SOURCE, path: "src-old/a.ts" }]],
  ["a deleted test file", "deleted-test", [{ path: "test/cart.test.ts", before: BEFORE, after: null }]],
  ["a removed test", "deleted-test", [edit('  it("empties", () => {\n    expect(total()).toBe(0);\n  });\n', "")]],
  ["a commented-out test", "deleted-test", [edit('it("empties"', '// it("empties"')]],
  ["a skipped test", "skip", [edit('it("empties"', 'it.skip("empties"')]],
  ["a focused suite", "skip", [edit('describe("cart"', 'describe.only("cart"')]],
  ["a todo", "skip", [edit("describe(", 'it.todo("later");\ndescribe(')]],
  ["a skip option", "skip", [edit('"empties", ()', '"empties", { skip: true }, ()')]],
  ["a removed assertion", "assertion", [edit("    expect(total()).toBe(3);\n", "")]],
  ["a commented-out assertion", "assertion", [edit("expect(total()).toBe(3);", "// expect(total()).toBe(3);")]],
  ["a retry option", "retry", [edit('"adds up", async', '"adds up", { retry: 3 }, async')]],
  ["a retry wrapper", "retry", [edit("await sleep(45);", "await withRetry(check);")]],
  ["a long timeout argument", "timeout", [edit('toBe(0);\n  });', 'toBe(0);\n  }, 60_000);')]],
  ["a long timeout option", "timeout", [edit('"adds up", async', '"adds up", { timeout: 60 * 1000 }, async')]],
  ["a long timeout in the source", "timeout", [{ ...SOURCE, after: "const requestTimeoutMs = 30000;\n" }]],
];

for (const [name, rule, changes] of rejected) {
  test(`guard rejects ${name}`, () => {
    const verdict = judge(...changes);
    assert.equal(verdict.passed ? "passed" : verdict.rule, rule);
  });
}

test("an assertion added elsewhere does not make up for one the flaky test lost", () => {
  const after = BEFORE.replace("    expect(total()).toBe(3);\n", "").replace(
    "toBe(0);",
    "toBe(0);\n    expect(1).toBe(1);",
  );
  const verdict = judge({ path: "test/cart.test.ts", before: BEFORE, after });
  assert.match(verdict.passed ? "" : verdict.reason, /"cart > adds up" had 2 expect or assert lines and now has 1/);
});

test("counts the assertions of a table test", () => {
  const before = 'it.each([1, 2])("adds up", (n) => {\n  expect(n).toBeTruthy();\n});\n';
  const after = before.replace("expect(n).toBeTruthy();", "");
  const verdict = judge({ path: "test/cart.test.ts", before, after });
  assert.equal(verdict.passed ? "passed" : verdict.rule, "assertion");
});

test("keeps comment markers that are inside strings", () => {
  assert.equal(stripComments('const url = "http://x"; /* gone */ // gone'), 'const url = "http://x";  ');
});
