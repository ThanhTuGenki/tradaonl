// The agent tab of each flow: shared `hub.agents` (which tab the board opened for it, and the work
// waiting for that agent), agentOf() in board/panel.js, and launch(), start(), goTo() and
// handOver() of main.js on a host of spies.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import * as model from "../mods/hub/board/model.js";
import * as panel from "../mods/hub/board/panel.js";
import * as ribbons from "../mods/hub/board/ribbons.js";

const { agentOf, START_MS } = panel;
const KEY = "p/01-x", TASK = "/hub continue 01-x";
const plain = (v) => JSON.parse(JSON.stringify(v));

const flow = (o = {}) => ({
  id: "01-x", title: "Board look", level: "medium", phase: "build", status: "active", approvals: { plan: "t" },
  parts: [{ n: 1, title: "A", branch: "b", pr: null, state: "doing" }], current_part: 1, next_action: "Build", waiting_for: null, dir: "/h/p/flows/01-x", ...o,
});
const SPACE = (tabs = ["tb1"]) => ({ id: "sp1", machine: null, active: true, tabs: tabs.map((id) => ({ id })) });
const AGENT = (o = {}) => ({ address: "t7", tab: "tb1", status: "idle", ...o });

test("agentOf: the agent in the tab the board opened, one still starting, or none", () => {
  const rec = { tab: "tb1", terminal: "t7", at: 0, queue: [] }, late = START_MS + 1;
  assert.equal(agentOf(rec, [SPACE()], [AGENT()], late, 0).agent.address, "t7");
  // the tab closed, or the agent gone from its terminal (a shell is left)
  assert.equal(agentOf(rec, [SPACE(["tb2"])], [AGENT()], late, 0), null);
  assert.equal(agentOf(rec, [SPACE()], [], late, 0), null);
  assert.equal(agentOf(rec, [SPACE()], [AGENT({ address: "t9" })], late, 0), null); // another agent split in beside it
  // no status yet: just opened, or Herdr (this module) just started
  assert.deepEqual(agentOf(rec, [SPACE()], [], START_MS - 1, -START_MS), { tab: "tb1", agent: null });
  assert.deepEqual(agentOf(rec, [SPACE()], [], late, late - 1), { tab: "tb1", agent: null });
  // the tab is being opened
  assert.deepEqual(agentOf({ tab: null, terminal: null, at: 0, queue: [] }, [SPACE()], [], 10, -START_MS), { tab: null, agent: null });
  assert.equal(agentOf({ tab: null, terminal: null, at: 0, queue: [] }, [SPACE()], [], late, 0), null);
  // no record, or something else in shared state; a tab on another machine
  for (const bad of [null, undefined, "x", 3, {}]) assert.equal(agentOf(bad, [SPACE()], [AGENT()], late, 0), null);
  assert.equal(agentOf(rec, [{ ...SPACE(), machine: "vps" }], [AGENT()], late, 0), null);
});

const MAIN = readFileSync(new URL("../mods/hub/main.js", import.meta.url), "utf8")
  .replace(/^import [\s\S]*?from "[^"]+";$/gm, "").replace("export default class ", "const Mod = class ");

