import test from "node:test";
import assert from "node:assert/strict";
import { functionsFrom } from "../../../../docs/tests/mod-view.mjs";

const source = new URL("./agent-row.js", import.meta.url);

test("labels name a tab someone named, and tell apart rows of one space that would read the same", () => {
  const { labelsOf, nameUnder } = functionsFrom(source, {}, ["labelsOf", "nameUnder", "title", "clean", "leadPanes"]);
  const sp = [{ id: "s", tabs: [{ id: "x", name: "fix login", named: true }, { id: "y", name: "2", named: false }, { id: "z", name: "3", named: false }] }];
  const list = [
    { address: "t1", tab: "x", space_name: "api", program: { name: "Claude" } },
    { address: "t2", tab: "y", space_name: "api", program: { name: "Codex" } },
    { address: "t3", tab: "z", space_name: "api", program: { name: "OMP" } },
  ];
  const labelOf = labelsOf(list, [], sp);
  assert.deepEqual({ ...labelOf(list[0]) }, { label: "fix login", more: "fix login" });
  // Two automatic numbers in one space: each keeps its own, and under its space reads as its program.
  assert.deepEqual({ ...labelOf(list[1]) }, { label: "2", more: "2" });
  assert.equal(nameUnder({ label: "2", more: null }, list[1]), "Codex");
  assert.equal(nameUnder(labelOf(list[0]), list[0]), "fix login");
});

test("helper folds: the person's choice, else the layout's Helpers option, and a blocked helper always shows", () => {
  let option = "show";
  const { helpersOf } = functionsFrom(source, { layoutOptions: () => ({ helpers: option }) }, ["helpersOf", "kidStatus"]);
  const a = { address: "t1" };
  const subs = [{ t: { address: "t2", status: "working" } }];
  const listed = new Map();
  assert.deepEqual({ ...helpersOf(a, subs, listed, {}) }, { forced: false, folded: false });
  option = "folded";
  assert.deepEqual({ ...helpersOf(a, subs, listed, {}) }, { forced: false, folded: true });
  assert.deepEqual({ ...helpersOf(a, subs, listed, { t1: false }) }, { forced: false, folded: false });
  assert.deepEqual({ ...helpersOf(a, [], listed, { t1: true }) }, { forced: false, folded: false });
  const blocked = [{ t: { address: "t2", status: "error" } }];
  assert.deepEqual({ ...helpersOf(a, blocked, listed, { t1: true }) }, { forced: true, folded: false });
});

test("the pin and Close are 20 px boxes in the room of 17, and one click does one thing", () => {
  const boxes = [], ran = [];
  const element = () => new Proxy({}, { get: (_, key) => function (a, b) {
    if (key === "when" && a) b(this);
    return this;
  } });
  const control = (_t, id, action, o) => {
    const box = { id, action, tip: o.tip };
    boxes.push(box);
    return new Proxy({}, { get: (_, key) => function (a) { box[key] = a; return this; } });
  };
  const { agentRow } = functionsFrom(source, {
    div: element, h_flex: element, svg: element, image: element, C: { control },
    pins: { toggle: (a) => ran.push(["pin", a.address]) }, run: (...args) => ran.push(args),
  }, ["agentRow"]);
  let hovered = "t1";
  const a = { address: "t1", status: "idle", pane: "p1", program: { name: "Claude" } };
  const draw = (more) => { boxes.length = 0; agentRow({}, { ...a, ...more }, { name: "Claude", hovered: true, setHovered: (h) => { hovered = h; } }); };
  draw({});
  assert.deepEqual(boxes.map((b) => [b.id, b.tip]), [["pin-t1", "Pin to the top"], ["close-t1", "Close"]]);
  for (const b of boxes) {
    assert.equal(b.size, 20);
    assert.equal(b.size + 2 * b.mx, 17);
    hovered = "t1";
    b.action();
    assert.equal(hovered, null);
  }
  assert.equal(JSON.stringify(ran), JSON.stringify([["pin", "t1"], ["pane.close", { pane: "p1" }]]));
  draw({ pinned: true });
  assert.deepEqual(boxes.map((b) => b.tip), ["Unpin"]);
});

test("a row with nothing to say in its tooltip has none, not an empty one", () => {
  const element = () => {
    const props = {};
    const el = new Proxy({}, { get: (_, key) => (key === "props" ? props : (a, b) => {
      if (key === "when" && a) b(el);
      props[key] = a;
      return el;
    }) });
    return el;
  };
  const { agentRow } = functionsFrom(source, { div: element, h_flex: element, svg: element, image: element }, ["agentRow"]);
  const a = { address: "t1", status: "working", program: { name: "Claude" } };
  const props = (tip) => agentRow({}, a, { name: "Claude", tip }).props;
  assert.equal("tooltip" in props(""), false);
  assert.equal(props("fix login · studio").tooltip, "fix login · studio");
});

