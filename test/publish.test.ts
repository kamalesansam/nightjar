import { createSandbox } from "./fixtures/sandbox.ts";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { parseConfig } from "../src/config.ts";
import { collectEvidence } from "../src/evidence.ts";
import { commitAndPush, persist } from "../src/publish.ts";
import { observe, openRegistry, refreshPullRequests } from "../src/registry.ts";
import { postIssue, reportFile } from "../src/report.ts";
import type { TestStats } from "../src/triage.ts";
import { verifyFix } from "../src/verify.ts";
import { prepareWorktree } from "../src/worktree.ts";
import { assertOnOneLine, rawConfig, runRecord, tempDir } from "./helpers.ts";

/** A suite with the case's test `a` and another test that fails when its file says so. */
const SUITE = `
const { existsSync, writeFileSync } = require("node:fs");
const test = (name, bad) => '<testcase classname="t.js" name="' + name + '">' + (bad ? '<failure/>' : '') + '</testcase>';
const other = existsSync("other-fails");
writeFileSync(process.env.JUNIT_FILE, '<testsuite>' + test("a", existsSync("a-fails")) + test("b", other) + '</testsuite>');
process.exit(other || existsSync("crash") ? 1 : 0);
`;

function verification(t: TestContext) {
  const root = tempDir(t);
  const worktree = join(root, "target");
  mkdirSync(worktree);
  writeFileSync(join(worktree, "suite.js"), SUITE);
  const raw = rawConfig();
  const config = parseConfig(
    { ...raw, test: { ...raw.test, one: { command: ["node", "suite.js", "{file}", "{name}", "{junit}"], env: raw.test.env } }, verify: { testRuns: 1, suiteRuns: 2 } },
    root,
  );
  const records = [runRecord({}, { commit: "c" })];
  records[0]!.tests = [{ id: "t.js::a", file: "t.js", name: "a", status: "failed", durationMs: 1 }];
  const evidence = collectEvidence(records, "c", "t.js::a");
  const verify = (known: string[]) =>
    verifyFix({ config, evidence, worktree, reports: join(root, "reports"), knownFlaky: new Set(known) });
  return { worktree, verify };
}

test("lets a suite run fail only on tests already known to be flaky", async (t) => {
  const { worktree, verify } = verification(t);
  const clean = await verify([]);
  assert.deepEqual(clean.passed && clean.knownFailures, []);

  writeFileSync(join(worktree, "other-fails"), "");
  // The one-test stage here runs the whole suite, so the other test counts there.
  assert.equal((await verify(["t.js::b"])).passed, false);
});

test("records the known flaky tests that failed, and never tolerates the case's own", async (t) => {
  const { worktree, verify } = verification(t);
  writeFileSync(join(worktree, "suite.js"), `if (process.argv.length > 2) require("node:fs").rmSync("other-fails", { force: true });
else require("node:fs").writeFileSync("other-fails", "");\n${SUITE}`);
  const known = await verify(["t.js::b"]);
  assert.deepEqual(known.passed && known.knownFailures, ["t.js::b"]);

  const unknown = await verify([]);
  assertOnOneLine(unknown.passed ? "" : unknown.reason, "suite run 1 of 2", "t.js::b failed");

  writeFileSync(join(worktree, "a-fails"), "");
  const own = await verify(["t.js::a", "t.js::b"]);
  assertOnOneLine(own.passed ? "" : own.reason, "test run 1 of 1", "t.js::a failed");
});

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

test("tries a GitHub step again, and gives up after three", async () => {
  let calls = 0;
  const flaky = () => {
    calls += 1;
    if (calls < 3) throw new Error("network");
    return calls;
  };
  assert.equal(await persist(flaky, 1), 3);
  await assert.rejects(persist(() => assert.fail("down"), 1), /down/);
});

test("posts one issue a night, and updates it the second time", async (t) => {
  const sandbox = createSandbox(tempDir(t));
  const config = parseConfig(sandbox.raw, sandbox.root);
  const file = reportFile(sandbox.root, "2026-12-22");
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, "first");
  const url = await postIssue(config, "2026-12-22");
  writeFileSync(file, "second");
  assert.equal(await postIssue(config, "2026-12-22"), url);
  assert.deepEqual(
    sandbox.gh().issues!.map((issue) => [issue.title, issue.body]),
    [["Nightjar morning report, 2026-12-22", "second"]],
  );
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
