import { createSandbox } from "./fixtures/sandbox.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test, type TestContext } from "node:test";
import { parseConfig } from "../src/config.ts";
import { writeNight } from "../src/night.ts";
import { reportFile } from "../src/report.ts";
import { assertInOrder, tempDir } from "./helpers.ts";

const CLI = resolve("src/cli.ts");

function fixture(t: TestContext) {
  const sandbox = createSandbox(tempDir(t));
  const config = parseConfig(sandbox.raw, sandbox.root);
  const nightjar = (...args: string[]): string =>
    execFileSync(process.execPath, [CLI, ...args, "--config", sandbox.configFile], {
      cwd: sandbox.root,
      encoding: "utf8",
      stdio: "pipe",
    });
  return { ...sandbox, config, nightjar };
}

test("triage prints the table of the runs a hunt made", (t) => {
  const { nightjar } = fixture(t);
  nightjar("hunt", "--runs", "4");
  assertInOrder(nightjar("triage"), "4 runs", "status", "flaky", "test/zone.test.js::zone > holds");
});

test("report writes the last night's report again, and posts it as one issue", (t) => {
  const { root, config, nightjar, gh } = fixture(t);
  assert.throws(() => nightjar("report"), /No night has run/);
  writeNight(root, {
    night: "2026-12-22",
    startedAt: "2026-12-22T01:00:00.000Z",
    deadline: "2026-12-22T02:00:00.000Z",
    endedAt: "2026-12-22T02:00:00.000Z",
    finished: true,
    workerSessions: 0,
    restarts: [],
    regressions: [],
    errors: [],
    passedOver: [],
  });
  const file = reportFile(config.root, "2026-12-22");

  const printed = nightjar("report");
  assertInOrder(printed, "# Nightjar morning report, 2026-12-22", `Written to ${file}`);
  assert.ok(printed.startsWith(readFileSync(file, "utf8")));
  assert.equal(gh().issues, undefined);

  assertInOrder(nightjar("report", "--issue"), "Issue: https://github.example/owner/shop/issues/1");
  assertInOrder(nightjar("report", "--issue"), "Issue: https://github.example/owner/shop/issues/1");
  assert.equal(gh().issues!.length, 1);
  assert.equal(gh().issues![0]!.title, "Nightjar morning report, 2026-12-22");
});

test("no command, help and --help print the commands and exit 0", (t) => {
  const { root } = fixture(t);
  for (const args of [[], ["help"], ["--help"], ["night", "--help"]]) {
    const printed = execFileSync(process.execPath, [CLI, ...args], { cwd: root, encoding: "utf8" });
    assertInOrder(printed, "usage: nightjar", "nightjar night --hours H", "nightjar case resume");
  }
});

test("an unknown command prints the same and exits 2, a known one used wrongly exits 1", (t) => {
  const { nightjar } = fixture(t);
  assert.throws(() => nightjar("nothing"), { status: 2, stderr: /usage: nightjar/ });
  for (const args of [["night"], ["hunt", "--runs", "0"], ["status", "extra"]]) {
    assert.throws(() => nightjar(...args), { status: 1, stderr: /usage: nightjar/ }, args.join(" "));
  }
});
