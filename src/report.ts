/**
 * The morning report. `buildReport` is a function of the night's records alone: its state, the
 * ledger, the cases, the worker sessions and the log. `writeReport` reads them from disk.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { FileSubagentSessionStore } from "@future-agi/omega-core";
import { caseDir, countLines, listCases, type Case } from "./casefile.ts";
import type { Config, Thresholds } from "./config.ts";
import { ledgerFile } from "./hunt.ts";
import { openLedger, type RunRecord } from "./ledger.ts";
import { nightLog, timestamp, type Log } from "./logger.ts";
import type { NightState } from "./night.ts";
import { relativePaths, within } from "./paths.ts";
import { gh, persist } from "./publish.ts";
import { triage, type TestStats } from "./triage.ts";
import { parseUsage, type Usage } from "./usage.ts";
import { many, withoutTrailing } from "./values.ts";

export interface ReportCase extends Case {
  /** The category of the diagnosis, when there is one. */
  cause?: string;
}

export interface ReportSession {
  role: string;
  startedAt: string;
  durationMs: number;
  /** Absent when Tirion's summary line could not be read. */
  usage?: Usage;
}

export interface ReportRecords {
  repo: string;
  state: NightState;
  /** The whole ledger: the report picks the night's runs out of it. */
  runs: RunRecord[];
  cases: ReportCase[];
  sessions: ReportSession[];
  log: string;
  thresholds: Thresholds;
  /** The config's folder: paths are printed relative to it. */
  root?: string;
}

interface Line {
  at: number;
  step: string;
  message: string;
}

interface Night {
  records: ReportRecords;
  lines: Line[];
  runs: RunRecord[];
  /** The cases the night opened or worked on. */
  cases: ReportCase[];
  /** The fixes the night soaked, whenever their cases were opened. */
  soaked: ReportCase[];
  flaky: TestStats[];
  broken: TestStats[];
  unproven: TestStats[];
  /** The worker sessions of the shift. */
  sessions: ReportSession[];
  /** Absent while the shift has not ended. */
  ended?: number;
}

/** The end of a shift is written just before its last log lines. */
const AFTER_END_MS = 5000;
const REASON_LENGTH = 240;

const day = (at: number): string => timestamp(new Date(at)).slice(0, 10);
const clock = (at: number): string => timestamp(new Date(at)).slice(11, 19);
const moment = (at: number): string => `${day(at)} ${clock(at)}`;

