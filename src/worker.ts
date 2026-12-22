import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  FileSubagentSessionStore,
  LocalSandbox,
  SubagentSupervisor,
  createShellSubagentProfile,
} from "@future-agi/omega-core";
import { parseAnswer, type Schema } from "./answer.ts";
import { killGroup } from "./command.ts";
import type { Config } from "./config.ts";
import type { Log } from "./logger.ts";
import { within } from "./paths.ts";
import { childPath, resolveTool, toolEnv } from "./tools.ts";

export type Role = "detective" | "fixer" | "reviewer";

/**
 * The Fixer is the one that writes. `--access workspace` keeps its writes in its `-C` folder, and
 * `fail-on-ask` refuses what would need an approval: approving asks would let it write anywhere.
 */
const ACCESS: Record<Role, string[]> = {
  detective: ["--mode", "ask", "--prompt-permission-mode", "auto-approve-ask"],
  fixer: ["--mode", "build", "--access", "workspace", "--prompt-permission-mode", "fail-on-ask"],
  reviewer: ["--mode", "ask", "--prompt-permission-mode", "auto-approve-ask"],
};
/**
 * Workers get no shell: Nightjar runs every test itself. Denied with it is whatever else runs a
 * command, starts another agent or reaches the network.
 */
const DENIED_TOOLS = [
  ...["shell", "write_stdin", "monitor", "cargo_*", "env_inspect", "deps_summary"],
  ...["delegate*", "explore", "session_*"],
  ...["webfetch", "websearch", "github_read", "tirion_doc_search", "vortex_*", "browser_*", "computer_*", "mcp*"],
  "publish_pr_review",
  // What one worker writes down would steer the next: no memory, notes or skills.
  ...["memory", "notes_remember", "notes_recall", "update_skill_workflow"],
];
/** The tools that write files. The Detective and the Reviewer only read. */
const WRITE_TOOLS = ["apply_patch", "write_file", "notebook_edit", "checkpoint_restore", "plan_patch"];
const READ_ONLY: ReadonlySet<Role> = new Set<Role>(["detective", "reviewer"]);

function confinement(role: Role): string[] {
  const denied = READ_ONLY.has(role) ? [...DENIED_TOOLS, ...WRITE_TOOLS] : DENIED_TOOLS;
  return [...denied.flatMap((tool) => ["--deny-tool", tool]), "--no-subagents", "--no-memory-auto-save"];
}
/** What Tirion prints when `fail-on-ask` cancels a run. */
const ASKED = "non-interactive prompt requested permission";
const PROMPTS = fileURLToPath(new URL("../prompts/", import.meta.url));
/** The supervisor's limit comes after the worker's own `--timeout`, so the worker stops first. */
const GRACE_SECONDS = 30;

export interface Job {
  role: Role;
  caseId: string;
  /** The folder the worker works in. */
  cwd: string;
  /** Written to the worker's stdin. */
  task: unknown;
  /** Where the worker writes its answer. */
  answerFile: string;
}

export type WorkerResult = { ok: true; answer: Record<string, unknown> } | { ok: false; reason: string };

export interface Workers {
  run(job: Job): Promise<WorkerResult>;
  /** Releases the supervisor, so that this process can make another. */
  dispose(): void;
}

/**
 * A worker of a Nightjar that was killed outright is still running, and would edit the worktree
 * beside its replacement. It is known by the answer file on its command line.
 */
