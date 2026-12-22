import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  AgentWorkflowRunner,
  OmegaRuntime,
  ToolRegistry,
  defineWorkflow,
  inputStep,
  outputStep,
  tool,
  toolStep,
  type AgentWorkflowStreamEventHandler,
} from "@future-agi/omega-core";
import type { Config } from "./config.ts";
import { openLedger, type Ledger } from "./ledger.ts";
import { createLogger, localDate, nightLog, type Log } from "./logger.ts";
import { within } from "./paths.ts";
import { runOnce } from "./runner.ts";
import { syncTarget } from "./target.ts";
import { triage } from "./triage.ts";

export interface Hunting {
  config: Config;
  ledger: Ledger;
  night: string;
  log: Log;
  /** No run starts after this time. */
  deadline?: number;
}

export const ledgerFile = (config: Config): string => within(config.root, join("state", "ledger.jsonl"));

async function runBatch({ config, ledger, night, log, deadline = Infinity }: Hunting, commit: string, runs: number) {
  let withResults = 0;
  let done = 0;
  for (; done < runs && Date.now() < deadline; done += 1) {
    const record = await runOnce({ config, ledger, night, commit });
    const failed = record.tests.filter((test) => test.status === "failed").length;
    const outcome = record.error ?? `${record.tests.length} tests, ${failed} failed`;
    const load = record.load ? "on" : "off";
    const seconds = (record.durationMs / 1000).toFixed(1);
    log("run_batch", `run ${record.run} seed=${record.seed} tz=${record.timeZone} load=${load} ${seconds}s: ${outcome}`);
    if (record.tests.length > 0) withResults += 1;
  }
  if (done > 0 && withResults === 0) {
    throw new Error(`none of the ${done} runs produced test results; see state/reports/*.log`);
  }
  return { runs: done, withResults };
}

function huntTools(night: Hunting): ToolRegistry {
  const { config, ledger, log } = night;
  const tools = new ToolRegistry();
  tools.register(
    tool({
      name: "sync",
      description: "Check the target repository and note its commit.",
      execute: () => {
        const commit = syncTarget(config.target);
        log("sync", `${config.target.path} at ${commit}`);
        return { commit };
      },
    }),
  );
  tools.register(
    tool({
      name: "run_batch",
      description: "Run the target's test suite a number of times and record every result.",
      inputSchema: { commit: "string", runs: "number" },
      execute: ({ commit, runs }: { commit: string; runs: number }) => runBatch(night, commit, runs),
    }),
  );
  tools.register(
    tool({
      name: "triage",
      description: "Find the flaky and the broken tests of a commit.",
      inputSchema: { commit: "string" },
      execute: ({ commit }: { commit: string }) => {
        const result = triage(ledger.read(), commit, config.thresholds);
        const counts = { flaky: result.flaky.length, broken: result.broken.length, unproven: result.unproven.length };
        log("triage", `${result.runs} runs: ${counts.flaky} flaky, ${counts.broken} broken, ${counts.unproven} unproven`);
        return counts;
      },
    }),
  );
  return tools;
}

export const huntWorkflow = defineWorkflow({
  id: "nightjar-hunt",
  name: "Nightjar hunt",
  steps: [
    inputStep(),
    toolStep("sync", "sync"),
    toolStep("run_batch", "run_batch", {
      arguments: { commit: "{{nodes.sync.content.commit}}", runs: "{{input.runs}}" },
    }),
    toolStep("triage", "triage", { arguments: { commit: "{{nodes.sync.content.commit}}" } }),
    outputStep("final", { inputFrom: "nodes.triage.content" }),
  ],
}).workflow;

/** Writes to a temp file and renames it, so a kill mid-write keeps the previous checkpoint. */
export function checkpointSaver(dir: string): AgentWorkflowStreamEventHandler {
  return (event) => {
    if (event.kind !== "workflow.checkpointed") return;
    mkdirSync(dir, { recursive: true });
    const file = join(dir, "checkpoint.json");
    writeFileSync(`${file}.tmp`, JSON.stringify({ workflowRunId: event.workflowRunId, checkpoint: event.checkpoint }));
    renameSync(`${file}.tmp`, file);
  };
}

/** One workflow run that checks the target, reruns its suite `runs` times and triages. */
export function batchRunner(hunting: Hunting): (runs: number) => Promise<void> {
  const runner = new AgentWorkflowRunner({
    runtime: new OmegaRuntime({ tools: huntTools(hunting) }),
    onEvent: checkpointSaver(within(hunting.config.root, join("state", "hunt"))),
  });
  return async (runs) => {
    const result = await runner.run(huntWorkflow, { input: { runs } });
    if (result.status === "succeeded") return;
    const reason = result.steps.find((step) => step.error)?.error ?? result.statusReason ?? result.status;
    hunting.log("hunt", `failed: ${reason}`);
    throw new Error(reason);
  };
}

/** Runs the suite `runs` times, one workflow run per batch, until done or out of time. */
export async function hunt(config: Config, runs: number): Promise<void> {
  const night = localDate(new Date());
  const log = createLogger(nightLog(config.root, night));
  const batch = batchRunner({ config, ledger: openLedger(ledgerFile(config)), night, log });
  const deadline = Date.now() + config.budgets.huntMinutes * 60_000;
  log("hunt", `starting ${runs} runs of ${config.target.repo}`);
  for (let left = runs; left > 0; left -= config.batchSize) {
    if (Date.now() >= deadline) {
      log("hunt", `time budget of ${config.budgets.huntMinutes} minutes used up, ${left} runs not started`);
      return;
    }
    await batch(Math.min(left, config.batchSize));
  }
  log("hunt", "done");
}
