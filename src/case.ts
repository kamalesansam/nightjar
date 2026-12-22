import { readFileSync, rmSync } from "node:fs";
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
  type AgentWorkflowCheckpoint,
} from "@future-agi/omega-core";
import { caseDir, listCases, readCase, slugFor, writeCase, type Case } from "./casefile.ts";
import type { Config } from "./config.ts";
import { collectEvidence, type Evidence } from "./evidence.ts";
import { checkGuard } from "./guard.ts";
import { checkpointSaver, ledgerFile } from "./hunt.ts";
import { openLedger } from "./ledger.ts";
import { createLogger, localDate, nightLog, type Log } from "./logger.ts";
import { within } from "./paths.ts";
import { syncTarget } from "./target.ts";
import { triage } from "./triage.ts";
import { checkTestId } from "./values.ts";
import { verifyFix } from "./verify.ts";
import { createWorkers, type Workers } from "./worker.ts";
import { installDependencies, prepareWorktree, readChanges, resetWorktree, type Worktree } from "./worktree.ts";

interface Context {
  config: Config;
  log: Log;
  workers: Workers;
  record: Case;
  dir: string;
}

interface FixResult {
  ok: boolean;
  answer?: Record<string, unknown>;
  reason?: string;
}

/** The outcome of an attempt, as `guard` and `verify` hand it on. */
interface Outcome {
  passed: boolean;
  reason?: string;
  skipped?: boolean;
}

interface FixArgs {
  evidence: Evidence;
  diagnosis: object;
  worktree: Worktree;
  previous?: Outcome;
}

interface GuardArgs {
  evidence: Evidence;
  worktree: Worktree;
  fix: FixResult;
  previous?: Outcome;
}

interface VerifyArgs {
  evidence: Evidence;
  worktree: Worktree;
  guard: Outcome;
  previous?: Outcome;
}

const INSTALL_TIMEOUT_MS = 10 * 60_000;
/** What a second-attempt step answers when the first attempt passed. */
const NOT_NEEDED: Outcome = { passed: true, skipped: true };