function stopOrphans(answerFile: string): void {
  let found: string;
  try {
    const pattern = answerFile.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");
    found = execFileSync(resolveTool("pgrep"), ["-f", "--", pattern], {
      encoding: "utf8",
      env: toolEnv(),
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return; // pgrep exits 1 when nothing matches.
  }
  // A worker leads its own process group, which holds the processes it started.
  for (const pid of found.split("\n").filter(Boolean).map(Number)) killGroup(pid);
}

/** `beforeSession` runs before each session starts, and throws to refuse it. */
export function createWorkers(config: Config, log: Log, beforeSession: () => void = () => {}): Workers {
  const supervisor = new SubagentSupervisor({
    // The same id in every process: a supervisor only sweeps the sessions filed under its own.
    supervisorId: `nightjar:${config.root}`,
    store: new FileSubagentSessionStore(within(config.root, join("state", "subagent-sessions.json"))),
  });
  const { command, timeoutSeconds, outputSchema } = config.worker;
  let enforceSchema = outputSchema;

  async function launch(job: Job) {
    const schemaFile = join(PROMPTS, `${job.role}.schema.json`);
    const instructions = readFileSync(join(PROMPTS, `${job.role}.md`), "utf8");
    const schema = readFileSync(schemaFile, "utf8");
    const profile = createShellSubagentProfile({
      id: `nightjar-${job.role}`,
      name: `Nightjar ${job.role}`,
      command: resolveTool(command[0]!, job.cwd),
      args: [
        ...command.slice(1),
        "-C",
        job.cwd,
        "--prompt",
        `${instructions}\nThe answer must satisfy this JSON Schema:\n${schema}`,
        ...ACCESS[job.role],
        ...confinement(job.role),
        ...(enforceSchema ? ["--output-schema", `@${schemaFile}`] : []),
        "-o",
        job.answerFile,
        "--timeout",
        String(timeoutSeconds),
      ],
      // USER is how a signed-in CLI finds its sign-in in the macOS keychain.
      env: { PATH: childPath(), DO_NOT_TRACK: "1", USER: process.env.USER ?? "" },
      timeoutMs: (timeoutSeconds + GRACE_SECONDS) * 1000,
    });
    mkdirSync(dirname(job.answerFile), { recursive: true });
    rmSync(job.answerFile, { force: true });

    beforeSession();
    const startedAt = Date.now();
    const session = await supervisor.start({
      profile,
      sandbox: new LocalSandbox({ mode: "local", root: job.cwd, inheritEnv: false }),
      task: JSON.stringify(job.task, null, 2),
      metadata: { caseId: job.caseId, role: job.role },
    });
    log(job.role, `worker session ${session.id} started`);
    // A stop of Nightjar stops the worker too: it runs in a process group of its own.
    const stop = async (signal: NodeJS.Signals): Promise<void> => {
      await supervisor.cancel(session.id, `nightjar received ${signal}`);
      await supervisor.wait(session.id);
      process.kill(process.pid, signal);
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    try {
      const done = await supervisor.wait(session.id);
      const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
      log(job.role, `worker session ${session.id} ${done.status} after ${seconds}s`);
      return done;
    } finally {
      process.off("SIGINT", stop);
      process.off("SIGTERM", stop);
    }
  }

  return {
    dispose: () => supervisor.dispose(),
    async run(job) {
      stopOrphans(job.answerFile);
      // Sessions left "running" by a process that died are closed, not left open for ever.
      await supervisor.sweepStaleSessions();
      let session = await launch(job);
      if (enforceSchema && session.result?.stderr.includes("--output-schema is not supported")) {
        log(job.role, "the worker's model cannot enforce a schema; the answer is checked here instead");
        enforceSchema = false;
        session = await launch(job);
      }
      if (session.status !== "succeeded") {
        if (session.result?.stderr.includes(ASKED)) {
          const why = "it asked for permission to do something a worker may not do, and nobody is there to give it";
          return { ok: false, reason: `the ${job.role} worker was cancelled: ${why}` };
        }
        const detail = (session.result?.stderr || session.error || "").trim().slice(-500);
        return { ok: false, reason: `the ${job.role} worker ${session.status}: ${detail}` };
      }
      const schema = JSON.parse(readFileSync(join(PROMPTS, `${job.role}.schema.json`), "utf8")) as Schema;
      // `--output-schema` refuses number bounds, so they are only checked here.
      const confidence = schema.properties?.confidence;
      if (confidence) Object.assign(confidence, { minimum: 0, maximum: 1 });
      try {
        const answer = existsSync(job.answerFile) ? readFileSync(job.answerFile, "utf8") : session.result!.stdout;
        return { ok: true, answer: parseAnswer(answer, schema) };
      } catch (error) {
        return { ok: false, reason: `the ${job.role} worker's answer is unusable: ${(error as Error).message}` };
      }
    },
  };
}