// `herdr-app do` answers over several lines, as Herdr 0.1.23 does.
// The runner, with a flow, a Herdr of `tabs` and `agents`, and an `hc` and `herdr-app` that answer.
function setup({ flows = [flow()], tabs = ["tb0"], agents = [], rec, send = { code: 0, stdout: "{}", stderr: "" }, opened = { space: "sp1", tab: "tb1", terminal: "t7" }, answers = {}, layout = "ready", exec, paneList } = {}) {
  const store = new Map(), spy = { exec: [], runs: [], hc: [] };
  if (rec) store.set("hub.agents", { [KEY]: { tab: "tb1", terminal: "t7", at: 0, queue: [], ...rec } });
  const world = { tabs, agents, layout, send };
  const host = {
    ...model, ...panel, ...ribbons, C: {}, div: () => ({}), svg: () => ({}), sh: async () => ({ code: 0, stdout: "" }),
    exec: exec ?? (async (cmd, args) => {
      spy.exec.push([cmd, args]);
      if (cmd === "herdr-app") return { code: 0, stdout: JSON.stringify(opened, null, 2) + "\n", stderr: "" };
      return { code: 0, stdout: answers[args?.[1]] ? JSON.stringify(answers[args[1]]) : "v1", stderr: "" };
    }),
    hc: async (args) => { spy.hc.push(args); if (world.send instanceof Error) throw world.send; return world.send; },
    shared: (k) => store.get(k) ?? null, setShared: (k, v) => store.set(k, plain(v)),
    run: (...a) => { spy.runs.push(a); },
    spaces: () => [SPACE(world.tabs)], agents: () => world.agents, machines: () => [{ name: null, layout: world.layout }],
    panes: () => paneList ?? [{ terminal: "t0", tab: "tb0", cwd: "/w/p" }], knownAgents: async () => [{ key: "claude", installed: true, run: ["claude"] }],
    checking: () => false, appHome: () => "/app", home: () => "/home/me", props: () => ({}), theme: () => ({}), layout: () => null, window: () => null,
    localStorage: { getItem: () => null, setItem() {} },
  };
  const mod = runInNewContext(`${MAIN};\n({ make: () => new Mod(), lead: (h) => { LEADER = h; }, later: (ms) => { for (const [k, v] of HANDING) HANDING.set(k, v - ms); }, born: (n) => { BORN = n; } })`, { View: class {}, ...host });
  const hub = mod.make();
  mod.born(0);
  const status = { projects: [{ name: "p", github: "o/r", auto_merge: true, repos: ["/w/p"], items: [], flows }] };
  Object.assign(hub, { status, prCheck: { flows: [] }, pending: null, busy: new Map(), errors: new Map(), recent: new Map(), launched: new Set(), mine: new Set(), dialog: null, closed: false, statusRun: null });
  hub.refreshStatus = async () => {};
  mod.lead(hub);
  const jobs = [];
  const cx = { notify() {}, sleep: async () => {}, spawn(fn) { jobs.push(fn(cx)); }, timer: { after() {}, every() {} } };
  const settle = async () => { while (jobs.length) await jobs.shift(); };
  const opens = () => spy.exec.filter(([c]) => c === "herdr-app").map(([, a]) => [a[1], JSON.parse(a[2])]);
  const record = () => store.get("hub.agents")?.[KEY] ?? null;
  return { later: mod.later, hub, spy, store, world, cx, settle, opens, record, row: { project: "p", flow: "01-x" } };
}

test("Continue with no agent opens a tab, shows it and remembers it", async () => {
  const t = setup();
  t.hub.agentButton(t.row, t.cx);
  await t.settle();
  assert.equal(t.opens().length, 1);
  const [name, args] = t.opens()[0];
  assert.deepEqual([name, args.space, args.task, args.focus], ["tab.new", "sp1", TASK, true]);
  assert.deepEqual([t.record().tab, t.record().terminal, t.record().queue], ["tb1", "t7", []]);
});

test("Continue on a flow with an open agent goes to it: no new tab, nothing typed", async () => {
  for (const status of ["idle", "working", "blocked", "done"]) {
    const t = setup({ tabs: ["tb0", "tb1"], agents: [AGENT({ status })], rec: {} });
    t.hub.agentButton(t.row, t.cx);
    await t.settle();
    assert.deepEqual(plain(t.spy.runs), [["agent.focus", { terminal: "t7" }]], status);
    assert.deepEqual([t.spy.exec, t.spy.hc], [[], []], status);
  }
  // one that has not reported yet: its tab
  const t = setup({ tabs: ["tb0", "tb1"], rec: { at: Date.now() } });
  t.hub.agentButton(t.row, t.cx);
  await t.settle();
  assert.deepEqual(plain(t.spy.runs), [["tab.select", { id: "tb1" }]]);
  assert.deepEqual(t.spy.exec, []);
});

test("a closed tab, or a tab whose agent has gone, is no agent: Continue opens a new one", async () => {
  for (const world of [{ tabs: ["tb0"], agents: [] }, { tabs: ["tb0", "tb1"], agents: [] }]) {
    const t = setup({ ...world, rec: {}, opened: { space: "sp1", tab: "tb5", terminal: "t9" } });
    t.hub.agentButton(t.row, t.cx);
    await t.settle();
    assert.equal(t.opens().length, 1);
    assert.deepEqual([t.record().tab, t.record().terminal], ["tb5", "t9"]);
  }
});

