/** One night at a time: `state/night.lock` names the process that holds it and when that process started. */
import { execFileSync } from "node:child_process";
import { linkSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { timestamp } from "./logger.ts";
import { within } from "./paths.ts";
import { resolveTool, toolEnv } from "./tools.ts";

export interface Lock {
  /** The dead process whose lock was taken over, if one was. */
  takenFrom?: string;
  release(): void;
}

interface Holder {
  pid: number;
  startedAt: string;
}

/** When a process started, in UTC, or undefined when there is none: a pid alone is used again. */
function startOf(pid: number): string | undefined {
  try {
    const found = execFileSync(resolveTool("ps"), ["-o", "lstart=", "-p", String(pid)], {
      encoding: "utf8",
      env: { ...toolEnv(), LC_ALL: "C", TZ: "UTC" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    return found.trim() || undefined;
  } catch (error) {
    // `ps` exits 1 when there is no such process. Anything else says nothing about the holder.
    if ((error as { status?: number }).status === 1) return undefined;
    throw error;
  }
}

function parseHolder(text: string): Holder | undefined {
  try {
    const { pid, startedAt } = JSON.parse(text) as Partial<Holder>;
    if (Number.isInteger(pid) && pid! > 0 && typeof startedAt === "string") return { pid: pid!, startedAt };
  } catch {
    // Not a lock this code wrote: nobody holds it.
  }
  return undefined;
}

/** `ps` gave the time in UTC and in its own format; the log has one format. */
function describe({ pid, startedAt }: Holder): string {
  const at = new Date(`${startedAt} UTC`);
  return `process ${pid}, started ${Number.isNaN(at.getTime()) ? startedAt : timestamp(at)}`;
}

function ignore(code: string, step: () => void): boolean {
  try {
    step();
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== code) throw error;
    return false;
  }
}

function read(file: string): string | undefined {
  let text: string | undefined;
  ignore("ENOENT", () => (text = readFileSync(file, "utf8")));
  return text;
}

/** Moves a dead holder's lock away. Puts it back when another night took over in between. */
function discard(file: string, held: string, aside: string): boolean {
  if (!ignore("ENOENT", () => renameSync(file, aside))) return false;
  const same = readFileSync(aside, "utf8") === held;
  if (!same) ignore("EEXIST", () => linkSync(aside, file));
  rmSync(aside);
  return same;
}

/** Takes the lock, or throws when the process that holds it is alive. */
export function lockNight(root: string): Lock {
  const file = within(root, join("state", "night.lock"));
  mkdirSync(dirname(file), { recursive: true });
  const startedAt = startOf(process.pid);
  if (!startedAt) throw new Error("lock: ps does not list this process");
  const mine = `${JSON.stringify({ pid: process.pid, startedAt })}\n`;
  // Written whole first, then linked into place, which fails when there is a lock already.
  const draft = `${file}.${process.pid}`;
  writeFileSync(draft, mine);
  let takenFrom: string | undefined;
  try {
    while (!ignore("EEXIST", () => linkSync(draft, file))) {
      const held = read(file);
      if (held === undefined) continue;
      const holder = parseHolder(held);
      if (holder && startOf(holder.pid) === holder.startedAt) {
        throw new Error(`a night is already running: ${describe(holder)} (${file})`);
      }
      if (discard(file, held, `${draft}.stale`)) takenFrom = holder ? describe(holder) : "an unreadable lock";
    }
  } finally {
    rmSync(draft, { force: true });
  }
  const release = (): void => {
    if (read(file) === mine) rmSync(file, { force: true });
  };
  return { takenFrom, release };
}
