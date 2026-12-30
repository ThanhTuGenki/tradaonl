import test from "node:test";
import assert from "node:assert/strict";
import { use, readDetails, detailLine, contextTone, AgentDetails, parseDetails, INTERVAL, startDetails, SHARED } from "./agent-details.js";

test("readDetails of a terminal nobody read is null", () => {
  assert.equal(readDetails("nope"), null);
  assert.equal(readDetails(undefined), null);
});

test("contextTone: under 50 ok, 50 to 79 working, 80 and up blocked", () => {
  assert.equal(contextTone(0), "ok");
  assert.equal(contextTone(49), "ok");
  assert.equal(contextTone(50), "working");
  assert.equal(contextTone(79), "working");
  assert.equal(contextTone(80), "blocked");
  assert.equal(contextTone(100), "blocked");
});

test("detailLine leaves out what is absent", () => {
  assert.equal(detailLine({ model: "Opus", effort: "high", context: 12 }), "Opus · high");
  assert.equal(detailLine({ model: "Opus", effort: null, context: 12 }), "Opus");
  assert.equal(detailLine({ model: null, effort: "high", context: null }), "high");
  assert.equal(detailLine({ model: null, effort: null, context: 5 }), "");
  assert.equal(detailLine(null), "");
});

test("parseDetails keeps only model, effort and a 0 to 100 context", () => {
  const got = parseDetails(JSON.stringify({
    t1: { model: "Opus 5.5", effort: "high", context: 42, prompt: "SECRET" },
    t2: { model: 7, effort: "", context: 130 },
    t3: { model: null, effort: null, context: null },
    "bad id": { model: "x" },
    t4: "nope",
  }));
  assert.deepEqual([...got.keys()], ["t1", "t2", "t3"]);
  assert.deepEqual(got.get("t1"), { model: "Opus 5.5", effort: "high", context: 42 });
  assert.deepEqual(got.get("t2"), { model: null, effort: null, context: 100 });
  assert.equal(parseDetails("not json").size, 0);
  assert.equal(parseDetails("[1]").size, 0);
});

const claude = (address) => ({ address, app: "claude-code", program: { agent: "claude" } });
const codex = (address) => ({ address, app: "codex", program: { agent: "codex" } });
const cx = { sleep: async () => {} };

test("one python3 process for every Claude terminal; Codex and a hidden window get none", async () => {
  const calls = [];
  const run = async (cmd, args, opts) => { calls.push([cmd, args, opts]); return { code: 0, stdout: JSON.stringify({ t1: { model: "Opus 5.5", effort: "high", context: 61 } }) }; };
  const d = new AgentDetails({ run, script: "/app/agent-info.py", platform: "macos" });
  await d.refresh(cx, [claude("t1"), codex("t2"), claude("t3")], true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "python3");
  assert.deepEqual(calls[0][1], ["/app/agent-info.py", "t1", "t3"]);
  assert.ok(calls[0][2].timeout > 0);
  assert.deepEqual(d.get("t1"), { model: "Opus 5.5", effort: "high", context: 61 });
  assert.equal(d.get("t2"), null);
  assert.equal(d.get("t3"), null);
  await d.refresh(cx, [claude("t1")], false);
  await d.refresh(cx, [codex("t2")], true);
  assert.equal(calls.length, 1);
});

test("no Windows, no overlapping runs, a failed run keeps the last details", async () => {
  let n = 0, release;
  const run = async () => { n++; await new Promise((r) => { release = r; }); return { code: 0, stdout: '{"t1":{"model":"Opus","effort":null,"context":1}}' }; };
  const win = new AgentDetails({ run, script: "s", platform: "windows" });
  await win.refresh(cx, [claude("t1")], true);
  assert.equal(n, 0);
  const d = new AgentDetails({ run, script: "s", platform: "macos" });
  const first = d.refresh(cx, [claude("t1")], true);
  await d.refresh(cx, [claude("t1")], true);
  assert.equal(n, 1);
  release();
  await first;
  assert.equal(d.get("t1").model, "Opus");
  const failing = new AgentDetails({ run: async () => { throw new Error("no python3"); }, script: "s", platform: "macos" });
  failing.map = d.map;
  await failing.refresh(cx, [claude("t1")], true);
  assert.equal(failing.get("t1").model, "Opus");
  assert.equal(INTERVAL, 20000);
});

test("details of a terminal that is no longer a Claude agent are dropped", async () => {
  const run = async () => ({ code: 0, stdout: '{"t1":{"model":"Opus","effort":null,"context":1}}' });
  const d = new AgentDetails({ run, script: "s", platform: "macos" });
  await d.refresh(cx, [claude("t1")], true);
  await d.refresh(cx, [codex("t2")], true);
  assert.equal(d.get("t1"), null);
});

test("readDetails reads what the collector in use holds", async () => {
  const d = new AgentDetails({ run: async () => ({ code: 0, stdout: '{"t1":{"model":"Opus","effort":"high","context":3}}' }), script: "s", platform: "linux" });
  use(d);
  assert.equal(readDetails("t1"), null);
  await d.refresh(cx, [claude("t1")], true);
  assert.deepEqual(readDetails("t1"), { model: "Opus", effort: "high", context: 3 });
  assert.equal(readDetails("t2"), null);
  use(null);
});

test("the answer goes to shared agent-details for the agents list, three fields only, written only when it changed", async () => {
  let answer = { t1: { model: "Opus", effort: "high", context: 3, prompt: "SECRET" } };
  const run = async () => ({ code: 0, stdout: JSON.stringify(answer) });
  const state = {}, writes = [];
  const setShared = (k, v) => { writes.push([k, v]); state[k] = v; };
  let timer = null;
  const host = () => ({ exec: run, appHome: () => "/app", window: () => ({ visible: true, platform: "macos" }), agents: () => [claude("t1")], shared: (k) => state[k], setShared });
  const jobs = [];
  const d = startDetails({ spawn: (fn) => jobs.push(fn({ sleep: async () => {}, notify() {} })), timer: { every: (_ms, fn) => { timer = fn; } } }, host);
  await Promise.all(jobs);
  assert.deepEqual(writes, [[SHARED, { t1: { model: "Opus", effort: "high", context: 3 } }]]);
  // The same answer again: nothing written.
  await d.refresh(null, [claude("t1")], true);
  assert.equal(writes.length, 1);
  // Another copy wrote the same already: nothing written either.
  answer = { t1: { model: "Opus", effort: "high", context: 9 } };
  state[SHARED] = { t1: { model: "Opus", effort: "high", context: 9 } };
  await d.refresh(null, [claude("t1")], true);
  assert.equal(writes.length, 1);
  // A change is written; no Claude agent left, an empty object.
  answer = { t1: { model: "Opus", effort: "high", context: 12 } };
  await d.refresh(null, [claude("t1")], true);
  assert.deepEqual(writes.at(-1), [SHARED, { t1: { model: "Opus", effort: "high", context: 12 } }]);
  await d.refresh(null, [codex("t2")], true);
  assert.deepEqual(writes.at(-1), [SHARED, {}]);
  assert.equal(typeof timer, "function");
  use(null);
});