test("work from a check goes to the open agent once it is idle, without taking the screen", async () => {
  const t = setup({ tabs: ["tb0", "tb1"], agents: [AGENT({ status: "working" })], rec: {} });
  const task = `${TASK} --events ci:abc`;
  t.hub.launch(t.row, task, t.cx, true);
  t.hub.launch(t.row, task, t.cx, true); // the same task again: once a session
  await t.settle();
  assert.deepEqual(t.record().queue, [task]);
  // working, then asking something: it waits
  for (const status of ["working", "blocked"]) {
    t.world.agents = [AGENT({ status })];
    t.hub.handOver(t.cx);
    await t.settle();
  }
  assert.deepEqual(t.spy.hc, []);
  t.world.agents = [AGENT({ status: "done" })];
  t.hub.handOver(t.cx);
  t.hub.handOver(t.cx); // the next second, before the send ends
  await t.settle();
  assert.deepEqual(plain(t.spy.hc), [["send", "--json", "--if", "idle", "--", "t7", task]]);
  assert.deepEqual(t.record().queue, []);
  assert.deepEqual([t.spy.runs, t.opens()], [[], []]);
});

test("two tasks go one at a time: the second waits for the agent's next turn to end", async () => {
  const t = setup({ tabs: ["tb0", "tb1"], agents: [AGENT()], rec: { queue: ["a", "b"] } });
  t.hub.handOver(t.cx);
  await t.settle();
  t.hub.handOver(t.cx); // its status may still say idle
  await t.settle();
  assert.equal(t.spy.hc.length, 1);
  assert.deepEqual(t.record().queue, ["b"]);
});

test("a send hc refuses, or that times out behind the person's draft, is tried again later", async () => {
  const t = setup({ tabs: ["tb0", "tb1"], agents: [AGENT()], rec: { queue: [TASK] }, send: { code: 1, stdout: "", stderr: "not idle" } });
  t.hub.handOver(t.cx);
  await t.settle();
  assert.deepEqual(t.record().queue, [TASK]);
  t.hub.handOver(t.cx);
  await t.settle();
  assert.equal(t.spy.hc.length, 1); // not every second
  const u = setup({ tabs: ["tb0", "tb1"], agents: [AGENT()], rec: { queue: [TASK] }, send: new Error("timed out") });
  u.hub.handOver(u.cx);
  await u.settle();
  assert.deepEqual(u.record().queue, [TASK]); // Herdr's hc() stops at 30 s, before hc typed anything
  u.world.send = { code: 0, stdout: "{}", stderr: "" };
  u.later(61000);
  u.hub.handOver(u.cx);
  await u.settle();
  assert.deepEqual([u.spy.hc.length, u.record().queue], [2, []]);
});

test("work left when the tab closed opens a new tab, in the background", async () => {
  const t = setup({ rec: { queue: ["a", "b"] }, opened: { space: "sp1", tab: "tb5", terminal: "t9" } });
  t.hub.handOver(t.cx);
  await t.settle();
  assert.equal(t.opens().length, 1);
  assert.deepEqual([t.opens()[0][1].task, t.opens()[0][1].focus], ["a", false]);
  assert.deepEqual([t.record().tab, t.record().queue], ["tb5", ["b"]]);
});

test("waiting work is held while the flow is not active, dropped when it is done, and waits for the layout", async () => {
  for (const [f, left] of [[flow({ status: "paused" }), [TASK]], [flow({ status: "needs-you", waiting_for: "Q" }), [TASK]], [flow({ status: "done", phase: "done" }), null]]) {
    const t = setup({ flows: [f], tabs: ["tb0", "tb1"], agents: [AGENT()], rec: { queue: [TASK] } });
    t.hub.handOver(t.cx);
    await t.settle();
    assert.deepEqual([t.spy.hc, t.opens(), t.record()?.queue ?? null], [[], [], left], f.status);
  }
  // After a restart, before the tabs are read, no tab looks closed.
  const t = setup({ tabs: [], rec: { queue: [TASK] }, layout: "loading" });
  t.hub.handOver(t.cx);
  await t.settle();
  assert.deepEqual([t.opens(), t.record().queue], [[], [TASK]]);
});

const planFlow = flow({ phase: "plan", status: "needs-you", approvals: {}, parts: [], waiting_for: "Approve the plan" });
const approved = { flow: { ...planFlow, status: "active", waiting_for: null, approvals: { plan: "2026-12-31T00:00:00Z" } }, gate: "plan" };
const approve = (t) => t.hub.act({ ...t.row, status: "needs-you" }, { type: "approve", gate: "plan" }, t.cx);

test("Approve starts the flow's agent once, in the background", async () => {
  const t = setup({ flows: [planFlow], answers: { approve: approved } });
  t.hub.refreshStatus = async () => { t.hub.status.projects[0].flows = [approved.flow]; };
  approve(t);
  approve(t); // a second press while it runs
  await t.settle();
  assert.equal(t.spy.exec.filter(([, a]) => a?.[1] === "approve").length, 1);
  assert.equal(t.opens().length, 1);
  assert.deepEqual([t.opens()[0][1].task, t.opens()[0][1].focus], [TASK, false]);
});

