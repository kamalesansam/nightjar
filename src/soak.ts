/**
 * The soak: a night's spare hours spent testing the fixes that are waiting in open pull requests.
 * It opens no case and uses no worker. Each run is saved before the next one starts, so it counts
 * once, whenever the process is stopped.
 */
import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { caseDir, listCases, worktreeDir, writeCase, type Case, type Soak, type Verified } from "./casefile.ts";
import type { Config } from "./config.ts";
import { collectEvidence } from "./evidence.ts";
import { ledgerFile } from "./hunt.ts";
import { openLedger } from "./ledger.ts";
import { timestamp, type Log } from "./logger.ts";
import { chancePassing, luckSentence, runsNeeded } from "./luck.ts";
import { relativePaths, within } from "./paths.ts";
import { gh, persist } from "./publish.ts";
import type { Registry } from "./registry.ts";
import type { SuiteResult } from "./suite.ts";
import { oneTest, problem, runInWorktree } from "./verify.ts";

export interface Soaking {
  config: Config;
  registry: Registry;
  log: Log;
  /** No run starts after this time. */
  deadline: number;
  /** Cases whose runs gave no result tonight. */
  unsoakable: Set<string>;
}

/** The verified fix with an open pull request that has been soaked the least. */
async function nextFix({ config, registry, unsoakable }: Soaking): Promise<Case | undefined> {
  const open = new Set(
    (await registry.list()).flatMap((entry) => (entry.pr?.state === "open" ? [entry.pr.url] : [])),
  );
  return listCases(config.root)
    .filter((record) => record.status === "verified" && record.pr && open.has(record.pr.url))
    .filter((record) => !unsoakable.has(record.id))
    .sort((a, b) => (a.soak?.runs ?? 0) - (b.soak?.runs ?? 0))[0];
}

/** For a case verified before its record kept this: read from the ledger, counting no earlier run. */
function fromLedger(config: Config, record: Case): Verified {
  const evidence = collectEvidence(openLedger(ledgerFile(config)).read(), record.commit, record.testId);
  const { failingRate: rate, file, name, failingSettings: settings } = evidence;
  const needed = runsNeeded(rate, config.verify.maxLuck);
  const summary = luckSentence(rate, 0, config.verify.maxLuck);
  return { rate, needed, done: 0, chance: chancePassing(rate, 0), capped: false, summary, file, name, settings };
}

function failureOf(result: SuiteResult, testId: string): { message: string; output: string } | undefined {
  const own = result.tests.find((test) => test.id === testId);
  if (own?.status === "failed") return { message: own.message ?? "", output: own.output ?? "" };
  return result.timedOut ? { message: "timed out", output: "" } : undefined;
}

interface Fix {
  record: Case;
  verification: Verified;
  worktree: string;
  /** Where the report and the output of the runs go. */
  folder: string;
}

/** One run of the fixed test, saved in its case. Throws when the run says neither passed nor failed. */
async function soakRun({ config, registry }: Soaking, fix: Fix): Promise<Case> {
  const { record, verification, worktree, folder } = fix;
  const soaked = record.soak ?? { runs: 0, failures: 0 };
  const run = soaked.runs + 1;
  const setting = verification.settings[soaked.runs % verification.settings.length]!;
  const files = join(folder, "run");
  const values = oneTest(worktree, verification);
  const template = config.test.one;
  const { result, seed } = await runInWorktree({ config, worktree, template, values, setting, files });

  const failure = failureOf(result, record.testId);
  const found = failure ? undefined : problem(result, record.testId, new Set());
  if (found !== undefined) throw new Error(found);

  const failures = soaked.failures + (failure ? 1 : 0);
  const passed = verification.done + run - failures;
  const soak: Soak = {
    runs: run,
    failures,
    lastAt: new Date().toISOString(),
    summary: luckSentence(verification.rate, passed, config.verify.maxLuck),
  };
  let { status, reason } = record;
  if (failure) {
    const message = relativePaths(failure.message, config.root);
    const output = relativePaths(failure.output, config.root);
    soak.summary = `It failed in soak run ${run}, after passing ${passed} runs in a row: the fix did not hold.`;
    soak.failure = { run, setting, seed, message, output };
    status = "fix-regressed";
    reason = `the fix did not hold: soak run ${run} failed: ${message}`;
    // The next run would write over them.
    for (const kind of ["log", "xml"]) {
      if (existsSync(`${files}.${kind}`)) renameSync(`${files}.${kind}`, join(folder, `failure.${kind}`));
    }
    const known = await registry.get(record.testId);
    if (known) await registry.save({ ...known, status: "needs-human" });
  }
  return writeCase(config.root, { ...record, status, reason, verification, soak }, record.updatedAt);
}

