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
import { caseDir, listCases, readCase, slugFor, worktreeDir, writeCase, type Case, type Counts } from "./casefile.ts";
import type { Config } from "./config.ts";
import { baseline, collectEvidence, type Evidence } from "./evidence.ts";
import { checkGuard, GUARD_RULES } from "./guard.ts";
import { checkpointSaver, ledgerFile } from "./hunt.ts";
import { openLedger } from "./ledger.ts";
import { createLogger, localDate, type Log } from "./logger.ts";
import { percent } from "./luck.ts";
import { relativePaths, within } from "./paths.ts";
import {
  commitAndPush,
  commitMessage,
  openPullRequest,
  persist,
  pullRequestBody,
  sonarCheck,
  type Proof,
  type PullRequest,
  type SonarResult,
} from "./publish.ts";
import { openRegistry } from "./registry.ts";
import { syncTarget } from "./target.ts";
import { triage } from "./triage.ts";
import { checkTestId } from "./values.ts";
import { verifyFix } from "./verify.ts";
import { createWorkers, type Workers } from "./worker.ts";
import {
  diffText,
  discardWorktree,
  freeBranch,
  installDependencies,
  prepareWorktree,
  readChanges,
  resetWorktree,
  type Worktree,
} from "./worktree.ts";

/** What a night adds to a case run by hand. */
export interface CaseOptions {
  log?: Log;
  night?: string;
  /** Runs before each worker session, and throws to refuse it. */
  beforeSession?: () => void;
}

interface Context {
  config: Config;
  log: Log;
  workers: Workers;
  record: Case;
  dir: string;
}

interface Inputs {
  evidence: Evidence;
  diagnosis: Record<string, unknown>;
  worktree: Worktree;
}

/** The outcome of an attempt as far as it has got; each check hands it on. */
interface Outcome {
  passed: boolean;
  /** The step, or the attempt it belongs to, was not needed. */
  skipped?: boolean;
  reason?: string;
  attempt?: number;
  /** What the Fixer says it changed. */
  changed?: string;
  paths?: string[];
  runs?: string;
  knownFailures?: string[];
  brokenFailures?: string[];
  alsoOnBase?: string[];
  /** Other tests that failed in a run and passed when it was repeated. */
  repeatPassed?: Counts;
  /** What the runs prove, in plain words. */
  luck?: string;
}

interface Pushed {
  skipped?: boolean;
  /** Absent when no attempt passed its checks. */
  sha?: string;
  proof?: Proof;
}

type Opened = Pushed & { pr?: PullRequest };
type Checked = SonarResult & { skipped?: boolean };

const INSTALL_TIMEOUT_MS = 10 * 60_000;
const SKIPPED = { passed: true, skipped: true } as const;