function duration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ${seconds % 60} s`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** What a worker, a check or an error said, as one short line. */
export function shortReason(reason: string): string {
  if (reason.includes("non-interactive prompt requested permission")) {
    const role = /the (\w+) worker/.exec(reason)?.[1] ?? "model";
    return `the ${role} worker was cancelled: it asked for a permission that nobody was there to give`;
  }
  // White space is collapsed first, so that a dash has at most one space on each side.
  const line = reason.replaceAll(/\s+/g, " ").replaceAll(/ ?[—–] ?/g, ", ").trim();
  return line.length > REASON_LENGTH ? `${line.slice(0, REASON_LENGTH).trimEnd()}...` : line;
}

/** What comes before the last `marker`, when there is something. */
function textBefore(text: string, marker: string): string | undefined {
  const at = text.lastIndexOf(marker);
  return at > 0 ? text.slice(0, at) : undefined;
}

function parseLog(log: string): Line[] {
  return log.split("\n").flatMap((text) => {
    const [, at, step, message] = /^(\S+) \[(\w+)\] (.*)$/.exec(text) ?? [];
    return at ? [{ at: Date.parse(at), step: step!, message: message! }] : [];
  });
}

function gather(records: ReportRecords): Night {
  const { state } = records;
  const start = Date.parse(state.startedAt);
  const all = parseLog(records.log).filter((line) => line.at >= start);
  const done = all.find((line) => line.step === "night" && line.message === "done");
  let ended = done?.at;
  if (state.endedAt) ended = Date.parse(state.endedAt);
  const last = ended === undefined ? Infinity : ended + AFTER_END_MS;
  const during = (at: string): boolean => Date.parse(at) >= start && Date.parse(at) <= last;
  const runs = records.runs.filter((run) => during(run.startedAt));
  // The night does not pull the target, so its last commit is its commit.
  const commit = runs.at(-1)?.commit ?? "";
  const { flaky, broken, unproven } = triage(runs, commit, records.thresholds);
  const cases = records.cases.filter((record) => record.status === "open" || during(record.updatedAt));
  const soaked = records.cases.filter((record) => record.soak && during(record.soak.lastAt));
  const lines = all.filter((line) => line.at <= last);
  const sessions = records.sessions.filter((session) => during(session.startedAt));
  return { records, lines, runs, cases, soaked, flaky, broken, unproven, sessions, ended };
}

/** A Markdown table padded so that it also lines up in a terminal. */
function table(rows: string[][]): string[] {
  const cells = rows.map((row) => row.map((cell) => cell.replaceAll("|", "\\|")));
  const widths = cells[0]!.map((_, column) => Math.max(3, ...cells.map((row) => row[column]!.length)));
  const line = (row: string[]): string => `| ${row.map((cell, i) => cell.padEnd(widths[i]!)).join(" | ")} |`;
  const [head, ...body] = cells;
  return [line(head!), line(widths.map((width) => "-".repeat(width))), ...body.map(line)];
}

const testName = (id: string): string => (id.includes("::") ? id.slice(id.indexOf("::") + 2) : id);

/** The setting every failure was seen under, if the runs can tell. */
function failsUnder(test: TestStats | undefined, runs: RunRecord[]): string {
  if (!test || test.failures === 0) return "not seen tonight";
  const settings = [...test.onlyWith];
  const outcomes = runs.flatMap((run) => {
    const found = run.tests.find((entry) => entry.id === test.id && entry.status !== "skipped");
    return found ? [{ failed: found.status === "failed", shuffled: run.shuffled ?? true }] : [];
  });
  const ordered = outcomes.filter((outcome) => !outcome.shuffled);
  const shuffledOnly = ordered.length >= 3 && ordered.every((outcome) => !outcome.failed);
  if (test.failures >= 3 && shuffledOnly) settings.push("shuffled order");
  if (settings.length > 0) return settings.join(" and ");
  return test.failures < 3 ? "too few failures to say" : "no single one";
}

const STATUS = {
  verified: "fix proposed",
  "needs-human": "needs a human",
  "fix-regressed": "fix did not hold",
  open: "unfinished",
};

function flakySection(night: Night): string[] {
  const { records, runs, cases, flaky, lines } = night;
  const ids = [...new Set([...flaky.map((test) => test.id), ...cases.map((record) => record.testId)])];
  if (ids.length === 0) return ["None."];
  const stats = [...night.flaky, ...night.broken, ...night.unproven];
  const rows = ids.map((id) => {
    const test = stats.find((entry) => entry.id === id);
    const record = records.cases.find((entry) => entry.testId === id);
    return [
      ids.filter((other) => testName(other) === testName(id)).length > 1 ? id : testName(id),
      test ? `${test.failures}/${test.runs}` : "0/0",
      failsUnder(test, runs),
      record?.cause ?? "not diagnosed",
      record ? STATUS[record.status] : "not taken up",
      record?.pr?.url ?? "none",
    ];
  });
  const passedOver = ids.filter((id) => !records.cases.some((record) => record.testId === id));
  const why = new Set(
    lines.flatMap((line) => (line.step === "night" ? (textBefore(line.message, ", no new case for ") ?? []) : [])),
  );
  const note =
    passedOver.length > 0 && why.size > 0
      ? ["", `We did not take up ${many(passedOver.length, "test")}. The log says: ${[...why].join("; ")}.`]
      : [];
  return [...table([["Test", "Failed", "Fails under", "Cause", "Status", "Pull request"], ...rows]), ...note];
}

const WORKER_FAILURE = /^attempt (\d): (the fixer worker .*)$/;
const SONAR = /^SonarQube (failed|timed-out|absent)(?: (\S+))?$/;
const SONAR_ENDING: Record<string, string> = {
  failed: "failed",
  "timed-out": "did not finish in time",
  absent: "never appeared",
};

/** Follows the test id in a soak line that says something went wrong. */
const SOAK_WRONG = /: (?:no result, not soaked again tonight|the fix did not hold): /;

/** What one log line says went wrong, if it says so. */
function failure({ step, message }: Line): string | undefined {
  if (step === "fix") {
    const [, attempt, reason] = WORKER_FAILURE.exec(message) ?? [];
    return reason ? `Fix attempt ${attempt} failed: ${shortReason(reason)}` : undefined;
  }
  // The step's own start and finish are logged under the same name.
  if (step === "guard" && message.startsWith("guard rule ")) return `The fix broke a rule: ${shortReason(message)}`;
  if (step === "review" && message.startsWith("rejected: ")) {
    return `The Reviewer rejected the fix: ${shortReason(message.slice("rejected: ".length))}`;
  }
  if (step === "review" && message.startsWith("no answer: ")) {
    return `The Reviewer did not answer: ${shortReason(message.slice("no answer: ".length))}`;
  }
  if (step === "verify" && message.startsWith("failed: ")) {
    return `Verification failed: ${shortReason(message.slice("failed: ".length))}`;
  }
  const [, outcome, link] = SONAR.exec(message) ?? [];
  if (step.startsWith("sonar_") && outcome) {
    return `The SonarQube check ${SONAR_ENDING[outcome]}${link ? `: ${link}` : ""}`;
  }
  return undefined;
}

function restartLines({ records, lines }: Night): { at: number; text: string }[] {
  const restarts = records.state.restarts.map((at) => Date.parse(at));
  return restarts.map((at, index) => {
    const until = restarts[index + 1] ?? Infinity;
    const after = lines.filter((line) => line.at >= at && line.at < until);
    const resumed = after.flatMap((line) => {
      const [, id, step] = /^resuming (\S+) at (.+)$/.exec(line.step === "case" ? line.message : "") ?? [];
      const record = records.cases.find((entry) => entry.id === id);
      return id ? [`\`${record?.testId ?? id}\` at the ${step} step`] : [];
    });
    const next = after.map((line) => /; next run (\d+)$/.exec(line.message)?.[1]).find(Boolean);
    const hunt = next ? `the hunt went on at run ${next}` : "the log does not say at which run the hunt went on";
    const where = resumed.length > 0 ? `We resumed ${resumed.join(" and ")}, and ${hunt}.` : `No case was in flight, and ${hunt}.`;
    return { at, text: `We were restarted. ${where}` };
  });
}

