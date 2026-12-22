import { createSandbox, GOOD, sonar, TEST_ID } from "./fixtures/sandbox.ts";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { openCase } from "../src/case.ts";
import { readCase, slugFor, soakLine, writeCase } from "../src/casefile.ts";
import { parseConfig } from "../src/config.ts";
import { ledgerFile } from "../src/hunt.ts";
import { openLedger } from "../src/ledger.ts";
import { openRegistry } from "../src/registry.ts";
import { postSoakComments, soakBatch, type Soaking } from "../src/soak.ts";
import { headCommit } from "../src/target.ts";
import { assertInOrder, assertOnOneLine, quiet, runRecord, tempDir } from "./helpers.ts";

const SINCE = "2000-01-01T00:00:00.000Z";

/** A sandbox with one verified case: its test failed in 5 of 20 runs, all in Los Angeles. */
async function verified(t: TestContext) {
  const root = tempDir(t);
  const sandbox = createSandbox(root, { fixer: [GOOD], checks: [[sonar("pass")]] });
  const config = parseConfig(sandbox.raw, root);
  const ledger = openLedger(ledgerFile(config));
  const commit = headCommit(config.target);
  for (let run = 1; run <= 20; run += 1) {
    const record = runRecord({}, { run, commit, timeZone: run <= 10 ? "America/Los_Angeles" : "UTC" });
    const status = run <= 5 ? "failed" : "passed";
    record.tests = [{ id: TEST_ID, file: "test/zone.test.js", name: "zone > holds", status, durationMs: 1 }];
    ledger.append(record);
  }
  const output = quiet(t);
  await openCase(config, TEST_ID);
  output.mock.restore();
  const id = slugFor(TEST_ID);
  const lines: string[] = [];
  const soaking: Soaking = {
    config,
    registry: openRegistry(root),
    log: (step, message) => lines.push(`[${step}] ${message}`),
    deadline: Date.now() + 60_000,
    unsoakable: new Set(),
  };
  const zone = join(root, "state", "worktrees", id, "src", "zone.txt");
  const suite = join(root, "state", "worktrees", id, "suite.js");
  const record = () => readCase(root, id)!;
  return { ...sandbox, config, soaking, lines, record, zone, suite, ledger, commit };
}

test("does not hold a test that is broken on the base commit against a soaked fix", async (t) => {
  const { soaking, record, suite, ledger, commit } = await verified(t);
  ledger.append(runRecord({ "t.js::dead": "failed" }, { run: 99, commit }));
  writeFileSync(
    suite,
    `require("node:fs").writeFileSync(process.env.JUNIT_FILE,
      '<testsuite><testcase classname="test/zone.test.js" name="zone &gt; holds"/>' +
      '<testcase classname="t.js" name="dead"><failure/></testcase>' +
      '<testcase classname="t.js" name="new"><failure/></testcase></testsuite>');`,
  );
  const output = quiet(t);
  await soakBatch(soaking);
  output.mock.restore();

  assert.deepEqual(Object.keys(record().soak!.others!), ["t.js::new"]);
});

test("runs as often as the failure rate asks, and says what that proves", async (t) => {
  const { record, gh } = await verified(t);
  const { rate, needed, done, chance, capped } = record().verification!;
  // 5 failures in 20 runs: at least 13%.
  assert.deepEqual([rate.toFixed(3), needed, done, capped], ["0.127", 22, 22, false]);
  assert.ok(chance < 0.05);
  const sentence = ["failed in 5 of 20 suite runs (25%)", "as low as 13%", "passed in 22 suite runs", "1 time in 20."];
  assertOnOneLine(record().verification!.summary, ...sentence);
  assertOnOneLine(gh().prs[0]!.body, ...sentence);
  assert.match(gh().prs[0]!.body, /22 suite runs of the whole suite/);
});

test("says in the case and the pull request when the cap bites", async (t) => {
  const root = tempDir(t);
  const sandbox = createSandbox(root, { fixer: [GOOD] });
  const config = parseConfig({ ...sandbox.raw, verify: { minRuns: 2, maxRuns: 4 } }, root);
  const ledger = openLedger(ledgerFile(config));
  const commit = headCommit(config.target);
  for (let run = 1; run <= 10; run += 1) {
    const record = runRecord({}, { run, commit, timeZone: "America/Los_Angeles" });
    const status = run === 1 ? "failed" : "passed";
    record.tests = [{ id: TEST_ID, file: "test/zone.test.js", name: "zone > holds", status, durationMs: 1 }];
    ledger.append(record);
  }
  const output = quiet(t);
  const record = await openCase(config, TEST_ID);
  output.mock.restore();

  assert.deepEqual([record.verification!.done, record.verification!.capped], [4, true]);
  assertOnOneLine(sandbox.gh().prs[0]!.body, "about 91% of the time.", "takes 131 runs", "stops at 4 runs");
});

