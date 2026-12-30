import test from "node:test";
import assert from "node:assert/strict";
import { functionsFrom, view } from "../../../../docs/tests/mod-view.mjs";

// The agents list (the layout's Agents option "list") draws two-line rows with the details that
// spaces-sidebar's collector publishes in shared "agent-details", and lines up the tasks and the
// helpers' tree with the portrait.
const rowFns = functionsFrom(new URL("./agent-row.js", import.meta.url), { layoutOptions: () => ({}), shared: () => null },
  ["tree", "kidStatus", "RANK", "labelsOf", "nameUnder", "helperChoices", "helpersOf", "twoLined", "TWO_LINE", "title", "clean", "leadPanes"]);

function draw(state) {
  const element = () => {
    const el = new Proxy({}, { get: (_, key) => (a, b) => {
      if (key === "when" && a) b(el);
      return el;
    } });
    return el;
  };
  const drawn = { rows: [], tasks: [], subs: [] };
  const claude = { name: "Claude Code", key: "claude", agent: true };
  const codex = { name: "Codex", key: "codex", agent: true };
  const core = [
    { address: "t1", pane: "p1", space: "s", space_name: "api", tab: "x", tab_name: "1", status: "working", program: claude, seq: 2, pinned: false, focused: false, since: 1000 },
    { address: "t2", pane: "p2", space: "s", space_name: "api", tab: "y", tab_name: "2", status: "working", program: codex, seq: 1, pinned: false, focused: false, since: 1000 },
  ];
  const all = [...core.map((a) => ({ address: a.address, state: "live", status: a.status, program: a.program })),
    { address: "t9", parent: "t1", state: "live", status: "working", program: codex }];
  const store = new Map();
  const panel = view(new URL("./main.js", import.meta.url), {
    ...rowFns,
    div: element, v_flex: element, h_flex: element, svg: element,
    C: { icon: element, chrome: (n) => n, chevron: element },
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) },
    props: () => ({}), theme: () => ({}), checking: () => true, layout: () => ({}), layoutOptions: () => ({ agents: "list" }),
    shared: (key) => state[key], setShared: (key, value) => { state[key] = value; },
    agents: () => core, terminals: () => all, machines: () => [], focused: () => null, panes: () => [], spaces: () => [],
    setAgentOrder() {}, UNREAD: "agents.unread", marks: () => ({}), settleUnread: ({ marks }) => marks,
    pins: { pending: () => ({}), drawn: (list) => list },
    status: element, icon: () => null,
    agentRow: (_t, a, o) => { drawn.rows.push([a.address, o]); return element(); },
    subRow: (_t, s, o) => { drawn.subs.push([s.t.address, o.pl]); return element(); },
    TaskReader: class { get() { return [{ text: "Build", status: "active" }]; } start() {} observe() {} },
    TaskView: class {
      rows(_t, a, _tasks, o) { drawn.tasks.push([a.address, o.indent, o.icon ?? 15, o.gap ?? 7]); return []; }
      chip() { return null; }
    },
  });
  const cx = { notify() {} };
  panel.init({}, cx);
  panel.render(cx);
  return drawn;
}

test("the agents list draws two-line rows when shared agent-details has the agent", () => {
  const details = { model: "Opus 5.5", effort: "high", context: 62 };
  const drawn = draw({ "agent-details": { t1: details } });
  const byAddress = new Map(drawn.rows);
  assert.deepEqual({ ...byAddress.get("t1").details }, details);
  assert.equal(byAddress.get("t2").details, null);
  // The handoff badge gets what it needs.
  assert.equal(byAddress.get("t1").mod, "mark-agents-unread");
  assert.equal(byAddress.get("t1").all.length, 3);
  // Tasks of the two-line row line up with its portrait (30 px and 9 after it); the one-line row keeps 15 and 7.
  assert.deepEqual(drawn.tasks.find((x) => x[0] === "t1"), ["t1", 8, 30, 9]);
  assert.deepEqual(drawn.tasks.find((x) => x[0] === "t2"), ["t2", 8, 15, 7]);
  // The helper's tree starts under the middle of the portrait.
  assert.deepEqual(drawn.subs, [["t9", 8 + 15]]);
});

test("the agents list draws one-line rows when shared agent-details hasn't the agent", () => {
  for (const state of [{}, { "agent-details": { t3: { model: "Opus" } } }, { "agent-details": "junk" }]) {
    const drawn = draw(state);
    for (const [, o] of drawn.rows) assert.equal(o.details, null);
    assert.deepEqual(drawn.tasks.find((x) => x[0] === "t1"), ["t1", 8, 15, 7]);
    assert.deepEqual(drawn.subs, [["t9", 28]]);
  }
});
