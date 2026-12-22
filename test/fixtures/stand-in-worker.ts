/**
 * A worker for tests, run in place of `tirion`: it reads the task on stdin and plays the Detective,
 * the Fixer or the Reviewer from a script. `node stand-in-worker.ts <script.json> -C <dir> --mode ask|build -o <file> ...`
 */
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface Step {
  /** File contents to write, or null to delete the file. */
  files?: Record<string, string | null>;
  answer?: unknown;
  /** End as Tirion does when `fail-on-ask` meets a request for permission. */
  asks?: boolean;
  /** Unless this file exists: write the worker's pid to it and wait to be killed. */
  hangOnce?: string;
}

export interface Script {
  detective: Step[];
  /** By attempt. */
  fixer: Step[];
  /** By attempt; it approves when it has no step. */
  reviewer?: Step[];
}

const [scriptFile = "", ...args] = process.argv.slice(2);
const option = (name: string): string => args[args.indexOf(name) + 1] ?? "";
const script = JSON.parse(readFileSync(scriptFile, "utf8")) as Script;
const task = JSON.parse(readFileSync(0, "utf8"));
const reading = option("--mode") === "ask";
const role = reading ? (task.diff === undefined ? "detective" : "reviewer") : "fixer";
const approval: Step = { answer: { verdict: "approve", reasons: ["The cause is removed."] } };
const step = script[role]?.[(task.attempt ?? 1) - 1] ?? approval;
const environment = Object.keys(process.env).sort((a, b) => a.localeCompare(b));
appendFileSync(`${scriptFile}.calls`, `${JSON.stringify({ role, task, args, environment })}\n`);

for (const [file, content] of Object.entries(step.files ?? {})) {
  if (content === null) rmSync(join(option("-C"), file));
  else writeFileSync(join(option("-C"), file), content);
}
const summary = "1 tool call, 1 file, stand-in, 1,000 input and 100 output tokens, $0.01, session sess_1";
if (!step.asks) console.error(`tirion: done after 1s, ${summary}`);
if (step.asks) {
  console.error("tirion: cancelled after 8s\nerror: non-interactive prompt requested permission; choose a mode");
  process.exitCode = 1;
} else if (step.hangOnce && !existsSync(step.hangOnce)) {
  writeFileSync(step.hangOnce, String(process.pid));
  setInterval(() => {}, 1000);
} else {
  writeFileSync(option("-o"), JSON.stringify(step.answer));
}
