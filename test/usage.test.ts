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

test("does without the parts a line leaves out", () => {
  const usage = parseUsage("tirion: done after 2m 5s, 1 input and 2 output tokens")!;
  assert.deepEqual([usage.duration, usage.inputTokens, usage.cost, usage.toolCalls], ["2m 5s", 1, undefined, undefined]);
});

test("says nothing of a line it cannot read", () => {
  for (const text of ["", "error: no line", "tirion: done after 8s", "tirion: odd, many input and few output tokens"]) {
    assert.equal(parseUsage(text), undefined, text);
  }
});
