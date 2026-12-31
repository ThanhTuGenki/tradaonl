import test from "node:test";
import assert from "node:assert/strict";
import { functionsFrom, view } from "../../../../docs/tests/mod-view.mjs";
import { splitIdle, idleLine, IdleFold } from "./idle.js";
import { groups as byStatus, RIBBON } from "./by-status.js";

const source = (name) => new URL(name, import.meta.url);
// With the idle fold (idle.js) and the Agents filter (by-status.js), which agents.js imports.
const rows = { ...functionsFrom(source("./agent-row.js"), {}, ["tree", "kidStatus", "RANK", "twoLined", "TWO_LINE", "duration"]), splitIdle, idleLine, IdleFold, byStatus, RIBBON };
// Task lists (tasks.js) are tested in mark-agents-unread; here a stand-in says what each agent has.
const taskLists = new Map();
const started = [];
class TaskReader { get(address) { return taskLists.get(address) ?? null; } start(_cx, wanted) { started.push(wanted); } observe() { return true; } }
class TaskView {
  rows(_t, a, tasks, { indent, icon, gap }) { return tasks ? [`tasks of ${a.address} at ${indent}${icon ? ` icon ${icon} gap ${gap}` : ""}`] : []; }
  chip(_t, a, tasks) { return tasks ? `chip of ${a.address}` : null; }
}
const detailsStarted = [];
const startDetails = (cx) => { detailsStarted.push(cx); };
const { bySpace, treeHere, agentOrder, agentSnapshot, UnderSpaces, under } = functionsFrom(source("./agents.js"), { ...rows, TaskReader, TaskView, startDetails }, ["bySpace", "treeHere", "agentOrder", "agentSnapshot", "UnderSpaces", "under"]);

const agent = (address, space, more = {}) => ({ address, space, status: "idle", pinned: false, ...more });
const live = (address, parent, status) => ({ address, parent, state: "live", status });

test("agents are grouped by space, pinned ones first, in the list's order", () => {
  const list = [agent("t1", "a"), agent("t2", "b"), agent("t3", "a", { pinned: true }), agent("t4", "a")];
  const groups = bySpace(list, []);
  assert.deepEqual([...groups.get("a").map((a) => a.address)], ["t3", "t1", "t4"]);
  assert.deepEqual([...groups.get("b").map((a) => a.address)], ["t2"]);
});

test("a kept helper is drawn in its parent's tree, not as an agent of its own", () => {
  const list = [agent("t1", "a"), agent("t2", "a")];
  const groups = bySpace(list, [live("t2", "t1"), live("t3", "t2")]);
  assert.deepEqual([...groups.get("a").map((a) => a.address)], ["t1"]);
});

test("a kept helper in another space is that space's agent, with its own helpers under it", () => {
  // A coordinator in space a; its worker's pane is in space b, and so is the worker's own helper.
  const list = [agent("lead", "a"), agent("worker", "b"), agent("check", "b"), agent("near", "a")];
  const all = [live("worker", "lead"), live("check", "worker"), live("near", "lead"), live("paneless", "lead")];
  const groups = bySpace(list, all);
  assert.deepEqual([...groups.get("a").map((a) => a.address)], ["lead"]);
  assert.deepEqual([...groups.get("b").map((a) => a.address)], ["worker"]);
  const byAddress = new Map(list.map((a) => [a.address, a]));
  assert.deepEqual(treeHere(all, list[0], byAddress).map((s) => [s.t.address, s.lines.join("")]), [["near", "├"], ["paneless", "└"]]);
  assert.deepEqual(treeHere(all, list[1], byAddress).map((s) => s.t.address), ["check"]);
});

test("under their spaces, a waiting helper warns only on the space that lists it", () => {
  const list = [agent("lead", "a", { status: "working" }), agent("worker", "b", { status: "blocked" })];
  const status = (all, unified) => [...agentSnapshot(list, all, {}, unified).activity].map(([id, s]) => [id, s.status]);
  const all = [live("worker", "lead", "blocked")];
  assert.deepEqual(status(all, true), [["a", "working"], ["b", "blocked"]]);
  assert.deepEqual(status(all, false), [["a", "blocked"], ["b", "blocked"]]);
  // Without a pane, under the worker: its warning is the worker's space's.
  list[1].status = "working";
  const nested = [live("worker", "lead", "working"), live("paneless", "worker", "error")];
  assert.deepEqual(status(nested, true), [["a", "working"], ["b", "blocked"]]);
  // One that stays under its parent still warns there.
  assert.deepEqual(status([live("paneless", "lead", "error")], true), [["a", "blocked"], ["b", "working"]]);
});

test("a pinned kept helper keeps a row of its own, as in the agents list", () => {
  const list = [agent("t1", "a"), agent("t2", "a", { pinned: true })];
  const groups = bySpace(list, [live("t2", "t1")]);
  assert.deepEqual([...groups.get("a").map((a) => a.address)], ["t2", "t1"]);
});

test("the order follows the sidebar's spaces, then spaces it doesn't list, folded ones included", () => {
  const groups = bySpace([agent("t1", "b"), agent("t2", "a"), agent("t3", "c"), agent("t4", "a", { pinned: true })], []);
  assert.deepEqual([...agentOrder(groups, ["a", "b"])], ["t4", "t2", "t1", "t3"]);
});

test("a space speaks for its most urgent agent, an unread one counting as done", () => {
  const agents = [agent("t1", "a"), agent("t2", "a", { status: "working" }), agent("t3", "b")];
  const unread = { t1: { left: false }, t2: {}, t3: { left: true } };
  const { activity, listed } = agentSnapshot(agents, [], unread);
  assert.equal(activity.get("a").status, "done");
  assert.equal(activity.get("b").status, "done");
  assert.equal(activity.has("c"), false);
  assert.equal(listed.get("t2"), "working");
  assert.equal(agentSnapshot(agents, [], {}).activity.get("a").status, "working");
  agents.push(agent("t4", "a", { status: "blocked" }));
  assert.equal(agentSnapshot(agents, [], unread).activity.get("a").status, "blocked");
});