/** Up to `soak.batchRuns` runs of one open fix, fewer when it fails or the time is up. */
export async function soakBatch(soaking: Soaking): Promise<void> {
  const { config, log, deadline, unsoakable } = soaking;
  let record = await nextFix(soaking);
  if (!record || Date.now() >= deadline) return;
  const { id, testId } = record;
  const startedAt = Date.now();
  let ran = 0;
  try {
    const worktree = worktreeDir(config.root, id);
    if (!existsSync(worktree)) throw new Error(`its worktree ${worktree} is gone`);
    const verification = record.verification ?? fromLedger(config, record);
    const folder = within(caseDir(config.root, id), "soak");
    while (ran < config.soak.batchRuns && record.status === "verified" && Date.now() < deadline) {
      record = await soakRun(soaking, { record, verification, worktree, folder });
      ran += 1;
    }
  } catch (error) {
    unsoakable.add(id);
    log("soak", `${testId}: no result, not soaked again tonight: ${(error as Error).message}`);
  }
  if (ran === 0) return;
  const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
  const { runs, failures, summary, failure } = record.soak!;
  log("soak", `${testId}: ran ${ran} times in ${seconds}s; in all ${runs} runs, ${failures} failures. ${summary}`);
  if (failure) log("soak", `${testId}: the fix did not hold: soak run ${failure.run} failed: ${failure.message}`);
}

const COMMENT_LENGTH = 1000;

function commentBody(marker: string, night: string, record: Case): string {
  const { runs, failures, lastAt, summary, failure } = record.soak!;
  const detail = failure
    ? `\nThe failure:\n\n\`\`\`\n${failure.message.slice(0, COMMENT_LENGTH).replaceAll("```", "'''")}\n\`\`\`\n`
    : "";
  return `${marker}
## Nightjar soak, ${night}

Soak runs: ${runs}. Failures: ${failures}. Last run: ${timestamp(new Date(lastAt))}.

${summary}
${detail}`;
}

/** Creates tonight's comment on a pull request, or updates it when it is there already. */
function postComment(config: Config, night: string, record: Case): void {
  const { repo } = config.target;
  const { number } = record.pr!;
  if (!Number.isInteger(number)) throw new Error(`case ${record.id} has no pull request number`);
  const marker = `<!-- nightjar-soak ${night} -->`;
  const folder = within(caseDir(config.root, record.id), "soak");
  mkdirSync(folder, { recursive: true });
  const file = within(folder, "comment.md");
  writeFileSync(file, relativePaths(commentBody(marker, night, record), config.root));
  const comments = `repos/${repo}/issues/${number}/comments`;
  const found = gh(["api", comments, "--paginate", "--jq", ".[] | {id, body}"])
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { id: number; body: string })
    .find((comment) => comment.body.startsWith(marker));
  const body = ["-F", `body=@${file}`];
  if (!found) gh(["api", comments, ...body]);
  else if (Number.isInteger(found.id)) gh(["api", "-X", "PATCH", `repos/${repo}/issues/comments/${found.id}`, ...body]);
}

/** One comment with the totals on each pull request soaked since the night started. */
export async function postSoakComments(config: Config, night: string, since: string, log: Log): Promise<void> {
  const soaked = listCases(config.root).filter((record) => record.pr && record.soak && record.soak.lastAt >= since);
  for (const record of soaked) {
    try {
      await persist(() => postComment(config, night, record));
      log("soak", `commented on ${record.pr!.url}`);
    } catch (error) {
      log("soak", `cannot comment on ${record.pr!.url}: ${(error as Error).message}`);
    }
  }
}