// A tree of what was drawn: each element keeps its calls (last value per method) and its children.
function drawn() {
  const make = (kind) => (arg) => {
    const node = { kind, arg, props: {}, kids: [] };
    const el = new Proxy({}, { get: (_, key) => {
      if (key === "node") return node;
      return (a, b) => {
        if (key === "when") { if (a) b(el); return el; }
        if (key === "child") { if (a != null) node.kids.push(a?.node ?? a); return el; }
        if (key === "children") { for (const c of a) node.kids.push(c?.node ?? c); return el; }
        node.props[key] = a;
        return el;
      };
    } });
    return el;
  };
  return { div: make("div"), h_flex: make("h_flex"), v_flex: make("v_flex"), svg: make("svg"), image: make("image") };
}
const walk = (n, out = []) => { out.push(n); for (const k of n?.kids ?? []) if (k && typeof k === "object") walk(k, out); return out; };
const texts = (n) => walk(n).flatMap((x) => (typeof x === "string" ? [x] : (x.kids ?? []).filter((k) => typeof k === "string")));
const theme = { foreground: "#fg", muted: "#mu", dim: "#di", blocked: "#bl", done: "#do", working: "#wo", idle: "#id", ansi2: "#a2", ansi5: "#a5", border: "#bo", chrome: "#ch", background: "#bg", accent: "#ac", hover: "#ho", selected: "#se", input: "#in" };
const rowFns = (more = {}) => functionsFrom(source, { ...drawn(), C: { control: () => drawn().div() }, ...more }, ["agentRow", "portrait", "handoffOf", "manaTone", "subRow"]);
const claude = { name: "Claude Code", key: "claude", icon: "icons/claude.svg", tint: true, agent: true };
const NOW = 1_000_000_000;

test("two-line row when details given", () => {
  const { agentRow } = rowFns();
  const a = { address: "t1", status: "working", program: claude };
  const row = agentRow(theme, a, { name: "fix login", when: NOW - 4 * 60000, now: NOW, details: { model: "Opus 5.5", effort: "high", context: 62 } }).node;
  assert.equal(row.props.h, 40);
  const all = texts(row);
  assert.ok(all.includes("fix login"));
  assert.ok(all.includes("Opus 5.5 · high"));
  assert.ok(all.includes("62%"));
  assert.ok(all.includes("· 4m"));
  // The mana bar: 44×4 on the track, filled to the context in its tone (50-79: working).
  const bar = walk(row).find((n) => n.props?.w === 44 && n.props?.h === 4);
  assert.ok(bar, "a 44×4 mana bar");
  assert.equal(bar.props.bg, theme.border);
  assert.equal(bar.kids[0].props.bg, theme.working);
  assert.ok(Math.abs(bar.kids[0].props.w - 44 * 0.62) < 0.01);
  // The name is 13 px and the second line 10.5 px.
  assert.ok(walk(row).some((n) => n.props?.text_size === 10.5));
  assert.ok(walk(row).some((n) => n.props?.text_size === 13 && texts(n).includes("fix login")));
  // Parts that are absent are left out: no model, no context, only the time.
  const bare = agentRow(theme, a, { name: "fix login", when: NOW - 4 * 60000, now: NOW, details: { model: null, effort: null, context: null } }).node;
  assert.equal(bare.props.h, 40);
  assert.ok(!walk(bare).some((n) => n.props?.w === 44));
  assert.ok(texts(bare).includes("4m"));
  assert.ok(!texts(bare).some((s) => /undefined|null|NaN|%/.test(s)));
});

test("one-line row when details null", () => {
  const { agentRow } = rowFns();
  const a = { address: "t1", status: "working", program: claude };
  assert.equal(agentRow(theme, a, { name: "fix login", when: NOW - 60000, now: NOW, details: null }).node.props.h, 30);
  assert.equal(agentRow(theme, a, { name: "fix login", when: NOW - 60000, now: NOW }).node.props.h, 30);
  // Details with nothing in them and no time: nothing for a second line.
  assert.equal(agentRow(theme, a, { name: "fix login", when: 0, now: NOW, details: { model: null, effort: null, context: null } }).node.props.h, 30);
});

test("the mana tone follows the context: <50 ok, 50-79 working, >=80 blocked", () => {
  const { manaTone } = rowFns();
  assert.deepEqual([0, 49, 50, 79, 80, 100].map(manaTone), ["ok", "ok", "working", "working", "blocked", "blocked"]);
});

test("idle row has no status mark", () => {
  const { portrait, agentRow } = rowFns();
  const p = portrait(theme, { address: "t1", status: "idle", program: claude }, 30).node;
  assert.equal(p.props.size, 30);
  assert.equal(p.props.opacity, 0.6);
  assert.equal(p.props.accessibility_label, "Idle");
  // Only the program icon inside: no dot, no spinner.
  assert.deepEqual(p.kids.map((k) => k.arg), ["icons/claude.svg"]);
  assert.notEqual(p.props.border_color, theme.blocked);
  assert.notEqual(p.props.border_color, theme.done);
  // The row has no mark at its end either.
  const row = agentRow(theme, { address: "t1", status: "idle", program: claude }, { name: "x", when: NOW - 60000, now: NOW, details: { model: "Opus", effort: null, context: 10 } }).node;
  assert.ok(!walk(row).some((n) => n.arg === "mods/workspace-chrome/spinner.svg"));
  assert.ok(!texts(row).includes("Needs you"));
});

