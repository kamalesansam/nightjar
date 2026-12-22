import { createSandbox } from "./fixtures/sandbox.ts";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parseConfig } from "../src/config.ts";
import type { Evidence } from "../src/evidence.ts";
import { commitAndPush, persist, pullRequestBody } from "../src/publish.ts";
import { observe, openRegistry, refreshPullRequests } from "../src/registry.ts";
import { postIssue, reportFile } from "../src/report.ts";
import type { TestStats } from "../src/triage.ts";
import { prepareWorktree } from "../src/worktree.ts";
import { assertInOrder, assertOnOneLine, rawConfig, tempDir } from "./helpers.ts";

test("pushes once, never by force, and only the paths it is given", (t) => {
  const sandbox = createSandbox(tempDir(t));
  const config = parseConfig(sandbox.raw, sandbox.root);
  const worktree = prepareWorktree(config.target, join(sandbox.root, "tree"), "nightjar/x");
  assert.throws(() => commitAndPush(worktree, [], "m"), /nothing to commit/);
  writeFileSync(join(worktree.path, "src", "zone.txt"), "nowhere\n");
  writeFileSync(join(worktree.path, "stray.txt"), "left by a test run");
  const first = commitAndPush(worktree, ["src/zone.txt"], "fix");
  assert.deepEqual(commitAndPush(worktree, ["src/zone.txt"], "fix"), first);
  assert.equal(sandbox.git("-C", sandbox.origin, "rev-parse", "nightjar/x"), first.sha);
  assert.equal(sandbox.git("-C", sandbox.origin, "ls-tree", "--name-only", "nightjar/x", "stray.txt"), "");

  // Someone else moved the branch on the remote: the push is refused.
  sandbox.git("push", "-q", "-f", "origin", "main:nightjar/x");
  sandbox.git("commit", "-q", "--allow-empty", "-m", "theirs");
  sandbox.git("push", "-q", "origin", "main:nightjar/x");
  assert.throws(() => commitAndPush(worktree, [], "fix"), /rejected|non-fast-forward|fetch first/);
});

test("lists apart the tests that are broken on the base commit", () => {
  const tally = { runs: 2, failures: 1, rate: 0.5 };
  const evidence = { testId: "t::a", commit: "c".repeat(40), passes: 1, failures: 1, rate: 0.5 };
  const proof = {
    evidence: { ...evidence, byTimeZone: { UTC: tally }, byLoad: {} } as unknown as Evidence,
    diagnosis: {},
    changed: "x",
    paths: [],
    runs: "3 suite runs",
    knownFailures: [],
  };
  const body = pullRequestBody({ ...proof, brokenFailures: ["t::dead"], alsoOnBase: ["t::order"] });
  assertInOrder(body, "These tests fail in every run on the base commit:", "- `t::dead`");
  assertInOrder(body, "also fail on the base commit with the same seed", "- `t::order`");
  assert.doesNotMatch(pullRequestBody(proof), /on the base commit:|same seed/);
});

test("tries a GitHub step again, and gives up after three", async () => {
  let calls = 0;
  const flaky = () => {
    calls += 1;
    if (calls < 3) throw new Error("network");
    return calls;
  };
  const waits: string[] = [];
  const retry = { pausesSeconds: [0.001, 0.002], log: (_step: string, message: string) => waits.push(message) };
  assert.equal(await persist(flaky, retry), 3);
  assert.equal(waits.length, 2);
  assertOnOneLine(waits[1]!, "retrying in 0.002s, try 3 of 3: network");
  await assert.rejects(persist(() => assert.fail("down"), retry), /down/);
});

test("keeps trying GitHub for about five minutes by default", () => {
  const { retryPausesSeconds } = parseConfig(rawConfig(), ".").github;
  assert.equal(retryPausesSeconds.reduce((sum, pause) => sum + pause, 0), 300);
  assert.ok(retryPausesSeconds.every((pause, i) => i === 0 || pause >= retryPausesSeconds[i - 1]!));
});

test("posts one issue a night, and updates it the second time", async (t) => {
  const sandbox = createSandbox(tempDir(t));
  const config = parseConfig(sandbox.raw, sandbox.root);
  const file = reportFile(sandbox.root, "2026-12-22");
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, "first");
  const post = () => postIssue(config, "2026-12-22", () => {});
  const url = await post();
  writeFileSync(file, "second");
  assert.equal(await post(), url);
  assert.deepEqual(
    sandbox.gh().issues!.map((issue) => [issue.title, issue.body]),
    [["Nightjar morning report, 2026-12-22", "second"]],
  );

  // A closed issue is left as it is, whatever its title.
  sandbox.editGh((state) => Object.assign(state.issues![0]!, { state: "CLOSED" }));
  writeFileSync(file, "third");
  assert.notEqual(await post(), url);
  assert.deepEqual(sandbox.gh().issues!.map((issue) => issue.body), ["second", "third"]);
});

test("keeps a second case away while a pull request is open or the merged fix is not here", async (t) => {
  const sandbox = createSandbox(tempDir(t));
  const config = parseConfig(sandbox.raw, sandbox.root);
  const registry = openRegistry(sandbox.root);
  const stats = { id: "t.js::me@example.com", rate: 0.2 } as TestStats;
  const see = (night: string) => observe(registry, config.target, stats, night);
  assert.deepEqual(await see("n1"), { eligible: true, regression: false });

  const open = { url: "https://github.example/owner/shop/pull/1", state: "open" as const };
  await registry.save({ ...(await registry.get(stats.id))!, status: "fix-proposed", pr: open });
  assert.deepEqual(await see("n2"), { eligible: false, regression: false });

  sandbox.editGh((state) => {
    const fields = { number: 1, url: open.url, head: "main", base: "main", title: "", body: "" };
    state.prs.push({ ...fields, state: "MERGED", mergeCommit: { oid: "0".repeat(40) } });
  });
  await refreshPullRequests(registry, () => {});
  assert.deepEqual(await see("n3"), { eligible: false, regression: false });
  const [entry] = await registry.list();
  assert.deepEqual([entry!.testId, entry!.status, entry!.firstSeen, entry!.lastSeen], [stats.id, "fixed", "n1", "n3"]);
});