/** Every step is safe to repeat: the one that was running when the process died runs again. */
function caseTools(context: Context): ToolRegistry {
  const { config, log, workers, record, dir } = context;
  const tools = new ToolRegistry();
  const register = <Args>(name: string, execute: (args: Args) => object | Promise<object>): void => {
    tools.register(
      tool({
        name,
        description: `Nightjar case step ${name}.`,
        execute: async (args) => {
          context.record = writeCase(config.root, { ...context.record, step: name, reason: undefined });
          log(name, `case ${record.id}`);
          return (await execute(args as Args)) as Record<string, never>;
        },
      }),
    );
  };

  register("collect_evidence", () =>
    collectEvidence(openLedger(ledgerFile(config)).read(), record.commit, record.testId),
  );

  register("diagnose", async ({ evidence }: { evidence: Evidence }) => {
    const result = await workers.run({
      role: "detective",
      caseId: record.id,
      cwd: config.target.path,
      task: { evidence },
      answerFile: join(dir, "diagnosis.json"),
    });
    // No diagnosis, no fix: the step fails and a resume asks again.
    if (!result.ok) throw new Error(result.reason);
    log("diagnose", `${result.answer.category}: ${result.answer.rootCause}`);
    return result.answer;
  });

  register("prepare_worktree", async () => {
    const path = within(config.root, join("state", "worktrees", record.id));
    const worktree = prepareWorktree(config.target, path, `nightjar/${record.id}`);
    const installed = await installDependencies({
      command: config.install,
      worktree: path,
      marker: join(dir, "installing"),
      outputFile: join(dir, "install.log"),
      timeoutMs: INSTALL_TIMEOUT_MS,
    });
    log("prepare_worktree", `${path} on ${worktree.branch}${installed ? ", dependencies installed" : ""}`);
    return worktree;
  });

  const fix = async (attempt: number, { evidence, diagnosis, worktree, previous }: FixArgs) => {
    resetWorktree(worktree);
    const folders = [...config.target.source, ...config.target.tests];
    const result = await workers.run({
      role: "fixer",
      caseId: record.id,
      cwd: worktree.path,
      task: { attempt, previousFailure: previous?.reason, folders, evidence, diagnosis },
      answerFile: join(dir, `fix-${attempt}.json`),
    });
    log("fix", `attempt ${attempt}: ${result.ok ? result.answer.changed : result.reason}`);
    return result;
  };

  const guard = ({ evidence, worktree, fix }: GuardArgs): Outcome => {
    if (!fix.ok) return { passed: false, reason: fix.reason };
    const verdict = checkGuard({
      changes: readChanges(worktree),
      testFile: evidence.file,
      testName: evidence.name,
      source: config.target.source,
      tests: config.target.tests,
      maxTimeoutMs: config.guard.maxTimeoutMs,
    });
    const reason = verdict.passed ? undefined : `guard rule "${verdict.rule}" failed: ${verdict.reason}`;
    log("guard", reason ?? "passed");
    return { passed: verdict.passed, reason };
  };

  const verify = async (attempt: number, { evidence, worktree, guard }: VerifyArgs): Promise<Outcome> => {
    if (!guard.passed) return { passed: false, reason: guard.reason };
    const reports = join(dir, `verify-${attempt}`);
    const result = await verifyFix({ config, evidence, worktree: worktree.path, reports });
    log("verify", result.passed ? `passed: ${result.runs}` : `failed: ${result.reason}`);
    return result;
  };

  register("fix", (args: FixArgs) => fix(1, args));
  register("guard", guard);
  register("verify", (args: VerifyArgs) => verify(1, args));
  register("retry_fix", (args: FixArgs) => (args.previous!.passed ? NOT_NEEDED : fix(2, args)));
  register("retry_guard", (args: GuardArgs) => (args.previous!.passed ? NOT_NEEDED : guard(args)));
  register("retry_verify", (args: VerifyArgs) => (args.previous!.passed ? NOT_NEEDED : verify(2, args)));

  register("record", ({ first, second }: { first: Outcome; second: Outcome }) => {
    const last = first.passed ? first : second;
    const status = last.passed ? "verified" : "needs-human";
    context.record = writeCase(config.root, { ...context.record, status, reason: last.reason });
    log("record", `case ${record.id}: ${status}${last.reason ? `, ${last.reason}` : ""}`);
    return { status };
  });
  return tools;
}

const node = (id: string): string => `{{nodes.${id}.content}}`;
const evidence = node("collect_evidence");
const diagnosis = node("diagnose");
const worktree = node("prepare_worktree");
const previous = node("verify");

export const caseWorkflow = defineWorkflow({
  id: "nightjar-case",
  name: "Nightjar case",
  steps: [
    inputStep(),
    toolStep("collect_evidence", "collect_evidence", { arguments: {} }),
    toolStep("diagnose", "diagnose", { arguments: { evidence } }),
    toolStep("prepare_worktree", "prepare_worktree", { arguments: {} }),
    toolStep("fix", "fix", { arguments: { evidence, diagnosis, worktree } }),
    toolStep("guard", "guard", { arguments: { evidence, worktree, fix: node("fix") } }),
    toolStep("verify", "verify", { arguments: { evidence, worktree, guard: node("guard") } }),
    toolStep("retry_fix", "retry_fix", { arguments: { evidence, diagnosis, worktree, previous } }),
    toolStep("retry_guard", "retry_guard", { arguments: { evidence, worktree, fix: node("retry_fix"), previous } }),
    toolStep("retry_verify", "retry_verify", {
      arguments: { evidence, worktree, guard: node("retry_guard"), previous },
    }),
    toolStep("record", "record", { arguments: { first: previous, second: node("retry_verify") } }),
    outputStep("final", { inputFrom: "nodes.record.content" }),
  ],
}).workflow;