/** A part of the night that failed and left the rest to go on. */
const NIGHT_FAILURES = ["batch failed: ", "case step failed: ", "stranded case failed: ", "soak failed: "];

/** The failures of the log, each with the test whose case was running. */
function logFailures({ records, lines }: Night): { at: number; text: string }[] {
  const found: { at: number; text: string }[] = [];
  const testOf = (id: string): string => records.cases.find((entry) => entry.id === id)?.testId ?? id;
  let current: string | undefined;
  const stopped = new Set<string>();
  for (const line of lines) {
    current = /^case (\S+) (?:started|finished)/.exec(line.message)?.[1] ?? current;
    // A soak line names its own test: it belongs to no case that happens to have run before it.
    const wrong = line.step === "soak" ? SOAK_WRONG.exec(line.message) : null;
    if (wrong) {
      const soaked = line.message.slice(0, wrong.index);
      const why = shortReason(line.message.slice(wrong.index + 2));
      found.push({ at: line.at, text: `\`${soaked}\`. In the soak: ${why}` });
    }
    const what = failure(line);
    if (what) found.push({ at: line.at, text: current ? `\`${testOf(current)}\`. ${what}` : what });
    const [, id, step, reason] = /^(\S+) stopped at (\w+): (.*)$/.exec(line.step === "case" ? line.message : "") ?? [];
    if (id) {
      stopped.add(testOf(id));
      found.push({ at: line.at, text: `\`${testOf(id)}\`. The case stopped at ${step}: ${shortReason(reason!)}` });
    }
    if (line.step !== "night") continue;
    const test = line.message.startsWith("case for ")
      ? textBefore(line.message.slice("case for ".length), " stopped: ")
      : undefined;
    const unexplained = test && !stopped.has(test);
    const resume = line.message.startsWith("resume failed: ") && stopped.size === 0;
    if (unexplained || resume || NIGHT_FAILURES.some((start) => line.message.startsWith(start))) {
      found.push({ at: line.at, text: shortReason(line.message) });
    }
  }
  return found;
}