/** The names of the steps of each attempt: the first, the one after a failed check, the one after SonarQube. */
const ROUNDS = ["", "retry_", "sonar_"];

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
          log(name, `case ${record.id} started`);
          const startedAt = Date.now();
          const result = await execute(args as Args);
          const skipped = "skipped" in result && result.skipped ? ", not needed" : "";
          log(name, `case ${record.id} finished in ${((Date.now() - startedAt) / 1000).toFixed(1)}s${skipped}`);
          return result as Record<string, never>;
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
    const path = worktreeDir(config.root, record.id);
    // Chosen once and saved, so that a step that runs again finds the same branch.
    let { branch } = context.record;
    if (!branch) {
      const retry = { pausesSeconds: config.github.retryPausesSeconds, log };
      branch = await persist(() => freeBranch(config.target, `nightjar/${record.id}`), retry);
      // A new case starts from the target branch, not from what an earlier one left behind.
      discardWorktree(config.target, path, branch);
      context.record = writeCase(config.root, { ...context.record, branch });
    }
    const worktree = prepareWorktree(config.target, path, branch);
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

  const fix = async (attempt: number, { evidence, diagnosis, worktree }: Inputs, previousFailure?: string) => {
    const folders = [...config.target.source, ...config.target.tests];
    const result = await workers.run({
      role: "fixer",
      caseId: record.id,
      cwd: worktree.path,
      task: { attempt, previousFailure, folders, evidence, diagnosis },
      answerFile: join(dir, `fix-${attempt}.json`),
    });
    const changed = result.ok ? String(result.answer.changed) : undefined;
    log("fix", `attempt ${attempt}: ${result.ok ? changed : result.reason}`);
    return { passed: result.ok, attempt, changed, reason: result.ok ? undefined : result.reason } satisfies Outcome;
  };

  const guard = ({ evidence, worktree }: Inputs, fixed: Outcome): Outcome => {
    const changes = readChanges(worktree);
    const verdict = checkGuard({
      changes,
      testFile: evidence.file,
      testName: evidence.name,
      source: config.target.source,
      tests: config.target.tests,
      maxTimeoutMs: config.guard.maxTimeoutMs,
    });
    const reason = verdict.passed ? undefined : `guard rule "${verdict.rule}" failed: ${verdict.reason}`;
    log("guard", reason ?? "passed");
    return { ...fixed, passed: verdict.passed, reason, paths: changes.map((change) => change.path) };
  };

  const review = async ({ evidence, diagnosis, worktree }: Inputs, guarded: Outcome): Promise<Outcome> => {
    const result = await workers.run({
      role: "reviewer",
      caseId: record.id,
      cwd: worktree.path,
      task: { attempt: guarded.attempt, diff: diffText(worktree), evidence, diagnosis, guardRules: GUARD_RULES },
      answerFile: join(dir, `review-${guarded.attempt}.json`),
    });
    // A Reviewer that gave no answer approves nothing, and has rejected nothing either.
    if (!result.ok) {
      log("review", `no answer: ${result.reason}`);
      return { ...guarded, passed: false, reason: `the Reviewer did not answer: ${result.reason}` };
    }
    const approved = result.answer.verdict === "approve";
    const why = (result.answer.reasons as string[]).join(" ");
    log("review", `${approved ? "approved" : "rejected"}: ${why}`);
    return { ...guarded, passed: approved, reason: approved ? undefined : `the Reviewer rejected the fix: ${why}` };
  };

  const verify = async ({ worktree }: Inputs, reviewed: Outcome): Promise<Outcome> => {
    const records = openLedger(ledgerFile(config)).read();
    const result = await verifyFix({
      config,
      testId: record.testId,
      base: baseline(records, record.commit, record.testId, config.thresholds),
      worktree: worktree.path,
      reports: join(dir, `verify-${reviewed.attempt}`),
    });
    const { rate, needed, done, chance, capped, summary, repeatPassed, alsoOnBase } = result.verified;
    for (const id of alsoOnBase ?? []) log("verify", `${id} also fails on the base commit with this seed`);
    context.record = writeCase(config.root, { ...context.record, verification: result.verified });
    const cap = capped ? `, capped at verify.maxRuns (${config.verify.maxRuns})` : "";
    const numbers = `assumed rate ${percent(rate)}, runs needed ${needed}, runs done ${done}, chance ${percent(chance)}${cap}`;
    log("verify", `${numbers}. ${summary}`);
    if (!result.passed) {
      log("verify", `failed: ${result.reason}`);
      return { ...reviewed, passed: false, reason: result.reason };
    }
    const known = result.knownFailures;
    log("verify", `passed: ${result.runs}${known.length > 0 ? `; known flaky tests failed: ${known.join(", ")}` : ""}`);
    context.record = writeCase(config.root, { ...context.record, knownFlakyFailures: known });
    const { brokenFailures } = result;
    const others = { knownFailures: known, brokenFailures, alsoOnBase, repeatPassed };
    return { ...reviewed, passed: true, runs: result.runs, ...others, luck: summary };
  };

  const attemptsLeft = (): boolean => config.budgets.fixAttempts > 1;
  type FixArgs = Inputs & { previous: Outcome; checked: Checked; pushed: Pushed };
  type CheckArgs = Inputs & { last: Outcome };

  register("fix", (args: Inputs) => {
    resetWorktree(args.worktree);
    return fix(1, args);
  });
  register("retry_fix", (args: FixArgs) => {
    if (args.previous.passed || !attemptsLeft()) return SKIPPED;
    resetWorktree(args.worktree);
    return fix(2, args, args.previous.reason);
  });
  register("sonar_fix", (args: FixArgs) => {
    const { checked, previous, pushed } = args;
    // Only a first attempt that passed leaves a second one for SonarQube.
    if (checked.outcome !== "failed" || !previous.passed || !attemptsLeft()) return SKIPPED;
    // The first fix is pushed: the second builds on it, so that nothing is ever forced.
    resetWorktree(args.worktree, pushed.sha);
    const reason = `the SonarQube check failed (${checked.link}): ${checked.summary || "no summary"}`;
    return fix(2, args, reason);
  });

  // A failed or unneeded step is handed on as it is.
  const after = <Args extends CheckArgs>(check: (args: Args) => Outcome | Promise<Outcome>) => {
    return (args: Args) => (args.last.skipped || !args.last.passed ? args.last : check(args));
  };
  for (const round of ROUNDS) {
    register(`${round}guard`, after((args) => guard(args, args.last)));
    register(`${round}review`, after((args) => review(args, args.last)));
    register(`${round}verify`, after((args) => verify(args, args.last)));
  }

  const push = async (inputs: Inputs, outcome: Outcome): Promise<Pushed> => {
    const { evidence, diagnosis, worktree } = inputs;
    const proof: Proof = {
      evidence,
      diagnosis,
      changed: outcome.changed ?? "",
      paths: outcome.paths ?? [],
      runs: outcome.runs ?? "",
      knownFailures: outcome.knownFailures ?? [],
      brokenFailures: outcome.brokenFailures,
      alsoOnBase: outcome.alsoOnBase,
      repeatPassed: outcome.repeatPassed,
      luck: outcome.luck,
    };
    // The workers see absolute paths, and what they write goes to GitHub.
    const message = relativePaths(commitMessage(proof), config.root);
    const retry = { pausesSeconds: config.github.retryPausesSeconds, log };
    const { sha } = await persist(() => commitAndPush(worktree, proof.paths, message), retry);
    log("commit_push", `${worktree.branch} pushed at ${sha.slice(0, 12)}`);
    return { sha, proof };
  };

  register("commit_push", (args: Inputs & { first: Outcome; second: Outcome }) => {
    const last = args.first.passed ? args.first : args.second;
    return last.passed && !last.skipped ? push(args, last) : { skipped: true };
  });
  register("sonar_commit_push", (args: Inputs & { second: Outcome }) =>
    args.second.passed && !args.second.skipped ? push(args, args.second) : { skipped: true },
  );

  register("open_pr", async ({ pushed, worktree }: { pushed: Pushed; worktree: Worktree }): Promise<Opened> => {
    if (!pushed.proof) return { skipped: true };
    const request = {
      branch: worktree.branch,
      title: `Fix flaky test: ${pushed.proof.evidence.name}`,
      body: relativePaths(pullRequestBody(pushed.proof), config.root),
      bodyFile: join(dir, "pull-request.md"),
    };
    const retry = { pausesSeconds: config.github.retryPausesSeconds, log };
    const pr = await persist(() => openPullRequest(config, request), retry);
    context.record = writeCase(config.root, { ...context.record, pr });
    log("open_pr", pr.url);
    return { ...pushed, pr };
  });

  const check = async (pr: PullRequest, sha: string, step: string): Promise<Checked> => {
    const result = await sonarCheck(config, pr.number, sha);
    context.record = writeCase(config.root, { ...context.record, sonar: result.outcome });
    log(step, `SonarQube ${result.outcome}${result.link ? ` ${result.link}` : ""}`);
    return result;
  };
  register("sonar_check", ({ opened }: { opened: Opened }) =>
    opened.pr ? check(opened.pr, opened.sha!, "sonar_check") : { skipped: true },
  );
  register("sonar_recheck", ({ opened, pushed }: { opened: Opened; pushed: Pushed }) =>
    pushed.sha ? check(opened.pr!, pushed.sha, "sonar_recheck") : { skipped: true },
  );

  interface Ending {
    diagnosis: Record<string, unknown>;
    evidence: Evidence;
    first: Outcome;
    second: Outcome;
    checked: Checked;
    third: Outcome;
    rechecked: Checked;
  }
  register("record", async ({ diagnosis, evidence, first, second, checked, third, rechecked }: Ending) => {
    const verified = first.passed ? first : second;
    let reason: string | undefined;
    if (!verified.passed || verified.skipped) reason = second.skipped ? first.reason : second.reason;
    else if (!third.skipped && !third.passed) reason = `SonarQube failed, and so did the second fix: ${third.reason}`;
    else {
      const sonar = rechecked.outcome ? rechecked : checked;
      if (sonar.outcome !== "passed") reason = `SonarQube check ${sonar.outcome}${sonar.link ? `: ${sonar.link}` : ""}`;
    }
    const status = reason === undefined ? "verified" : "needs-human";

    const registry = openRegistry(config.root);
    const known = await registry.get(record.testId);
    const night = context.record.night ?? localDate(new Date());
    const url = context.record.pr?.url;
    await registry.save({
      testId: record.testId,
      firstSeen: known?.firstSeen ?? night,
      lastSeen: night,
      rate: evidence.rate,
      cause: `${String(diagnosis.category)}: ${String(diagnosis.rootCause)}`,
      status: status === "verified" ? "fix-proposed" : "needs-human",
      pr: url ? { url, state: "open" } : known?.pr,
    });
    context.record = writeCase(config.root, { ...context.record, status, reason });
    log("record", `case ${record.id}: ${status}${reason ? `, ${reason}` : ""}`);
    return { status };
  });
  return tools;
}