test("a blocked helper raises the space warning without adding an agent or changing its parent", () => {
  const agents = [agent("t1", "a", { status: "working" }), agent("host/t1", "host/b")];
  const all = [live("t2", "t1", "blocked")];
  const { activity, listed } = agentSnapshot(agents, all, {});
  assert.deepEqual({ ...activity.get("a") }, { count: 1, status: "blocked" });
  assert.equal(activity.get("host/b").status, "idle");
  assert.equal(listed.get("t1"), "working");
  all[0].status = "done";
  assert.equal(agentSnapshot(agents, all, {}).activity.get("a").status, "working");
});

test("a nested helper error outranks unread marks through a folded subfolder, even on the rail", () => {
  const agents = [agent("t1", "a")];
  const all = [live("t3", "t2", "error"), live("t2", "t1", "working")];
  const { activity, listed } = agentSnapshot(agents, all, { t1: {} });
  assert.equal(listed.get("t1"), "done");
  // Capture the warning color on the real folder, rail and badge elements.
  const warnings = [], theme = { blocked: "red" };
  function element() {
    let red = false;
    const el = new Proxy({}, { get: (_, method) => (a, b) => {
      if (method === "when" && a) b(el);
      if ((method === "text_color" || method === "bg") && a === theme.blocked) red = true;
      if (method === "child" && red) warnings.push(a);
      return el;
    } });
    return el;
  }
  const panel = view(source("./main.js"), {
    ...functionsFrom(source("./marks.js"), { svg: element }, ["EMOJI", "folderMark", "diamondMark"]),
    ...functionsFrom(source("./agent-row.js"), { h_flex: element, div: element, svg: element }, ["status"]),
    model: {}, RANK: rows.RANK, h_flex: element, v_flex: element, div: element, svg: element,
    names: { space: s => s }, shared: () => ({}), lettersOn: () => false, markFill: () => "blue", window: () => null,
  });
  panel.activity = activity;
  panel.shown = new Set(["a"]);
  panel.stackMap = {};
  panel.showAgents = true;
  panel.agentsUnder = new UnderSpaces();
  panel.agentsUnder.groups = bySpace(agents, all);
  panel.agentsUnder.folded.add("a");
  const space = { r: { w: { id: "a", name: "App", status: "idle" } }, kids: [] };
  const child = { f: { id: "sub", folded: true }, subs: [], members: [space] };
  const parent = { f: { id: "root", on: null, folded: true }, subs: [child], members: [] };
  for (const folder of [parent, child, null]) {
    for (const rail of [false, true]) {
      warnings.length = 0;
      panel.section([parent], theme, rail);
      assert.deepEqual(warnings, [folder || rail ? "!" : "1"]);
      panel.showAgents = false;
      warnings.length = 0;
      panel.section([parent], theme, rail);
      assert.deepEqual(warnings, [folder || rail ? "!" : "1"]);
      panel.showAgents = true;
    }
    if (folder) folder.f.folded = false;
  }
});

test("a helper must still be live and reachable to warn its parent's space", () => {
  const agents = [agent("t1", "a"), agent("t2", "a")];
  const all = [
    { ...live("t3", "t1", "blocked"), state: "exited" },
    live("t4", "t3", "error"),
    live("t5", "t1", "working"),
    live("t2", "t1", "error"), // A kept helper uses its listed status.
  ];
  assert.deepEqual({ ...agentSnapshot(agents, all, {}).activity.get("a") }, { count: 2, status: "idle" });
});

function sidebarForRows(letters = false, host = {}) {
  function element() {
    const el = new Proxy({ children: [], props: {} }, { get: (target, key) => {
      if (key in target) return target[key];
      return (a, b) => {
        if (key === "when" && a) b(el);
        else if (key === "child") target.children.push(a);
        else if (key === "on_mouse_down" && typeof b === "function") target.props[`on_mouse_down_${a}`] = b;
        else target.props[key] = a;
        return el;
      };
    } });
    return el;
  }
  const elements = { h_flex: element, v_flex: element, div: element, svg: element };
  return view(source("./main.js"), {
    ...elements, ...functionsFrom(source("./marks.js"), elements, ["EMOJI", "folderMark", "spaceTile", "letterMark", "diamondMark"]),
    model: {}, RANK: rows.RANK, names: { space: s => s }, shared: () => ({}),
    lettersOn: () => letters, markFill: () => "#336699", window: () => null, ...host,
  });
}

test("the tooltip of the agent count says what its color says", () => {
  const panel = sidebarForRows();
  const says = (n, status) => panel.sessionBadge(n, status, false, {}).props.tooltip;
  assert.equal(says(3, "blocked"), "3 agents · Needs you");
  assert.equal(says(1, "working"), "1 agent · Working");
  assert.equal(says(2, "done"), "2 agents · Done");
  assert.equal(says(2, "idle"), "2 agents");
});

test("two container buttons stand 4 px apart, and the last one stays in its place", () => {
  const panel = sidebarForRows(false, { stacks: { overall: () => "stopped" }, names: { space: s => s, stack: s => s.id } });
  Object.assign(panel, { activity: new Map(), acting: {} });
  const w = { id: "s", name: "App", status: "idle" };
  const buttons = (...own) => {
    panel.stackMap = { s: own.map((dev, i) => ({ id: "c" + i, dev, kind: "compose", state: "stopped" })) };
    const content = panel.row({ w }, {}, {}).children.at(-1);
    return { gap: content.props.gap, own: content.children.slice(-own.length).map(b => b.props) };
  };
  const { gap, own: [first, second] } = buttons(false, true);
  assert.equal(first.mr + gap + second.ml, 4);
  for (const dev of [false, true]) {
    const [alone] = buttons(dev).own;
    assert.equal(alone.ml, first.ml);
    assert.equal(alone.mr, second.mr);
  }
});

