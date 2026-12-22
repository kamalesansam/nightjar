/** The rules a fix's diff must pass. Pure: it judges file contents before and after. */

export interface Change {
  path: string;
  /** Null when the file did not exist. */
  before: string | null;
  /** Null when the file is deleted. */
  after: string | null;
}

export interface GuardInput {
  changes: Change[];
  testFile: string;
  /** The flaky test's name as JUnit gives it, such as `suite > test`. */
  testName: string;
  source: string[];
  tests: string[];
  maxTimeoutMs: number;
}

export type Rule = "no-change" | "outside-folders" | "deleted-test" | "skip" | "assertion" | "retry" | "timeout";

export type Verdict = { passed: true } | { passed: false; rule: Rule; reason: string };

/** A string, a comment or a regular expression literal, whichever starts first. */
const LITERALS =
  /("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`|(?<=[=(,:!&|?{};]\s*)\/(?![/*])(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n])+\/)|\/\/[^\n]*|\/\*[\s\S]*?\*\//g;

/** The code with its comments removed, so that a commented-out line counts as gone. */
export function stripComments(code: string): string {
  return code.replace(LITERALS, (_, literal: string | undefined) => literal ?? "");
}

/** The code with comments and literals emptied, so that words in a test's title are not read as calls. */
function stripStrings(code: string): string {
  return code.replace(LITERALS, (_, literal: string | undefined) => (literal ? '""' : ""));
}

/** `it("name"`, also with modifiers and a table: `test.each(rows)("name"`. */
const TEST_CALL = /(?<![.\w$])(?:it|test)(?:\.\w+)*\s*(?:\([^()]*\)\s*)?\(\s*(["'`])((?:\\.|(?!\1)[^\\])*)\1/g;
const DISABLED =
  /\.(?:skip|only|todo|skipIf|runIf|fails)\b|(?<![.\w$])(?:xit|xtest|xdescribe|fit|fdescribe)\s*\(|\b(?:skip|todo|only)\s*:\s*true\b/g;
const ASSERTION = /\bexpect\w*\s*[.(]|\bassert\w*\s*[.(]/;
const RETRY = /\b\w*(?:retry|retries)\w*\s*[:=(.]/gi;
const NUMBER = String.raw`\d[\d_]*(?:\s*\*\s*\d[\d_]*)*`;
const TIMEOUT_OPTION = new RegExp(String.raw`\b\w*timeout\w*\s*[:=(]\s*(${NUMBER})`, "gi");
/** `it(name, body, 10000)`: the number that closes a call after its function. */
const TIMEOUT_ARGUMENT = new RegExp(String.raw`\}\s*,\s*(${NUMBER})\s*,?\s*\)`, "g");

const inFolders = (path: string, folders: string[]): boolean =>
  folders.some((folder) => path.startsWith(`${folder.replace(/\/+$/, "")}/`));

const matches = (code: string, pattern: RegExp): number => code.match(pattern)?.length ?? 0;

const testNames = (code: string): string[] => [...stripComments(code).matchAll(TEST_CALL)].map((found) => found[2]!);

function timeouts(code: string): number[] {
  const bare = stripStrings(code);
  return [TIMEOUT_OPTION, TIMEOUT_ARGUMENT].flatMap((pattern) =>
    [...bare.matchAll(pattern)].map((found) =>
      found[1]!.split("*").reduce((product, factor) => product * Number(factor.trim().replaceAll("_", "")), 1),
    ),
  );
}

/** The text of one test, from its `it(` to the matching bracket, or the whole file if not found. */
function testBlock(code: string, name: string): string {
  const clean = stripComments(code);
  const title = name.split(" > ").at(-1)!;
  const found = [...clean.matchAll(TEST_CALL)].find((call) => call[2]!.replaceAll(/\\(.)/g, "$1") === title);
  if (!found) return clean;
  // Blank the literals, keeping their length, so that brackets inside them do not count.
  const rest = clean.slice(found.index).replace(LITERALS, (literal) => " ".repeat(literal.length));
  let depth = 0;
  let opened = false;
  for (let at = 0; at < rest.length; at += 1) {
    if (rest[at] === "(") {
      depth += 1;
      opened = true;
    }
    if (rest[at] === ")") depth -= 1;
    // A table's `each(rows)` closes before the title; the test's own call holds it.
    if (opened && depth === 0 && at > found[0].length) return clean.slice(found.index, found.index + at + 1);
  }
  return clean.slice(found.index);
}

const assertions = (code: string): number => code.split("\n").filter((line) => ASSERTION.test(line)).length;

type Check = (input: GuardInput) => string | undefined;

const noChange: Check = ({ changes }) => (changes.length === 0 ? "the fix changes no file" : undefined);

const outsideFolders: Check = ({ changes, source, tests }) => {
  const outside = changes.filter((change) => !inFolders(change.path, [...source, ...tests]));
  if (outside.length === 0) return undefined;
  const paths = outside.map((change) => change.path).join(", ");
  return `${paths}: outside the source and test folders (${[...source, ...tests].join(", ")})`;
};

const deletedTest: Check = ({ changes, tests }) => {
  for (const { path, before, after } of changes) {
    if (before === null || !inFolders(path, tests)) continue;
    if (after === null) return `${path} is deleted`;
    const left = testNames(after);
    for (const name of testNames(before)) {
      const at = left.indexOf(name);
      if (at < 0) return `${path} no longer has the test "${name}"`;
      left.splice(at, 1);
    }
  }
  return undefined;
};

const skip: Check = ({ changes, tests }) => {
  for (const { path, before, after } of changes) {
    if (after === null || !inFolders(path, tests)) continue;
    const count = (code: string): number => matches(stripStrings(code), DISABLED);
    if (count(after) > count(before ?? "")) return `${path} adds a skip, only or todo`;
  }
  return undefined;
};

const assertion: Check = ({ changes, testFile, testName }) => {
  const change = changes.find((entry) => entry.path === testFile);
  if (!change || change.before === null || change.after === null) return undefined;
  const before = assertions(testBlock(change.before, testName));
  const after = assertions(testBlock(change.after, testName));
  if (after >= before) return undefined;
  return `"${testName}" had ${before} expect or assert lines and now has ${after}`;
};

const retry: Check = ({ changes }) => {
  for (const { path, before, after } of changes) {
    const count = (code: string): number => matches(stripStrings(code), RETRY);
    if (after !== null && count(after) > count(before ?? "")) return `${path} adds a retry option or wrapper`;
  }
  return undefined;
};

const timeout: Check = ({ changes, maxTimeoutMs }) => {
  for (const { path, before, after } of changes) {
    if (after === null) continue;
    const old = timeouts(before ?? "");
    for (const value of timeouts(after)) {
      const at = old.indexOf(value);
      if (at >= 0) old.splice(at, 1);
      else if (value > maxTimeoutMs) return `${path} sets a timeout of ${value} ms, above the cap of ${maxTimeoutMs} ms`;
    }
  }
  return undefined;
};

const RULES: [Rule, Check][] = [
  ["no-change", noChange],
  ["outside-folders", outsideFolders],
  ["deleted-test", deletedTest],
  ["skip", skip],
  ["assertion", assertion],
  ["retry", retry],
  ["timeout", timeout],
];

export function checkGuard(input: GuardInput): Verdict {
  for (const [rule, check] of RULES) {
    const reason = check(input);
    if (reason !== undefined) return { passed: false, rule, reason };
  }
  return { passed: true };
}