function earlyStop({ records }: Night): { at: number; text: string }[] {
  const stopped = records.state.stoppedEarly;
  if (!stopped) return [];
  return [{ at: Date.parse(stopped.at), text: `The night stopped early: ${shortReason(stopped.reason)}` }];
}

function wentWrong(night: Night): string[] {
  const broken = night.runs
    .filter((run) => run.timedOut || run.error)
    .map((run) => ({
      at: Date.parse(run.startedAt),
      text: `Run ${run.run} ${run.timedOut ? "timed out" : `gave no results: ${shortReason(run.error!)}`}`,
    }));
  const events = [...restartLines(night), ...logFailures(night), ...broken, ...earlyStop(night)].sort((a, b) => a.at - b.at);
  const items = [
    ...events.map(({ at, text }) => `${clock(at)} ${text}`),
    ...night.records.state.regressions.map((id) => `\`${id}\` is flaky again after its fix was merged.`),
  ];
  return items.length > 0 ? items.map((item) => `- ${item}`) : ["Nothing went wrong."];
}

function needsYou({ cases, soaked }: Night): string[] {
  // A fix of an earlier night that did not hold needs you too.
  const regressed = soaked.filter((record) => record.status === "fix-regressed" && !cases.includes(record));
  // Pull requests to review come first.
  const ordered = [...cases, ...regressed].toSorted((a, b) => Number(b.status === "verified") - Number(a.status === "verified"));
  const items = ordered.map(({ id, testId, status, reason, pr, sonar }) => {
    const evidence = `The evidence is in \`state/cases/${id}/\`.`;
    if (status === "verified") {
      const checked = sonar === "passed" ? " SonarQube passed it." : "";
      return `Review ${pr?.url ?? "the fix"} for \`${testId}\`.${checked}`;
    }
    if (status === "fix-regressed") {
      return `Do not merge ${pr?.url} as it is: \`${testId}\` failed again in the soak. ${evidence}`;
    }
    if (status === "open") return `\`${testId}\` is unfinished. Run \`nightjar case resume\`. ${evidence}`;
    const why = reason ? ` ${withoutTrailing(shortReason(reason), ".")}.` : "";
    const open = pr ? ` Its pull request is open: ${pr.url}` : "";
    return `We gave up on \`${testId}\`:${why} ${evidence}${open}`;
  });
  return items.length > 0 ? items.map((item) => `- ${item}`) : ["Nothing needs you this morning."];
}

function result({ runs, flaky, broken, cases }: Night): string {
  if (runs.length === 0) return "We finished no run, so we have nothing to say about the tests.";
  const reruns = `We reran the suite ${many(runs.length, "time")}`;
  const failing = broken.length > 0 ? ` ${many(broken.length, "test")} failed every time.` : "";
  if (flaky.length === 0 && cases.length === 0) return `${reruns} and nothing flaked.${failing}`;
  const proposed = cases.filter((record) => record.pr).length;
  const gaveUp = cases.filter((record) => record.status === "needs-human").length;
  return `${reruns}, found ${many(flaky.length, "flaky test")}, opened ${many(proposed, "pull request")} and gave up on ${many(gaveUp, "test")}.${failing}`;
}