test("folders, dots, letters and custom icons share a center and label column at each depth", () => {
  for (const letters of [false, true]) {
    const panel = sidebarForRows(letters);
    panel.activity = new Map();
    panel.stackMap = {};
    for (const depth of [0, 1, 2]) {
      const folder = panel.folderRow({ id: "f", name: "Group" }, [], {}, false, depth);
      const slot = folder.children[0];
      assert.equal(slot.props.size, 18);
      assert.ok("justify_center" in slot.props);
      for (const icon of [null, "layers"]) {
        panel.spaceIcons = { s: icon };
        const space = panel.row({ w: { id: "s", name: "App", status: "idle" } }, {}, { depth });
        const content = space.children.at(-1), mark = content.children[0];
        assert.equal(space.props.pl, folder.props.pl);
        assert.equal(mark.props.size, slot.props.size);
        assert.ok("justify_center" in mark.props);
        assert.equal(mark.props.ml ?? 0, 0);
        assert.equal(mark.props.mr ?? 0, 0);
        assert.equal(content.props.gap, folder.props.gap);
      }
    }
  }
});

test("a project's name is in the serif at 13.5 in its space's color; a worktree's branch keeps the row's font", () => {
  const panel = sidebarForRows(false, { markFill: () => "teal" });
  panel.activity = new Map();
  panel.stackMap = {};
  const w = { id: "s", name: "App", status: "idle" };
  const label = (tree) => panel.row({ w, tree }, { muted: "grey", foreground: "white" }, {}).children.at(-1).children[1];
  const project = label(null);
  assert.equal(project.props.font_family, "Iowan Old Style");
  assert.equal(project.props.text_size, 13.5);
  assert.equal(project.props.text_color, "teal");
  const branch = label("└─");
  assert.equal(branch.props.font_family, undefined);
  assert.equal(branch.props.text_color, "grey");
});

test("container buttons reserve the fold arrow's width even without agents, only in unified mode", () => {
  const panel = sidebarForRows();
  const w = { id: "s", name: "App", status: "idle" };
  panel.activity = new Map();
  panel.stackMap = { s: [{ dev: false }] };
  panel.stackButton = () => "container";
  panel.agentsUnder = new UnderSpaces();
  panel.agentsUnder.groups = new Map();
  const row = () => panel.row({ w }, {}, {}).children.at(-1).children;
  panel.showAgents = true;
  const empty = row();
  assert.equal(empty.at(-2), "container");
  assert.deepEqual(empty.at(-1).children, []);
  assert.equal(empty.at(-1).props.on_click, undefined);
  panel.agentsUnder.groups.set("s", [agent("t1", "s")]);
  // At rest the chevron's slot stays empty (the mockup shows none); under the pointer it is the fold.
  assert.equal(row().at(-1).props.id, undefined);
  panel.hotRow = "space-s";
  const active = row();
  assert.equal(active.at(-2), "container");
  assert.equal(active.at(-1).props.id, "agents-fold-s");
  panel.hotRow = null;
  panel.agentsUnder.folded.add("s");
  assert.equal(row().at(-1).props.id, "agents-fold-s", "a folded row keeps its chevron");
  panel.agentsUnder.folded.delete("s");
  for (const key of ["size", "mr"]) assert.equal(empty.at(-1).props[key], active.at(-1).props[key]);
  panel.showAgents = false;
  assert.equal(row().at(-1), "container");
});

test("a worktree badge stays inside the mark and does not move the label", () => {
  const panel = sidebarForRows();
  panel.stackMap = {};
  const w = { id: "s", name: "App", status: "idle" };
  for (const icon of [null, "star"]) {
    panel.spaceIcons = { s: icon };
    for (const count of [0, 1, 12]) {
      panel.activity = new Map([["s", { count, status: "idle" }]]);
      const content = panel.row({ w, tree: "└─" }, {}, {}).children.at(-1);
      const [slot, label] = content.children;
      assert.equal(content.props.pl + slot.props.size + content.props.gap, 44);
      assert.equal(label.children[0], w.name);
      assert.equal(slot.children.length, count ? 2 : 1);
      if (count) assert.ok("absolute" in slot.children[1].props);
    }
  }
});

test("each agent's tasks go between its row and its helpers, a kept helper's under the helper", () => {
  const host = {
    ...rows, TaskReader, TaskView,
    helpersOf: () => ({ folded: false, forced: false }),
    subRow: (_t, s, o) => `helper ${s.t.address}${o.chip ? ` with ${o.chip}` : ""}`,
    readDetails: () => null,
  };
  const { UnderSpaces } = functionsFrom(source("./agents.js"), host, ["UnderSpaces"]);
  const u = new UnderSpaces();
  u.row = (_t, a, _pl, _subs, _helpers) => `row ${a.address}`;
  const list = [agent("t1", "a"), agent("t2", "a")];
  u.all = [live("t2", "t1", "working"), live("t3", "t1", "working")];
  u.groups = bySpace(list, u.all);
  u.byAddress = new Map(list.map((a) => [a.address, a]));
  u.listed = new Map();
  u.width = 268;
  taskLists.clear();
  taskLists.set("t1", [{ text: "Build", status: "active" }]);
  taskLists.set("t2", [{ text: "Check", status: "pending" }]);
  assert.deepEqual([...u.rows({}, "a", 30)], [
    "row t1",
    "tasks of t1 at 30",
    "helper t2 with chip of t2",
    "tasks of t2 at 47",
    "helper t3",
  ]);
  taskLists.clear();
  assert.deepEqual([...u.rows({}, "a", 30)], ["row t1", "helper t2", "helper t3"]);
});

test("the sidebar reads tasks only while the agents are under their spaces", () => {
  started.length = 0;
  detailsStarted.length = 0;
  new UnderSpaces().start({});
  assert.deepEqual(started, [under]);
  assert.equal(detailsStarted.length, 1); // and the Claude agents' details are read (agent-details.js)
});

