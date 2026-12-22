#!/usr/bin/env node
import { parseArgs } from "node:util";
import { loadConfig, type Config } from "./config.ts";
import { hunt, ledgerFile } from "./hunt.ts";
import { openLedger } from "./ledger.ts";
import { formatTriage } from "./table.ts";
import { headCommit } from "./target.ts";
import { triage } from "./triage.ts";

const USAGE = `usage: nightjar hunt --runs N [--config file]
       nightjar triage [--config file]`;

function printTriage(config: Config): void {
  const records = openLedger(ledgerFile(config)).read();
  const result = triage(records, headCommit(config.target), config.thresholds);
  console.log(formatTriage(result, config.settings));
}

async function main(argv: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { runs: { type: "string" }, config: { type: "string", default: "nightjar.config.json" } },
  });
  const command = positionals.length === 1 ? positionals[0] : undefined;
  if (command === "triage") return printTriage(loadConfig(values.config));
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
