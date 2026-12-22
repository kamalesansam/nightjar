/**
 * Everything a case or a night needs with no model and no network: a small flaky target with a bare
 * `origin`, the stand-in worker and a stand-in `gh` that the config's `tools` points at.
 *
 * Import this before anything that loads Omega, which reads its home from the environment.
 */
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { resolveTool } from "../../src/tools.ts";
import type { Check, GhState } from "./stand-in-gh.ts";
import type { Script, Step } from "./stand-in-worker.ts";

export const STAND_IN = resolve(import.meta.dirname, "stand-in-worker.ts");
const STAND_IN_GH = resolve(import.meta.dirname, "stand-in-gh.ts");

const home = mkdtempSync(join(tmpdir(), "nightjar-home-"));
process.on("exit", () => rmSync(home, { recursive: true, force: true }));
const gh = join(home, "gh");
writeFileSync(gh, `#!/bin/sh\nexec "${process.execPath}" "${STAND_IN_GH}" "$@"\n`);
chmodSync(gh, 0o755);
// Omega encrypts its stores with a key in its home: keep the tests out of the user's, and readable.
process.env.OMEGA_HOME = join(home, "omega");
process.env.OMEGA_STORE_ENCRYPTION = "off";

/** The suite's one test fails in the time zone that `src/zone.txt` names. */
const RUN_SUITE = `
const { readFileSync, writeFileSync } = require("node:fs");
const junit = process.argv[4] ?? process.env.JUNIT_FILE;
const bad = readFileSync("src/zone.txt", "utf8").trim() === process.env.TZ;
writeFileSync(junit, '<testsuite><testcase classname="test/zone.test.js" name="zone &gt; holds">' +
  (bad ? '<failure message="wrong zone"/>' : '') + '</testcase></testsuite>');
process.exit(bad ? 1 : 0);
`;

export const TEST_FILE = `describe("zone", () => {
  it("holds", () => {
    expect(zone()).toBe("here");
  });
});
`;

export const TEST_ID = "test/zone.test.js::zone > holds";

export const DIAGNOSIS = {
  category: "time zone",
  rootCause: "The code reads the local zone. It should not.",
  fixBelongs: "code",
  plan: "Use UTC.",
  files: ["src/zone.txt"],
  confidence: 0.9,
};

export const GOOD: Step = {
  files: { "src/zone.txt": "nowhere\n" },
  answer: { changed: "the zone", why: "no zone fails" },
};

export const sonar = (bucket: string): Check => ({
  name: "SonarCloud Code Analysis",
  state: bucket.toUpperCase(),
  bucket,
  link: `https://sonar.example/${bucket}`,
});

export interface Options {
  detective?: Step[];
  fixer?: Step[];
  reviewer?: Step[];
  checks?: Check[][];
}

export function createSandbox(root: string, options: Options = {}) {
  const target = join(root, "target");
  const origin = join(root, "origin.git");
  for (const folder of ["src", "test"]) mkdirSync(join(target, folder), { recursive: true });
  writeFileSync(join(target, "suite.js"), RUN_SUITE);
  writeFileSync(join(target, "one.js"), RUN_SUITE);
  writeFileSync(join(target, "src", "zone.txt"), "America/Los_Angeles\n");
  writeFileSync(join(target, "test", "zone.test.js"), TEST_FILE);
  writeFileSync(join(target, ".gitignore"), "node_modules/\n");
  const git = (...args: string[]): string =>
    execFileSync(resolveTool("git"), args, { cwd: target, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  execFileSync(resolveTool("git"), ["init", "-q", "--bare", "-b", "main", origin]);
  git("init", "-q", "-b", "main");
  git("config", "user.name", "t");
  git("config", "user.email", "t@example.com");
  git("add", ".");
  git("commit", "-q", "-m", "suite");
  git("remote", "add", "origin", origin);
  git("push", "-q", "origin", "main");

  const scriptFile = join(root, "script.json");
  const { detective = [{ answer: DIAGNOSIS }], fixer = [GOOD], reviewer } = options;
  const script: Script = { detective, fixer, reviewer };
  writeFileSync(scriptFile, JSON.stringify(script));

  const ghFile = join(root, "gh.json");
  const ghState: GhState = { origin, prs: [], checks: options.checks ?? [[sonar("pass")]], calls: [] };
  writeFileSync(ghFile, JSON.stringify(ghState));
  process.env.STAND_IN_GH = ghFile;

  const raw = {
    tools: { gh },
    target: { path: "target", repo: "owner/shop", branch: "main" },
    install: ["node", "-e", "require('fs').mkdirSync('node_modules')"],
    test: {
      command: ["node", "suite.js"],
      env: { SEED: "{seed}", JUNIT_FILE: "{junit}" },
      one: { command: ["node", "one.js", "{file}", "{name}", "{junit}"] },
    },
    settings: { timeZones: ["UTC", "America/Los_Angeles"], load: [false] },
    batchSize: 4,
    thresholds: { minFailures: 1, minPasses: 2, minRuns: 20, minRate: 0.01, maxRate: 0.99 },
    budgets: { runTimeoutSeconds: 30, huntMinutes: 5, reserveMinutes: 0, pauseSeconds: 1 },
    sonar: { waitMinutes: 0.03, pollSeconds: 0.05 },
    verify: { testRuns: 3, suiteRuns: 2 },
    soak: { batchRuns: 2 },
    worker: { command: [process.execPath, STAND_IN, scriptFile], timeoutSeconds: 60 },
  };
  const configFile = join(root, "nightjar.config.json");
  writeFileSync(configFile, JSON.stringify(raw));

  const readGh = (): GhState => JSON.parse(readFileSync(ghFile, "utf8")) as GhState;
  return {
    root,
    target,
    origin,
    raw,
    configFile,
    scriptFile,
    git,
    gh: readGh,
    editGh(edit: (state: GhState) => void): void {
      const state = readGh();
      edit(state);
      writeFileSync(ghFile, JSON.stringify(state));
    },
  };
}
