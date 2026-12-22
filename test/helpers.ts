import assert from "node:assert/strict";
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

/** Text to find. A pattern here has no wildcard: the gap between two parts is what stands for one. */
type Part = string | RegExp;

function inOrder(text: string, parts: Part[]): boolean {
  let from = 0;
  for (const part of parts) {
    if (typeof part === "string") {
      const at = text.indexOf(part, from);
      if (at < 0) return false;
      from = at + part.length;
    } else {
      const search = new RegExp(part.source, `${part.flags}g`);
      search.lastIndex = from;
      if (!search.exec(text)) return false;
      from = search.lastIndex;
    }
  }
  return true;
}

const onOneLine = (text: string, parts: Part[]): boolean => text.split("\n").some((line) => inOrder(line, parts));

/** The parts appear in this order, as `a[\s\S]*b` would say with backtracking. */
export function assertInOrder(text: string, ...parts: Part[]): void {
  assert.ok(inOrder(text, parts), `not found in this order: ${parts.join(", ")}\n${text}`);
}

/** The parts appear in this order on one line, as `a.*b` would say. */
export function assertOnOneLine(text: string, ...parts: Part[]): void {
  assert.ok(onOneLine(text, parts), `not found on one line: ${parts.join(", ")}\n${text}`);
}

/** For `assert.throws`: the error has the parts, in this order, on one line. */
export const saying =
  (...parts: Part[]) =>
  (error: unknown): boolean =>
    onOneLine(String(error), parts);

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
