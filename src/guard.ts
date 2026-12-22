/** The rules a fix's diff must pass. Pure: it judges file contents before and after. */
import { withoutTrailing } from "./values.ts";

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

/** The rules in words, for the Reviewer. */
export const GUARD_RULES = [
  "The fix changes at least one file, and only files in the source and test folders.",
  "No test is deleted.",
  "No skip, only or todo is added.",
  "The flaky test keeps its expect and assert lines, and none is loosened.",
  "No retry option or retry wrapper is added.",
  "No timeout is raised to hide the problem.",
];

/** Where the string that opens at `at` ends, or -1 when it is not closed. Only a template spans lines. */
function stringEnd(code: string, at: number): number {
  const quote = code[at];
  const oneLine = quote !== "`";
  for (let next = at + 1; next < code.length; next += 1) {
    if (code[next] === quote) return next + 1;
    if (code[next] === "\\") next += 1;
    if (oneLine && code[next] === "\n") return -1;
  }
  return -1;
}

/** Where the regular expression literal that opens at `at` ends, or -1 when this `/` opens none. */
function regexEnd(code: string, at: number): number {
  let before = at - 1;
  while (before >= 0 && /\s/.test(code[before]!)) before -= 1;
  // After anything else a `/` divides.
  if (before < 0 || !"=(,:!&|?{};".includes(code[before]!)) return -1;
  let inClass = false;
  for (let next = at + 1; next < code.length; next += 1) {
    const char = code[next];
    if (char === "/" && !inClass) return next + 1;
    if (char === "\\") next += 1;
    else if (char === "[") inClass = true;
    else if (char === "]") inClass = false;
    if (code[next] === "\n") return -1;
  }
  return -1;
}

/** The string, comment or regular expression literal that starts at `at`, if one does. */
function tokenAt(code: string, at: number): { end: number; comment: boolean } | undefined {
  const char = code[at];
  let end = -1;
  if (char === '"' || char === "'" || char === "`") end = stringEnd(code, at);
  else if (char !== "/") return undefined;
  else if (code[at + 1] === "/") {
    const newline = code.indexOf("\n", at);
    return { end: newline < 0 ? code.length : newline, comment: true };
  } else if (code[at + 1] === "*") {
    const close = code.indexOf("*/", at + 2);
    return close < 0 ? undefined : { end: close + 2, comment: true };
  } else end = regexEnd(code, at);
  return end < 0 ? undefined : { end, comment: false };
}

/** Replaces each literal and comment, reading the code once from its start. */
function replaceTokens(code: string, replace: (text: string, comment: boolean) => string): string {
  let result = "";
  let copied = 0;
  for (let at = 0; at < code.length; ) {
    const token = tokenAt(code, at);
    if (!token) {
      at += 1;
      continue;
    }
    result += code.slice(copied, at) + replace(code.slice(at, token.end), token.comment);
    at = copied = token.end;
  }
  return result + code.slice(copied);
}

/** The code with its comments removed, so that a commented-out line counts as gone. */
export function stripComments(code: string): string {
  return replaceTokens(code, (text, comment) => (comment ? "" : text));
}

/** The code with comments and literals emptied, so that words in a test's title are not read as calls. */
function stripStrings(code: string): string {
  return replaceTokens(code, (_, comment) => (comment ? "" : '""'));
}

/** `it("name"`, also with modifiers and a table: `test.each(rows)("name"`. */
const TEST_CALL = /(?<![.\w$])(?:it|test)(?:\.\w+)*\s*(?:\([^()]*\)\s*)?\(\s*(["'`])((?:\\.|(?!\1)[^\\])*)\1/g;
const DISABLED =
  /\.(?:skip|only|todo|skipIf|runIf|fails)\b|(?<![.\w$])(?:xit|xtest|xdescribe|fit|fdescribe)\s*\(|\b(?:skip|todo|only)\s*:\s*true\b/g;
const ASSERTION = /\bexpect\w*\s*[.(]|\bassert\w*\s*[.(]/;
/** A word, with what follows it when that makes it an option or a call. */
const RETRY = /(\w+)(\s*[:=(.])?/g;
const RETRY_WORD = /retry|retries/i;
const NUMBER = String.raw`\d[\d_]*(?:\s*\*\s*\d[\d_]*)*`;
/** A word, with the number it is set to or called with, if any. */
const TIMEOUT_OPTION = new RegExp(String.raw`(\w+)(?:\s*[:=(]\s*(${NUMBER}))?`, "g");
const TIMEOUT_WORD = /timeout/i;
/** `it(name, body, 10000)`: the number that closes a call after its function. */
const TIMEOUT_ARGUMENT = new RegExp(String.raw`\}\s*,\s*(${NUMBER})\s*(?:,\s*)?\)`, "g");

const inFolders = (path: string, folders: string[]): boolean =>
  folders.some((folder) => path.startsWith(`${withoutTrailing(folder, "/")}/`));

const matches = (code: string, pattern: RegExp): number => code.match(pattern)?.length ?? 0;

const retries = (code: string): number =>
  [...code.matchAll(RETRY)].filter(([, word, opens]) => opens !== undefined && RETRY_WORD.test(word!)).length;

const testNames = (code: string): string[] => [...stripComments(code).matchAll(TEST_CALL)].map((found) => found[2]!);

function timeouts(code: string): number[] {
  const bare = stripStrings(code);
  const options = [...bare.matchAll(TIMEOUT_OPTION)].flatMap(([, word, value]) =>
    value !== undefined && TIMEOUT_WORD.test(word!) ? [value] : [],
  );
  const closing = [...bare.matchAll(TIMEOUT_ARGUMENT)].map((found) => found[1]!);
  return [...options, ...closing].map((value) =>
    value.split("*").reduce((product, factor) => product * Number(factor.trim().replaceAll("_", "")), 1),
  );
}

/** The text of one test, from its `it(` to the matching bracket, or the whole file if not found. */
function testBlock(code: string, name: string): string {
  const clean = stripComments(code);
  const title = name.split(" > ").at(-1)!;
  const found = [...clean.matchAll(TEST_CALL)].find((call) => call[2]!.replaceAll(/\\(.)/g, "$1") === title);
  if (!found) return clean;
  // Blank the literals, keeping their length, so that brackets inside them do not count.
  const rest = replaceTokens(clean.slice(found.index), (literal) => " ".repeat(literal.length));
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
    const count = (code: string): number => retries(stripStrings(code));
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
