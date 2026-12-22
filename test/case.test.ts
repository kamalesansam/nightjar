import { createSandbox, GOOD, sonar, STAND_IN, TEST_FILE, TEST_ID, type Options } from "./fixtures/sandbox.ts";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { test, type TestContext } from "node:test";
import { openCase, resumeCases, resumeStranded } from "../src/case.ts";
import { listCases, readCase, slugFor, writeCase } from "../src/casefile.ts";
import { parseConfig } from "../src/config.ts";
import { ledgerFile } from "../src/hunt.ts";
import { openLedger } from "../src/ledger.ts";
import { headCommit } from "../src/target.ts";
import { openRegistry } from "../src/registry.ts";
import type { Step } from "./fixtures/stand-in-worker.ts";
import { assertInOrder, assertOnOneLine, quiet, runRecord, tempDir } from "./helpers.ts";

const CLI = resolve("src/cli.ts");

const SKIPS: Step = {
  files: { "test/zone.test.js": TEST_FILE.replace("it(", "it.skip(") },
  answer: { changed: "skipped it", why: "green" },
};
const USELESS: Step = { files: { "src/note.txt": "hm\n" }, answer: { changed: "a note", why: "hope" } };

function fixture(t: TestContext, fixer: Step[], options: Options = {}) {
  const root = tempDir(t);
  const sandbox = createSandbox(root, { ...options, fixer });
  const { target, git, scriptFile, gh } = sandbox;
  const config = parseConfig(sandbox.raw, root);

  const ledger = openLedger(ledgerFile(config));
  const commit = headCommit(config.target);
  for (let run = 1; run <= 8; run += 1) {
    const failed = run % 4 === 0;
    const record = runRecord({}, { run, commit, timeZone: failed ? "America/Los_Angeles" : "UTC" });
    const status = failed ? "failed" : "passed";
    record.tests = [{ id: TEST_ID, file: "test/zone.test.js", name: "zone > holds", status, durationMs: 1 }];
    ledger.append(record);
  }

  const calls = (): any[] =>
    existsSync(`${scriptFile}.calls`)
      ? readFileSync(`${scriptFile}.calls`, "utf8").trim().split("\n").map((line) => JSON.parse(line))
      : [];
  const id = slugFor(TEST_ID);
  const worktree = join(root, "state", "worktrees", id);
  const roles = (): string[] => calls().map((call) => call.role);
  /** What `origin` holds on the case's branch. */
  const pushed = (...args: string[]): string =>
    execFileSync("git", ["-C", sandbox.origin, ...args, `refs/heads/nightjar/${id}`], { encoding: "utf8" }).trim();
  return { root, config, git, gh, calls, roles, pushed, id, worktree, target };
}


