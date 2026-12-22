import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { openLedger } from "../src/ledger.ts";
import { runRecord, tempDir } from "./helpers.ts";

test("starts at run 1 and reads runs back in order", (t) => {
  const file = join(tempDir(t), "state", "ledger.jsonl");
  const ledger = openLedger(file);
  assert.deepEqual(ledger.read(), []);
  assert.equal(ledger.nextRun(), 1);
  ledger.append(runRecord({ a: "passed" }));
  ledger.append(runRecord({ a: "failed" }, { run: 2 }));
  assert.equal(openLedger(file).nextRun(), 3);
  assert.deepEqual(openLedger(file).read().map((record) => record.tests[0]!.status), ["passed", "failed"]);
});

test("drops a line cut off by a kill, then appends after the last whole one", (t) => {
  const file = join(tempDir(t), "ledger.jsonl");
  const ledger = openLedger(file);
  ledger.append(runRecord({}));
  appendFileSync(file, '{"run":2,"night":"é');
  assert.equal(ledger.nextRun(), 2);
  ledger.append(runRecord({}, { run: 2 }));
  assert.deepEqual(ledger.read().map((record) => record.run), [1, 2]);
  assert.equal(readFileSync(file, "utf8").split("\n").length, 3);
});

test("reports a damaged line and an unreadable file", (t) => {
  const dir = tempDir(t);
  const file = join(dir, "ledger.jsonl");
  writeFileSync(file, "not json\n");
  assert.throws(() => openLedger(file).read(), /line 1 is not valid JSON/);
  mkdirSync(join(dir, "folder"));
  assert.throws(() => openLedger(join(dir, "folder")).read(), /EISDIR/);
});
