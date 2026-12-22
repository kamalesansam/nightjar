#!/usr/bin/env node
/**
 * Starts a night, kills it with SIGKILL while a case is inside `fix`, starts it again, and prints what
 * happened. By default it uses a throwaway target and the stand-in worker; `--real` uses the config
 * of the folder it is run in, with real workers and real pull requests.
 *
 *   node scripts/pull-the-plug.ts [--real] [--hours H] [--config file]
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    real: { type: "boolean", default: false },
    hours: { type: "string" },
    config: { type: "string", default: "nightjar.config.json" },
  },
});
const CLI = resolve(import.meta.dirname, "../src/cli.ts");

/** The stand-in worker hangs in its first fix, until it is killed. */
async function standInTarget(): Promise<{ configFile: string; inFix: () => boolean }> {
  // First, so that Omega's home is the throwaway one before Omega loads.
  const { createSandbox, GOOD } = await import("../test/fixtures/sandbox.ts");
  const root = mkdtempSync(join(tmpdir(), "nightjar-plug-"));
  process.on("exit", () => rmSync(root, { recursive: true, force: true }));
  const hung = join(root, "hung.pid");
  const sandbox = createSandbox(root, { fixer: [{ ...GOOD, hangOnce: hung }] });
  return { configFile: sandbox.configFile, inFix: () => existsSync(hung) && readFileSync(hung, "utf8") !== "" };
}

const stand = values.real ? undefined : await standInTarget();
const { configPath, loadConfig } = await import("../src/config.ts");
// The same check the CLI makes, before the path is used for anything.
const configFile = stand?.configFile ?? configPath(values.config);
const hours = Number(values.hours ?? (values.real ? "0.5" : "0.006"));
if (!Number.isFinite(hours) || hours <= 0) throw new Error("pull-the-plug: --hours must be a number above 0");
const root = dirname(configFile);

const { listCases, caseDir, soakLine } = await import("../src/casefile.ts");
const { openLedger } = await import("../src/ledger.ts");
const { ledgerFile } = await import("../src/hunt.ts");
const { nightLog } = await import("../src/logger.ts");
const { readNight } = await import("../src/night.ts");
process.chdir(root);
const config = loadConfig(configFile);

function startNight(): { child: ChildProcess; exit: Promise<number | NodeJS.Signals | null> } {
  const args = [CLI, "night", "--hours", String(hours), "--config", configFile];
  const child = spawn(process.execPath, args, { cwd: root, stdio: ["ignore", values.real ? "inherit" : "ignore", "inherit"] });
  const exit = new Promise<number | NodeJS.Signals | null>((done) => child.once("exit", (code, signal) => done(signal ?? code)));
  return { child, exit };
}

const logText = (): string => {
  const night = readNight(root)?.night;
  const file = night ? nightLog(root, night) : undefined;
  return file && existsSync(file) ? readFileSync(file, "utf8") : "";
};

const openBefore = new Set(listCases(root).map((record) => record.id));
const logBefore = logText().length;
console.log(`pull-the-plug: starting a night of ${hours} hours`);
const first = startNight();
let ended = false;
void first.exit.then(() => (ended = true));

/** A case of this night, or one left open before it, whose Fixer is at work. */
const caseInFix = () =>
  listCases(root).find(
    (record) => record.status === "open" && record.step === "fix" && (!openBefore.has(record.id) || !stand),
  );
const workerStarted = (): boolean => /\[fixer\] worker session \S+ started/.test(logText().slice(logBefore));
while (!(caseInFix() && workerStarted() && (stand?.inFix() ?? true))) {
  if (ended) throw new Error("pull-the-plug: the night ended before any case reached fix");
  await sleep(200);
}
// A real Fixer gets a moment to start its work, so that there is something to kill.
if (!stand) await sleep(10_000);

const inFlight = caseInFix();
if (!inFlight) throw new Error("pull-the-plug: the fix finished before the plug could be pulled");
first.child.kill("SIGKILL");
await first.exit;
const checkpoint = JSON.parse(readFileSync(join(caseDir(root, inFlight.id), "checkpoint.json"), "utf8"));
const logAtKill = logText().length;
const runsAtKill = openLedger(ledgerFile(config)).read().length;
console.log(`pull-the-plug: killed with SIGKILL during "${inFlight.step}" of case ${inFlight.id}`);
console.log("pull-the-plug: starting the night again");
const second = startNight();
const outcome = await second.exit;

/** The case's steps that a part of the log says were started, or finished. */
function steps(log: string, event: "started" | "finished"): string[] {
  const pattern = new RegExp(String.raw`\[(\w+)\] case ${inFlight!.id} ${event}`, "g");
  return [...log.matchAll(pattern)].map((found) => found[1]!);
}

const log = logText();
const before = log.slice(logBefore, logAtKill);
const afterwards = log.slice(logAtKill);
const finishedBefore = steps(before, "finished");
const startedAfter = steps(afterwards, "started");
const ranAgain = steps(before, "started").filter((step) => startedAfter.includes(step));
const notAgain = finishedBefore.filter((step) => !startedAfter.includes(step));
const repeated = finishedBefore.filter((step) => startedAfter.includes(step));
const runs = openLedger(ledgerFile(config)).read().map((record) => record.run);
const unique = new Set(runs).size === runs.length;
const ending = listCases(root).find((record) => record.id === inFlight.id)!;

console.log(`
Step in flight:          ${inFlight.step}
Resumed from checkpoint: completed ${checkpoint.checkpoint.completedNodeIds.join(", ")}; next ${checkpoint.checkpoint.nextNodeIds.join(", ")}
Steps that ran again:    ${ranAgain.join(", ") || "none"}
Steps not run again:     ${notAgain.join(", ") || "none"}
Steps run after that:    ${startedAfter.filter((step) => !ranAgain.includes(step)).join(", ") || "none"}
Ledger:                  ${runsAtKill} runs at the kill, ${runs.length} now, ${unique ? "no run number repeated" : "REPEATED RUN NUMBERS"}
Case:                    ${ending.status}${ending.pr ? ` ${ending.pr.url}` : ""}${ending.reason ? ` (${ending.reason})` : ""}
Soak:                    ${soakLine(ending) ?? "not soaked"}
Restarted night exit:    ${outcome}`);

const resumed = ranAgain.includes(inFlight.step) && ending.status !== "open";
if (!unique || repeated.length > 0 || !resumed || outcome !== 0) process.exitCode = 1;
