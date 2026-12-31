import test from "node:test";
import assert from "node:assert/strict";
import { view, functionsFrom } from "../../../../docs/tests/mod-view.mjs";

test("the pinned stats follow the top machine and leave the active space visible", () => {
  let width = 268, machine = null, read = true, y = 0, enabled = true, connected = true;
  const element = () => {
    const props = {}, kids = [];
    const el = new Proxy({}, { get: (_, key) => key === "props" ? props : key === "kids" ? kids : (a, b) => {
      if (key === "when" && a) b(el);
      else if (key === "child") kids.push(a);
      else if (key === "children") kids.push(...a);
      else props[key] = a;
      return el;
    } });
    return el;
  };
  const texts = el => typeof el === "string" ? [el] : (el?.kids ?? []).flatMap(texts);
  const off = { enabled: () => false, waiting: () => false };
  const panel = view(new URL("./main.js", import.meta.url), {
    // A machine row's New folder (Fantasy Glass) draws no text here, so the rows read as before.
    h_flex: element, v_flex: element, div: element, svg: element, C: { icon: (_t, id, _path, tip) => id.startsWith("folder-new-") ? element() : tip, chrome: name => name },
    model: {}, stacks: off, opening: off, checking: () => true, theme: () => ({}), layoutOptions: () => ({}),
    layout: () => ({ children: [{ id: "sidebar", size: { px: width } }] }), window: () => null,
    shared: key => key === "stats" ? { read } : key === "tradaonl.features" ? { machine_stats: enabled } : undefined, names: { hidden: () => false, machine: m => m },
    spaces: () => [], agents: () => [], terminals: () => [], marks: () => ({}), under: () => false,
    machines: () => [{ name: null, layout: "ready" }, ...(machine ? [{ name: machine, layout: "ready" }] : [])],
    agentSnapshot: () => ({ activity: new Map() }), agentOrder() {}, setAgentOrder() {},
    focused: () => null, readDetails: () => null, FILTER: "spaces-sidebar.filter", filterOf: () => "all",
    STATS_KEY: "stats", currentStats: (value, m) => value.read ? { of: m ?? "local" } : null,
    statsRow: (s, t, { hideBars }) => (hideBars ? "compact " : "row ") + s.of, statsSide: s => s && "side " + s.of,
  });
  panel.assignColors = () => {};
  panel.arrange = () => [];
  panel.section = () => [];
  panel.rebuilt = () => false;
  Object.assign(panel, { agentsUnder: { tasks: { observe() {} } }, shown: new Set(), folded: new Set(), openOffline: new Set(), reconnecting: {}, machines: [] });
  // The sidebar no longer draws the stats (Fantasy Glass); switched back on, they still pin as before.
  panel.sidebarStats = true;
  const { StatsScroll } = functionsFrom(new URL("./stats-scroll.js", import.meta.url),
    { v_flex: element, settings: () => ({ zoom: 2 }) }, ["StatsScroll"]);
  const reveals = [];
  panel.scroll = {
    offset: () => ({ y }), scroll_to_item: at => reveals.push(at),
    content_size: () => ({ height: 900 }), viewport_size: () => ({ height: 300 }),
  };
  panel.statsScroll = new StatsScroll(panel.scroll);
  let redraws = 0;
  const pending = [];
  const cx = { notify() { redraws++; }, timer: { after(_ms, fn) { pending.push(fn); return fn; } } };
  const settle = () => { for (const fn of pending.splice(0)) fn(cx); };
  const draw = () => {
    panel.machines = machine ? [{ name: machine, state: connected ? "connected" : "asleep" }] : [];
    // After the ornament (and the filter, with the agents under their spaces): the heading and the list.
    const kids = panel.render(cx).kids;
    const head = kids.find(k => k.props?.id === "spaces-head"), body = kids.find(k => k.props?.id === "spaces-body");
    const list = body.kids.at(-1), fixed = body.kids.length > 1 ? body.kids[0] : null;
    return { head: texts(head), list: texts(list), fixed: texts(fixed), body, rows: list.kids };
  };

  // With only this computer, its header (the machine row) holds the figures, as another machine's does.
  // No Spaces heading in the expanded spaces view: the machine rows hold its buttons.
  let now = draw();
  assert.deepEqual(now.head, []);
  assert.deepEqual(now.fixed, ["This computer", "side local", "row local"]);
  assert.ok(!now.list.includes("row local"));
  assert.ok(!now.list.includes("This computer"));
  // The pinned row stays outside the scroll area.
  panel.section = () => [{ el: "space", reveal: true }];
  now = draw();
  assert.deepEqual(now.list, ["space"]);
  assert.equal(panel.activeAt, 1);
  settle();
  now.body.kids.at(-1).props.on_scroll_wheel({}, cx);
  y = 16;
  settle();
  assert.equal(redraws, 1);
  assert.deepEqual(draw().fixed, ["This computer", "side local", "compact local"]);
  y = 5;
  assert.deepEqual(draw().fixed, ["This computer", "side local", "compact local"]);
  assert.deepEqual(reveals, [1]);
  y = 0;
  assert.deepEqual(draw().fixed, ["This computer", "side local", "row local"]);
  panel.section = () => [];

  // Before the first read, and on the rail.
  enabled = false;
  assert.deepEqual(draw().fixed, []);
  enabled = true;
  read = false;
  assert.deepEqual(draw().fixed, []);
  assert.deepEqual(draw().head, []);
  read = true;
  width = 44;
  assert.deepEqual(draw().fixed, []);
  assert.deepEqual(draw().head, ["New space"]);
  width = 160;
  now = draw();
  assert.deepEqual(now.head, []);
  assert.deepEqual(now.fixed, ["This computer", "side local", "row local"]);
  width = 268;

  // With another machine each has a header with its own figures.
  machine = "vps";
  now = draw();
  assert.deepEqual(now.head, []);
  assert.deepEqual(now.fixed, ["This computer", "side local", "row local"]);
  assert.deepEqual(now.list.filter(x => /^(This|vps|side|row)/.test(x)), ["vps", "side vps", "row vps"]);
  // A wrapped header and a mix of spaces and tasks. Sizes are window pixels.
  now.body.kids[0].props.on_size_change({ height: 160 }, cx);
  now.rows[0].props.on_size_change({ height: 320 }, cx);
  now.rows[3].props.on_size_change({ height: 112 }, cx);
  y = 192;
  now = draw();
  assert.equal(now.body.kids[0].props.mt, -32);
  assert.equal(now.body.kids[1].props.pt, 32);
  y = 260;
  now = draw();
  assert.deepEqual(now.fixed, ["vps", "side vps", "compact vps"]);
  assert.ok(!now.list.includes("vps"));
  // Selecting the first local space from a remote section needs a second
  // reveal once the local header moves out of the scrolling list.
  panel.section = (_top, _t, _collapsed, m) => [{ el: "space", reveal: m === null }];
  draw();
  y = 80;
  settle();
  draw();
  assert.deepEqual(reveals.slice(-2), [2, 1]);
  y = 0;
  settle();
  now = draw();
  const count = reveals.length;
  // A scrollbar drag across the same boundary must leave the user there.
  now.body.kids.at(-1).props.on_window_mouse_move({ pressed_button: "left" }, cx);
  y = 260;
  settle();
  assert.deepEqual(draw().fixed, ["vps", "side vps", "compact vps"]);
  assert.equal(reveals.length, count);
  // Offline: folded, so no stats row either; the header is drawn at half opacity.
  connected = false;
  assert.deepEqual(draw().fixed, ["vps", "asleep"]);
  y = 0;
  assert.deepEqual(draw().fixed, ["This computer", "side local", "row local"]);
  now.body.props.on_size_change({ height: 180 }, cx);
  assert.deepEqual(draw().fixed, []);
  assert.ok(draw().list.includes("row local"));
});

