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

/** A sandbox with one verified case: its test failed on one of every ten runs in Los Angeles. */
async function verified(t: TestContext) {
  const root = tempDir(t);
  const sandbox = createSandbox(root, { fixer: [GOOD], checks: [[sonar("pass")]] });
  const config = parseConfig(sandbox.raw, root);
  const ledger = openLedger(ledgerFile(config));
  const commit = headCommit(config.target);
  for (let run = 1; run <= 20; run += 1) {
    const record = runRecord({}, { run, commit, timeZone: run <= 10 ? "America/Los_Angeles" : "UTC" });
    const status = run === 1 ? "failed" : "passed";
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
  const record = () => readCase(root, id)!;
  return { ...sandbox, config, soaking, lines, record, zone };
}

test("runs as often as the failure rate asks, and says what that proves", async (t) => {
  const { record, gh } = await verified(t);
  const { rate, needed, done, chance, capped } = record().verification!;
  // 1 failure in the 10 runs under the failing settings, not in all 20.
  assert.deepEqual([rate, needed, done, capped], [0.1, 29, 29, false]);
  assert.ok(chance < 0.05);
  const sentence = ["used to fail on 10% of runs. It passed 29 runs in a row.", "about 1 time in 21."];
  assertOnOneLine(record().verification!.summary, ...sentence);
  assertOnOneLine(gh().prs[0]!.body, ...sentence);
  assert.match(gh().prs[0]!.body, /29 test runs, 2 suite runs/);
});

test("says in the case and the pull request when the cap bites", async (t) => {
  const root = tempDir(t);
  const sandbox = createSandbox(root, { fixer: [GOOD] });
  const config = parseConfig({ ...sandbox.raw, verify: { testRuns: 2, maxTestRuns: 4, suiteRuns: 1 } }, root);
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
  assertOnOneLine(sandbox.gh().prs[0]!.body, "about 66% of the time.", "takes 29 runs", "stops at 4 runs");
});

test("soaks an open fix, counting each run once, and keeps one comment a night", async (t) => {
  const { config, soaking, record, gh } = await verified(t);
  const opened = record().updatedAt;
  await soakBatch(soaking);
  await postSoakComments(config, "2026-12-22", SINCE, soaking.log);
  // A new process reads the saved totals and goes on from them.
  await soakBatch({ ...soaking, unsoakable: new Set() });
  await postSoakComments(config, "2026-12-22", SINCE, soaking.log);

  const { soak, status, updatedAt } = record();
  assert.deepEqual([soak!.runs, soak!.failures, status, updatedAt], [4, 0, "verified", opened]);
  assert.match(soak!.summary, /It passed 33 runs in a row/);
  assert.match(soakLine(record())!, /^soak: 4 runs, 0 failures, last \d{4}-/);
  const [comment, ...more] = gh().comments!;
  assert.deepEqual(more, []);
  assertInOrder(comment!.body, "Soak runs: 4. Failures: 0.", "It passed 33 runs");
});

test("marks a fix that fails in the soak, keeps the output and stops", async (t) => {
  const { config, soaking, record, zone, lines, gh } = await verified(t);
  writeFileSync(zone, "America/Los_Angeles\n");
  await soakBatch(soaking);
  await soakBatch(soaking);
  await postSoakComments(config, "2026-12-22", SINCE, soaking.log);

  const { status, reason, soak } = record();
  assert.deepEqual([status, soak!.runs, soak!.failures], ["fix-regressed", 1, 1]);
  assert.match(reason!, /did not hold: soak run 1 failed: wrong zone/);
  assert.match(soak!.failure!.message, /wrong zone/);
  assert.ok(existsSync(join(config.root, "state", "cases", record().id, "soak", "failure.log")));
  assert.equal((await soaking.registry.get(TEST_ID))!.status, "needs-human");
  assert.ok(lines.some((line) => /the fix did not hold/.test(line)));
  assertInOrder(gh().comments![0]!.body, "Failures: 1", "did not hold", "wrong zone");
});

test("counts no run that says nothing, and leaves that fix alone for the night", async (t) => {
  const { soaking, record, zone, lines } = await verified(t);
  writeFileSync(join(zone, "..", "..", "one.js"), "process.exit(3);");
  await soakBatch(soaking);
  await soakBatch(soaking);

  assert.deepEqual([record().status, record().soak], ["verified", undefined]);
  assert.equal(lines.length, 1);
  assert.match(lines[0]!, /no result, not soaked again tonight: no report written, exit code 3/);
});

test("soaks a case from before verification was recorded, and nothing when time is up", async (t) => {
  const { config, soaking, record } = await verified(t);
  writeCase(config.root, { ...record(), verification: undefined });
  await soakBatch({ ...soaking, deadline: Date.now() });
  assert.equal(record().soak, undefined);
  await soakBatch(soaking);
  assert.match(record().soak!.summary, /It passed 2 runs in a row/);
  assert.ok(!readFileSync(join(config.root, "state", "cases", record().id, "case.json"), "utf8").includes(config.root));
});
