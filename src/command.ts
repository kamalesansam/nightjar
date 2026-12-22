import { spawn } from "node:child_process";
import { closeSync, openSync } from "node:fs";
import { resolveTool } from "./tools.ts";

export interface CommandInput {
  command: string[];
  cwd: string;
  env: Record<string, string>;
  outputFile: string;
  timeoutMs: number;
}

export interface CommandResult {
  exitCode: number | null;
  timedOut: boolean;
  error?: string;
}

/** The command leads its own process group, so this also stops the processes it started. */
function killGroup(pid: number | undefined): void {
  if (pid === undefined) return;
  try {
    process.kill(-pid, "SIGKILL");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
  }
}

export function runCommand(input: CommandInput): Promise<CommandResult> {
  const [name = "", ...args] = input.command;
  let file: string;
  try {
    file = resolveTool(name, input.cwd);
  } catch (error) {
    return Promise.resolve({ exitCode: null, timedOut: false, error: (error as Error).message });
  }
  const output = openSync(input.outputFile, "w");
  const child = spawn(file, args, { cwd: input.cwd, env: input.env, detached: true, stdio: ["ignore", output, output] });
  closeSync(output);

  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    killGroup(child.pid);
  }, input.timeoutMs);
  // A signal to Nightjar does not reach the command's group, so pass it on before stopping.
  const stop = (signal: NodeJS.Signals): void => {
    killGroup(child.pid);
    process.kill(process.pid, signal);
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);

  return new Promise((resolve) => {
    const finish = (result: CommandResult): void => {
      clearTimeout(timer);
      process.off("SIGINT", stop);
      process.off("SIGTERM", stop);
      killGroup(child.pid);
      resolve(result);
    };
    child.once("error", (error) => finish({ exitCode: null, timedOut, error: error.message }));
    child.once("exit", (exitCode) => finish({ exitCode, timedOut }));
  });
}