test("the rail ends with the expand row only while the agents are under their spaces", () => {
  let width = 76, unified = true;
  const found = [], ran = [];
  const state = { layout: "copy", '["sidebar.width","main"]': 300 };
  const element = () => {
    const props = {};
    const el = new Proxy({}, { get: (_, key) => (a, b) => {
      if (key === "when" && a) b(el);
      props[key] = a;
      if (key === "tooltip" && a === "Expand sidebar") found.push(props);
      return el;
    } });
    return el;
  };
  const idle = { enabled: () => false, waiting: () => false };
  const panel = view(source("./main.js"), {
    h_flex: element, v_flex: element, div: element, svg: element, C: { icon: element, chrome: (name) => name, segmented: element },
    FILTER: "spaces-sidebar.filter", filterOf: (v, u) => (u && v === "agents" ? "agents" : "all"), focused: () => null, readDetails: () => null,
    model: {}, stacks: idle, opening: idle, checking: () => true, theme: () => ({}),
    layout: () => ({ cloned_from: { name: "main" }, children: [{ id: "sidebar", size: { px: width } }] }),
    shared: (key) => state[key], run: (...args) => ran.push(args),
    spaces: () => [], agents: () => [], terminals: () => [], marks: () => ({}),
    agentSnapshot, agentOrder, setAgentOrder() {}, under: () => unified,
  });
  panel.assignColors = () => {};
  panel.grouped = () => ({ list: [], at: -1, position: -1 });
  panel.statsScroll = { groups: [] };
  panel.agentsUnder = { tasks: new TaskReader(), prepare() {}, groups: new Map() };
  const rows = () => { found.length = 0; panel.render({}); return found.length; };
  assert.equal(rows(), 1);
  // A click brings back the width kept for the layout, here the one it was cloned from.
  assert.equal(found[0].child, "»");
  found[0].on_click();
  assert.equal(JSON.stringify(ran), JSON.stringify([["layout.resize", { id: "sidebar", px: 300 }]]));
  // The separate agents list draws its own row on the rail, and the open sidebar needs none.
  unified = false;
  assert.equal(rows(), 0);
  unified = true;
  width = 268;
  assert.equal(rows(), 0);
});

test("the ornament always, the filter only with the agents under their spaces; Agents lists by status", () => {
  let unified = true, filter = "all";
  const ids = [], segs = [], ran = [], icons = [];
  const element = () => {
    const el = new Proxy({}, { get: (_, key) => (a, b) => {
      if (key === "when" && a) b(el);
      if (key === "id") ids.push(a);
      return el;
    } });
    return el;
  };
  const idle = { enabled: () => false, waiting: () => false };
  const raw = [{ address: "t1", status: "blocked" }, { address: "t2", status: "idle" }, { address: "t3", status: "blocked" }];
  const panel = view(source("./main.js"), {
    h_flex: element, v_flex: element, div: element, svg: element,
    C: { icon: (_t, id) => { icons.push(id); return element(); }, chrome: (name) => name, segmented: (_t, id, items, current, pick) => { segs.push({ id, items, current, pick }); return element(); } },
    FILTER: "spaces-sidebar.filter", filterOf: (v, u) => (u && v === "agents" ? "agents" : "all"), focused: () => null, readDetails: () => null,
    model: {}, stacks: idle, opening: idle, checking: () => true, theme: () => ({}),
    layout: () => ({ children: [{ id: "sidebar", size: { px: 268 } }] }),
    shared: (key) => (key === "spaces-sidebar.filter" ? filter : undefined), setShared: (...args) => ran.push(args),
    spaces: () => [], agents: () => raw, terminals: () => [], marks: () => ({}),
    agentSnapshot, agentOrder, setAgentOrder() {}, under: () => unified,
  });
  panel.assignColors = () => {};
  let grouped = 0, arranged = 0;
  panel.grouped = () => { grouped++; return { list: [], at: -1, position: -1 }; };
  panel.arrange = () => { arranged++; return []; };
  panel.statsScroll = { groups: [] };
  const statusRows = [];
  panel.agentsUnder = { tasks: new TaskReader(), prepare() {}, groups: new Map(), statusRows: () => { statusRows.push(1); return []; } };
  const draw = () => { ids.length = 0; segs.length = 0; icons.length = 0; panel.render({}); return ids; };
  assert.ok(draw().includes("ornament"));
  assert.ok(ids.includes("agent-filter"));
  // No Spaces heading in the expanded spaces view: the machine rows hold New folder and +.
  assert.ok(!ids.includes("spaces-head"));
  assert.equal(segs.length, 1);
  assert.equal(segs[0].current, "all");
  // "Agents 3 ● 2", and a label that says it.
  assert.equal(segs[0].items[1][2].name, "Agents, 3, 2 need you");
  segs[0].pick("agents");
  assert.deepEqual(ran, [["spaces-sidebar.filter", "agents"]]);
  // The Agents filter draws the agents by status, and still arranges the spaces.
  filter = "agents";
  draw();
  assert.equal(segs[0].current, "agents");
  assert.equal(statusRows.length, 1);
  assert.equal(arranged, 1);
  assert.equal(grouped, 1);
  // The Agents filter keeps the heading. No folders there: New folder goes, New space stays.
  assert.ok(ids.includes("spaces-head"));
  assert.ok(!icons.includes("folder-new"));
  assert.ok(icons.includes("space-new"));
  // The list mode: the agents list groups them itself, so no filter and the spaces as always.
  unified = false;
  assert.ok(draw().includes("ornament"));
  assert.ok(!ids.includes("agent-filter"));
  assert.equal(segs.length, 0);
  assert.equal(grouped, 2);
});

test("hidden names alias the agent name; the details and the handoff go to the row as they are", () => {
  const seen = [];
  const details = new Map([["t1", { model: "Opus 5.5", effort: "high", context: 62 }]]);
  const host = {
    ...rows, TaskReader, TaskView,
    nameUnder: ({ more }) => more,
    agentRow: (_t, a, o) => { seen.push(o); return `row ${a.address}`; },
    alias: { label: (text) => `alias of ${text}`, machine: (m) => `machine ${m}` },
    readDetails: (terminal) => details.get(terminal) ?? null,
    openAgentMenu: () => {},
  };
  const { UnderSpaces } = functionsFrom(source("./agents.js"), host, ["UnderSpaces"]);
  const u = new UnderSpaces();
  u.labelOf = () => ({ label: "fix login", more: "fix login" });
  u.width = 268;
  u.now = 5_000;
  u.all = [live("t9", "t1", "working")];
  u.listed = new Map();
  const a = agent("t1", "a", { status: "working", since: 1_000, program: { name: "Claude Code" } });
  for (const hidden of [false, true]) {
    u.hidden = hidden;
    u.row({}, a, 30, [], { folded: false, forced: false });
  }
  assert.equal(seen[0].name, "fix login");
  assert.equal(seen[1].name, "alias of fix login");
  assert.equal(seen[1].tip, "alias of fix login");
  assert.deepEqual({ ...seen[1].details }, { model: "Opus 5.5", effort: "high", context: 62 });
  assert.equal(seen[1].all, u.all);
  assert.equal(seen[1].mod, "spaces-sidebar");
  // An agent with no details (Codex, remote) gets none: its row stays one line.
  u.row({}, agent("t2", "a", { program: { name: "Codex" } }), 30, [], { folded: false, forced: false });
  assert.equal(seen[2].details, null);
});

