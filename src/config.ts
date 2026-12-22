import { readFileSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import type { RunLimits } from "./luck.ts";
import { within } from "./paths.ts";
import { isProgram, useTools } from "./tools.ts";
import { isBranch, isRepoSlug } from "./values.ts";

export interface Thresholds {
  minFailures: number;
  minPasses: number;
  minRuns: number;
  minRate: number;
  maxRate: number;
}

export interface Config {
  /** The folder of the config file; `state/` and `runs/` live under it. */
  root: string;
  target: { path: string; repo: string; branch: string; source: string[]; tests: string[] };
  /** Programs, by name, that are not to be looked up on `PATH`. */
  tools: Record<string, string>;
  /** Run in a new worktree that has no `node_modules`. */
  install: string[];
  test: Command;
  settings: { timeZones: string[]; load: boolean[]; shuffle: boolean[] };
  batchSize: number;
  /** A night opens no case before the ledger has `surveyRuns` runs of the commit. */
  thresholds: Thresholds & { surveyRuns: number };
  budgets: Budgets;
  sonar: { waitMinutes: number; pollSeconds: number };
  verify: RunLimits;
  /** Runs of one soak batch. */
  soak: { batchRuns: number };
  guard: { maxTimeoutMs: number };
  /** When `nightjar tick` starts a shift, in local time, and for how long. */
  schedule: { at: string; hours: number };
  worker: { command: string[]; timeoutSeconds: number; outputSchema: boolean };
  /** Whether a night posts its morning report as an issue on the target. */
  report: { issue: boolean };
  /** Between two summary lines in the log of a night. */
  heartbeatMinutes: number;
  /** The pauses between the tries of a step that talks to GitHub: about five minutes in all. */
  github: { retryPausesSeconds: number[] };
}

const RETRY_PAUSES_SECONDS = [5, 10, 20, 40, 45, 60, 60, 60];

export interface Budgets {
  runTimeoutSeconds: number;
  huntMinutes: number;
  /** A night opens no new case when less time than this is left. */
  reserveMinutes: number;
  /** Worker sessions a night may start. */
  workerSessions: number;
  /** Fix attempts per test: 1 or 2. */
  fixAttempts: number;
  /** Between two batches of a night. */
  pauseSeconds: number;
}

export interface Command {
  command: string[];
  env: Record<string, string>;
}

type Check<T> = (value: unknown, key: string) => T;

function fail(key: string, expected: string): never {
  throw new Error(`config: "${key}" must be ${expected}`);
}

const object: Check<Record<string, unknown>> = (value, key) =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : fail(key, "an object");

const text: Check<string> = (value, key) =>
  typeof value === "string" && value !== "" ? value : fail(key, "a non-empty string");

const flag: Check<boolean> = (value, key) => (typeof value === "boolean" ? value : fail(key, "true or false"));

const positive: Check<number> = (value, key) =>
  typeof value === "number" && value > 0 ? value : fail(key, "a number above 0");

const count: Check<number> = (value, key) =>
  Number.isInteger(value) && (value as number) > 0 ? (value as number) : fail(key, "a whole number above 0");

const rate: Check<number> = (value, key) =>
  typeof value === "number" && value >= 0 && value <= 1 ? value : fail(key, "a number from 0 to 1");

const amount: Check<number> = (value, key) =>
  typeof value === "number" && value >= 0 ? value : fail(key, "a number of 0 or more");

function list<T>(item: Check<T>): Check<T[]> {
  return (value, key) =>
    Array.isArray(value) && value.length > 0
      ? value.map((entry, index) => item(entry, `${key}[${index}]`))
      : fail(key, "a non-empty array");
}

const slug: Check<string> = (value, key) =>
  isRepoSlug(text(value, key)) ? (value as string) : fail(key, 'a GitHub slug like "owner/name"');

const branch: Check<string> = (value, key) =>
  isBranch(text(value, key)) ? (value as string) : fail(key, "a plain branch name");

/** A program and its arguments. They are spawned without a shell. */
const argv: Check<string[]> = (value, key) => {
  const parts = list(text)(value, key);
  if (parts[0]!.startsWith("-")) fail(`${key}[0]`, "a program, not an option");
  if (parts.some((part) => part.includes("\0"))) fail(key, "free of NUL characters");
  return parts;
};

const timeZone: Check<string> = (value, key) => {
  const zone = text(value, key);
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
  } catch {
    fail(key, `a known time zone, not "${zone}"`);
  }
  return zone;
};

