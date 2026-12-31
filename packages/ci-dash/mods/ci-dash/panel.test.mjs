// Nothing runs out of sight, and the panel stays on the focused repository: the panel evaluated with
// stand-ins for Herdr (docs/tests/mod-view.mjs), and `exec` a recorder that answers as git and gh
// would for the folder it runs in (`/work/<name>` is the repository `o/<name>`), and can hold a call.
import test from "node:test";
import assert from "node:assert/strict";
import { view, events } from "../../../../docs/tests/mod-view.mjs";
import * as data from "./data.js";
import * as gh from "./gh.js";

const sheet = (active, hidden = false) => ({ id: "root", type: "row", children: [{ id: "sheet", type: "column", children: [
  { id: "panel-body", type: "stack", active, children: [{ id: "files", type: "block", content: { mod: "file-explorer" } },
    { id: "ci", type: "block", hidden, content: { mod: "ci-dash" } }] }] }] });

// Some turns of the event loop: enough for a task whose calls are not held to finish.
const turns = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)); };

function setup(o = {}) {
  const calls = [], held = [], gits = [];
  // `hold`: the kinds of call ("git", "repo", "api") that wait in `held` until released.
  const state = { checking: true, window: { visible: true, active: true }, layout: sheet("ci"), features: {}, cwd: "/work/app", hold: new Set(), ...o };
  class Dispatch {
    constructor() { this.loading = false; this.error = null; this.loads = 0; }
    reset() {} tick() {} back() { return false; }
    load() { this.loads += 1; }
  }
  const exec = async (cmd, args, opts) => {
    calls.push([cmd, ...args].join(" "));
    const name = String(opts?.cwd ?? "").split("/").pop();
    let answer;
    if (cmd === "git") { gits.push(name); answer = name.startsWith("plain") ? { code: 128, stdout: "", stderr: "fatal: not a git repository" } : { code: 0, stdout: `/work/${name}\n`, stderr: "" }; }
    else if (args[0] === "repo") answer = { code: 0, stdout: JSON.stringify({ nameWithOwner: `o/${name}`, url: `https://github.com/o/${name}`, defaultBranchRef: { name: "main" } }), stderr: "" };
    else answer = { code: 0, stdout: JSON.stringify({ workflow_runs: [{ id: name.length, name: `CI-${name}`, status: "in_progress" }] }), stderr: "" };
    const kind = cmd === "git" ? "git" : args[0];
    if (state.hold.has(kind)) return new Promise((resolve) => held.push(() => resolve(answer)));
    return answer;
  };
  const mod = view(new URL("./main.js", import.meta.url), {
    ...data, ...gh, exec, Dispatch, Map, Set, Date, JSON, Object, String, Number, Promise,
    ScrollHandle: { new: () => ({}) },
    checking: () => state.checking, notify() {},
    window: () => state.window, layout: () => state.layout, layoutOptions: () => ({}),
    shared: (key) => (key === "tradaonl.features" ? state.features : undefined),
    spaces: () => [{ id: "s1", active: true, machine: null, folder: "/work/app", tabs: [{ id: "t1" }] }],
    panes: () => [{ pane: "p1", tab: "t1", terminal: "t1", cwd: state.cwd, branch: "main" }],
    focused: () => ({ space: "s1", tab: "t1", pane: "p1", cwd: state.cwd }),
  });
  const ev = events();
  ev.cx.focus_handle = () => ({ focus() {} });
  // Started as in a check: no timer and no command loop, whose wait never ends here. due() is called by hand.
  mod.init({}, ev.cx);
  state.checking = false;
  const go = async (cwd) => { if (cwd) state.cwd = cwd; mod.due(ev.cx); await turns(); };
  return { mod, calls, state, held, gits, go, ...ev };
}

test("shown: the folder is looked up and its runs read", async () => {
  const s = setup();
  s.mod.due(s.cx); await s.settle();
  assert.deepEqual(s.calls.map((c) => c.split(" ").slice(0, 3).join(" ")), ["git rev-parse --show-toplevel", "gh repo view", "gh api --hostname"]);
  assert.equal(s.mod.repo.slug, "o/app");
  assert.equal(s.mod.runs.length, 1);
});

for (const [why, change] of [
  ["Herdr's window hidden", { window: { visible: false, active: false } }],
  ["another app in front", { window: { visible: true, active: false } }],
  ["the panel's block hidden", { layout: sheet("ci", true) }],
  ["another panel of the stack shown", { layout: sheet("files") }],
  ["the feature off", { features: { ci_dash: false } }],
]) {
  test(`nothing runs with ${why}, not even for a new folder`, async () => {
    const s = setup(change);
    s.mod.due(s.cx); await s.settle();
    s.state.cwd = "/work/other";
    s.mod.due(s.cx); await s.settle();
    assert.deepEqual(s.calls, []);
  });
}

