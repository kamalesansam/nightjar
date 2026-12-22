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
  const verify = (knownFlaky: string[] = []) => {
    rmSync(join(worktree, "count"), { force: true });
    const base = { failures: 1, runs: 2, knownFlaky: new Set(knownFlaky) };
    return verifyFix({ config, testId: "t.js::a", base, worktree, reports });
  };
  const set = (file: string, content = "") => writeFileSync(join(worktree, file), content);
  const reason = async (known?: string[]) => {
    const result = await verify(known);
    return result.passed ? "" : result.reason;
  };
  return { worktree, reports, verify, set, reason };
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
  records.push(runRecord({ a: "failed" }, { commit: "old" }));
  const thresholds = rawConfig().thresholds;
  const base = baseline(records, "c", "a", thresholds);
  assert.deepEqual([base.failures, base.runs, [...base.knownFlaky]], [10, 30, ["b"]]);
});
