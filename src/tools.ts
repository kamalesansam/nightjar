/** Every program Nightjar starts is found here and started by its absolute path. */
import { accessSync, constants, statSync } from "node:fs";
import { delimiter, dirname, isAbsolute, join } from "node:path";
import { within } from "./paths.ts";

/** Read once, so that nothing changed later moves a tool. */
const SEARCH = (process.env.PATH ?? "").split(delimiter);
const SYSTEM = ["/usr/bin", "/bin", "/usr/sbin", "/sbin"];
/** What Nightjar and its workers use. `claude` is there for Tirion's Claude Code provider. */
const TOOLS = ["git", "gh", "npm", "tirion", "claude"];

const found = new Map<string, string>();

/** The paths the config gives. They come before what `PATH` holds. */
const configured = new Map<string, string>();

export function useTools(tools: Record<string, string>): void {
  configured.clear();
  for (const [name, file] of Object.entries(tools)) configured.set(name, file);
}

export function isProgram(file: string): boolean {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

/** The absolute path of a program. A name with a slash is a file, relative to and inside `cwd`. */
export function resolveTool(name: string, cwd = process.cwd()): string {
  if (name === "node") return process.execPath;
  const known = configured.get(name) ?? found.get(name);
  if (known) return known;
  const isPath = name.includes("/");
  let candidates: string[];
  if (isPath) candidates = [isAbsolute(name) ? name : within(cwd, name)];
  else candidates = [...SEARCH, ...SYSTEM].filter(isAbsolute).map((folder) => join(folder, name));
  const file = candidates.find(isProgram);
  if (!file) throw new Error(`command not found (ENOENT): ${name}`);
  if (!isPath) found.set(name, file);
  return file;
}

/** The PATH of every child process: the folders of the tools, then fixed system folders. */
export function childPath(): string {
  for (const tool of TOOLS) {
    try {
      resolveTool(tool);
    } catch {
      // Not installed: a command that needs it fails when it runs.
    }
  }
  const folders = [...configured.values(), ...found.values()].map((file) => dirname(file));
  return [...new Set([dirname(process.execPath), ...folders, ...SYSTEM])].join(delimiter);
}

/** Nightjar's own environment with the fixed PATH, for the tools it runs itself. */
export const toolEnv = (): NodeJS.ProcessEnv => ({ ...process.env, PATH: childPath() });