test("hidden after a first read: the runs are not read again, even while one runs", async () => {
  const s = setup();
  s.mod.due(s.cx); await s.settle();
  const before = s.calls.length;
  s.state.layout = sheet("files");
  s.mod.runsAt = 0;
  s.mod.due(s.cx); await s.settle();
  assert.equal(s.calls.length, before);
  s.state.layout = sheet("ci");
  s.mod.due(s.cx); await s.settle();
  assert.ok(s.calls.length > before, "read again once it shows");
});

test("a refresh asked for is finished out of sight, but not with the feature off", async () => {
  const hidden = setup({ window: { visible: true, active: false } });
  hidden.mod.due(hidden.cx, true); await hidden.settle();
  assert.equal(hidden.calls.length, 3);
  const off = setup({ features: { ci_dash: false } });
  off.mod.due(off.cx, true); await off.settle();
  assert.deepEqual(off.calls, []);
});

test("a folder in no GitHub repository is a calm empty state", async () => {
  const s = setup();
  s.mod.show(null, null, null, "No GitHub remote");
  assert.equal(s.mod.error, null);
  assert.equal(s.mod.none, "No GitHub remote");
});

test("a switch while the old repository's runs are on their way: the new one's are read (review I-1)", async () => {
  const s = setup();
  await s.go("/work/a");
  await s.go("/work/b");
  s.state.hold.add("api");
  await s.go("/work/a");
  assert.equal(s.held.length, 1, "a's runs read in flight");
  s.state.hold.delete("api");
  await s.go("/work/b");
  s.held.shift()(); await turns();
  for (let i = 0; i < 3; i++) await s.go();
  assert.equal(s.mod.repo.slug, "o/b");
  assert.equal(s.mod.reading, false);
  assert.deepEqual(s.mod.runs.map((r) => r.workflow), ["CI-b"]);
});

test("a slow lookup that ends after a switch to a known folder changes nothing (review I-2)", async () => {
  const s = setup();
  await s.go("/work/b");
  s.state.hold.add("git");
  await s.go("/work/a");
  assert.equal(s.held.length, 1, "git for a in flight");
  s.state.hold.delete("git");
  await s.go("/work/b");
  s.held.shift()(); await turns();
  for (let i = 0; i < 2; i++) await s.go();
  assert.equal(s.mod.repo.slug, "o/b");
  assert.deepEqual(s.mod.runs.map((r) => r.workflow), ["CI-b"]);
  assert.equal(s.mod.looking, false);
});

test("a lookup given up out of sight is done again when the panel shows (review I-2)", async () => {
  const s = setup();
  await s.go("/work/a");
  s.state.hold.add("git");
  await s.go("/work/b");
  s.state.window = { visible: true, active: false };   // Cmd-Tab while git runs
  s.state.hold.delete("git");
  s.held.shift()(); await turns();
  assert.equal(s.mod.repo.slug, "o/a", "nothing more ran out of sight");
  assert.ok(!s.calls.some((c) => c.startsWith("gh repo view") && s.mod.repo.slug === "o/b"));
  s.state.window = { visible: true, active: true };
  await s.go();
  assert.equal(s.mod.repo.slug, "o/b", "looked up again on coming back");
  assert.deepEqual(s.mod.runs.map((r) => r.workflow), ["CI-b"]);
});

test("a folder that was no repository is looked at again after it moves back (review M-2)", async () => {
  const s = setup();
  await s.go("/work/plain");
  assert.equal(s.mod.none, "Not a Git repository");
  await s.go("/work/a");
  await s.go("/work/plain");
  assert.deepEqual(s.gits, ["plain", "a", "plain"], "not kept: `git init` there is seen");
  await s.go("/work/a");
  assert.deepEqual(s.gits, ["plain", "a", "plain"], "a repository is kept");
});

test("a workflow list that failed is not read again on every tick (review I-4)", async () => {
  const s = setup();
  await s.go("/work/a");
  s.mod.tab = "dispatch";
  await s.go();
  assert.equal(s.mod.dsp.loads, 1);
  s.mod.dsp.error = "HTTP 403: Resource not accessible by integration";
  for (let i = 0; i < 3; i++) await s.go();
  assert.equal(s.mod.dsp.loads, 1);
});
