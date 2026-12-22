import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { after, test, type TestContext } from "node:test";
import { openCase, resumeCases } from "../src/case.ts";
import { listCases, slugFor } from "../src/casefile.ts";
import { parseConfig } from "../src/config.ts";
import { ledgerFile } from "../src/hunt.ts";
import { openLedger } from "../src/ledger.ts";
import { headCommit } from "../src/target.ts";
import type { Script, Step } from "./fixtures/stand-in-worker.ts";
import { rawConfig, runRecord, tempDir } from "./helpers.ts";

const STAND_IN = resolve("test/fixtures/stand-in-worker.ts");
const CLI = resolve("src/cli.ts");

/** The suite's one test fails in the time zone that `src/zone.txt` names. */
const RUN_SUITE = `
const { readFileSync, writeFileSync } = require("node:fs");
const junit = process.argv[4] ?? process.env.JUNIT_FILE;
const bad = readFileSync("src/zone.txt", "utf8").trim() === process.env.TZ;
writeFileSync(junit, '<testsuite><testcase classname="test/zone.test.js" name="zone &gt; holds">' +
  (bad ? '<failure message="wrong zone"/>' : '') + '</testcase></testsuite>');
process.exit(bad ? 1 : 0);
`;

const TEST_FILE = `describe("zone", () => {
  it("holds", () => {
    expect(zone()).toBe("here");
  });
});
`;

const TEST_ID = "test/zone.test.js::zone > holds";

// Omega encrypts its stores with a key in its home: keep the tests out of the user's, and readable.
const omegaHome = mkdtempSync(join(tmpdir(), "nightjar-omega-"));
process.env.OMEGA_HOME = omegaHome;
process.env.OMEGA_STORE_ENCRYPTION = "off";
after(() => rmSync(omegaHome, { recursive: true, force: true }));

const DIAGNOSIS = {
  category: "time zone",
  rootCause: "The code reads the local zone. It should not.",
  fixBelongs: "code",
  plan: "Use UTC.",
  files: ["src/zone.txt"],
  confidence: 0.9,
};

const GOOD: Step = { files: { "src/zone.txt": "nowhere\n" }, answer: { changed: "the zone", why: "no zone fails" } };
const SKIPS: Step = {
  files: { "test/zone.test.js": TEST_FILE.replace("it(", "it.skip(") },
  answer: { changed: "skipped it", why: "green" },
};
const USELESS: Step = { files: { "src/note.txt": "hm\n" }, answer: { changed: "a note", why: "hope" } };

function fixture(t: TestContext, fixer: Step[]) {
  const root = tempDir(t);
  const target = join(root, "target");
  for (const folder of ["src", "test"]) mkdirSync(join(target, folder), { recursive: true });
  writeFileSync(join(target, "suite.js"), RUN_SUITE);
  writeFileSync(join(target, "one.js"), RUN_SUITE);
  writeFileSync(join(target, "src", "zone.txt"), "America/Los_Angeles\n");
  writeFileSync(join(target, "test", "zone.test.js"), TEST_FILE);
  writeFileSync(join(target, ".gitignore"), "node_modules/\n");
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", target, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args]);
  git("init", "-q", "-b", "main");
  git("add", ".");
  git("commit", "-q", "-m", "suite");

  const scriptFile = join(root, "script.json");
  const script: Script = { detective: [{ answer: DIAGNOSIS }], fixer };
  writeFileSync(scriptFile, JSON.stringify(script));
  const raw = {
    ...rawConfig(),
    install: ["node", "-e", "require('fs').mkdirSync('node_modules')"],
    verify: { testRuns: 3, suiteRuns: 2 },
    worker: { command: [process.execPath, STAND_IN, scriptFile], timeoutSeconds: 60 },
  };
  writeFileSync(join(root, "nightjar.config.json"), JSON.stringify(raw));
  const config = parseConfig(raw, root);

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
  return { root, config, git, calls, id, worktree, target };
}

const quiet = (t: TestContext) => t.mock.method(process.stdout, "write", () => true);

test("takes a case to verified and leaves the target alone", async (t) => {
  const { root, config, calls, id, worktree, target } = fixture(t, [GOOD]);
  process.env.NIGHTJAR_TEST_SECRET = "hidden";
  t.after(() => delete process.env.NIGHTJAR_TEST_SECRET);
  const output = quiet(t);
  const record = await openCase(config, TEST_ID);
  const again = await openCase(config, TEST_ID);
  output.mock.restore();

  assert.deepEqual([record.status, record.step, again.status], ["verified", "record", "verified"]);
  const [detective, fixer, ...more] = calls();
  assert.deepEqual(more, []);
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
  assert.match(sessions, /nightjar-detective[\s\S]*nightjar-fixer/);
  assert.ok(existsSync(join(root, "state", "cases", id, "checkpoint.json")));
  assert.deepEqual(listCases(root).map((entry) => entry.status), ["verified"]);
});

test("gives the Fixer the guard's reason and accepts its second fix", async (t) => {
  const { config, calls, worktree } = fixture(t, [SKIPS, GOOD]);
  const output = quiet(t);
  const record = await openCase(config, TEST_ID);
  output.mock.restore();

  assert.equal(record.status, "verified");
  assert.deepEqual(calls().map((call) => call.role), ["detective", "fixer", "fixer"]);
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
  assert.match(calls()[2].task.previousFailure, /test run 1 of 3 \(America\/Los_Angeles.*wrong zone/);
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
  assert.deepEqual(calls().map((call) => call.role), ["detective", "detective", "detective", "fixer"]);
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
  const output = quiet(t);
  const record = await openCase(config, TEST_ID);
  output.mock.restore();

  assert.equal(record.status, "verified");
  assert.equal(calls().length, 2);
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
  assert.deepEqual(calls().map((call) => call.role), ["detective", "fixer", "fixer"]);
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