function savedCheckpoint(dir: string): AgentWorkflowCheckpoint | undefined {
  try {
    const saved = JSON.parse(readFileSync(join(dir, "checkpoint.json"), "utf8"));
    return saved.checkpoint as AgentWorkflowCheckpoint;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

function logger(config: Config): Log {
  return createLogger(nightLog(config.root, localDate(new Date())));
}

/** Runs the case's workflow from its checkpoint, or from the start when it has none. */
async function runCase(config: Config, record: Case, log: Log, workers: Workers): Promise<Case> {
  const dir = caseDir(config.root, record.id);
  const context = { config, log, workers, record, dir };
  const runner = new AgentWorkflowRunner({
    runtime: new OmegaRuntime({ tools: caseTools(context) }),
    onEvent: checkpointSaver(dir),
  });
  const checkpoint = savedCheckpoint(dir);
  if (checkpoint) log("case", `resuming ${record.id} at ${checkpoint.nextNodeIds.join(", ") || record.step}`);
  const input = { input: { caseId: record.id } };
  const result = checkpoint
    ? await runner.resume(caseWorkflow, input, { checkpoint })
    : await runner.run(caseWorkflow, input);
  if (result.status !== "succeeded") {
    const reason = result.steps.find((step) => step.error)?.error ?? result.statusReason ?? result.status;
    context.record = writeCase(config.root, { ...context.record, reason });
    log("case", `${record.id} stopped at ${context.record.step}: ${reason}`);
    throw new Error(reason);
  }
  return context.record;
}

/** Opens a case for a flaky test of the target's current commit and runs it to its end. */
export async function openCase(config: Config, testId: string): Promise<Case> {
  // The file a test id names is inside the target, or there is no case.
  within(config.target.path, checkTestId(testId).file);
  const commit = syncTarget(config.target);
  const id = slugFor(testId);
  const log = logger(config);
  const existing = readCase(config.root, id);
  if (existing?.status === "open") return runWithWorkers(config, existing, log);
  if (existing && existing.commit === commit) {
    log("case", `${id} is already closed as ${existing.status}`);
    return existing;
  }

  const result = triage(openLedger(ledgerFile(config)).read(), commit, config.thresholds);
  if (!result.flaky.some((test) => test.id === testId)) {
    const other = [...result.broken, ...result.unproven].find((test) => test.id === testId);
    const found = other ? `is ${other.verdict}` : "has not failed";
    throw new Error(`"${testId}" ${found} on commit ${commit.slice(0, 12)}; only a flaky test gets a case`);
  }
  // A case of an older commit starts over.
  rmSync(caseDir(config.root, id), { recursive: true, force: true });
  const record = writeCase(config.root, { id, testId, commit, status: "open", step: "collect_evidence" });
  log("case", `opened ${id} for ${testId}`);
  return runWithWorkers(config, record, log);
}

async function runWithWorkers(config: Config, record: Case, log: Log): Promise<Case> {
  const workers = createWorkers(config, log);
  try {
    return await runCase(config, record, log, workers);
  } finally {
    workers.dispose();
  }
}

/** Resumes every unfinished case, one at a time. One that fails again does not stop the others. */
export async function resumeCases(config: Config): Promise<Case[]> {
  const unfinished = listCases(config.root).filter((record) => record.status === "open");
  if (unfinished.length === 0) return [];
  const log = logger(config);
  const workers = createWorkers(config, log);
  const done: Case[] = [];
  const errors: string[] = [];
  for (const record of unfinished) {
    try {
      done.push(await runCase(config, record, log, workers));
    } catch (error) {
      errors.push(`${record.id}: ${(error as Error).message}`);
    }
  }
  workers.dispose();
  if (errors.length > 0) throw new Error(errors.join("\n"));
  return done;
}
