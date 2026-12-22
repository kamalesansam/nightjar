#!/usr/bin/env node
import { parseArgs } from "node:util";
import { openCase, resumeCases } from "./case.ts";
import { listCases, type Case } from "./casefile.ts";
import { loadConfig, type Config } from "./config.ts";
import { hunt, ledgerFile } from "./hunt.ts";
import { openLedger } from "./ledger.ts";
import { formatRegistry, formatStatus, runNight } from "./night.ts";
import { formatTriage } from "./table.ts";
import { headCommit } from "./target.ts";
import { childPath } from "./tools.ts";
import { triage } from "./triage.ts";

const USAGE = `usage: nightjar night --hours H [--config file]
       nightjar status [--config file]
       nightjar registry [--config file]
       nightjar hunt --runs N [--config file]
       nightjar triage [--config file]
       nightjar case open <test-id> [--config file]
       nightjar case list [--config file]
       nightjar case resume [--config file]`;

function printCases(cases: Case[]): void {
  if (cases.length === 0) return console.log("No cases.");
  for (const { status, step, testId, reason } of cases) {
    console.log(`${status.padEnd(11)}  ${step.padEnd(16)}  ${testId}${reason ? `\n    ${reason}` : ""}`);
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

async function main(argv: string[]): Promise<void> {
  // Finds the tools at start-up, before any work.
  childPath();
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      runs: { type: "string" },
      hours: { type: "string" },
      config: { type: "string", default: "nightjar.config.json" },
    },
  });
  if (positionals[0] === "case") return caseCommand(loadConfig(values.config), positionals.slice(1));
  const command = positionals.length === 1 ? positionals[0] : undefined;
  if (command === "triage") return printTriage(loadConfig(values.config));
  if (command === "status") return console.log(formatStatus(loadConfig(values.config)));
  if (command === "registry") return console.log(await formatRegistry(loadConfig(values.config)));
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