test("the row's mana tone and second line say what agent-details.js's contextTone() and detailLine() say", () => {
  const { manaTone } = functionsFrom(source("./agent-row.js"), {}, ["manaTone"]);
  const { contextTone, detailLine } = functionsFrom(source("./agent-details.js"), {}, ["contextTone", "detailLine"]);
  for (let pct = 0; pct <= 100; pct++) assert.equal(manaTone(pct), contextTone(pct), `at ${pct}%`);
  // The model and effort text of line 2 (agent-row.js can't import detailLine()).
  const make = () => (arg) => {
    const node = { arg, kids: [] };
    const el = new Proxy({}, { get: (_, key) => (key === "node" ? node : (a, b) => {
      if (key === "when") { if (a) b(el); return el; }
      if (key === "child" && a != null) node.kids.push(a?.node ?? a);
      return el;
    }) });
    return el;
  };
  const { agentRow } = functionsFrom(source("./agent-row.js"), { div: make(), h_flex: make(), v_flex: make(), svg: make(), image: make(), C: { control: make() } }, ["agentRow"]);
  const strings = (n, out = []) => { for (const k of n.kids) typeof k === "string" ? out.push(k) : strings(k, out); return out; };
  for (const d of [{ model: "Opus 5.5", effort: "high", context: 3 }, { model: "Sonnet 5.5", effort: null, context: 50 }, { model: null, effort: "low", context: null }, { model: "", effort: "max", context: 99 }]) {
    const row = agentRow({}, { address: "t1", status: "working", program: {} }, { name: "x", now: 1, details: d }).node;
    assert.ok(strings(row).includes(detailLine(d)), `"${detailLine(d)}" in ${JSON.stringify(strings(row))}`);
  }
});

test("under a two-line row, tasks line up with the name and the helpers' tree starts under the portrait", () => {
  const details = new Map([["t1", { model: "Opus 5.5", effort: "high", context: 62 }]]);
  const host = {
    ...rows, TaskReader, TaskView,
    helpersOf: () => ({ folded: false, forced: false }),
    subRow: (_t, s, o) => `helper ${s.t.address} at ${o.pl}`,
    readDetails: (terminal) => details.get(terminal) ?? null,
  };
  const { UnderSpaces } = functionsFrom(source("./agents.js"), host, ["UnderSpaces"]);
  const u = new UnderSpaces();
  u.row = (_t, a) => `row ${a.address}`;
  const list = [agent("t1", "a", { status: "working" }), agent("t2", "a"), agent("t4", "a", { status: "working" })];
  u.all = [live("t2", "t1", "working"), live("t3", "t1", "working")];
  u.groups = bySpace(list, u.all);
  u.byAddress = new Map(list.map((a) => [a.address, a]));
  u.listed = new Map();
  u.width = 268;
  u.now = 5_000;
  taskLists.clear();
  for (const t of ["t1", "t2", "t4"]) taskLists.set(t, [{ text: "Build", status: "active" }]);
  assert.deepEqual([...u.rows({}, "a", 30)], [
    "row t1",
    // tasks.js puts the current task at indent + icon + gap: 30 + 30 + 9 = 69, where twoLines() starts the name.
    "tasks of t1 at 30 icon 30 gap 9",
    // The tree's trunk at the portrait's middle, 30 + 15; a kept helper's tasks 13 px a tree line in.
    "helper t2 at 45",
    "tasks of t2 at 58",
    "helper t3 at 45",
    // A row without details keeps the one-line places.
    "row t4",
    "tasks of t4 at 30",
  ]);
  taskLists.clear();
});

// An element that keeps what was set on it, for the idle line and the ribbons.
function keeper() {
  const el = new Proxy({ children: [], props: {} }, { get: (target, key) => {
    if (key in target) return target[key];
    return (a, b) => {
      if (key === "when" && a) b(el);
      else if (key === "child") target.children.push(a);
      else target.props[key] = a;
      return el;
    };
  } });
  return el;
}
const text = (el) => (typeof el === "string" ? el : el.children.map(text).join(""));

test("two or more idle agents fold behind one line after the others; a click opens it, kept per space", () => {
  const store = new Map();
  const host = {
    ...rows, TaskReader, TaskView, div: keeper, h_flex: keeper, svg: keeper,
    helpersOf: () => ({ folded: false, forced: false }),
    readDetails: () => null,
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) },
  };
  const { UnderSpaces } = functionsFrom(source("./agents.js"), host, ["UnderSpaces"]);
  const u = new UnderSpaces();
  u.row = (_t, a) => `row ${a.address}`;
  const day = 86_400_000;
  const list = [
    agent("t1", "a", { since: 1 * day }),
    agent("t2", "a", { status: "blocked", since: 0 }),
    agent("t3", "a", { since: 7 * day }),
    agent("t4", "a", { pinned: true }),
    agent("t5", "b"),
  ];
  u.all = [];
  u.groups = bySpace(list, u.all);
  u.byAddress = new Map(list.map((a) => [a.address, a]));
  u.listed = new Map();
  u.width = 268;
  u.now = 10 * day;
  taskLists.clear();
  const drawn = () => [...u.rows({}, "a", 30)].map((r) => (typeof r === "string" ? r : text(r)));
  // Pinned first (bySpace), the one that needs you stays; the line says how many and the oldest.
  assert.deepEqual(drawn(), ["row t4", "row t2", "☾ 2 idle · oldest 9d"]);
  const line = u.rows({}, "a", 30).at(-1);
  assert.equal(line.props.h, 22);
  assert.equal(line.props.tooltip, "Show idle agents");
  line.props.on_click({}, { stop_propagation() {}, notify() {} });
  assert.deepEqual(JSON.parse(store.get("agents.idleOpen")), ["a"]);
  assert.deepEqual(drawn(), ["row t4", "row t2", "☾ 2 idle · oldest 9d", "row t1", "row t3"]);
  // A lone idle agent keeps its row, with no line.
  assert.deepEqual([...u.rows({}, "b", 30)], ["row t5"]);
  // Another copy reads the fold back.
  assert.equal(new UnderSpaces().idle.isOpen("a"), true);
  // Under a project row, the spaces it draws no row for share one idle line (rowsOf()), with its own fold.
  // The live rows and the idle tail come apart: the tail goes at the end of the project (section()).
  const parts = () => u.rowsOf({}, ["b", "a"], "a", 30);
  const words = (l) => [...l].map((r) => (typeof r === "string" ? r : text(r)));
  assert.deepEqual(words(parts().live), ["row t4", "row t2"]);
  assert.deepEqual(words(parts().idle), ["☾ 3 idle · oldest 9d"]);
  parts().idle[0].props.on_click({}, { stop_propagation() {}, notify() {} });
  assert.deepEqual(JSON.parse(store.get("agents.idleOpen")), ["a", "a:project"]);
  assert.deepEqual(words(parts().idle), ["☾ 3 idle · oldest 9d", "row t5", "row t1", "row t3"]);
  assert.deepEqual(words(u.rowsOf({}, ["zzz"], "zzz", 30).idle), []);
  assert.equal(u.shows("a"), true);
  assert.equal(u.shows("zzz"), false);
  // A project fold lasts while its first space does.
  u.idle.prune(new Set(["a"]));
  assert.deepEqual(JSON.parse(store.get("agents.idleOpen") ?? "[]").sort(), ["a", "a:project"]);
  u.idle.prune(new Set(["b"]));
  assert.deepEqual(JSON.parse(store.get("agents.idleOpen")), []);
});