test("takes a case to verified and leaves the target alone", async (t) => {
  const { root, config, calls, id, worktree, target, gh, pushed } = fixture(t, [GOOD]);
  process.env.NIGHTJAR_TEST_SECRET = "hidden";
  t.after(() => delete process.env.NIGHTJAR_TEST_SECRET);
  const output = quiet(t);
  const record = await openCase(config, TEST_ID);
  const again = await openCase(config, TEST_ID);
  output.mock.restore();

  assert.deepEqual([record.status, record.step, again.status], ["verified", "record", "verified"]);
  const [detective, fixer, reviewer, ...more] = calls();
  assert.deepEqual(more, []);
  assert.ok(reviewer.role === "reviewer" && reviewer.args.includes("ask"));
  assert.match(reviewer.task.diff, /-America\/Los_Angeles\n\+nowhere/);
  assert.ok(reviewer.task.guardRules.length > 0);
  assert.match(fixer.args.join(" "), /--access workspace --prompt-permission-mode fail-on-ask/);
  assert.equal(realpathSync(fixer.args[fixer.args.indexOf("-C") + 1]), realpathSync(worktree));
  assert.ok(!fixer.args.includes("--output-schema"));
  for (const { role, args } of [detective, fixer, reviewer]) {
    const denied = args.filter((_: string, at: number) => args[at - 1] === "--deny-tool");
    const memory = ["memory", "notes_remember", "notes_recall", "update_skill_workflow"];
    assert.ok(["shell", "monitor", "webfetch", "mcp*", "delegate*", ...memory].every((tool) => denied.includes(tool)));
    assert.ok(args.includes("--no-memory-auto-save"));
    assert.ok(!["read_slice", "grep"].some((tool) => denied.includes(tool)));
    // Only the Fixer writes.
    const writes = ["apply_patch", "write_file", "notebook_edit", "checkpoint_restore", "plan_patch"];
    assert.deepEqual(writes.filter((tool) => denied.includes(tool)), role === "fixer" ? [] : writes);
  }
  assert.deepEqual([record.sonar, record.pr?.number], ["passed", 1]);
  const [pr] = gh().prs;
  assert.deepEqual([gh().prs.length, pr!.head, pr!.base], [1, `nightjar/${id}`, "main"]);
  assertInOrder(pr!.body, "coding agent made this change. A human should review", "| America/Los_Angeles | 2 | 2 | 100% |");
  // 2 failures in 8 runs: at least 8.6%, which takes 34 runs.
  assertInOrder(pr!.body, "time zone", "the zone", "34 suite runs of the whole suite", "failed in 2 of 8 suite runs");
  const message = pushed("log", "-1", "--format=%B");
  assertInOrder(message, "zone > holds", "Cause: The code", "the test passed in 34 suite runs");
  assert.equal((await openRegistry(root).get(TEST_ID))!.status, "fix-proposed");
  assert.deepEqual([detective.role, detective.task.evidence.failures, detective.task.evidence.passes], ["detective", 2, 6]);
  assert.equal(fixer.task.diagnosis.category, "time zone");
  assert.ok(detective.args.includes("ask") && fixer.args.includes("build"));
  assert.ok(detective.environment.includes("DO_NOT_TRACK") && !detective.environment.includes("NIGHTJAR_TEST_SECRET"));
  assert.equal(readFileSync(join(worktree, "src", "zone.txt"), "utf8"), "nowhere\n");
  assert.equal(readFileSync(join(target, "src", "zone.txt"), "utf8"), "America/Los_Angeles\n");
  assert.ok(existsSync(join(worktree, "node_modules")));
  const branch = execFileSync("git", ["-C", worktree, "branch", "--show-current"], { encoding: "utf8" });
  assert.equal(branch.trim(), `nightjar/${id}`);
  const sessions = readFileSync(join(root, "state", "subagent-sessions.json"), "utf8");
  assertInOrder(sessions, "nightjar-detective", "nightjar-fixer");
  assert.ok(existsSync(join(root, "state", "cases", id, "checkpoint.json")));
  assert.deepEqual(listCases(root).map((entry) => entry.status), ["verified"]);
});

test("gives the Fixer the guard's reason and accepts its second fix", async (t) => {
  const { config, calls, worktree } = fixture(t, [SKIPS, GOOD]);
  const output = quiet(t);
  const record = await openCase(config, TEST_ID);
  output.mock.restore();

  assert.equal(record.status, "verified");
  assert.deepEqual(calls().map((call) => call.role), ["detective", "fixer", "fixer", "reviewer"]);
  assert.match(calls()[2].task.previousFailure, /guard rule "(deleted-test|skip)" failed/);
  assert.equal(readFileSync(join(worktree, "test", "zone.test.js"), "utf8"), TEST_FILE, "the first diff is undone");
});

