import assert from "node:assert/strict";
import { test } from "node:test";
import { parseUsage } from "../src/usage.ts";

// A line of the first real night, as Tirion printed it.
const LINE =
  "tirion: cancelled after 8s, 2 tool calls, 2 files, claude-sonnet-5-6, 40,735 input and 866 output tokens, $0.02, session sess_86d222fbf03b0686";

test("reads the summary line among the other lines", () => {
  assert.deepEqual(parseUsage(`warming up\n${LINE}\nerror: non-interactive prompt requested permission\n`), {
    duration: "8s",
    toolCalls: 2,
    model: "claude-sonnet-5-6",
    inputTokens: 40_735,
    outputTokens: 866,
    cost: 0.02,
    sessionId: "sess_86d222fbf03b0686",
  });
});

test("reads a session that was cancelled and one that completed, as a worker's environment prints them", () => {
  const cancelled =
    "tirion: cancelled after 8s, 2 tool calls, 2 files, claude-sonnet-5-6, 40,735 input and 866 output tokens, $0.02, session sess_86d22";
  const completed =
    "tirion: completed in 2s, no tool calls, claude-sonnet-5-6, 16,631 input and 4 output tokens, $0.02, session sess_0ef3b4e297a06453";
  const read = (line: string) => {
    const { duration, toolCalls, model, inputTokens, outputTokens, cost, sessionId } = parseUsage(line)!;
    return [duration, toolCalls, model, inputTokens, outputTokens, cost, sessionId];
  };
  assert.deepEqual(read(cancelled), ["8s", 2, "claude-sonnet-5-6", 40_735, 866, 0.02, "sess_86d22"]);
  assert.deepEqual(read(completed), ["2s", 0, "claude-sonnet-5-6", 16_631, 4, 0.02, "sess_0ef3b4e297a06453"]);
});

test("does without the parts a line leaves out", () => {
  const usage = parseUsage("tirion: done after 2m 5s, 1 input and 2 output tokens")!;
  assert.deepEqual([usage.duration, usage.inputTokens, usage.cost, usage.toolCalls], ["2m 5s", 1, undefined, undefined]);
});

test("says nothing of a line it cannot read", () => {
  for (const text of ["", "error: no line", "tirion: done after 8s", "tirion: odd, many input and few output tokens"]) {
    assert.equal(parseUsage(text), undefined, text);
  }
});
