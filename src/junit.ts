import { XMLParser, XMLValidator } from "fast-xml-parser";

export type TestStatus = "passed" | "failed" | "skipped";

export interface TestRecord {
  /** `<file>::<name>`, the same for a test on every run. */
  id: string;
  file: string;
  name: string;
  status: TestStatus;
  durationMs: number;
  message?: string;
  output?: string;
}

/** Enough to diagnose from, small enough to keep every run in the ledger. */
const MAX_MESSAGE = 1000;
const MAX_OUTPUT = 4000;

type Node = Record<string, unknown>;

const LISTS = new Set(["testsuite", "testcase", "failure", "error"]);

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@",
  parseTagValue: false,
  parseAttributeValue: false,
  htmlEntities: true,
  processEntities: { maxExpandedLength: 50_000_000 },
  isArray: (name) => LISTS.has(name),
});

const children = (node: Node, key: string): unknown[] => (node[key] as unknown[] | undefined) ?? [];

/** An element is a string when it has no attributes, and an object with `#text` otherwise. */
function textOf(element: unknown): string {
  if (typeof element === "string") return element;
  const text = (element as Node | undefined)?.["#text"];
  return typeof text === "string" ? text : "";
}

function statusOf(failures: unknown[], testcase: Node): TestStatus {
  if (failures.length > 0) return "failed";
  return "skipped" in testcase ? "skipped" : "passed";
}

function toRecord(testcase: Node, suiteName: string): TestRecord {
  const file = String(testcase["@file"] ?? testcase["@classname"] ?? suiteName);
  const name = String(testcase["@name"] ?? "");
  const failures = [...children(testcase, "failure"), ...children(testcase, "error")];
  const record: TestRecord = {
    id: `${file}::${name}`,
    file,
    name,
    status: statusOf(failures, testcase),
    durationMs: Math.round(Number(testcase["@time"] ?? 0) * 1000 * 1000) / 1000,
  };
  const first = failures[0];
  if (first !== undefined) {
    const message = (first as Node)["@message"] ?? textOf(first).split("\n")[0];
    record.message = String(message ?? "").slice(0, MAX_MESSAGE);
  }
  const output = [...failures, testcase["system-out"], testcase["system-err"]].map(textOf).filter(Boolean).join("\n");
  if (output) record.output = output.slice(0, MAX_OUTPUT);
  return record;
}

function collect(node: Node, records: Map<string, TestRecord>): void {
  for (const suite of children(node, "testsuite") as Node[]) {
    for (const testcase of children(suite, "testcase") as Node[]) {
      const record = toRecord(testcase, String(suite["@name"] ?? ""));
      // Two cases with one name cannot be told apart between runs: a failure of either counts.
      if (records.get(record.id)?.status !== "failed") records.set(record.id, record);
    }
    collect(suite, records);
  }
}

export function parseJUnit(xml: string): TestRecord[] {
  const valid = XMLValidator.validate(xml);
  if (valid !== true) throw new Error(`junit: invalid XML at line ${valid.err.line}: ${valid.err.msg}`);
  const document = parser.parse(xml) as Node;
  const root = (document.testsuites ?? document) as Node;
  const records = new Map<string, TestRecord>();
  collect(root, records);
  if (records.size === 0) throw new Error("junit: the report has no test cases");
  return [...records.values()];
}