test("Approve hands the work to the agent that wrote the plan when its tab is open", async () => {
  const t = setup({ flows: [planFlow], answers: { approve: approved }, tabs: ["tb0", "tb1"], agents: [AGENT()], rec: {} });
  t.hub.refreshStatus = async () => { t.hub.status.projects[0].flows = [approved.flow]; };
  approve(t);
  await t.settle();
  t.hub.handOver(t.cx);
  await t.settle();
  assert.deepEqual(t.opens(), []);
  assert.deepEqual(t.spy.hc.map((a) => a.at(-1)), [TASK]);
});

test("a spec approval, then a plan approval, each start the agent; a failed approval starts none", async () => {
  const large = (o) => flow({ level: "large", parts: [], status: "active", ...o });
  const t = setup({ flows: [planFlow] });
  const after = t.hub.afterApprove.bind(t.hub, t.row);
  after({ flow: large({ approvals: { spec: "s1" } }), gate: "spec" }, t.cx);
  await t.settle();
  t.world.tabs = ["tb0"]; // that agent's tab was closed since
  t.store.delete("hub.agents");
  after({ flow: large({ approvals: { spec: "s1", plan: "p1" } }), gate: "plan" }, t.cx);
  after({ flow: large({ approvals: { spec: "s1", plan: "p1" } }), gate: "plan" }, t.cx);
  await t.settle();
  assert.equal(t.opens().length, 2);
  const u = setup({ flows: [planFlow], answers: { approve: { error: "nothing to approve" } } });
  approve(u);
  await u.settle();
  assert.deepEqual(u.opens(), []);
  assert.equal(u.hub.errors.get(KEY), "nothing to approve");
});

test("a tab that fails to open says why and leaves no record; without herdr-app on the PATH Herdr opens it itself", async () => {
  const t = setup({ exec: async () => ({ code: 1, stdout: '{\n  "error": "no such space"\n}\n', stderr: "" }) });
  t.hub.agentButton(t.row, t.cx);
  await t.settle();
  assert.equal(t.hub.errors.get(KEY), "Couldn't start the agent: no such space");
  assert.deepEqual([t.record(), t.spy.runs], [null, []]);
  const u = setup({ exec: async () => { throw new Error("cannot run herdr-app: No such file or directory"); } });
  u.hub.agentButton(u.row, u.cx);
  await u.settle();
  assert.equal(u.spy.runs.length, 1);
  assert.equal(u.spy.runs[0][0], "tab.new");
  assert.equal(u.record(), null); // its tab is not known
});

test("a send cut off when its copy closed is tried again by the next one", async () => {
  const t = setup({ tabs: ["tb0", "tb1"], agents: [AGENT()], rec: { queue: [TASK] } });
  t.hub.handOver({ ...t.cx, spawn() {} }); // cancelled: it never goes on
  t.hub.handOver(t.cx);
  await t.settle();
  assert.equal(t.spy.hc.length, 0); // it could still be sending
  t.later(61000);
  t.hub.handOver(t.cx);
  await t.settle();
  assert.deepEqual([t.spy.hc.length, t.record().queue], [1, []]);
});

test("before this computer's tabs are read, work waits and Continue opens nothing", async () => {
  for (const [rec, queue] of [[{ queue: ["old"] }, ["old", TASK]], [undefined, [TASK]]]) {
    const t = setup({ tabs: [], layout: "unavailable", rec });
    t.hub.launch(t.row, TASK, t.cx, true);
    t.hub.handOver(t.cx);
    await t.settle();
    assert.deepEqual([t.opens(), t.record().queue, t.record().tab], [[], queue, rec ? "tb1" : null]);
    t.hub.agentButton(t.row, t.cx);
    await t.settle();
    assert.deepEqual([t.opens(), t.record().queue], [[], queue]);
    assert.match(t.hub.errors.get(KEY), /still reading/);
  }
  // Read, with no tab for the flow: the waiting work opens one.
  const t = setup({ layout: "loading" });
  t.hub.launch(t.row, TASK, t.cx, true);
  t.world.layout = "ready";
  t.hub.handOver(t.cx);
  await t.settle();
  assert.deepEqual(t.opens().map(([, a]) => a.task), [TASK]);
});

test("a tab that fails to open for one task keeps the ones after it", async () => {
  const t = setup({ rec: { queue: ["a", "b"] }, exec: async () => ({ code: 1, stdout: '{"error":"no"}', stderr: "" }) });
  t.hub.handOver(t.cx);
  await t.settle();
  assert.deepEqual(t.record().queue, ["b"]);
});

