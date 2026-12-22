import { createSandbox, sonar } from "./fixtures/sandbox.ts";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test, type TestContext } from "node:test";
import { parseConfig } from "../src/config.ts";
import { lockNight } from "../src/lock.ts";
import { readNight, writeNight } from "../src/night.ts";
import { reportFile } from "../src/report.ts";
import { dueNight, latestSlot, scheduleFile, tick } from "../src/schedule.ts";
import { quiet, rawConfig, tempDir } from "./helpers.ts";

/** 22 December 2026, local time. */
const time = (day: number, hour: number, minute = 0): Date => new Date(2026, 11, day, hour, minute);

function fixture(t: TestContext) {
  const root = tempDir(t);
  const config = parseConfig({ ...rawConfig(), schedule: { at: "23:00", hours: 6 } }, root);
  return { root, config };
}

test("the latest slot is today's once the clock has passed it, else yesterday's", () => {
  assert.deepEqual(latestSlot("23:00", time(22, 23, 30)), time(22, 23));
  assert.deepEqual(latestSlot("23:00", time(22, 22, 59)), time(21, 23));
});

test("starts one night a slot, however often it is asked, and a late one still ends on time", (t) => {
  const { root, config } = fixture(t);
  assert.match(dueNight(config, time(22, 22)) as string, /not due/);

  const late = dueNight(config, time(23, 1));
  assert.ok(typeof late !== "string");
  assert.equal(late.deadline, time(23, 5).toISOString());
  assert.equal(late.slot, time(22, 23).toISOString());
  assert.equal(JSON.parse(readFileSync(scheduleFile(root), "utf8")).lastRunAt, late.slot);

  writeNight(root, { ...late, finished: true });
  assert.match(dueNight(config, time(23, 2)) as string, /already run/);
  // The schedule file alone is enough to refuse a second night.
  writeNight(root, { ...late, startedAt: time(1, 0).toISOString(), finished: true });
  assert.match(dueNight(config, time(23, 2)) as string, /already run/);

  const next = dueNight(config, time(23, 23));
  assert.ok(typeof next !== "string");
  assert.equal(next.restarts.length, 0);
});

test("resumes a night it started, and leaves one started by hand", (t) => {
  const { root, config } = fixture(t);
  const night = dueNight(config, time(22, 23));
  assert.ok(typeof night !== "string");

  const resumed = dueNight(config, time(22, 23, 15));
  assert.ok(typeof resumed !== "string");
  assert.equal(resumed.restarts.length, 1);
  assert.equal(resumed.deadline, night.deadline);

  writeNight(root, { ...night, slot: undefined });
  assert.match(dueNight(config, time(22, 23, 15)) as string, /started by hand/);
});

test("a tick runs the due night to its report, and does nothing while a night holds the lock", async (t) => {
  const sandbox = createSandbox(tempDir(t), { checks: [[sonar("pass")]] });
  // A shift of 3.6 seconds, from the minute that has just begun.
  const now = new Date();
  now.setSeconds(0, 0);
  const at = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  const config = parseConfig({ ...sandbox.raw, schedule: { at, hours: 0.001 } }, sandbox.root);
  const output = quiet(t);
  const said = t.mock.method(console, "log", () => {});

  const lock = lockNight(sandbox.root);
  await tick(config, now);
  lock.release();
  assert.equal(readNight(sandbox.root), undefined);

  await tick(config, now);
  await tick(config, now);
  output.mock.restore();

  const night = readNight(sandbox.root)!;
  assert.equal(night.finished, true);
  assert.ok(existsSync(reportFile(sandbox.root, night.night)));
  const messages = said.mock.calls.map((call) => String(call.arguments[0]));
  assert.match(messages[0]!, /tick: a night is already running/);
  assert.match(messages[1]!, /tick: tonight's shift has already run|tick: not due/);
});