test("an idle lead whose helper needs you never folds, so the helper and its mark stay", () => {
  const host = {
    ...rows, TaskReader, TaskView, div: keeper, h_flex: keeper, svg: keeper,
    helpersOf: () => ({ folded: false, forced: true }),
    subRow: (_t, s) => `helper ${s.t.address}`,
    readDetails: () => null,
  };
  const { UnderSpaces } = functionsFrom(source("./agents.js"), host, ["UnderSpaces"]);
  const u = new UnderSpaces();
  u.row = (_t, a) => `row ${a.address}`;
  const list = [agent("lead", "a"), agent("t2", "a"), agent("t3", "a")];
  // The lead reports idle; its helper (no pane, so no agent of its own) waits for you.
  u.all = [live("kid", "lead", "blocked")];
  u.groups = bySpace(list, u.all);
  u.byAddress = new Map(list.map((a) => [a.address, a]));
  u.listed = new Map(list.map((a) => [a.address, a.status]));
  u.width = 268;
  u.now = 1;
  taskLists.clear();
  const drawn = [...u.rows({}, "a", 30)].map((r) => (typeof r === "string" ? r : text(r)));
  assert.deepEqual(drawn, ["row lead", "helper kid", "☾ 2 idle"]);
});

test("the Agents filter lists every agent by status under a heading, with its space after its name", () => {
  const seen = [];
  const host = {
    ...rows, TaskReader, TaskView, div: keeper, h_flex: keeper, svg: keeper,
    helpersOf: () => ({ folded: false, forced: false }),
    readDetails: () => null,
    spaceName: (n) => `space ${n}`,
  };
  const { UnderSpaces } = functionsFrom(source("./agents.js"), host, ["UnderSpaces"]);
  const u = new UnderSpaces();
  u.row = (_t, a, pl, _s, _h, _d, extra) => { seen.push([a.address, pl, extra.more]); return `row ${a.address}`; };
  const list = [agent("t1", "a"), agent("t2", "b", { status: "blocked" }), agent("t3", "a", { status: "working" }), agent("t4", "b", { status: "blocked" })];
  u.all = [];
  u.groups = bySpace(list, u.all);
  u.byAddress = new Map(list.map((a) => [a.address, a]));
  u.listed = new Map();
  u.width = 268;
  const t = { blocked: "rose", working: "gold", done: "sky", muted: "grey", dim: "dim" };
  const out = u.statusRows(t, [{ id: "a", name: "App" }, { id: "b", name: "Docs" }]);
  const drawn = [...out].map((r) => (typeof r === "string" ? r : `${text(r.children[0])} ${text(r.children[1])}`));
  // Groups follow the spaces' order (a, then b) inside each status.
  assert.deepEqual(drawn, ["Needs you 2", "row t2", "row t4", "Working 1", "row t3", "Idle 1", "row t1"]);
  // The words in the status's color, the count apart in dim.
  assert.equal(out[0].children[0].props.text_color, "rose");
  assert.equal(out[0].children[1].props.text_color, "dim");
  assert.deepEqual([...seen[0]], ["t2", 8, "space Docs"]);
  // None: says so.
  u.groups = new Map();
  assert.equal(text(u.statusRows(t, [])[0]), "No agents");
});