function stringMap(value: unknown, key: string): Record<string, string> {
  const entries = Object.entries(object(value, key)).map(([name, entry]) => [name, text(entry, `${key}.${name}`)]);
  return Object.fromEntries(entries);
}

function parseTools(value: unknown): Record<string, string> {
  const tools = stringMap(value ?? {}, "tools");
  for (const [name, file] of Object.entries(tools)) {
    // Node is always the one Nightjar runs on, and a name with a slash is already a file.
    if (name === "node" || name.includes("/")) fail(`tools.${name}`, "left out: only a program's name, not node");
    if (!isAbsolute(file) || !isProgram(file)) fail(`tools.${name}`, "the absolute path of an executable file");
  }
  return tools;
}

function parseCommand(value: unknown, key: string, placeholders: string[]): Command {
  const raw = object(value, key);
  const command = argv(raw.command, `${key}.command`);
  const env = stringMap(raw.env ?? {}, `${key}.env`);
  const template = [...command, ...Object.values(env)].join("\n");
  for (const placeholder of placeholders) {
    if (!template.includes(placeholder)) fail(key, `a command or env template that uses ${placeholder}`);
  }
  return { command, env };
}

/** `NIGHTJAR_WORKER`, a JSON array, replaces the worker command: tests put a stand-in there. */
function parseWorker(value: unknown, override: string | undefined): Config["worker"] {
  const raw = object(value ?? {}, "worker");
  let command: unknown = raw.command ?? ["tirion"];
  if (override) {
    try {
      command = JSON.parse(override);
    } catch {
      fail("NIGHTJAR_WORKER", "a JSON array of strings");
    }
  }
  return {
    command: argv(command, override ? "NIGHTJAR_WORKER" : "worker.command"),
    timeoutSeconds: positive(raw.timeoutSeconds ?? 900, "worker.timeoutSeconds"),
    outputSchema: flag(raw.outputSchema ?? false, "worker.outputSchema"),
  };
}

function parseBudgets(value: unknown): Budgets {
  const raw = object(value, "budgets");
  const fixAttempts = count(raw.fixAttempts ?? 2, "budgets.fixAttempts");
  if (fixAttempts > 2) fail("budgets.fixAttempts", "1 or 2");
  return {
    runTimeoutSeconds: positive(raw.runTimeoutSeconds, "budgets.runTimeoutSeconds"),
    huntMinutes: positive(raw.huntMinutes, "budgets.huntMinutes"),
    reserveMinutes: amount(raw.reserveMinutes ?? 25, "budgets.reserveMinutes"),
    workerSessions: count(raw.workerSessions ?? 40, "budgets.workerSessions"),
    fixAttempts,
    pauseSeconds: amount(raw.pauseSeconds ?? 30, "budgets.pauseSeconds"),
  };
}

function parseThresholds(value: unknown): Config["thresholds"] {
  const raw = object(value, "thresholds");
  const thresholds = {
    minFailures: count(raw.minFailures, "thresholds.minFailures"),
    minPasses: count(raw.minPasses, "thresholds.minPasses"),
    minRuns: count(raw.minRuns, "thresholds.minRuns"),
    minRate: rate(raw.minRate, "thresholds.minRate"),
    maxRate: rate(raw.maxRate, "thresholds.maxRate"),
    surveyRuns: count(raw.surveyRuns ?? 60, "thresholds.surveyRuns"),
  };
  if (thresholds.minRate > thresholds.maxRate) fail("thresholds.minRate", "no higher than thresholds.maxRate");
  return thresholds;
}