test("ends needs-human after a second failure, from verify or from the worker", async (t) => {
  const broken: Step = { answer: "not an object" };
  const { config, calls } = fixture(t, [USELESS, broken]);
  config.target.source = ["src"];
  const output = quiet(t);
  const record = await openCase(config, TEST_ID);
  output.mock.restore();

  assert.equal(record.status, "needs-human");
  assert.match(record.reason!, /answer is unusable/);
  assertOnOneLine(calls()[3].task.previousFailure, /suite run 2 of \d+ \(America\/Los_Angeles/, "wrong zone");
});

test("says in plain words that a worker was cancelled for asking permission", async (t) => {
  const asks: Step = { asks: true };
  const { config } = fixture(t, [asks, asks]);
  const output = quiet(t);
  const record = await openCase(config, TEST_ID);
  output.mock.restore();

  assert.equal(record.status, "needs-human");
  assert.match(record.reason!, /^the fixer worker was cancelled: it asked for permission/);
  assert.doesNotMatch(record.reason!, /non-interactive|tirion:/);
});

test("counts a Reviewer's rejection like a guard failure", async (t) => {
  const reviewer: Step[] = [{ answer: { verdict: "reject", reasons: ["A loose assertion."] } }, { answer: "nonsense" }];
  const { config, calls, roles, gh } = fixture(t, [GOOD, GOOD], { reviewer });
  const output = quiet(t);
  const record = await openCase(config, TEST_ID);
  output.mock.restore();

  assert.deepEqual(roles(), ["detective", "fixer", "reviewer", "fixer", "reviewer"]);
  assert.match(calls()[3].task.previousFailure, /Reviewer rejected the fix: A loose assertion\./);
  assertOnOneLine(record.reason!, "the Reviewer did not answer", "unusable");
  assert.doesNotMatch(record.reason!, /rejected/);
  assert.deepEqual([record.status, gh().prs], ["needs-human", []]);
});

test("tells the second Fixer that the Reviewer did not answer, and approves nothing", async (t) => {
  const { config, calls, roles } = fixture(t, [GOOD, GOOD], { reviewer: [{ answer: "nonsense" }] });
  const output = quiet(t);
  await openCase(config, TEST_ID);
  output.mock.restore();

  assert.deepEqual(roles().slice(0, 4), ["detective", "fixer", "reviewer", "fixer"]);
  assertOnOneLine(calls()[3].task.previousFailure, "the Reviewer did not answer: ", "unusable");
});

test("resumes a case a few minutes after it stopped, three times, and then asks a human", async (t) => {
  const { root, config, calls, id } = fixture(t, [GOOD]);
  writeFileSync(join(root, "script.json"), JSON.stringify({ detective: [{ answer: {} }], fixer: [] }));
  const output = quiet(t);
  await assert.rejects(openCase(config, TEST_ID), /unusable/);
  await resumeStranded(config);
  assert.equal(calls().length, 1, "it stopped a moment ago");

  const passTime = () => writeCase(root, readCase(root, id)!, new Date(Date.now() - 10 * 60_000).toISOString());
  for (let resume = 1; resume <= 3; resume += 1) {
    assert.equal(readCase(root, id)!.status, "open");
    passTime();
    await resumeStranded(config);
  }
  passTime();
  await resumeStranded(config);
  output.mock.restore();

  const record = readCase(root, id)!;
  assert.deepEqual([record.status, record.resumes, calls().length], ["needs-human", 3, 4]);
  assert.match(record.reason!, /detective worker's answer is unusable/);
});

test("cuts a new case's branch from the target, under another name when the remote's has moved on", async (t) => {
  const { config, git, gh, id, worktree } = fixture(t, [GOOD]);
  const theirs = git("commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", "theirs");
  git("push", "-q", "origin", `${theirs}:refs/heads/nightjar/${id}`);
  // What an earlier case left here, behind the target branch.
  git("branch", `nightjar/${id}-2`);
  git("commit", "-q", "--allow-empty", "-m", "later");
  const commit = headCommit(config.target);
  const ledger = openLedger(ledgerFile(config));
  for (const record of ledger.read()) ledger.append({ ...record, run: record.run + 8, commit });
  const output = quiet(t);
  const record = await openCase(config, TEST_ID);
  output.mock.restore();

  assert.deepEqual([record.status, record.branch], ["verified", `nightjar/${id}-2`]);
  assert.equal(gh().prs[0]!.head, `nightjar/${id}-2`);
  const parent = execFileSync("git", ["-C", worktree, "rev-parse", "HEAD~1"], { encoding: "utf8" }).trim();
  assert.equal(parent, commit);
});

const SECOND: Step = { files: { "src/note.txt": "clean\n" }, answer: { changed: "the smell", why: "tidier" } };

test("sends a failed SonarQube check back to the Fixer once and adds a commit", async (t) => {
  const checks = [[sonar("pending")], [sonar("fail")], [sonar("pass")]];
  const { config, calls, gh, pushed } = fixture(t, [GOOD, SECOND], { checks });
  const output = quiet(t);
  const record = await openCase(config, TEST_ID);
  output.mock.restore();

  assert.deepEqual([record.status, record.sonar, record.reason], ["verified", "passed", undefined]);
  assert.match(calls()[3].task.previousFailure, /SonarQube check failed \(https:\/\/sonar.example\/fail\): Quality gate/);
  assert.equal(pushed("rev-list", "--count", "--end-of-options"), "3", "the suite, the fix and the second fix");
  assert.equal(gh().prs.length, 1);
});

for (const [name, checks, fixAttempts, outcome, reason] of [
  ["a check that fails twice", [[sonar("fail")]], 2, "failed", /SonarQube check failed: https/],
  ["a check with no second attempt", [[sonar("fail")]], 1, "failed", /SonarQube check failed/],
  ["a check that never finishes", [[sonar("pending")]], 2, "timed-out", /SonarQube check timed-out/],
  ["no check at all", [[]], 2, "absent", /SonarQube check absent/],
] as const) {
  test(`leaves the pull request open and asks a human after ${name}`, async (t) => {
    const options = { checks: checks.map((poll) => [...poll]) };
    const { config, gh } = fixture(t, [GOOD, SECOND], options);
    config.budgets.fixAttempts = fixAttempts;
    config.sonar.waitMinutes = 0.005;
    const output = quiet(t);
    const record = await openCase(config, TEST_ID);
    output.mock.restore();

    assert.deepEqual([record.status, record.sonar], ["needs-human", outcome]);
    assert.match(record.reason!, reason);
    assert.deepEqual(gh().prs.map((pr) => pr.state), ["OPEN"]);
    assert.ok(!gh().calls.includes("pr merge") && !gh().calls.includes("pr close"));
  });
}

test("says why when the fix that answers SonarQube fails its checks", async (t) => {
  const skipping: Step = { files: { "test/zone.test.js": TEST_FILE.replace("it(", "it.skip(") }, answer: SECOND.answer };
  const { config } = fixture(t, [GOOD, skipping], { checks: [[sonar("fail")]] });
  const output = quiet(t);
  const record = await openCase(config, TEST_ID);
  output.mock.restore();

  assert.equal(record.status, "needs-human");
  assert.match(record.reason!, /SonarQube failed, and so did the second fix: guard rule/);
});

test("starts over, from a fresh branch, for a case of an older commit", async (t) => {
  const { root, config, git, id, worktree } = fixture(t, [GOOD]);
  const output = quiet(t);
  await openCase(config, TEST_ID);
  git("commit", "-q", "--allow-empty", "-m", "later");
  git("push", "-q", "origin", `:nightjar/${id}`);
  const ledger = openLedger(ledgerFile(config));
  const commit = headCommit(config.target);
  for (const record of ledger.read()) ledger.append({ ...record, run: record.run + 8, commit });
  const record = await openCase(config, TEST_ID);
  output.mock.restore();

  assert.deepEqual([record.commit, record.status], [commit, "verified"]);
  const parent = execFileSync("git", ["-C", worktree, "rev-parse", "HEAD~1"], { encoding: "utf8" }).trim();
  assert.equal(parent, commit);
  assert.deepEqual(listCases(root).length, 1);
});

test("stops at a failed diagnosis, resumes it, and lists the case on the command line", async (t) => {
  const { root, config, calls } = fixture(t, [GOOD]);
  const scriptFile = join(root, "script.json");
  const script = readFileSync(scriptFile, "utf8");
  writeFileSync(scriptFile, JSON.stringify({ detective: [{ answer: {} }], fixer: [] }));
  const output = quiet(t);
  await assert.rejects(openCase(config, TEST_ID), /detective worker's answer is unusable/);
  await assert.rejects(resumeCases(config), /detective worker's answer is unusable/);
  writeFileSync(scriptFile, script);
  const [record] = await resumeCases(config);
  output.mock.restore();

  assert.equal(record!.status, "verified");
  assert.deepEqual(calls().map((call) => call.role), ["detective", "detective", "detective", "fixer", "reviewer"]);
  const nightjar = (...args: string[]) =>
    execFileSync(process.execPath, [CLI, ...args, "--config", join(root, "nightjar.config.json")], {
      cwd: root,
      encoding: "utf8",
      stdio: "pipe",
    });
  assert.match(nightjar("case", "list"), /^verified +record +test\/zone\.test\.js::zone > holds$/m);
  assert.equal(nightjar("case", "resume"), "No cases.\n");
  assert.throws(() => nightjar("case", "open"), /usage: nightjar/);
});

test("asks again without the schema when the worker's model cannot enforce one", async (t) => {
  const { root, config, calls } = fixture(t, [GOOD]);
  const wrapper = join(root, "no-schema.ts");
  writeFileSync(
    wrapper,
    `if (process.argv.includes("--output-schema")) {
  console.error("error: cli: --output-schema is not supported for this model");
  process.exit(2);
}
await import(${JSON.stringify(STAND_IN)});\n`,
  );
  config.worker.command = [process.execPath, wrapper, join(root, "script.json")];
  config.worker.outputSchema = true;
  const output = quiet(t);
  const record = await openCase(config, TEST_ID);
  output.mock.restore();

  assert.equal(record.status, "verified");
  assert.equal(calls().length, 3);
});

test("opens a case only for a flaky test", async (t) => {
  const { config } = fixture(t, [GOOD]);
  await assert.rejects(openCase(config, "test/zone.test.js::nothing"), /has not failed/);
  assert.deepEqual(await resumeCases(config), []);
});

async function until(done: () => boolean): Promise<void> {
  for (let waited = 0; !done(); waited += 50) {
    assert.ok(waited < 30_000, "timed out waiting");
    await sleep(50);
  }
}

test("resumes a case killed during fix without diagnosing again", async (t) => {
  const marker = "hung.pid";
  const { root, config, calls, git } = fixture(t, [{ ...GOOD, hangOnce: join(tempDir(t), marker) }]);
  const pidFile = JSON.parse(readFileSync(join(root, "script.json"), "utf8")).fixer[0].hangOnce as string;
  const args = [CLI, "case", "open", TEST_ID, "--config", join(root, "nightjar.config.json")];
  const nightjar = spawn(process.execPath, args, { cwd: root, stdio: "ignore" });
  const exited = new Promise((done) => nightjar.once("exit", done));
  await until(() => existsSync(pidFile) && readFileSync(pidFile, "utf8") !== "");
  nightjar.kill("SIGKILL");
  await exited;
  // SIGKILL leaves the worker, which leads its own process group, running: the resume stops it.
  const orphan = Number(readFileSync(pidFile, "utf8"));
  t.after(() => {
    try {
      process.kill(orphan, "SIGKILL");
    } catch {
      // Already stopped, as it should be.
    }
  });
  assert.deepEqual(listCases(root).map((entry) => [entry.status, entry.step]), [["open", "fix"]]);
  git("status");

  const output = quiet(t);
  const [record] = await resumeCases(config);
  output.mock.restore();

  assert.equal(record!.status, "verified");
  assert.deepEqual(calls().map((call) => call.role), ["detective", "fixer", "fixer", "reviewer"]);
  const sessions = readFileSync(join(root, "state", "subagent-sessions.json"), "utf8");
  assert.doesNotMatch(sessions, /"status": "running"/);
  await until(() => {
    try {
      return !process.kill(orphan, 0);
    } catch {
      return true;
    }
  });
});

test("stops the worker when Nightjar is told to stop", async (t) => {
  const pidFile = join(tempDir(t), "hung.pid");
  const { root } = fixture(t, [{ ...GOOD, hangOnce: pidFile }]);
  const args = [CLI, "case", "open", TEST_ID, "--config", join(root, "nightjar.config.json")];
  const nightjar = spawn(process.execPath, args, { cwd: root, stdio: "ignore" });
  const exited = new Promise((done) => nightjar.once("exit", done));
  await until(() => existsSync(pidFile) && readFileSync(pidFile, "utf8") !== "");
  nightjar.kill("SIGTERM");
  await exited;
  const pid = Number(readFileSync(pidFile, "utf8"));
  await until(() => {
    try {
      return !process.kill(pid, 0);
    } catch {
      return true;
    }
  });
  assert.match(readFileSync(join(root, "state", "subagent-sessions.json"), "utf8"), /"status": "cancelled"/);
});