test("the sidebar draws no machine stats: no row, no figures on the heading or a header", () => {
  const element = () => {
    const props = {}, kids = [];
    const el = new Proxy({}, { get: (_, key) => key === "props" ? props : key === "kids" ? kids : (a, b) => {
      if (key === "when" && a) b(el);
      else if (key === "child") kids.push(a);
      else if (key === "children") kids.push(...a);
      else props[key] = a;
      return el;
    } });
    return el;
  };
  const texts = el => typeof el === "string" ? [el] : (el?.kids ?? []).flatMap(texts);
  const off = { enabled: () => false, waiting: () => false };
  let machine = null;
  const panel = view(new URL("./main.js", import.meta.url), {
    h_flex: element, v_flex: element, div: element, svg: element, C: { icon: (_t, _id, _path, tip) => tip, chrome: name => name },
    model: {}, stacks: off, opening: off, checking: () => true, theme: () => ({}), layoutOptions: () => ({}),
    layout: () => ({ children: [{ id: "sidebar", size: { px: 268 } }] }), window: () => null,
    shared: key => key === "stats" ? { read: true } : undefined, names: { hidden: () => false, machine: m => m },
    spaces: () => [], agents: () => [], terminals: () => [], marks: () => ({}), under: () => false,
    machines: () => [{ name: null, layout: "ready" }, ...(machine ? [{ name: machine, layout: "ready" }] : [])],
    agentSnapshot: () => ({ activity: new Map() }), agentOrder() {}, setAgentOrder() {},
    focused: () => null, readDetails: () => null, FILTER: "spaces-sidebar.filter", filterOf: () => "all",
    STATS_KEY: "stats", currentStats: (_value, m) => ({ of: m ?? "local" }),
    statsRow: (s) => "row " + s.of, statsSide: s => s && "side " + s.of,
  });
  panel.assignColors = () => {};
  panel.arrange = () => [];
  panel.section = () => [];
  panel.rebuilt = () => false;
  Object.assign(panel, { agentsUnder: { tasks: { observe() {} } }, shown: new Set(), folded: new Set(), openOffline: new Set(), reconnecting: {}, machines: [] });
  const { StatsScroll } = functionsFrom(new URL("./stats-scroll.js", import.meta.url), { v_flex: element, settings: () => ({ zoom: 1 }) }, ["StatsScroll"]);
  panel.scroll = { offset: () => ({ y: 0 }), scroll_to_item() {}, content_size: () => ({ height: 0 }), viewport_size: () => ({ height: 0 }) };
  panel.statsScroll = new StatsScroll(panel.scroll);
  const cx = { notify() {}, timer: { after() {} } };
  for (machine of [null, "vps"]) {
    panel.machines = machine ? [{ name: machine, state: "connected" }] : [];
    const all = texts(panel.render(cx));
    assert.ok(!all.some(x => /^(row|side) /.test(x)), JSON.stringify(all));
    assert.equal(panel.statsScroll.groups.length, 0);
  }
});

