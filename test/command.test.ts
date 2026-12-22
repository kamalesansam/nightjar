import assert from "node:assert/strict";
import { test } from "node:test";
import { killGroup } from "../src/command.ts";

test("takes a kill that finds nothing to kill for no error", (t) => {
  let code = "";
  const kill = t.mock.method(process, "kill", () => {
    throw Object.assign(new Error(code), { code });
  });
  // macOS answers EPERM for a group whose members are dead and not yet reaped.
  for (code of ["ESRCH", "EPERM"]) killGroup(123);
  code = "EINVAL";
  assert.throws(() => killGroup(123), /EINVAL/);
  assert.deepEqual(kill.mock.calls.map((call) => call.arguments), Array(3).fill([-123, "SIGKILL"]));
});
