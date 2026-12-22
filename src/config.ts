import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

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
  target: { path: string; repo: string; branch: string };
  test: { command: string[]; env: Record<string, string> };
  settings: { timeZones: string[]; load: boolean[] };
  batchSize: number;
  thresholds: Thresholds;
  budgets: { runTimeoutSeconds: number; huntMinutes: number };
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

function list<T>(item: Check<T>): Check<T[]> {
  return (value, key) =>
    Array.isArray(value) && value.length > 0
      ? value.map((entry, index) => item(entry, `${key}[${index}]`))
      : fail(key, "a non-empty array");
}

const slug: Check<string> = (value, key) =>
  /^[\w.-]+\/[\w.-]+$/.test(text(value, key)) ? (value as string) : fail(key, 'a GitHub slug like "owner/name"');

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

function parseTest(value: unknown): Config["test"] {
  const test = object(value, "test");
  const command = list(text)(test.command, "test.command");
  const env = stringMap(test.env ?? {}, "test.env");
  const template = [...command, ...Object.values(env)].join("\n");
  for (const placeholder of ["{seed}", "{junit}"]) {
    if (!template.includes(placeholder)) fail("test", `a command or env template that uses ${placeholder}`);
  }
  return { command, env };
}

function parseThresholds(value: unknown): Thresholds {
  const raw = object(value, "thresholds");
  const thresholds = {
    minFailures: count(raw.minFailures, "thresholds.minFailures"),
    minPasses: count(raw.minPasses, "thresholds.minPasses"),
    minRuns: count(raw.minRuns, "thresholds.minRuns"),
    minRate: rate(raw.minRate, "thresholds.minRate"),
    maxRate: rate(raw.maxRate, "thresholds.maxRate"),
  };
  if (thresholds.minRate > thresholds.maxRate) fail("thresholds.minRate", "no higher than thresholds.maxRate");
  return thresholds;
}

export function parseConfig(value: unknown, root: string): Config {
  const raw = object(value, "(root)");
  const target = object(raw.target, "target");
  const settings = object(raw.settings, "settings");
  const budgets = object(raw.budgets, "budgets");
  return {
    root,
    target: {
      path: resolve(root, text(target.path, "target.path")),
      repo: slug(target.repo, "target.repo"),
      branch: text(target.branch, "target.branch"),
    },
    test: parseTest(raw.test),
    settings: {
      timeZones: list(timeZone)(settings.timeZones, "settings.timeZones"),
      load: list(flag)(settings.load, "settings.load"),
    },
    batchSize: count(raw.batchSize, "batchSize"),
    thresholds: parseThresholds(raw.thresholds),
    budgets: {
      runTimeoutSeconds: positive(budgets.runTimeoutSeconds, "budgets.runTimeoutSeconds"),
      huntMinutes: positive(budgets.huntMinutes, "budgets.huntMinutes"),
    },
  };
}

export function loadConfig(file: string): Config {
  const path = resolve(file);
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new Error(`config: cannot read ${path}: ${(error as Error).message}`);
  }
  return parseConfig(json, dirname(path));
}
