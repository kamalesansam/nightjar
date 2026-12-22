import assert from "node:assert/strict";
import { test } from "node:test";
import { heartbeatLine, linesWritten, startHeartbeat, type Counts } from "../src/heartbeat.ts";

const COUNTS: Counts = {
  runs: 1412,
  flaky: 6,
  openPullRequests: 4,
  needHuman: 1,
  soakRuns: 3120,
  soakFailures: 0,
  sessions: 14,
  sessionBudget: 40,
};
const MINUTE = 60_000;

test("sums the night up on one line", () => {
  assert.equal(
    heartbeatLine(150 * MINUTE, 225 * MINUTE, COUNTS),
    "2 h 30 min in, 3 h 45 min left: 1412 runs, 6 flaky tests, 4 pull requests open, 1 case needs a human, " +
      "3120 soak runs with 0 failures, 14 of 40 worker sessions used",
  );
});

/** A night of six hours that started `minutes` ago, with what its log holds. */
async function beatAt(minutes: number, written: string[]) {
  const startedAt = Date.now() - minutes * MINUTE;
  const lines: string[] = [];
  const heartbeat = startHeartbeat({
    startedAt,
    deadline: startedAt + 360 * MINUTE,
    intervalMs: 30 * MINUTE,
    written: written.join("\n"),
    log: (step, message) => lines.push(`${new Date().toISOString()} [${step}] ${message}`),
    count: async () => COUNTS,
  });
  await Promise.all([heartbeat.beat(), heartbeat.beat()]);
  heartbeat.stop();
  return { lines, startedAt };
}

test("neither repeats nor leaves out a line after a restart", async () => {
  const first = await beatAt(65, []);
  assert.deepEqual(
    first.lines.map((line) => line.split(": ")[0]!.split("[heartbeat] ")[1]),
    ["30 min in, 5 h 30 min left", "1 h 0 min in, 5 h 0 min left"],
  );
  // The same night later, in a new process: it goes on at the third line.
  const second = await beatAt(95, first.lines);
  assert.equal(second.lines.length, 1);
  assert.match(second.lines[0]!, /1 h 30 min in/);
});

test("counts only the lines of this night, and stops at its end", async () => {
  const earlier = "2000-01-01T00:00:00.000Z [heartbeat] 30 min in";
  assert.equal(linesWritten(`${earlier}\n`, Date.now()), 0);
  assert.equal((await beatAt(1000, [earlier])).lines.length, 12);
});

test("tries a line again when the counting failed", async () => {
  const lines: string[] = [];
  let calls = 0;
  const heartbeat = startHeartbeat({
    startedAt: Date.now() - 31 * MINUTE,
    deadline: Date.now() + MINUTE,
    intervalMs: 30 * MINUTE,
    written: "",
    log: (step) => lines.push(step),
    count: async () => {
      calls += 1;
      if (calls === 1) throw new Error("busy");
      return COUNTS;
    },
  });
  await heartbeat.beat();
  await heartbeat.beat();
  heartbeat.stop();
  assert.deepEqual(lines, ["night", "heartbeat"]);
});