function machineTime({ sessions, lines, runs }: Night): string {
  const testing = runs.reduce((sum, run) => sum + run.durationMs, 0);
  const working = sessions.reduce((sum, session) => sum + session.durationMs, 0);
  const verifying = lines.reduce((sum, line) => {
    const seconds = /_?verify$/.test(line.step) ? / finished in ([\d.]+)s/.exec(line.message)?.[1] : undefined;
    return sum + Number(seconds ?? 0) * 1000;
  }, 0);
  const soaking = lines.reduce((sum, line) => {
    const seconds = line.step === "soak" ? /: ran \d+ times in ([\d.]+)s;/.exec(line.message)?.[1] : undefined;
    return sum + Number(seconds ?? 0) * 1000;
  }, 0);
  const soak = soaking > 0 ? `, soak ${duration(soaking)}` : "";
  const parts = `test runs ${duration(testing)}, workers ${duration(working)}, verification ${duration(verifying)}${soak}`;
  return `${duration(testing + working + verifying + soaking)} (${parts})`;
}

const grouped = (value: number): string => value.toLocaleString("en-US");

/** The totals of what Tirion said each session used. */
function spent(sessions: ReportSession[]): string {
  const usages = sessions.flatMap((session) => session.usage ?? []);
  const sum = (of: (usage: Usage) => number): number => usages.reduce((total, usage) => total + of(usage), 0);
  const parts = [many(sessions.length, "session")];
  if (usages.length > 0) {
    const tokens = `${grouped(sum((usage) => usage.inputTokens))} input and ${grouped(sum((usage) => usage.outputTokens))} output tokens`;
    parts.push(tokens, `$${sum((usage) => usage.cost ?? 0).toFixed(2)}`);
  }
  const unpriced = usages.filter((usage) => usage.cost === undefined).length;
  if (unpriced > 0) parts.push(`no cost given for ${unpriced}`);
  const unread = sessions.length - usages.length;
  if (unread > 0) parts.push(`${unread} not reported`);
  return `- Sessions, tokens and cost, as Tirion reported it: ${parts.join(", ")}`;
}

function whileYouSlept(night: Night): string[] {
  const { runs, sessions } = night;
  const roles = [...Map.groupBy(sessions, (session) => session.role)].map(([role, group]) => `${group.length} ${role}`);
  const tests = new Set(runs.flatMap((run) => run.tests.map((test) => test.id)));
  const settings = new Set(runs.map((run) => `${run.timeZone} ${run.load} ${run.shuffled ?? true}`));
  const empty = runs.filter((run) => run.tests.length === 0).length;
  return [
    `- Runs done: ${runs.length}${empty > 0 ? `, ${empty} without results` : ""}`,
    `- Tests watched: ${tests.size}`,
    `- Settings cycled: ${many(settings.size, "combination")} of time zone, load and test order`,
    `- Worker sessions used: ${sessions.length}${roles.length > 0 ? ` (${roles.join(", ")})` : ""}`,
    spent(sessions),
    `- Total machine time: ${machineTime(night)}`,
  ];
}

function soakSection({ soaked }: Night): string[] {
  if (soaked.length === 0) return ["No fix was soaked."];
  const rows = soaked.map(({ testId, soak, pr }) => [
    testName(testId),
    String(soak!.runs),
    String(soak!.failures),
    pr?.url ?? "none",
  ]);
  return [
    "We kept testing the fixes in open pull requests. The totals are for all nights.",
    "",
    ...table([["Test", "Soak runs", "Soak failures", "Pull request"], ...rows]),
    "",
    ...soaked.map(({ testId, soak }) => `- \`${testId}\`: ${soak!.summary}`),
    ...soaked.flatMap(otherFailures),
  ];
}

function otherFailures({ testId, soak }: ReportCase): string[] {
  const lines = countLines(soak!.others ?? {});
  if (lines.length === 0) return [];
  return ["", `Not known to be flaky, and failed while we soaked \`${testId}\`:`, "", ...lines];
}

