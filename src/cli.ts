#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { openCase, resumeCases } from "./case.ts";
import { listCases, soakLine, type Case } from "./casefile.ts";
import { loadConfig, type Config } from "./config.ts";
import { hunt, ledgerFile } from "./hunt.ts";
import { openLedger } from "./ledger.ts";
import { formatRegistry, formatStatus, readNight, runNight } from "./night.ts";
import { postIssue, writeReport } from "./report.ts";
import { tick } from "./schedule.ts";
import { formatTriage } from "./table.ts";
import { headCommit } from "./target.ts";
import { childPath } from "./tools.ts";
import { triage } from "./triage.ts";

const COMMANDS = [
  ["night --hours H", "hunt and fix flaky tests for H hours"],
  ["tick", "start tonight's shift if it is due"],
  ["report [--issue]", "write the last night's report again, and post it"],
  ["status", "show the night's progress"],
  ["registry", "list the known flaky tests"],
  ["hunt --runs N", "run the suite N times and record the results"],
  ["triage", "show which tests are flaky or broken"],
  ["case open <test-id>", "open a case for one flaky test"],
  ["case list", "list the cases"],
  ["case resume", "resume the unfinished cases"],
  ["help", "print this list"],
] as const;
const WIDTH = Math.max(...COMMANDS.map(([command]) => command.length));
const USAGE = [
  "usage: nightjar <command> [--config file]",
  "",
  ...COMMANDS.map(([command, does]) => `  nightjar ${command.padEnd(WIDTH)}  ${does}`),
].join("\n");
const NAMES = new Set<string>(COMMANDS.map(([command]) => command.split(" ")[0]!));

function printCases(cases: Case[]): void {
  if (cases.length === 0) return console.log("No cases.");
  for (const record of cases) {
    const { status, step, testId, reason } = record;
    const more = [reason, soakLine(record)].filter(Boolean).map((line) => `\n    ${line}`);
    console.log(`${status.padEnd(13)}  ${step.padEnd(16)}  ${testId}${more.join("")}`);
  }
}

async function caseCommand(config: Config, [action, testId, ...rest]: string[]): Promise<void> {
  if (action === "list" && !testId) return printCases(listCases(config.root));
  if (action === "resume" && !testId) return printCases(await resumeCases(config));
  if (action === "open" && testId && rest.length === 0) return printCases([await openCase(config, testId)]);
  throw new Error(USAGE);
}

function printTriage(config: Config): void {
  const records = openLedger(ledgerFile(config)).read();
  const result = triage(records, headCommit(config.target), config.thresholds);
  console.log(formatTriage(result, config.settings));
}

/** The report of the last night, written again from its records. */
async function reportCommand(config: Config, issue: boolean): Promise<void> {
  const state = readNight(config.root);
  if (!state) throw new Error("No night has run, so there is nothing to report.");
  const file = await writeReport(config, state);
  console.log(readFileSync(file, "utf8"));
  console.log(`Written to ${file}`);
  if (!issue) return;
  const url = await postIssue(config, state.night, (step, message) => console.log(`[${step}] ${message}`));
  console.log(`Issue: ${url}`);
}

async function main(argv: string[]): Promise<void> {
  // Finds the tools at start-up, before any work.
  childPath();
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      runs: { type: "string" },
      hours: { type: "string" },
      issue: { type: "boolean", default: false },
      config: { type: "string", default: "nightjar.config.json" },
      help: { type: "boolean", default: false },
    },
  });
  const [name] = positionals;
  if (values.help || name === undefined || name === "help") return console.log(USAGE);
  if (!NAMES.has(name)) {
    console.error(USAGE);
    process.exitCode = 2;
    return;
  }
  if (positionals[0] === "case") return caseCommand(loadConfig(values.config), positionals.slice(1));
  const command = positionals.length === 1 ? positionals[0] : undefined;
  if (command === "triage") return printTriage(loadConfig(values.config));
  if (command === "status") return console.log(formatStatus(loadConfig(values.config)));
  if (command === "registry") return console.log(await formatRegistry(loadConfig(values.config)));
  if (command === "tick") return tick(loadConfig(values.config));
  if (command === "report") return reportCommand(loadConfig(values.config), values.issue);
  const hours = Number(values.hours);
  if (command === "night" && Number.isFinite(hours) && hours > 0) return runNight(loadConfig(values.config), hours);
  const runs = Number(values.runs);
  if (command === "hunt" && Number.isInteger(runs) && runs > 0) return hunt(loadConfig(values.config), runs);
  throw new Error(USAGE);
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