// The rail: under each space's mark, one portrait per agent (agent-row.js portrait(), 26 px: the
// 32 px cell holds its ring, its status dot and the turning arc), a click focuses the agent.
test("rail shows one portrait per agent with its status ring", () => {
  const drawn = [], ran = [];
  const element = () => {
    const props = { children: [] };
    const el = new Proxy({}, { get: (_, key) => key === "props" ? props : (...a) => {
      if (key === "when") { if (a[0]) a[1](el); return el; }
      if (key === "child") props.children.push(a[0]);
      else props[key] = a[0];
      return el;
    } });
    return el;
  };
  const portrait = (_t, a, size) => { drawn.push([a.address, a.status, size]); return { portrait: a.address }; };
  const host = {
    ...rows, TaskReader, TaskView, portrait, h_flex: element, div: element,
    nameUnder: ({ more }) => more, STATUS_WORD: { blocked: "Needs you", working: "Working", done: "Done", idle: "Idle" },
    alias: { label: (text) => `alias of ${text}` }, run: (...args) => ran.push(args), readDetails: () => null,
  };
  const { UnderSpaces } = functionsFrom(source("./agents.js"), host, ["UnderSpaces"]);
  const u = new UnderSpaces();
  const list = [
    agent("t1", "a", { status: "blocked", pane: "p1", program: { name: "Claude Code" } }),
    agent("t2", "a", { status: "working", pane: "p2" }),
    agent("t3", "a", { status: "idle", pane: "p3" }),
    agent("t4", "b", { status: "idle", pane: "p4" }),
  ];
  u.groups = bySpace(list, []);
  u.labelOf = (a) => ({ label: `name of ${a.address}`, more: `name of ${a.address}` });
  u.hidden = false; u.all = []; u.byAddress = new Map(list.map((a) => [a.address, a])); u.listed = new Map(); u.now = 10_000;
  const cells = u.rail({}, "a");
  assert.equal(cells.length, 3); // one per agent of the space, none for another space's
  assert.equal(JSON.stringify(drawn), JSON.stringify([["t1", "blocked", 26], ["t2", "working", 26], ["t3", "idle", 26]]));
  const inner = (c) => c.props.children[0]; const props = inner(cells[0]).props;
  assert.equal(JSON.stringify(props.children), JSON.stringify([{ portrait: "t1" }]));
  assert.equal(props.tooltip, "name of t1 · Needs you");
  props.on_click();
  assert.equal(JSON.stringify(ran), JSON.stringify([["pane.focus", { pane: "p1" }]]));
  // Hidden names alias the name in the tooltip.
  u.hidden = true;
  assert.equal(inner(u.rail({}, "a")[0]).props.tooltip, "alias of name of t1 · Needs you");
  // A space folded in the list keeps what needs you or is done on the rail, and drops the rest.
  u.folded.add("a");
  assert.equal(u.rail({}, "a").map((c) => inner(c).props.id).join(), "rail-agent-t1");
  assert.equal(u.rail({}, "none").length, 0);
});

test("the rail folds two or more idle agents into one +N cell until the space's idle fold is opened", () => {
  const element = () => {
    const props = { children: [] };
    const el = new Proxy({}, { get: (_, key) => key === "props" ? props : (...a) => {
      if (key === "child") props.children.push(a[0]); else props[key] = a[0];
      return el;
    } });
    return el;
  };
  const host = { ...rows, TaskReader, TaskView, portrait: (_t, a) => ({ portrait: a.address }), h_flex: element, div: element,
    nameUnder: ({ more }) => more, STATUS_WORD: { blocked: "Needs you", working: "Working", done: "Done", idle: "Idle" },
    alias: { label: (x) => x }, run() {}, readDetails: () => null };
  const { UnderSpaces } = functionsFrom(source("./agents.js"), host, ["UnderSpaces"]);
  const u = new UnderSpaces();
  const list = [agent("w", "a", { status: "working" }), agent("p", "a", { status: "idle", pinned: true }),
    agent("i1", "a", { status: "idle" }), agent("i2", "a", { status: "idle" }), agent("i3", "a", { status: "idle" }),
    agent("one", "b", { status: "idle" })];
  u.groups = bySpace(list, []);
  u.labelOf = (a) => ({ label: a.address, more: a.address });
  Object.assign(u, { hidden: false, all: [], byAddress: new Map(list.map((a) => [a.address, a])), listed: new Map(), now: 10_000 });
  const id = (c) => c.props.children[0].props.id;
  // Closed: the working and the pinned one, then "+3 idle".
  let cells = u.rail({}, "a");
  assert.equal(cells.map(id).join(), "rail-agent-p,rail-agent-w,rail-idle-a");
  const more = cells[2].props.children[0].props;
  assert.equal(more.tooltip, "3 idle");
  assert.equal(more.text_size, 10);
  assert.equal(more.children[0], "+3");
  // A click opens the space's idle fold (the list's own), and the three show as portraits.
  more.on_click({}, { notify() {} });
  assert.ok(u.idle.isOpen("a"));
  assert.equal(u.rail({}, "a").map(id).join(), "rail-agent-p,rail-agent-w,rail-agent-i1,rail-agent-i2,rail-agent-i3");
  // One idle agent is no fold.
  assert.equal(u.rail({}, "b").map(id).join(), "rail-agent-one");
  // An idle lead whose helper needs you is never folded.
  u.idle.toggle("a");
  u.all = [live("h", "i1", "blocked")]; u.groups = bySpace(list, u.all);
  assert.ok(u.rail({}, "a").map(id).includes("rail-agent-i1"));
});

test("the tradaonl layout puts the agents under their spaces by default, and keeps the separate list as a choice", async () => {
  const { readFileSync } = await import("node:fs");
  const layout = JSON.parse(readFileSync(new URL("../../../../layouts/tradaonl.json", import.meta.url), "utf8"));
  const option = layout.options.agents;
  assert.equal(option.default, "spaces");
  assert.deepEqual(option.choices.map((c) => c.value), ["list", "spaces"]);
  assert.ok(option.set.spaces, "the spaces choice still folds the agents block away");
  // under() reads what layoutOptions() answers, which is the declared default until someone chooses.
  const { under: on } = functionsFrom(source("./agents.js"), { ...rows, TaskReader, TaskView, startDetails, layoutOptions: () => ({ agents: option.default }) }, ["under"]);
  assert.equal(on(), true);
});