export function buildReport(input: ReportRecords): string {
  // Before anything is shortened, so that no half of a path is left over.
  const records: ReportRecords = input.root
    ? (JSON.parse(relativePaths(JSON.stringify(input), input.root)) as ReportRecords)
    : input;
  const night = gather(records);
  const { state } = records;
  const { runs, ended, broken, lines } = night;
  const start = Date.parse(state.startedAt);
  const commit = runs.at(-1)?.commit.slice(0, 12);
  const zone = timestamp(new Date(start)).slice(-6);
  const finish = ended === undefined ? "has not ended" : `ended ${moment(ended)}`;
  const signOff =
    ended === undefined
      ? `The shift has not ended. The last log line is from ${moment(lines.at(-1)?.at ?? start)}.`
      : `Shift ended at ${moment(ended)}.`;
  const section = (title: string, body: string[]): string[] => ["", `## ${title}`, "", ...body];
  const report = [
    `# Nightjar morning report, ${state.night}`,
    "",
    `${records.repo}${commit ? ` at ${commit}` : ""}. The shift started ${moment(start)} and ${finish} (UTC${zone}).`,
    result(night),
    ...section("While you slept", whileYouSlept(night)),
    ...section("Flaky tests", flakySection(night)),
    ...section("Soak", soakSection(night)),
    ...section("What went wrong", wentWrong(night)),
    ...section("Needs you", needsYou(night)),
    ...section(
      "Left alone",
      broken.length > 0
        ? [
            "These fail on every run. They are broken, not flaky, and we did not touch them.",
            "",
            ...broken.map((test) => `- \`${test.id}\`: failed ${test.failures} of ${test.runs} runs`),
          ]
        : ["No test failed on every run."],
    ),
    ...section("Sign-off", [signOff]),
  ].join("\n");
  return `${report}\n`;
}

export const reportFile = (root: string, night: string): string =>
  within(root, join("runs", night, "morning-report.md"));

function optional(file: string): string {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw error;
  }
}

function causeOf(root: string, id: string): string | undefined {
  const saved = optional(within(caseDir(root, id), "diagnosis.json"));
  try {
    const { category } = JSON.parse(saved) as { category?: unknown };
    return typeof category === "string" ? category : undefined;
  } catch {
    return undefined; // No diagnosis, or one that could not be read.
  }
}

async function sessionsOf(root: string): Promise<ReportSession[]> {
  const store = new FileSubagentSessionStore(within(root, join("state", "subagent-sessions.json")));
  return (await store.list()).map((session) => {
    const startedAt = session.startedAt ?? session.createdAt;
    const elapsed = session.endedAt ? Date.parse(session.endedAt) - Date.parse(startedAt) : 0;
    const usage = parseUsage(session.result?.stderr ?? "");
    return { role: String(session.metadata?.role), startedAt, durationMs: session.result?.durationMs ?? elapsed, usage };
  });
}

export async function readRecords(config: Config, state: NightState): Promise<ReportRecords> {
  const { root } = config;
  return {
    repo: config.target.repo,
    state,
    runs: openLedger(ledgerFile(config)).read(),
    cases: listCases(root).map((record) => ({ ...record, cause: causeOf(root, record.id) })),
    sessions: await sessionsOf(root),
    log: optional(nightLog(root, state.night)),
    thresholds: config.thresholds,
    root,
  };
}

/** Writes `runs/<night>/morning-report.md` and answers its path. */
export async function writeReport(config: Config, state: NightState): Promise<string> {
  const file = reportFile(config.root, state.night);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, buildReport(await readRecords(config, state)));
  return file;
}

/** One issue per night on the target repository: tonight's is updated when it is there already. */
export async function postIssue(config: Config, night: string, log: Log): Promise<string> {
  const { repo } = config.target;
  const title = `Nightjar morning report, ${night}`;
  const file = reportFile(config.root, night);
  // Listed, not searched: a new issue takes a while to show up in a search.
  // A closed issue was dealt with: tonight's is an open one.
  const list = ["issue", "list", "-R", repo, "--state", "open", "--limit", "200", "--json", "number,title,url"];
  return persist(() => {
    const issues = JSON.parse(gh(list)) as { number: number; title: string; url: string }[];
    const existing = issues.find((issue) => issue.title === title);
    if (!existing) return gh(["issue", "create", "-R", repo, "--title", title, "--body-file", file]);
    gh(["issue", "edit", String(existing.number), "-R", repo, "--body-file", file]);
    return existing.url;
  }, { pausesSeconds: config.github.retryPausesSeconds, log });
}
