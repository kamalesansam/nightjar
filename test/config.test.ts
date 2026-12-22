import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { loadConfig, parseConfig } from "../src/config.ts";
import { childPath, resolveTool } from "../src/tools.ts";
import { rawConfig, saying, tempDir } from "./helpers.ts";

test("loads the shipped config and resolves the target beside the repository", () => {
  const config = loadConfig("nightjar.config.json");
  assert.equal(config.target.path, resolve("../nightjar-sample-shop"));
  assert.deepEqual(config.test.command, ["npm", "run", "test:junit"]);
  assert.deepEqual(config.settings.load, [false, true]);
  assert.deepEqual([config.thresholds.surveyRuns, config.report.issue], [150, true]);
});

const invalid: [string, (raw: any) => void, RegExp][] = [
  ["a missing section", (raw) => delete raw.target, /"target" must be an object/],
  ["an empty path", (raw) => (raw.target.path = ""), /"target.path" must be a non-empty string/],
  ["a bad slug", (raw) => (raw.target.repo = "shop"), /"target.repo" must be a GitHub slug/],
  ["a command that is a string", (raw) => (raw.test.command = "npm test"), /"test.command" must be a non-empty array/],
  ["a template without {junit}", (raw) => delete raw.test.env.JUNIT_FILE, /uses \{junit\}/],
  ["an unknown time zone", (raw) => (raw.settings.timeZones = ["Mars/Base"]), /not "Mars\/Base"/],
  ["a load that is not a flag", (raw) => (raw.settings.load = ["on"]), /"settings.load\[0\]" must be true or false/],
  ["a fractional batch", (raw) => (raw.batchSize = 1.5), /"batchSize" must be a whole number/],
  ["a rate above 1", (raw) => (raw.thresholds.maxRate = 99), /"thresholds.maxRate" must be a number from 0 to 1/],
  ["crossed rates", (raw) => (raw.thresholds.minRate = 1), /no higher than thresholds.maxRate/],
  ["a fractional verify count", (raw) => (raw.verify = { minRuns: 0.5 }), /"verify.minRuns" must be a whole/],
  ["a cap under the floor", (raw) => (raw.verify = { maxRuns: 10 }), /"verify.maxRuns" must be no lower/],
  ["an empty survey", (raw) => (raw.thresholds.surveyRuns = 0), /"thresholds.surveyRuns" must be a whole/],
  ["an issue setting that is not a flag", (raw) => (raw.report = { issue: "yes" }), /"report.issue" must be true/],
  ["a heartbeat of nothing", (raw) => (raw.heartbeatMinutes = 0), /"heartbeatMinutes" must be a number above 0/],
  ["a certain luck", (raw) => (raw.verify = { maxLuck: 1 }), /"verify.maxLuck" must be above 0 and below 1/],
  ["an empty soak batch", (raw) => (raw.soak = { batchRuns: 0 }), /"soak.batchRuns" must be a whole/],
  ["a schedule without a time", (raw) => (raw.schedule = { at: "11pm" }), /"schedule.at" must be a time/],
  ["a shift longer than a day", (raw) => (raw.schedule = { hours: 24 }), /"schedule.hours" must be 23 or less/],
  ["a zero budget", (raw) => (raw.budgets.huntMinutes = 0), /"budgets.huntMinutes" must be a number above 0/],
];

for (const [name, spoil, message] of invalid) {
  test(`rejects ${name}`, () => {
    const raw = rawConfig();
    spoil(raw);
    assert.throws(() => parseConfig(raw, "/root"), message);
  });
}

test("defaults the case settings and lets NIGHTJAR_WORKER replace the worker", (t) => {
  t.after(() => delete process.env.NIGHTJAR_WORKER);
  delete process.env.NIGHTJAR_WORKER;
  const config = parseConfig(rawConfig(), "/root");
  assert.deepEqual(config.install, ["npm", "ci"]);
  const verify = { minRuns: 40, maxRuns: 600, maxLuck: 0.05 };
  assert.deepEqual([config.thresholds.surveyRuns, config.report, config.heartbeatMinutes], [60, { issue: false }, 30]);
  assert.deepEqual([config.verify, config.soak, config.worker.command], [verify, { batchRuns: 20 }, ["tirion"]]);
  process.env.NIGHTJAR_WORKER = '["node","x.ts"]';
  assert.deepEqual(parseConfig(rawConfig(), "/root").worker.command, ["node", "x.ts"]);
  process.env.NIGHTJAR_WORKER = "node x.ts";
  assert.throws(() => parseConfig(rawConfig(), "/root"), /"NIGHTJAR_WORKER" must be a JSON array/);
});

test("takes a tool's path from the config, when it is an executable file", (t) => {
  const dir = tempDir(t);
  const program = join(dir, "gh");
  writeFileSync(program, "#!/bin/sh\n", { mode: 0o755 });
  const plain = join(dir, "notes");
  writeFileSync(plain, "", { mode: 0o644 });
  const parse = (tools: unknown) => parseConfig({ ...rawConfig(), tools }, "/root");

  parse({ gh: program });
  assert.equal(resolveTool("gh"), program);
  assert.ok(childPath().split(":").includes(dir));
  for (const bad of ["gh", "./gh", plain, dir, join(dir, "none")]) {
    assert.throws(() => parse({ gh: bad }), /"tools.gh" must be the absolute path of an executable file/, bad);
  }
  assert.throws(() => parse({ node: program }), /"tools.node" must be left out/);
  // A config without the map goes back to what PATH holds.
  parseConfig(rawConfig(), "/root");
  assert.ok(!childPath().split(":").includes(dir));
});

test("says which file cannot be read", (t) => {
  const file = join(tempDir(t), "nightjar.config.json");
  assert.throws(() => loadConfig(file), saying("cannot read ", "nightjar.config.json"));
  writeFileSync(file, "{ nope");
  assert.throws(() => loadConfig(file), /cannot read/);
});
