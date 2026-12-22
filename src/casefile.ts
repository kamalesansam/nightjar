import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type CaseStatus = "open" | "verified" | "needs-human";

export interface Case {
  id: string;
  testId: string;
  commit: string;
  status: CaseStatus;
  /** The step that is running, or that ran last. */
  step: string;
  reason?: string;
  updatedAt: string;
}

/** Readable, safe as a folder and a branch name, and distinct for tests with similar names. */
export function slugFor(testId: string): string {
  const words = testId.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-").slice(0, 60).replaceAll(/^-|-$/g, "");
  const hash = createHash("sha256").update(testId).digest("hex").slice(0, 8);
  return `${words}-${hash}`;
}

export const casesDir = (root: string): string => join(root, "state", "cases");

export function readCase(root: string, id: string): Case | undefined {
  try {
    return JSON.parse(readFileSync(join(casesDir(root), id, "case.json"), "utf8")) as Case;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

export function writeCase(root: string, record: Omit<Case, "updatedAt">): Case {
  const saved = { ...record, updatedAt: new Date().toISOString() };
  const dir = join(casesDir(root), record.id);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "case.json");
  writeFileSync(`${file}.tmp`, `${JSON.stringify(saved, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
  return saved;
}

export function listCases(root: string): Case[] {
  let ids: string[];
  try {
    ids = readdirSync(casesDir(root)).sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  return ids.flatMap((id) => readCase(root, id) ?? []);
}
