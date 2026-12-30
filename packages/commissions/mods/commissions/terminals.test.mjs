// The Herdr side of the engine, with a host of spies: no hc is run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { functionsFrom } from "../../../../docs/tests/mod-view.mjs";

test("sendText ends hc's options before the address and the text, so a leading dash is text", async () => {
  const calls = [];
  const host = { hc: async (args) => { calls.push(args); return { code: 0, stdout: "{}", stderr: "" }; } };
  const { sendText } = functionsFrom(new URL("terminals.js", import.meta.url), host, ["sendText"]);
  await sendText("t1", "-rf is what I meant");
  await sendText("t2", "--help", { force: true });
  assert.deepEqual(calls.map((a) => [...a]), [
    ["send", "--json", "--", "t1", "-rf is what I meant"],
    ["send", "--json", "--force", "--", "t2", "--help"],
  ]);
});