const node = (id: string): string => `{{nodes.${id}.content}}`;
const inputs = {
  evidence: node("collect_evidence"),
  diagnosis: node("diagnose"),
  worktree: node("prepare_worktree"),
};

/** `fix`, `guard`, `review` and `verify` of one attempt. */
function attempt(round: string, fixArguments: Record<string, string>) {
  const step = (name: string, args: Record<string, string>) =>
    toolStep(`${round}${name}`, `${round}${name}`, { arguments: { ...inputs, ...args } });
  return [
    step("fix", fixArguments),
    step("guard", { last: node(`${round}fix`) }),
    step("review", { last: node(`${round}guard`) }),
    step("verify", { last: node(`${round}review`) }),
  ];
}

export const caseWorkflow = defineWorkflow({
  id: "nightjar-case",
  name: "Nightjar case",
  steps: [
    inputStep(),
    toolStep("collect_evidence", "collect_evidence", { arguments: {} }),
    toolStep("diagnose", "diagnose", { arguments: { evidence: inputs.evidence } }),
    toolStep("prepare_worktree", "prepare_worktree", { arguments: {} }),
    ...attempt("", {}),
    ...attempt("retry_", { previous: node("verify") }),
    toolStep("commit_push", "commit_push", {
      arguments: { ...inputs, first: node("verify"), second: node("retry_verify") },
    }),
    toolStep("open_pr", "open_pr", { arguments: { pushed: node("commit_push"), worktree: inputs.worktree } }),
    toolStep("sonar_check", "sonar_check", { arguments: { opened: node("open_pr") } }),
    ...attempt("sonar_", { previous: node("verify"), checked: node("sonar_check"), pushed: node("commit_push") }),
    toolStep("sonar_commit_push", "sonar_commit_push", { arguments: { ...inputs, second: node("sonar_verify") } }),
    toolStep("sonar_recheck", "sonar_recheck", {
      arguments: { opened: node("open_pr"), pushed: node("sonar_commit_push") },
    }),
    toolStep("record", "record", {
      arguments: {
        evidence: inputs.evidence,
        diagnosis: inputs.diagnosis,
        first: node("verify"),
        second: node("retry_verify"),
        checked: node("sonar_check"),
        third: node("sonar_verify"),
        rechecked: node("sonar_recheck"),
      },
    }),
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
  return createLogger(config.root, localDate(new Date()));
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
export async function openCase(config: Config, testId: string, options: CaseOptions = {}): Promise<Case> {
  // The file a test id names is inside the target, or there is no case.
  within(config.target.path, checkTestId(testId).file);
  const commit = syncTarget(config.target);
  const id = slugFor(testId);
  const log = options.log ?? logger(config);
  const existing = readCase(config.root, id);
  if (existing?.status === "open") return runWithWorkers(config, existing, log, options);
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
  if (existing) discardWorktree(config.target, worktreeDir(config.root, id), existing.branch ?? `nightjar/${id}`);
  rmSync(caseDir(config.root, id), { recursive: true, force: true });
  const fields = { id, testId, commit, status: "open" as const, step: "collect_evidence", night: options.night };
  const record = writeCase(config.root, fields);
  log("case", `opened ${id} for ${testId}`);
  return runWithWorkers(config, record, log, options);
}

async function runWithWorkers(config: Config, record: Case, log: Log, options: CaseOptions): Promise<Case> {
  const workers = createWorkers(config, log, options.beforeSession);
  try {
    return await runCase(config, record, log, workers);
  } finally {
    workers.dispose();
  }
}

/** How long a case that stopped is left before a night resumes it, and how often it does. */
const RESUME_AFTER_MS = 5 * 60_000;
const MAX_RESUMES = 3;

/** Ends a case that no resume gets any further, with the reason it last stopped for. */
async function giveUp(config: Config, record: Case, log: Log): Promise<void> {
  const reason = record.reason ?? `it stopped at ${record.step} and could not be resumed`;
  const registry = openRegistry(config.root);
  const known = await registry.get(record.testId);
  if (known) {
    const pr = record.pr ? { url: record.pr.url, state: "open" as const } : known.pr;
    await registry.save({ ...known, status: "needs-human", pr });
  }
  writeCase(config.root, { ...record, status: "needs-human", reason });
  log("case", `${record.id}: needs-human after ${MAX_RESUMES} resumes, ${reason}`);
}

/**
 * Resumes one case that a step left open a while ago. The caller works on no case of its own at the
 * time. After the last resume the case is closed as `needs-human`.
 */
export async function resumeStranded(config: Config, options: CaseOptions = {}): Promise<void> {
  const stranded = listCases(config.root).find(
    (record) => record.status === "open" && Date.now() - Date.parse(record.updatedAt) >= RESUME_AFTER_MS,
  );
  if (!stranded) return;
  const log = options.log ?? logger(config);
  const resumes = stranded.resumes ?? 0;
  // A process that died during the last resume left it open.
  if (resumes >= MAX_RESUMES) return giveUp(config, stranded, log);
  // Counted before it starts, so that a resume that kills the process counts too.
  const counted = writeCase(config.root, { ...stranded, resumes: resumes + 1 });
  try {
    await runWithWorkers(config, counted, log, options);
  } catch (error) {
    log("case", `${counted.id}: resume ${counted.resumes} of ${MAX_RESUMES} failed: ${(error as Error).message}`);
    if (resumes + 1 >= MAX_RESUMES) await giveUp(config, readCase(config.root, counted.id)!, log);
  }
}

/** Resumes every unfinished case, one at a time. One that fails again does not stop the others. */
export async function resumeCases(config: Config, options: CaseOptions = {}): Promise<Case[]> {
  const unfinished = listCases(config.root).filter((record) => record.status === "open");
  if (unfinished.length === 0) return [];
  const log = options.log ?? logger(config);
  const workers = createWorkers(config, log, options.beforeSession);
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
