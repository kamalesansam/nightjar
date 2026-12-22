import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import type { TestStatus } from "../src/junit.ts";
import type { RunRecord } from "../src/ledger.ts";

export function tempDir(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "nightjar-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

export const rawConfig = () => ({
  target: { path: "target", repo: "owner/shop", branch: "main" },
  test: {
    command: ["node", "suite.js"],
    env: { SEED: "{seed}", JUNIT_FILE: "{junit}" },
    one: { command: ["node", "one.js", "{file}", "{name}", "{junit}"] },
  },
  settings: { timeZones: ["UTC", "America/Los_Angeles"], load: [false] },
  batchSize: 2,
  thresholds: { minFailures: 1, minPasses: 5, minRuns: 20, minRate: 0.01, maxRate: 0.99 },
  budgets: { runTimeoutSeconds: 30, huntMinutes: 5 },
});

/** A ledger record whose tests are given as `{ name: status }`. */
export function runRecord(tests: Record<string, TestStatus>, fields: Partial<RunRecord> = {}): RunRecord {
  return {
    run: 1,
    night: "2026-12-22",
    commit: "abc",
    startedAt: "2026-12-22T00:00:00.000Z",
    durationMs: 1,
    seed: 1,
    timeZone: "UTC",
    load: false,
    exitCode: 0,
    timedOut: false,
    tests: Object.entries(tests).map(([name, status]) => ({ id: name, file: "a.test.ts", name, status, durationMs: 1 })),
    ...fields,
  };
}

/**
 * Keeps Nightjar's log lines off the screen. Only those: the test runner reports on stdout too, and
 * may do so while the test is running.
 */
export function quiet(t: TestContext) {
  const write = process.stdout.write.bind(process.stdout);
  return t.mock.method(process.stdout, "write", (chunk: string | Uint8Array, ...rest: never[]) =>
    typeof chunk === "string" && /^\d{4}-\d\d-\d\dT/.test(chunk) ? true : write(chunk, ...rest),
  );
}
