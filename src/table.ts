import type { Config } from "./config.ts";
import type { Tally, TestStats, Triage } from "./triage.ts";

const fraction = (tally: Tally | undefined): string => (tally ? `${tally.failures}/${tally.runs}` : "-");

function columns(settings: Config["settings"]): [string, (test: TestStats) => string][] {
  return [
    ["status", (test) => test.verdict],
    ["failed", fraction],
    ["rate", (test) => `${(test.rate * 100).toFixed(0)}%`],
    ...settings.timeZones.map(
      (zone): [string, (test: TestStats) => string] => [zone, (test) => fraction(test.byTimeZone[zone])],
    ),
    ["load off", (test) => fraction(test.byLoad["load off"])],
    ["load on", (test) => fraction(test.byLoad["load on"])],
    ["note", (test) => (test.onlyWith.length > 0 ? `fails only with ${test.onlyWith.join(" and ")}` : "")],
    ["test", (test) => test.id],
  ];
}

function align(rows: string[][]): string {
  const widths = rows[0]!.map((_, column) => Math.max(...rows.map((row) => row[column]!.length)));
  return rows.map((row) => row.map((cell, column) => cell.padEnd(widths[column]!)).join("  ").trimEnd()).join("\n");
}

export function formatTriage(result: Triage, settings: Config["settings"]): string {
  const missing = result.runsWithoutResults > 0 ? `, ${result.runsWithoutResults} without results` : "";
  const heading = `commit ${result.commit.slice(0, 12)}: ${result.runs} runs${missing}`;
  const tests = [...result.flaky, ...result.unproven, ...result.broken];
  if (tests.length === 0) return `${heading}\nNo test has failed.`;
  const layout = columns(settings);
  const rows = [layout.map(([title]) => title), ...tests.map((test) => layout.map(([, cell]) => cell(test)))];
  return `${heading}\n${align(rows)}`;
}
