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

/**
 * Reads a line such as `tirion: done after 8s, 2 tool calls, 2 files, <model>, 40,735 input and 866
 * output tokens, $0.02, session sess_1`. Undefined when there is none with its tokens: what a session
 * cost never decides whether it succeeded.
 */
export function parseUsage(stderr: string): Usage | undefined {
  const line = stderr.split("\n").findLast((text) => text.startsWith(PREFIX) && text.includes(" output tokens"));
  const parts = line?.trim().split(", ") ?? [];
  const at = parts.findIndex((part) => TOKENS.test(part));
  const after = parts[0]?.indexOf(" after ") ?? -1;
  if (at < 1 || after < 0) return undefined;
  const [, input = "", output = ""] = TOKENS.exec(parts[at]!)!;
  const calls = parts.map((part) => TOOL_CALLS.exec(part)?.[1]).find(Boolean);
  const model = parts[at - 1]!;
  return {
    duration: parts[0]!.slice(after + " after ".length),
    toolCalls: calls === undefined ? undefined : Number(calls),
    model: model.includes(" ") ? undefined : model,
    inputTokens: amount(input),
    outputTokens: amount(output),
    cost: costIn(parts),
    sessionId: parts.find((part) => part.startsWith("session "))?.slice("session ".length),
  };
}
