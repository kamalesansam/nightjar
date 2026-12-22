/**
 * A `gh` for tests and for the stand-in pull-the-plug run: pull requests and checks live in the JSON
 * file named by `STAND_IN_GH`, and branch heads are read from its bare `origin`.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { resolveTool } from "../../src/tools.ts";

export interface Check {
  name: string;
  state: string;
  bucket: string;
  link: string;
}

export interface PullRequestState {
  number: number;
  url: string;
  head: string;
  base: string;
  title: string;
  body: string;
  state: "OPEN" | "MERGED" | "CLOSED";
  mergeCommit: { oid: string } | null;
}

export interface GhState {
  origin: string;
  prs: PullRequestState[];
  /** What each `pr checks` call answers, in turn; the last one repeats. */
  checks: Check[][];
  calls: string[];
  /** An issue with no state is open. */
  issues?: { number: number; title: string; url: string; body: string; state?: "CLOSED" }[];
  comments?: { id: number; pr: number; body: string }[];
}

const file = process.env.STAND_IN_GH!;
const state = JSON.parse(readFileSync(file, "utf8")) as GhState;
const args = process.argv.slice(2);
const option = (name: string): string => args[args.indexOf(name) + 1] ?? "";
const command = args.slice(0, 2).join(" ");
state.calls.push(command);

let output = "";
let exitCode = 0;
if (command === "pr list") {
  output = JSON.stringify(state.prs.filter((pr) => pr.head === option("--head") && pr.state === "OPEN"));
} else if (command === "pr create") {
  const number = state.prs.length + 1;
  const url = `https://github.example/owner/shop/pull/${number}`;
  const body = readFileSync(option("--body-file"), "utf8");
  const fields = { head: option("--head"), base: option("--base"), title: option("--title"), body };
  state.prs.push({ number, url, ...fields, state: "OPEN", mergeCommit: null });
  output = url;
} else if (command === "pr view") {
  const pr = state.prs.find((entry) => entry.url === args[2] || String(entry.number) === args[2])!;
  const ref = `refs/heads/${pr.head}`;
  const headRefOid = execFileSync(resolveTool("git"), ["rev-parse", ref], { cwd: state.origin, encoding: "utf8" }).trim();
  output = JSON.stringify({ state: pr.state, mergeCommit: pr.mergeCommit, headRefOid });
} else if (command === "pr checks") {
  const checks = (state.checks.length > 1 ? state.checks.shift() : state.checks[0]) ?? [];
  output = checks.length > 0 ? JSON.stringify(checks) : "";
  if (checks.some((check) => check.bucket === "pending")) exitCode = 8;
  else if (checks.length === 0 || checks.some((check) => check.bucket === "fail")) exitCode = 1;
} else if (command === "issue list") {
  const listed = (state.issues ?? []).filter((issue) => option("--state") === "all" || issue.state !== "CLOSED");
  output = JSON.stringify(listed.map(({ number, title, url }) => ({ number, title, url })));
} else if (command === "issue create") {
  const number = (state.issues?.length ?? 0) + 1;
  const url = `https://github.example/owner/shop/issues/${number}`;
  const body = readFileSync(option("--body-file"), "utf8");
  state.issues = [...(state.issues ?? []), { number, url, title: option("--title"), body }];
  output = url;
} else if (command === "issue edit") {
  state.issues![Number(args[2]) - 1]!.body = readFileSync(option("--body-file"), "utf8");
} else if (args[0] === "api" && args.some((arg) => /\/comments(\/\d+)?$/.test(arg))) {
  const path = args.find((arg) => arg.startsWith("repos/"))!;
  // `.../issues/<pr>/comments` or `.../issues/comments/<id>`: the number is the last part that is one.
  const parts = path.split("/");
  if (parts.at(-1) === "comments") parts.pop();
  const target = Number(parts.at(-1));
  const field = args.find((arg) => arg.startsWith("body=@"));
  state.comments ??= [];
  if (!field) {
    output = state.comments.filter((entry) => entry.pr === target).map((entry) => JSON.stringify(entry)).join("\n");
  } else if (args.includes("PATCH")) {
    state.comments.find((entry) => entry.id === target)!.body = readFileSync(field.slice(6), "utf8");
  } else {
    state.comments.push({ id: state.comments.length + 1, pr: target, body: readFileSync(field.slice(6), "utf8") });
  }
} else if (args[0] === "api") {
  output = "Quality gate failed\n1 new code smell in src/zone.txt";
} else {
  exitCode = 2;
}
writeFileSync(file, JSON.stringify(state));
process.stdout.write(output);
process.exitCode = exitCode;
