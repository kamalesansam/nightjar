import assert from "node:assert/strict";
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { test } from "node:test";
import { openCase } from "../src/case.ts";
import { caseDir, listCases, slugFor } from "../src/casefile.ts";
import { loadConfig, parseConfig } from "../src/config.ts";
import { stripComments } from "../src/guard.ts";
import { fileName, within } from "../src/paths.ts";
import { childPath, resolveTool } from "../src/tools.ts";
import { checkTestId, isBranch, isRepoSlug } from "../src/values.ts";
import { rawConfig, saying, tempDir } from "./helpers.ts";

test("keeps a path inside its base, following links", (t) => {
  const dir = realpathSync(tempDir(t));
  const base = join(dir, "base");
  const outside = join(dir, "base-other");
  mkdirSync(join(base, "sub"), { recursive: true });
  mkdirSync(outside);
  symlinkSync(outside, join(base, "out"));
  symlinkSync(join(outside, "not-yet"), join(base, "dangling"));
  symlinkSync("sub", join(base, "in"));

  assert.equal(within(base, "."), base);
  assert.equal(within(base, "new/file"), join(base, "new", "file"));
  assert.equal(within(base, "in/file"), join(base, "sub", "file"));
  for (const bad of ["..", "../base-other", outside, "/etc/passwd", "out", "out/file", "dangling", "new/../../x"]) {
    assert.throws(() => within(base, bad), /is outside/, bad);
  }
});

test("allows only slugs as file names", (t) => {
  assert.equal(fileName("a.b_c-1"), "a.b_c-1");
  for (const bad of ["", ".", "..", "a/b", "-a", "a b"]) assert.throws(() => fileName(bad), /safe file name/, bad);
  assert.equal(fileName(slugFor("::")), slugFor("::"));
  const root = tempDir(t);
  assert.throws(() => caseDir(root, "../x"), /safe file name/);
  mkdirSync(join(root, "state", "cases"), { recursive: true });
  writeFileSync(join(root, "state", "cases", ".DS_Store"), "");
  assert.deepEqual(listCases(root), []);
});

test("checks branches, repository slugs and test ids", () => {
  for (const good of ["main", "release/1.2", "nightjar/a-b"]) assert.ok(isBranch(good), good);
  for (const bad of ["", "-f", "--upload-pack=x", "a..b", "a b", "a/", "x.lock", "HEAD@{1}"]) {
    assert.ok(!isBranch(bad), bad);
  }
  assert.ok(isRepoSlug("owner/shop") && isRepoSlug("o-1/.github"));
  for (const bad of ["shop", "-o/shop", "o/-shop", "o/..", "a/b/c"]) assert.ok(!isRepoSlug(bad), bad);
  assert.equal(checkTestId("test/a.ts::s > n").file, "test/a.ts");
  for (const bad of ["a.ts", "::n", "a.ts::", "-a.ts::n", "a.ts::-n", "a.ts::n\nm"]) {
    assert.throws(() => checkTestId(bad), /not a test id/, bad);
  }
});

test("refuses config values that lead elsewhere or read as options", () => {
  const spoils: [(raw: any) => void, RegExp][] = [
    [(raw) => (raw.target.path = "../../elsewhere"), /is outside/],
    [(raw) => (raw.target.source = ["../src"]), /is outside/],
    [(raw) => (raw.target.branch = "--force"), /plain branch name/],
    [(raw) => (raw.target.repo = "-o/shop"), /GitHub slug/],
    [(raw) => (raw.install = ["--eval"]), /a program, not an option/],
  ];
  for (const [spoil, message] of spoils) {
    const raw = rawConfig();
    spoil(raw);
    assert.throws(() => parseConfig(raw, "/root/night"), message);
  }
});

test("refuses a config file outside the working folder", (t) => {
  const file = join(tempDir(t), "nightjar.config.json");
  writeFileSync(file, JSON.stringify(rawConfig()));
  assert.throws(() => loadConfig(file), saying("cannot read ", "is outside"));
  t.mock.method(process, "cwd", () => dirname(file));
  assert.equal(loadConfig(file).batchSize, 2);
  writeFileSync(file, "{ nope");
  assert.throws(() => loadConfig(file), saying("cannot read ", "JSON"));
});

test("refuses a test id that is not one, or names a file outside the target", async (t) => {
  const config = parseConfig(rawConfig(), tempDir(t));
  await assert.rejects(openCase(config, "--upload-pack=x"), /not a test id/);
  await assert.rejects(openCase(config, "../../x.ts::n"), /is outside/);
});

test("finds tools by absolute path and builds the PATH of children from their folders", () => {
  const git = resolveTool("git");
  assert.ok(isAbsolute(git));
  assert.equal(resolveTool("node"), process.execPath);
  assert.throws(() => resolveTool("no-such-command"), /ENOENT/);
  const folders = childPath().split(":");
  assert.ok(folders.includes(dirname(git)) && folders.every((folder) => isAbsolute(folder)));
});

test("reads literals once, however they are nested or left open", () => {
  assert.equal(stripComments("x = /[/*]+\\/\\//; // gone"), "x = /[/*]+\\/\\//; ");
  assert.equal(stripComments("a = 1 / 2; // gone\nb = `t\n// kept`;"), "a = 1 / 2; \nb = `t\n// kept`;");
  // The pattern this replaced took exponential time on a class left open like this.
  const open = `x = /${"[]".repeat(5000)}`;
  assert.equal(stripComments(open), open);
});
