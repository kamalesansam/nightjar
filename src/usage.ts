/** What a headless Tirion session says about itself in its summary line on stderr. */
export interface Usage {
  duration: string;
  toolCalls?: number;
  model?: string;
  inputTokens: number;
  outputTokens: number;
  /** In US dollars. Absent when the line names no cost. */
  cost?: number;
  sessionId?: string;
}

const PREFIX = "tirion: ";
const TOKENS = /^([\d,]+) input and ([\d,]+) output tokens$/;
const TOOL_CALLS = /^(\d+) tool calls?$/;

const amount = (text: string): number => Number(text.replaceAll(",", ""));

function costIn(parts: string[]): number | undefined {
  const part = parts.find((entry) => entry.startsWith("$"));
  const cost = Number(part?.slice(1));
  return Number.isFinite(cost) ? cost : undefined;
}

/** Tirion says `after` for a session it cancelled and `in` for one that completed. */
const DURATION_MARKS = [" in ", " after "];

/** What follows the first mark in the first part of the line. */
function durationIn(first: string): string | undefined {
  const found = DURATION_MARKS.map((mark) => ({ at: first.indexOf(mark), length: mark.length }))
    .filter(({ at }) => at >= 0)
    .sort((a, b) => a.at - b.at)[0];
  return found && first.slice(found.at + found.length);
}

function toolCallsIn(parts: string[]): number | undefined {
  if (parts.includes("no tool calls")) return 0;
  const calls = parts.map((part) => TOOL_CALLS.exec(part)?.[1]).find(Boolean);
  return calls === undefined ? undefined : Number(calls);
}

/**
 * Reads a line such as `tirion: done after 8s, 2 tool calls, 2 files, <model>, 40,735 input and 866
 * output tokens, $0.02, session sess_1`. Undefined when there is none with its tokens: what a session
 * cost never decides whether it succeeded.
 */
export function parseUsage(stderr: string): Usage | undefined {
  const line = stderr.split("\n").findLast((text) => text.startsWith(PREFIX) && text.includes(" output tokens"));
  const parts = line?.trim().split(", ") ?? [];
  const at = parts.findIndex((part) => TOKENS.test(part));
  const duration = durationIn(parts[0] ?? "");
  if (at < 1 || duration === undefined) return undefined;
  const [, input = "", output = ""] = TOKENS.exec(parts[at]!)!;
  const model = parts[at - 1]!;
  return {
    duration,
    toolCalls: toolCallsIn(parts),
    model: model.includes(" ") ? undefined : model,
    inputTokens: amount(input),
    outputTokens: amount(output),
    cost: costIn(parts),
    sessionId: parts.find((part) => part.startsWith("session "))?.slice("session ".length),
  };
}