test("blocked and done marks differ", () => {
  const { portrait } = rowFns();
  const shape = (n) => (typeof n === "string" ? n : { kind: n.kind, arg: n.arg, kids: n.kids.map(shape) });
  const blocked = portrait(theme, { address: "t1", status: "blocked", program: claude }, 30).node;
  const done = portrait(theme, { address: "t1", status: "done", program: claude }, 30).node;
  assert.equal(blocked.props.border_color, theme.blocked);
  assert.equal(done.props.border_color, theme.done);
  // Not by color alone: the drawings differ, and each says its state in words.
  assert.notDeepEqual(shape(blocked), shape(done));
  assert.equal(blocked.props.accessibility_label, "Needs you");
  assert.equal(done.props.accessibility_label, "Done");
  assert.equal(blocked.props.role, "image");
  // Working is the turning arc in the working color, never a timer.
  const working = portrait(theme, { address: "t1", status: "working", program: claude }, 30).node;
  const arc = walk(working).find((n) => n.arg === "mods/workspace-chrome/spinner.svg");
  assert.equal(arc.props.spin, 900);
  assert.equal(arc.props.text_color, theme.working);
  assert.equal(working.props.accessibility_label, "Working");
});

test("handoff badge names the child's program", () => {
  const { agentRow, handoffOf } = rowFns();
  const a = { address: "t1", status: "working", program: claude };
  const codex = { name: "Codex", key: "codex", agent: true };
  const kid = (program, more = {}) => ({ address: "t9", parent: "t1", state: "live", program, ...more });
  assert.equal(handoffOf([kid(codex)], a), "Codex");
  assert.equal(handoffOf([kid(claude)], a), null); // the same agent: a helper, not a handoff
  assert.equal(handoffOf([kid({ name: "Neovim", key: "nvim", agent: false })], a), null);
  assert.equal(handoffOf([kid(codex, { state: "exited" })], a), null);
  assert.equal(handoffOf([kid(codex, { parent: "t2" })], a), null);
  assert.equal(handoffOf([], a), null);
  const row = agentRow(theme, a, { name: "x", now: NOW, mod: "spaces-sidebar", all: [kid(codex)], details: { model: "Opus", effort: null, context: 18 } }).node;
  const badge = walk(row).find((n) => n.props?.bg === theme.ansi5 + "22");
  assert.ok(badge, "a violet badge");
  assert.equal(badge.props.text_color, theme.ansi5);
  assert.equal(badge.props.text_size, 10);
  assert.ok(texts(badge).includes("Codex"));
  const glyph = walk(badge).find((n) => n.kind === "svg");
  assert.equal(glyph.arg, "mods/spaces-sidebar/forward.svg");
  assert.equal(glyph.props.size, 10);
  // No emoji anywhere in it.
  assert.ok(!texts(badge).some((s) => /\p{Extended_Pictographic}/u.test(s)));
  // Without a different agent under it, no badge.
  const plain = agentRow(theme, a, { name: "x", now: NOW, mod: "spaces-sidebar", all: [kid(claude)], details: { model: "Opus" } }).node;
  assert.ok(!walk(plain).some((n) => n.props?.bg === theme.ansi5 + "22"));
});

test("a helper row is 22 px with its tree line in the accent", () => {
  const { subRow } = rowFns();
  const row = subRow(theme, { t: { address: "t9", status: "working", program: claude }, lines: ["└"] }, { listed: new Map() }).node;
  assert.equal(row.props.h, 22);
  assert.ok(walk(row).some((n) => n.props?.border_color === theme.accent + "33"));
});

test("task rows line up with a one-line row's icon and a two-line row's portrait", async () => {
  const data = await import("./task-data.js");
  const { TaskView } = functionsFrom(new URL("./tasks.js", import.meta.url), { ...drawn(), ...data }, ["TaskView"]);
  const { TWO_LINE, twoLined } = functionsFrom(source, {}, ["TWO_LINE", "twoLined"]);
  assert.equal(twoLined({ model: "Opus" }, 0), true);
  assert.equal(twoLined({ model: null, effort: null, context: null }, 0), false);
  assert.equal(twoLined({ model: null, effort: null, context: null }, 5), true);
  assert.equal(twoLined(null, 5), false);
  const view = new TaskView();
  const tasks = [{ text: "Build", status: "active" }];
  const now = (more) => view.rows(theme, { address: "t1", status: "working" }, tasks, { indent: 8, ...more })[0].node;
  // Folded, the current task: where the name starts (icon 15 + gap 7; portrait 30 + gap 9).
  assert.equal(now({}).props.pl, 8 + 15 + 7);
  assert.equal(now(TWO_LINE).props.pl, 8 + 30 + 9);
  // Open, the list's line under the middle of the icon or the portrait.
  view.open.t1 = true;
  assert.equal(now({}).props.ml, 8 + 7);
  assert.equal(now(TWO_LINE).props.ml, 8 + 15);
});