test("soaks an open fix, counting each run once, and keeps one comment a night", async (t) => {
  const { config, soaking, record, gh, ledger, commit } = await verified(t);
  const opened = record().updatedAt;
  await soakBatch(soaking);
  assert.match(record().soak!.summary, /5 of 20 suite runs/);
  await postSoakComments(config, "2026-12-22", SINCE, soaking.log);
  // The hunt goes on: the next batch judges by what the ledger says then.
  const later = runRecord({}, { run: 21, commit });
  later.tests = [{ id: TEST_ID, file: "test/zone.test.js", name: "zone > holds", status: "passed", durationMs: 1 }];
  ledger.append(later);
  // A new process reads the saved totals and goes on from them.
  await soakBatch({ ...soaking, unsoakable: new Set() });
  await postSoakComments(config, "2026-12-22", SINCE, soaking.log);

  const { soak, status, updatedAt } = record();
  assert.deepEqual([soak!.runs, soak!.failures, status, updatedAt], [4, 0, "verified", opened]);
  assertOnOneLine(soak!.summary, "5 of 21 suite runs", "passed in 26 suite runs");
  assert.match(soakLine(record())!, /^soak: 4 runs, 0 failures, last \d{4}-/);
  const [comment, ...more] = gh().comments!;
  assert.deepEqual(more, []);
  assertInOrder(comment!.body, "Soak runs: 4. Failures: 0.", "passed in 26 suite runs");
});

test("keeps a soak going when another test fails, and shows which", async (t) => {
  const { config, soaking, record, suite, gh } = await verified(t);
  const xml =
    '<testsuite><testcase classname="test/zone.test.js" name="zone &gt; holds"/>' +
    '<testcase classname="t" name="b"><failure/></testcase></testsuite>';
  writeFileSync(suite, `require("node:fs").writeFileSync(process.env.JUNIT_FILE, '${xml}'); process.exit(1);`);
  await soakBatch(soaking);
  await postSoakComments(config, "2026-12-22", SINCE, soaking.log);

  const { status, soak } = record();
  assert.deepEqual([status, soak!.runs, soak!.failures, soak!.others], ["verified", 2, 0, { "t::b": 2 }]);
  assertInOrder(gh().comments![0]!.body, "not known to be flaky", "- `t::b`: 2 runs");
});

test("marks a fix that fails in the soak, keeps the output and stops", async (t) => {
  const { config, soaking, record, zone, lines, gh } = await verified(t);
  writeFileSync(zone, "America/Los_Angeles\n");
  await soakBatch(soaking);
  await soakBatch(soaking);
  await postSoakComments(config, "2026-12-22", SINCE, soaking.log);

  const { status, reason, soak } = record();
  // The first run of the hunt's order is in UTC, the second in Los Angeles.
  assert.deepEqual([status, soak!.runs, soak!.failures], ["fix-regressed", 2, 1]);
  assert.match(reason!, /did not hold: soak run 2 failed: wrong zone/);
  assert.match(soak!.failure!.message, /wrong zone/);
  assert.ok(existsSync(join(config.root, "state", "cases", record().id, "soak", "failure.log")));
  assert.equal((await soaking.registry.get(TEST_ID))!.status, "needs-human");
  assert.ok(lines.some((line) => /the fix did not hold/.test(line)));
  assertInOrder(gh().comments![0]!.body, "Failures: 1", "did not hold", "wrong zone");
});

test("counts no run that says nothing, and leaves that fix alone for the night", async (t) => {
  const { soaking, record, suite, lines } = await verified(t);
  writeFileSync(suite, "process.exit(3);");
  await soakBatch(soaking);
  await soakBatch(soaking);

  assert.deepEqual([record().status, record().soak], ["verified", undefined]);
  assert.equal(lines.length, 1);
  assert.match(lines[0]!, /no result, not soaked again tonight: no report written, exit code 3/);
});

test("soaks a case from before verification was recorded, and nothing when time is up", async (t) => {
  const { config, soaking, record } = await verified(t);
  // What an earlier version counted came from runs of the test alone.
  const soak = { runs: 40, failures: 0, lastAt: SINCE, summary: "alone" };
  writeCase(config.root, { ...record(), verification: undefined, soak: undefined });
  writeCase(config.root, { ...record(), soak });
  await soakBatch({ ...soaking, deadline: Date.now() });
  assert.equal(record().soak!.runs, 40);
  await soakBatch(soaking);
  assert.equal(record().soak!.runs, 2);
  assert.match(record().soak!.summary, /passed in 2 suite runs/);
  assert.ok(!readFileSync(join(config.root, "state", "cases", record().id, "case.json"), "utf8").includes(config.root));
});
