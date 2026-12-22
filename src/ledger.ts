import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, truncateSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { TestRecord } from "./junit.ts";

export interface RunRecord {
  run: number;
  night: string;
  commit: string;
  startedAt: string;
  durationMs: number;
  seed: number;
  timeZone: string;
  load: boolean;
  /** Whether the test order was shuffled. Absent in records from before the setting existed: it was. */
  shuffled?: boolean;
  exitCode: number | null;
  timedOut: boolean;
  /** Why the run has no test results, when it has none. */
  error?: string;
  tests: TestRecord[];
}

export interface Ledger {
  read(): RunRecord[];
  nextRun(): number;
  append(record: RunRecord): void;
}

function content(file: string): string {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw error;
  }
}

/** The lines that were written whole. A kill during a write leaves a last line with no newline. */
function wholeLines(text: string): string {
  return text.slice(0, text.lastIndexOf("\n") + 1);
}

function parseLine(line: string, number: number, file: string): RunRecord {
  try {
    return JSON.parse(line) as RunRecord;
  } catch {
    throw new Error(`ledger: ${file} line ${number} is not valid JSON`);
  }
}

export function openLedger(file: string): Ledger {
  const read = (): RunRecord[] =>
    wholeLines(content(file))
      .split("\n")
      .slice(0, -1)
      .map((line, index) => parseLine(line, index + 1, file));

  return {
    read,
    nextRun: () => read().reduce((highest, record) => Math.max(highest, record.run), 0) + 1,
    append(record) {
      mkdirSync(dirname(file), { recursive: true });
      const text = content(file);
      const whole = wholeLines(text);
      if (whole !== text) truncateSync(file, Buffer.byteLength(whole));
      const fd = openSync(file, "a");
      try {
        writeFileSync(fd, `${JSON.stringify(record)}\n`);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
    },
  };
}