test("Continue at a PR goes to the agent a check started while it read the flow", async () => {
  const pr = flow({ phase: "pr", parts: [{ n: 1, title: "A", branch: "b", pr: 7, state: "pr" }], unhandled: ["ci:abc"] });
  const t = setup({ flows: [pr], answers: { show: { flow: pr, unhandled: ["ci:abc"] } } });
  t.hub.agentButton(t.row, t.cx); // reads the flow
  t.hub.launch(t.row, `${TASK} --events review:1`, t.cx, true); // the check's answer comes first
  t.world.tabs = ["tb0", "tb1"];
  await t.settle();
  assert.deepEqual(t.opens().map(([, a]) => a.task), [`${TASK} --events review:1`]);
  assert.equal(t.record().tab, "tb1");
});

test("a task whose tab failed keeps its reason on the card when the next one's tab opens", async () => {
  let n = 0;
  const t = setup({ rec: { queue: ["a", "b"] }, exec: async () => (n++ ? { code: 0, stdout: '{"tab":"tb5","terminal":"t9"}', stderr: "" } : { code: 1, stdout: '{"error":"no room"}', stderr: "" }) });
  t.hub.handOver(t.cx);
  await t.settle();
  t.hub.handOver(t.cx);
  await t.settle();
  assert.deepEqual([t.record().tab, t.hub.errors.get(KEY)], ["tb5", "Couldn't start the agent: no room"]);
});

const SESSION = { flow: "01-x", session: "0b1c2d3e-0000-4000-8000-000000000001", cwd: "/w/p/sub" };
const sessionAsked = (t) => t.spy.exec.some(([, a]) => a?.[1] === "session");

test("Start, before the plan is approved, opens a new agent and asks for no session", async () => {
  const t = setup({ flows: [flow({ phase: "plan", approvals: {} })], answers: { session: SESSION } });
  t.hub.agentButton({ ...t.row, phase: "plan" }, t.cx);
  await t.settle();
  assert.equal(sessionAsked(t), false);
  assert.deepEqual(t.opens().map(([, a]) => [a.argv, a.task]), [[["claude"], TASK]]);
});

test("Resume opens the flow's last session again where it ran, in a new tab, and gives it the work", async () => {
  const t = setup({ answers: { session: SESSION }, opened: { space: "sp1", tab: "tb5", terminal: "t9" } });
  t.hub.agentButton({ ...t.row, phase: "build", title: "Board look" }, t.cx);
  await t.settle();
  assert.ok(sessionAsked(t));
  const [[name, args]] = t.opens();
  assert.deepEqual([name, args.argv, args.folder, args.task, args.focus], ["tab.new", ["claude", "--resume", SESSION.session], "/w/p/sub", TASK, true]);
  assert.deepEqual([t.record().tab, t.record().terminal], ["tb5", "t9"]);
});

test("Resume in the old tab when only a shell is left there: typed into it, the work waits for the agent", async () => {
  const shell = [{ terminal: "t7", tab: "tb1", cwd: "/w/p", program: { key: "shell" } }];
  const t = setup({ tabs: ["tb0", "tb1"], rec: {}, paneList: shell, answers: { session: SESSION } });
  t.hub.agentButton({ ...t.row, phase: "build" }, t.cx);
  await t.settle();
  assert.deepEqual(t.opens(), []);
  assert.deepEqual(plain(t.spy.hc), [["send", "--json", "--", "t7", `cd /w/p/sub && claude --resume ${SESSION.session}`]]);
  assert.deepEqual(t.record().queue, [TASK]);
  assert.deepEqual(plain(t.spy.runs), [["tab.select", { id: "tb1" }]]);
  // Not a shell (a program runs there): a new tab, never typed over it.
  const busy = setup({ tabs: ["tb0", "tb1"], rec: {}, paneList: [{ ...shell[0], program: { key: "nvim" } }], answers: { session: SESSION } });
  busy.hub.agentButton({ ...busy.row, phase: "build" }, busy.cx);
  await busy.settle();
  assert.deepEqual([plain(busy.spy.hc), busy.opens().length], [[], 1]);
});

test("Resume with no session found starts a new agent", async () => {
  const t = setup({ answers: { session: { flow: "01-x", session: null, cwd: null } } });
  t.hub.agentButton({ ...t.row, phase: "clean" }, t.cx);
  await t.settle();
  assert.deepEqual(t.opens().map(([, a]) => [a.argv, a.task]), [[["claude"], TASK]]);
});