test("a project row standing for a row-less space draws its container buttons, and its menu has that space's stacks", () => {
  const menus = [];
  const panel = sidebarForRows(false, { names: { space: (s) => `space ${s}`, repo: (s) => `repo ${s}` } });
  panel.activity = new Map();
  panel.stackButton = (w, own, _t, key) => `${key} of ${w.id}: ${own.map((s) => s.id).join(" ")}`;
  panel.menu = (kind, target) => menus.push([kind, target]);
  panel.project = () => null;
  panel.acting = { c1: "starting" };
  panel.stackMap = { lead: [{ id: "c0", dev: false }], quiet: [{ id: "c1", dev: false }, { id: "c2", dev: true }] };
  const lead = { w: { id: "lead", name: "notes" }, g: null }, quiet = { w: { id: "quiet", name: "notes", active: true }, g: null };
  const n = { r: lead, kids: [quiet], members: ["quiet"], project: "dir:notes", title: "notes" };
  const at = { node: "lead", kids: ["quiet"], depth: 0, first: true, last: true, closes: [] };
  const line = (el) => el.children[0].children.filter((c) => typeof c === "string");
  const shown = panel.projectRow(n, [lead, quiet], {}, at, false, quiet, true);
  assert.deepEqual(line(shown), ["stack of quiet: c1", "dev of quiet: c2"]);
  // Its first space has a row of its own: no buttons here. Folded, the row stands for the first space.
  assert.deepEqual(line(panel.projectRow(n, [lead, quiet], {}, at, false, null, false)), []);
  assert.deepEqual(line(panel.projectRow(n, [lead, quiet], {}, at, true, null, true)), ["stack of lead: c0"]);
  // Outside Git the title is hidden as the same space's name is elsewhere.
  assert.ok(shown.children[0].children.some((c) => c?.children?.includes?.("space notes")));
  shown.props.on_mouse_down_right();
  assert.equal(menus[0][1].id, "quiet");
  assert.equal(menus[0][1].kids.length, 0);
  assert.deepEqual(JSON.parse(JSON.stringify(menus[0][1].stacks.map((s) => [s.id, s.acting]))), [["c1", "starting"], ["c2", null]]);
  // The summed agent count on its mark only while folded: open, each agent shows its own status.
  panel.activity = new Map([["lead", { count: 1 }], ["quiet", { count: 2 }]]);
  const counted = (folded) => panel.projectRow(n, [lead, quiet], {}, at, folded, null, false).children[0].children[0].children.some((c) => c?.props?.id === "agent-count");
  assert.equal(counted(false), false);
  assert.equal(counted(true), true);
});

test("the agents' order is the drawn one: live agents before the idle line, a project's row-less spaces' idle ones at its end", () => {
  const day = 86_400_000;
  const list = [
    agent("s1live", "s1", { status: "working" }), agent("s1a", "s1", { since: 1 * day }), agent("s1b", "s1", { since: 2 * day }),
    agent("s2live", "s2", { status: "blocked" }), agent("s2a", "s2", { since: 3 * day }),
    agent("namedA", "named", { since: 1 }), agent("namedB", "named", { since: 2 }), agent("namedLive", "named", { status: "working" }),
  ];
  const groups = bySpace(list, []);
  const split = (l) => splitIdle(l, 10 * day);
  // s1 and s2 are drawn under their project row with one idle line, at the project's end; "named" has
  // its own row and fold, in the same project, between the row-less ones' live and idle agents.
  const block = { quiet: ["s1", "s2"], rest: ["named"] };
  const blocks = new Map([["s1", block], ["s2", block]]);
  assert.deepEqual(JSON.parse(JSON.stringify(agentOrder(groups, ["s1", "s2", "named"], blocks, split))),
    ["s1live", "s2live", "namedLive", "namedA", "namedB", "s1a", "s1b", "s2a"]);
  // A project with no kept row: all the live, then all the idle.
  const alone = { quiet: ["s1", "s2"], rest: [] };
  assert.deepEqual(JSON.parse(JSON.stringify(agentOrder(groups, ["s1", "s2", "named"], new Map([["s1", alone], ["s2", alone]]), split))),
    ["s1live", "s2live", "s1a", "s1b", "s2a", "namedLive", "namedA", "namedB"]);
  // Without the split (a host with none), the groups' order as before.
  assert.deepEqual(JSON.parse(JSON.stringify(agentOrder(groups, ["named"]).slice(0, 3))), ["namedA", "namedB", "namedLive"]);
});

test("a project row draws no stack button a kept row already draws, but its menu keeps the space's stacks", () => {
  const menus = [];
  const panel = sidebarForRows(false, { names: { space: (s) => s, repo: (s) => s } });
  panel.activity = new Map();
  panel.stackButton = (w, own, _t, key) => `${key} of ${w.id}: ${own.map((s) => s.id).join(" ")}`;
  panel.menu = (kind, target) => menus.push(target);
  panel.project = () => null;
  panel.acting = {};
  // The same checkout: the named first space's row and the shown row-less member see the same stack.
  panel.stackMap = { lead: [{ id: "web", dev: false }], quiet: [{ id: "web", dev: false }] };
  const g = { top: "/work/app", repo: "r", name: "app", branch: "main" };
  const lead = { w: { id: "lead", name: "Review", named: true }, g }, quiet = { w: { id: "quiet", name: "app", active: true }, g };
  const n = { r: lead, kids: [quiet], members: ["quiet"], project: "repo:r", title: "app" };
  const at = { node: "lead", kids: ["quiet"], depth: 0, first: true, last: true, closes: [] };
  panel.gitTail = () => "git";
  panel.pulls = new Map();
  const buttons = (el) => el.children[0].children.filter((c) => typeof c === "string" && c.includes(" of "));
  const row = panel.projectRow(n, [lead, quiet], {}, at, false, quiet, true, new Set(["web"]));
  assert.deepEqual(buttons(row), []);
  row.props.on_mouse_down_right();
  assert.deepEqual(JSON.parse(JSON.stringify(menus[0].stacks.map((s) => s.id))), ["web"]);
  // Not drawn elsewhere: the button is the project row's.
  assert.deepEqual(buttons(panel.projectRow(n, [lead, quiet], {}, at, false, quiet, true, new Set())), ["stack of quiet: web"]);
});

test("the color mark is the diamond; the agent count shows on it only while the agents are not drawn under the row", () => {
  const panel = sidebarForRows();
  panel.stackMap = {};
  panel.activity = new Map([["s", { count: 2 }]]);
  panel.statusOf = () => "working";
  const w = { id: "s", name: "App", status: "working" };
  const mark = () => panel.row({ w }, {}, {}).children.at(-1).children[0];
  const badge = (m) => m.children.some((c) => c.props?.id === "agent-count");
  assert.equal(mark().children[0].props.size, 14);
  panel.agentsUnder = new UnderSpaces();
  panel.agentsUnder.groups = new Map([["s", [{ address: "t1" }, { address: "t2" }]]]);
  panel.showAgents = false;
  assert.equal(badge(mark()), true);
  panel.showAgents = true;
  assert.equal(badge(mark()), false);
  panel.agentsUnder.folded.add("s");
  assert.equal(badge(mark()), true);
  panel.agentsUnder.folded.delete("s");
});