test("the header moves with the incoming machine, including a folded section and fractional zoom", () => {
  const { pinAt } = functionsFrom(new URL("./stats-scroll.js", import.meta.url), {}, ["pinAt"]);
  const groups = [
    { machine: null, head: 55.625, body: 840 },
    { machine: "folded", head: 26, body: 0 },
    { machine: "last", head: 80, body: 70 },
  ];
  const pin = y => pinAt(groups, y, 150, null);
  assert.equal(pin(840).push, 0);
  assert.equal(pin(867.5).push, 27.5);
  assert.equal(pin(895.62).machine, "folded");
  assert.equal(pin(904).push, 8.375);
  assert.equal(pin(921.63).machine, "last");
  assert.equal(pin(992).push, 0);
  assert.equal(pinAt(groups, 930, 100, null), null);
});

test("a wheel turn over a list that fits keeps the bars visible", () => {
  const { StatsScroll } = functionsFrom(new URL("./stats-scroll.js", import.meta.url), {}, ["StatsScroll"]);
  const tracker = new StatsScroll({
    offset: () => ({ y: 30 }), content_size: () => ({ height: 200 }), viewport_size: () => ({ height: 200 }),
  });
  tracker.groups = [{ machine: null, head: 55, body: 80 }];
  assert.equal(tracker.position().hide, false);
});