function parseSchedule(value: unknown): Config["schedule"] {
  const raw = object(value ?? {}, "schedule");
  const at = text(raw.at ?? "23:00", "schedule.at");
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(at)) fail("schedule.at", 'a time such as "23:00"');
  const hours = positive(raw.hours ?? 6, "schedule.hours");
  if (hours > 23) fail("schedule.hours", "23 or less");
  return { at, hours };
}

function parseVerify(value: unknown): Config["verify"] {
  const raw = object(value ?? {}, "verify");
  const minRuns = count(raw.minRuns ?? 40, "verify.minRuns");
  const maxRuns = count(raw.maxRuns ?? 600, "verify.maxRuns");
  if (maxRuns < minRuns) fail("verify.maxRuns", "no lower than verify.minRuns");
  const maxLuck = rate(raw.maxLuck ?? 0.05, "verify.maxLuck");
  if (maxLuck === 0 || maxLuck === 1) fail("verify.maxLuck", "above 0 and below 1");
  return { minRuns, maxRuns, maxLuck };
}

export function parseConfig(value: unknown, root: string): Config {
  const raw = object(value, "(root)");
  const target = object(raw.target, "target");
  const settings = object(raw.settings, "settings");
  const sonar = object(raw.sonar ?? {}, "sonar");
  const soak = object(raw.soak ?? {}, "soak");
  const guard = object(raw.guard ?? {}, "guard");
  const report = object(raw.report ?? {}, "report");
  const github = object(raw.github ?? {}, "github");
  const home = within(root, ".");
  // The target may sit beside the config's folder, and no further out.
  const path = within(dirname(home), resolve(home, text(target.path, "target.path")));
  const folders: Check<string[]> = (value, key) => {
    const entries = list(text)(value, key);
    for (const entry of entries) within(path, entry);
    return entries;
  };
  const config: Config = {
    root: home,
    target: {
      path,
      repo: slug(target.repo, "target.repo"),
      branch: branch(target.branch, "target.branch"),
      source: folders(target.source ?? ["src"], "target.source"),
      tests: folders(target.tests ?? ["test"], "target.tests"),
    },
    install: argv(raw.install ?? ["npm", "ci"], "install"),
    test: parseCommand(raw.test, "test", ["{seed}", "{junit}"]),
    settings: {
      timeZones: list(timeZone)(settings.timeZones, "settings.timeZones"),
      load: list(flag)(settings.load, "settings.load"),
      shuffle: list(flag)(settings.shuffle ?? [true], "settings.shuffle"),
    },
    batchSize: count(raw.batchSize, "batchSize"),
    thresholds: parseThresholds(raw.thresholds),
    budgets: parseBudgets(raw.budgets),
    sonar: {
      waitMinutes: positive(sonar.waitMinutes ?? 20, "sonar.waitMinutes"),
      pollSeconds: positive(sonar.pollSeconds ?? 30, "sonar.pollSeconds"),
    },
    verify: parseVerify(raw.verify),
    soak: { batchRuns: count(soak.batchRuns ?? 20, "soak.batchRuns") },
    guard: { maxTimeoutMs: positive(guard.maxTimeoutMs ?? 10_000, "guard.maxTimeoutMs") },
    schedule: parseSchedule(raw.schedule),
    worker: parseWorker(raw.worker, process.env.NIGHTJAR_WORKER),
    tools: parseTools(raw.tools),
    report: { issue: flag(report.issue ?? false, "report.issue") },
    heartbeatMinutes: positive(raw.heartbeatMinutes ?? 30, "heartbeatMinutes"),
    github: {
      retryPausesSeconds: list(amount)(github.retryPausesSeconds ?? RETRY_PAUSES_SECONDS, "github.retryPausesSeconds"),
    },
  };
  useTools(config.tools);
  return config;
}

/** The config file must be inside the folder Nightjar is run in. */
export const configPath = (file: string): string => within(process.cwd(), resolve(file));

export function loadConfig(file: string): Config {
  let path = resolve(file);
  let json: unknown;
  try {
    path = configPath(path);
    json = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new Error(`config: cannot read ${path}: ${(error as Error).message}`);
  }
  return parseConfig(json, dirname(path));
}
