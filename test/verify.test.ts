import assert from "node:assert/strict";
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { parseConfig } from "../src/config.ts";
import { baseline } from "../src/evidence.ts";
import { verifyFix } from "../src/verify.ts";
import { assertOnOneLine, rawConfig, runRecord, tempDir } from "./helpers.ts";

/**
 * A suite of two tests, `a` (the case's) and `b`. Files in its folder say what goes wrong. `b` fails
 * in the runs whose number, counted in `count`, is listed in `b-fails-in`.
 */
const SUITE = `
const { existsSync, readFileSync, writeFileSync } = require("node:fs");
const read = (file) => (existsSync(file) ? readFileSync(file, "utf8") : "");
const run = Number(read("count")) + 1;
writeFileSync("count", String(run));
const test = (name, bad) => '<testcase classname="t.js" name="' + name + '">' + (bad ? '<failure/>' : '') + '</testcase>';
const other = existsSync("b-fails") || read("b-fails-in").split(",").includes(String(run));
const own = existsSync("a-fails") ? test("a", true) : existsSync("a-gone") ? "" : test("a", false);
writeFileSync(process.env.JUNIT_FILE, '<testsuite>' + own + test("b", other) + '</testsuite>');
process.exit(other || existsSync("crash") ? 1 : 0);
`;

function verification(t: TestContext, minRuns = 2) {
  const root = tempDir(t);
  const worktree = join(root, "target");
  mkdirSync(worktree);
  writeFileSync(join(worktree, "suite.js"), SUITE);
  const config = parseConfig({ ...rawConfig(), verify: { minRuns, maxRuns: minRuns } }, root);
  const reports = join(root, "reports");
  // The target's folder holds the base commit: the same suite, with files of its own.
  const target = join(root, "base");
  mkdirSync(target);
  writeFileSync(join(target, "suite.js"), SUITE);
  config.target.path = target;
  const setBase = (file: string, content = "") => writeFileSync(join(target, file), content);
  const verify = (knownFlaky: string[] = [], broken: string[] = []) => {
    rmSync(join(worktree, "count"), { force: true });
    rmSync(join(target, "count"), { force: true });
    const base = { failures: 1, runs: 2, knownFlaky: new Set(knownFlaky), broken: new Set(broken) };
    return verifyFix({ config, testId: "t.js::a", base, worktree, reports });
  };
  const set = (file: string, content = "") => writeFileSync(join(worktree, file), content);
  const reason = async (known?: string[]) => {
    const result = await verify(known);
    return result.passed ? "" : result.reason;
  };
  return { worktree, reports, verify, set, setBase, reason };
}

test("runs the whole suite, cycling the hunt's settings in the hunt's order", async (t) => {
  const { verify, reason, set } = verification(t, 4);
  const clean = await verify();
  assert.deepEqual(clean.passed && [clean.runs, clean.knownFailures, clean.verified.done], ["4 suite runs", [], 4]);
  assert.deepEqual(clean.verified.base, { failures: 1, runs: 2 });
  set("b-fails-in", "2");
  // The second run of the hunt's order is in Los Angeles.
  set("a-fails");
  assertOnOneLine(await reason(), "suite run 1 of 4 (UTC, load off, shuffled", "t.js::a failed");
});

test("wants the case's test reported and passing in every run", async (t) => {
  const { reason, set, worktree } = verification(t);
  set("a-gone");
  assertOnOneLine(await reason(), "suite run 1 of 2", "t.js::a did not run");
  rmSync(join(worktree, "a-gone"));
  set("crash");
  assertOnOneLine(await reason(), "every test passed but the exit code is 1");
  set("suite.js", "process.exit(3);");
  assertOnOneLine(await reason(), "no report written, exit code 3");
});

test("charges the fix when another test keeps failing, and names it", async (t) => {
  const { reason, set } = verification(t);
  set("b-fails");
  assertOnOneLine(await reason(), "suite run 1 of 2", "t.js::b failed", "the fix broke it");
  // It passed on the base commit, which was run once, and so the fix is charged.
  // It fails in the run and in the last of its three repeats.
  const { reason: again, set: write } = verification(t);
  write("b-fails-in", "1,4");
  assertOnOneLine(await again(), "t.js::b failed", "the fix broke it");
});

test("keeps a test that fails once and passes every repeat, without counting the repeats", async (t) => {
  const { verify, set, reports } = verification(t);
  set("b-fails-in", "1");
  const result = await verify();
  assert.deepEqual(result.passed && [result.verified.done, result.verified.repeatPassed], [2, { "t.js::b": 1 }]);
  const logs = readdirSync(reports).filter((file) => file.endsWith(".log")).sort();
  assert.deepEqual(logs, ["run-1-repeat-1.log", "run-1-repeat-2.log", "run-1-repeat-3.log", "run-1.log", "run-2.log"]);
});

test("does not repeat a run for a test known to be flaky, and records it", async (t) => {
  const { verify, set } = verification(t);
  set("b-fails");
  const result = await verify(["t.js::b"]);
  assert.deepEqual(result.passed && [result.knownFailures, result.verified.repeatPassed], [["t.js::b"], {}]);
});

test("does not charge the fix with a test that fails on the base commit with the same seed", async (t) => {
  const { verify, set, setBase, reports } = verification(t, 3);
  set("b-fails");
  setBase("b-fails");
  const result = await verify();
  assert.ok(result.passed);
  assert.deepEqual([result.verified.done, result.verified.alsoOnBase, result.verified.repeatPassed], [3, ["t.js::b"], {}]);
  // Asked once: the test is expected to fail for the rest of this verification.
  const logs = readdirSync(reports).filter((file) => file.endsWith(".log")).sort();
  const repeats = ["run-1-base.log", "run-1-repeat-1.log", "run-1-repeat-2.log", "run-1-repeat-3.log"];
  assert.deepEqual(logs, [...repeats, "run-1.log", "run-2.log", "run-3.log"]);
});

test("does not charge the fix with a test that is broken on the base commit, and lists it apart", async (t) => {
  const { verify, set, reports } = verification(t);
  set("b-fails");
  const result = await verify([], ["t.js::b"]);
  assert.ok(result.passed);
  assert.deepEqual([result.knownFailures, result.brokenFailures], [[], ["t.js::b"]]);
  assert.equal(readdirSync(reports).filter((file) => file.endsWith(".log")).length, 2);
});

test("fails when the case's test fails in a repeat", async (t) => {
  const { reason, set } = verification(t);
  set("b-fails-in", "1");
  set("suite.js", `if (require("node:fs").existsSync("count")) require("node:fs").writeFileSync("a-fails", "");\n${SUITE}`);
  assertOnOneLine(await reason(), "repeat 1: t.js::a failed");
});

test("takes the base from the suite runs of the commit, with the other flaky tests", () => {
  const records = Array.from({ length: 30 }, (_, index) => {
    const failed = index % 3 === 0 ? "failed" : "passed";
    return runRecord({ a: failed, b: failed, c: "passed" }, { run: index + 1, commit: "c" });
  });
  for (const record of records) record.tests.push({ id: "d", file: "a.test.ts", name: "d", status: "failed", durationMs: 1 });
  records.push(runRecord({ a: "failed" }, { commit: "old" }));
  const thresholds = rawConfig().thresholds;
  const base = baseline(records, "c", "a", thresholds);
  assert.deepEqual([base.failures, base.runs, [...base.knownFlaky], [...base.broken]], [10, 30, ["b"], ["d"]]);
});
