// Nothing runs out of sight: the panel evaluated with stand-ins for Herdr (docs/tests/mod-view.mjs),
// and `exec` a recorder that answers as git and gh would.
import test from "node:test";
import assert from "node:assert/strict";
import { view, events } from "../../../../docs/tests/mod-view.mjs";
import * as data from "./data.js";
import * as gh from "./gh.js";

const sheet = (active, hidden = false) => ({ id: "root", type: "row", children: [{ id: "sheet", type: "column", children: [
  { id: "panel-body", type: "stack", active, children: [{ id: "files", type: "block", content: { mod: "file-explorer" } },
    { id: "ci", type: "block", hidden, content: { mod: "ci-dash" } }] }] }] });

function setup(o = {}) {
  const calls = [];
  const state = { checking: true, window: { visible: true, active: true }, layout: sheet("ci"), features: {}, cwd: "/work/app", ...o };
  const exec = async (cmd, args) => {
    calls.push([cmd, ...args].join(" "));
    if (cmd === "git") return { code: 0, stdout: "/work/app\n", stderr: "" };
    if (args[0] === "repo") return { code: 0, stdout: JSON.stringify({ nameWithOwner: "o/app", url: "https://github.com/o/app", defaultBranchRef: { name: "main" } }), stderr: "" };
    return { code: 0, stdout: JSON.stringify({ workflow_runs: [{ id: 1, name: "CI", status: "in_progress" }] }), stderr: "" };
  };
  class Dispatch { constructor() { this.loading = false; } reset() {} load() {} tick() {} back() { return false; } }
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
  return { mod, calls, state, ...ev };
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
