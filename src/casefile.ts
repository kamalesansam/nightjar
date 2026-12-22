import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileName, isFileName, within } from "./paths.ts";

export type CaseStatus = "open" | "verified" | "needs-human";

export interface Case {
  id: string;
  testId: string;
  commit: string;
  status: CaseStatus;
  /** The step that is running, or that ran last. */
  step: string;
  reason?: string;
  /** The night that opened the case, when one did. */
  night?: string;
  pr?: { number: number; url: string };
  /** How the SonarQube check on the pull request ended. */
  sonar?: "passed" | "failed" | "timed-out" | "absent";
  /** Known flaky tests that failed during the verification of the fix. */
  knownFlakyFailures?: string[];
  updatedAt: string;
}

/** Readable, safe as a folder and a branch name, and distinct for tests with similar names. */
export function slugFor(testId: string): string {
  const words = testId.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-").slice(0, 60).replaceAll(/^-|-$/g, "");
  const hash = createHash("sha256").update(testId).digest("hex").slice(0, 8);
  // A test id with no letter or digit must not give a name that starts with a hyphen.
  return words ? `${words}-${hash}` : hash;
}

export const casesDir = (root: string): string => within(root, join("state", "cases"));

export const caseDir = (root: string, id: string): string => within(casesDir(root), fileName(id));

export function readCase(root: string, id: string): Case | undefined {
  try {
    const saved = JSON.parse(readFileSync(within(caseDir(root, id), "case.json"), "utf8")) as Case;
    // The folder names the case, whatever the file says.
    return { ...saved, id };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

export function writeCase(root: string, record: Omit<Case, "updatedAt">): Case {
  const saved = { ...record, updatedAt: new Date().toISOString() };
  const dir = caseDir(root, record.id);
  mkdirSync(dir, { recursive: true });
  const file = within(dir, "case.json");
  writeFileSync(`${file}.tmp`, `${JSON.stringify(saved, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
  return saved;
}

export function listCases(root: string): Case[] {
  let ids: string[];
  try {
    ids = readdirSync(casesDir(root), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && isFileName(entry.name))
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  return ids.flatMap((id) => readCase(root, id) ?? []);
}
