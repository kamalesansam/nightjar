/** The memory of known flaky tests across nights: one record per test in an omega-memory file store. */
import { join } from "node:path";
import { FileMemoryStore } from "@future-agi/omega-memory";
import type { Config } from "./config.ts";
import { within } from "./paths.ts";
import { gh } from "./publish.ts";
import type { TestStats } from "./triage.ts";
import { succeeds } from "./worktree.ts";

/**
 * `flaky`: seen, with no fix proposed. `fix-proposed`: a fix passed every check. `needs-human`: the
 * crew could not finish. `fixed`: its pull request was merged. `regressed`: flaky again after that.
 */
export type KnownStatus = "flaky" | "fix-proposed" | "needs-human" | "fixed" | "regressed";

export interface Known {
  testId: string;
  firstSeen: string;
  lastSeen: string;
  rate: number;
  cause?: string;
  status: KnownStatus;
  pr?: { url: string; state: "open" | "merged" | "closed"; mergeCommit?: string };
}

export interface Registry {
  list(): Promise<Known[]>;
  get(testId: string): Promise<Known | undefined>;
  save(entry: Known): Promise<void>;
}

const TAG = "flaky-test";

export function openRegistry(root: string): Registry {
  // Clear text and no write gate: test ids must be kept as they are. No model, no network.
  const store = new FileMemoryStore(within(root, join("state", "registry", "memory.json")), {
    encryption: false,
    writeGate: false,
    readLog: false,
  });
  const records = async () => store.list(undefined);
  const entryOf = (record: { metadata?: unknown }): Known => record.metadata as Known;
  return {
    list: async () =>
      (await records())
        .filter((record) => record.tags.includes(TAG))
        .map(entryOf)
        .sort((a, b) => a.testId.localeCompare(b.testId)),
    get: async (testId) => (await records()).map(entryOf).find((entry) => entry?.testId === testId),
    async save(entry) {
      const found = (await records()).find((record) => entryOf(record)?.testId === entry.testId);
      const fields = {
        content: entry.testId,
        importance: entry.rate,
        metadata: JSON.parse(JSON.stringify(entry)) as Record<string, never>,
      };
      if (found) await store.update(found.id, fields);
      else await store.put({ ...fields, scope: "global", tags: [TAG] });
    },
  };
}

/** Asks GitHub what became of every open pull request. One that cannot be read stays open. */
export async function refreshPullRequests(registry: Registry, log: (message: string) => void): Promise<void> {
  for (const entry of await registry.list()) {
    if (entry.pr?.state !== "open") continue;
    try {
      const view = JSON.parse(gh(["pr", "view", entry.pr.url, "--json", "state,mergeCommit"])) as {
        state: string;
        mergeCommit: { oid: string } | null;
      };
      if (view.state === "OPEN") continue;
      const merged = view.state === "MERGED";
      const pr = { url: entry.pr.url, state: merged ? ("merged" as const) : ("closed" as const) };
      await registry.save({
        ...entry,
        status: merged ? "fixed" : entry.status,
        pr: merged && view.mergeCommit ? { ...pr, mergeCommit: view.mergeCommit.oid } : pr,
      });
      log(`${entry.pr.url} is ${pr.state}: ${entry.testId}`);
    } catch (error) {
      log(`cannot read ${entry.pr.url}: ${(error as Error).message}`);
    }
  }
}

/**
 * Records that a test is flaky tonight. Answers whether it may get a case: not while its pull
 * request is open, nor while the target does not yet hold the merged fix.
 */
export async function observe(
  registry: Registry,
  target: Config["target"],
  test: TestStats,
  night: string,
): Promise<{ eligible: boolean; regression: boolean }> {
  const known = await registry.get(test.id);
  const merged = known?.pr?.state === "merged" ? known.pr.mergeCommit : undefined;
  // Runs of a commit without the fix say nothing about the fix.
  const stale = merged !== undefined && !succeeds(target.path, "merge-base", "--is-ancestor", merged, "HEAD");
  const regression = known?.status === "fixed" && merged !== undefined && !stale;
  const status = regression ? "regressed" : (known?.status ?? "flaky");
  await registry.save({ ...known, testId: test.id, firstSeen: known?.firstSeen ?? night, lastSeen: night, rate: test.rate, status });
  return { eligible: known?.pr?.state !== "open" && !stale, regression };
}