test("with only this computer, the machine row comes right under the filter, with the model chip, New folder and +; no Spaces heading", () => {
  const element = () => {
    const props = {}, kids = [];
    const el = new Proxy({}, { get: (_, key) => key === "props" ? props : key === "kids" ? kids : (a, b) => {
      if (key === "when" && a) b(el);
      else if (key === "child") kids.push(a);
      else if (key === "children") kids.push(...a);
      else props[key] = a;
      return el;
    } });
    return el;
  };
  const texts = el => typeof el === "string" ? [el] : (el?.kids ?? []).flatMap(texts);
  const off = { enabled: () => false, waiting: () => false };
  let width = 268;
  const panel = view(new URL("./main.js", import.meta.url), {
    h_flex: element, v_flex: element, div: element, svg: element, C: { icon: (_t, _id, _path, tip) => tip, chrome: name => name },
    model: {}, stacks: off, opening: off, checking: () => true, theme: () => ({}), layoutOptions: () => ({}),
    layout: () => ({ children: [{ id: "sidebar", size: { px: width } }] }), window: () => null,
    shared: () => undefined, names: { hidden: () => true, machine: m => (m ? `alias ${m}` : m), folderNames: () => new Map() },
    spaces: () => [], agents: () => [{ address: "t1", focused: true }], terminals: () => [], marks: () => ({}), under: () => false,
    machines: () => [{ name: null, layout: "ready" }],
    agentSnapshot: () => ({ activity: new Map() }), agentOrder() {}, setAgentOrder() {},
    focused: () => null, readDetails: (a) => (a === "t1" ? { model: "Opus 5.5" } : null), FILTER: "spaces-sidebar.filter", filterOf: () => "all",
    STATS_KEY: "stats", currentStats: () => null, statsRow: () => "row", statsSide: () => null,
  });
  panel.assignColors = () => {};
  panel.arrange = () => [];
  panel.section = () => [{ el: "space", reveal: false }];
  panel.rebuilt = () => false;
  Object.assign(panel, { agentsUnder: { tasks: { observe() {} } }, shown: new Set(), folded: new Set(), openOffline: new Set(), reconnecting: {}, machines: [] });
  const { StatsScroll } = functionsFrom(new URL("./stats-scroll.js", import.meta.url), { v_flex: element, settings: () => ({ zoom: 1 }) }, ["StatsScroll"]);
  panel.scroll = { offset: () => ({ y: 0 }), scroll_to_item() {}, content_size: () => ({ height: 0 }), viewport_size: () => ({ height: 0 }) };
  panel.statsScroll = new StatsScroll(panel.scroll);
  const cx = { notify() {}, timer: { after() {} } };
  const draw = () => {
    const kids = panel.render(cx).kids;
    const head = kids.find(k => k.props?.id === "spaces-head"), body = kids.find(k => k.props?.id === "spaces-body");
    return { head: texts(head), list: texts(body.kids.at(-1)), rows: body.kids.at(-1).kids };
  };
  let now = draw();
  assert.deepEqual(now.head, []);
  // "This computer" is no secret: names hidden leave it. Its dot and the model chip follow it; New folder,
  // the one + and the chevron only under the pointer (the mockup has none at rest).
  assert.deepEqual(now.list.slice(0, 2), ["This computer", "Opus 5.5"]);
  assert.ok(!now.list.includes("New folder…"));
  panel.hotMachine = "local";
  now = draw();
  assert.deepEqual(now.list.slice(0, 3), ["This computer", "Opus 5.5", "New folder…"]);
  assert.ok(!now.list.includes("New space"));
  assert.equal(now.rows[0].props.id, "machine-local");
  assert.equal(now.rows[1], "space");
  // On the rail: no machine cell with only this computer.
  width = 44;
  assert.ok(!draw().list.includes("This computer"));
  // The rail keeps its heading, with New space.
  assert.deepEqual(draw().head, ["New space"]);
});
