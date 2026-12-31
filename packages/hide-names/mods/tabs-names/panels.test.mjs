import { test } from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { panelTools, toolbarLabels, countPorcelain, statusArgs, filterArgs, filtersOk, fitPanels, setCount, waitingOf, countWords, badgeText, moreBadge, pinnedList, withPin, withoutPin, EDITOR_WIDTH, PINNABLE } from "./panels.js";
import { formatShortcut } from "./shortcut.js";
import { functionsFrom } from "../../../../docs/tests/mod-view.mjs";

const files = { id: "files", content: { mod: "file-explorer" } };
const changes = { id: "changes", content: { mod: "git-panel" } };
const search = { id: "search", content: { mod: "project-search" } };
const body = { children: [files, changes, search] };
const flat = tools => [...tools.main, ...tools.more];

test("panelTools splits definitions into main and more", () => {
  const issues = { id: "issues", content: { mod: "issues" } }, database = { id: "database", content: { mod: "database-explorer" } };
  const tools = panelTools({ children: [issues, search, database, changes, files] }, null);
  assert.deepEqual(tools.main.map(b => [b.id, b.group, b.label, b.width]), [["files", "main", "Files", 64], ["changes", "main", "Changes", 86]]);
  assert.deepEqual(tools.more.map(b => [b.id, b.group, b.open]), [
    ["search", "more", "project-search.open"], ["database", "more", undefined], ["issues", "more", undefined]]);
  assert.deepEqual(tools.enabled, new Set(["files", "changes", "search", "database", "issues"]));
});

test("hidden stack children are left out of both groups", () => {
  const tools = panelTools({ children: [{ ...files, hidden: true }, changes, { ...search, hidden: true }] }, null);
  assert.deepEqual(flat(tools).map(b => b.id), ["changes"]);
  assert.ok(!tools.enabled.has("files") && !tools.enabled.has("search"));
});

test("more is empty when none of its panels is installed", () => {
  assert.deepEqual(panelTools({ children: [files, changes] }, null).more, []);
  assert.deepEqual(panelTools({ children: [] }, null), { main: [], more: [], enabled: new Set() });
});

test("Changes has a count, Files has none, and Commissions' slot is skipped while its child is absent", () => {
  const tools = panelTools(body, null);
  assert.equal(typeof tools.main.find(b => b.id === "changes").count, "function");
  assert.equal(tools.main.find(b => b.id === "files").count, undefined);
  assert.ok(!flat(tools).some(b => b.id === "commissions"));
});

test("Commissions is the first main button when its stack child exists, counted from shared commissions.waiting", () => {
  const commissions = { id: "commissions", content: { mod: "commissions" } };
  const tools = panelTools({ children: [commissions, files, changes, search] }, null);
  assert.deepEqual(tools.main.map(b => b.id), ["commissions", "files", "changes"]);
  const button = tools.main[0];
  assert.equal(button.toggle, "panel-commissions");
  assert.equal(button.count(), null);
  setCount("commissions", waitingOf({ waiting: 3, doneToday: 12 }));
  assert.equal(button.count(), 3);
  for (const v of [undefined, null, {}, { waiting: -1 }, { waiting: 1.5 }, { waiting: "2" }]) assert.equal(waitingOf(v), null);
  assert.equal(waitingOf({ waiting: 0 }), 0);
  setCount("commissions", null);
  // Another mod in the slot is no Commissions button.
  assert.ok(!flat(panelTools({ children: [{ id: "commissions", content: { mod: "other" } }, files] }, null)).some(b => b.id === "commissions"));
  // A hidden child too.
  assert.ok(!flat(panelTools({ children: [{ ...commissions, hidden: true }, files] }, null)).some(b => b.id === "commissions"));
});

test("the layout puts Commissions first in panel-body, with its headless watcher", () => {
  const layout = JSON.parse(readFileSync(new URL("../../../../layouts/tradaonl.json", import.meta.url), "utf8"));
  const find = (n, id) => n?.id === id ? n : (n?.children ?? []).map(c => find(c, id)).find(Boolean) ?? null;
  const body = find(layout, "panel-body");
  assert.equal(body.children[0].id, "commissions");
  assert.equal(body.children[0].content.mod, "commissions");
  assert.ok(!body.children[0].hidden);
  const watch = find(layout, "commissions-watch");
  assert.deepEqual(watch.content, { mod: "commissions", props: { headless: true } });
  assert.equal(watch.size.px, 0);
  assert.equal(watch.hidden, true, "optional: the status row shows it once commissions is installed");
  assert.deepEqual(panelTools(body, null).main[0].id, "commissions");
});

test("labels default to on when the shared key is unset", () => {
  assert.equal(toolbarLabels(undefined), true);
  assert.equal(toolbarLabels(null), true);
  assert.equal(toolbarLabels(true), true);
  assert.equal(toolbarLabels(false), false);
});

test("the count of changes is the number of lines git status --porcelain prints", () => {
  assert.equal(countPorcelain(" M a.js\n?? b.js\nA  c.js\n"), 3);
  assert.equal(countPorcelain(""), 0);
  assert.equal(countPorcelain(null), null);
});

test("Herdr's Changes keeps its own label and does not qualify for the Git shortcut", () => {
  const { main } = panelTools({ children: [files, { id: "changes", content: { mod: "changes" } }] });
  assert.equal(main[1].label, "Changes");
  assert.equal(main[1].width, 86);
  assert.notEqual(main[1].mod, "git-panel");
});

test("Issues stands after Changes (the Git panel), only while its block shows its mod and is not hidden", () => {
  const issues = { id: "issues", content: { mod: "issues" } }, database = { id: "database", content: { mod: "database-explorer" } };
  const tools = panelTools({ children: [files, changes, database, search, issues] }, null);
  assert.deepEqual(flat(tools).map(b => b.label), ["Files", "Changes", "Search", "Databases", "GitHub"]);
  assert.ok(tools.enabled.has("issues"), "a space's choice of it is restored");
  for (const child of [{ ...issues, hidden: true }, { id: "issues", content: { mod: "other" } }]) {
    const off = panelTools({ children: [files, child] }, ["files", "issues"]);
    assert.deepEqual(flat(off).map(b => b.id), ["files"]);
    assert.ok(!off.enabled.has("issues"));
  }
});

test("workspace switches apply to Files and Changes and preserve custom choices", () => {
  const { main, more, enabled } = panelTools(body, ["custom"]);
  assert.deepEqual(main, []);
  assert.deepEqual(more.map(b => b.id), ["search"]);
  assert.deepEqual(enabled, new Set(["custom", "search"]));
});

test("stale preferences cannot draw or restore an unavailable panel", () => {
  for (const children of [[], [{ ...search, hidden: true }], [{ id: "search", content: { mod: "other" } }]]) {
    const tools = panelTools({ children }, ["files", "changes", "search"]);
    assert.deepEqual(flat(tools), []);
    assert.equal(tools.enabled.size, 0);
  }
});

test("a tooltip has the key that is bound to what its button does, and Herdr's own Changes has none", () => {
  const { tipOf } = functionsFrom(new URL("./main.js", import.meta.url), { View: class {}, formatShortcut, window: () => ({ platform: "macos" }) }, ["tipOf"]);
  const bindings = [["terminal", "alt-1", "tabs-names.toggle-git"], ["global", "ctrl-cmd-g", "tabs-names.toggle-git"], ["global", "ctrl-cmd-d", "tabs-names.toggle-database"]]
    .map(([section, keys, action]) => ({ section, keys, action }));
  const tips = (children, bindings) => flat(panelTools({ children })).map(b => tipOf(b.label, b.toggle, bindings));
  const database = { id: "database", content: { mod: "database-explorer" } };
  assert.deepEqual(tips([files, changes, search, database], bindings), ["Files", "Changes (⌃⌘G)", "Search", "Databases (⌃⌘D)"]);
  assert.deepEqual(tips([changes, database], []), ["Changes", "Databases"]);
  assert.deepEqual(tips([{ id: "changes", content: { mod: "changes" } }], bindings), ["Changes"]);
});

test("Hub stands after Extensions, only while its block shows its mod", () => {
  const extensions = { id: "extensions", content: { mod: "extensions" } }, hub = { id: "hub", type: "block", content: { mod: "hub" } };
  const tools = panelTools({ children: [hub, files, changes, search, extensions] }, null);
  assert.deepEqual(flat(tools).map(b => [b.label, b.width]), [["Files", 64], ["Changes", 86], ["Search", 78], ["Extensions", 102], ["Hub", 60]]);
  assert.equal(tools.more.at(-1).icon, "mods/hub/hub.svg");
  assert.ok(tools.enabled.has("hub"), "a space's choice of it is restored");
  for (const child of [{ ...hub, hidden: true }, { id: "hub", content: { mod: "other" } }]) {
    const off = panelTools({ children: [files, child] }, ["files", "hub"]);
    assert.deepEqual(flat(off).map(b => b.id), ["files"]);
    assert.ok(!off.enabled.has("hub"));
  }
});

test("the status read uses the safe git flags before status", () => {
  const args = statusArgs();
  assert.ok(args.includes("core.fsmonitor=false") && args.includes("safe.bareRepository=explicit") && args.includes("--no-optional-locks"));
  assert.deepEqual(args.slice(-3), ["status", "--porcelain", "--ignore-submodules=all"]);
  assert.ok(filterArgs().includes("--no-optional-locks") && filterArgs().includes("--list") && filterArgs().includes("-z") && !filterArgs().includes("--get-regexp"));
});

test("a repository's own git filter hides the Changes count; global ones and no filter do not", async () => {
  const cases = [
    [{ code: 0, stdout: "local\0filter.x.clean\0" }, null],
    [{ code: 0, stdout: "global\0filter.lfs.clean\0worktree\0filter.y.process\0" }, null],
    [{ code: 0, stdout: "global\0filter.lfs.clean\0" }, 2],
    [{ code: 0, stdout: "local\0core.editor\0" }, 2],
    [{ code: 0, stdout: "" }, 2],
    [{ code: 1, stdout: "" }, null],
    [{ code: 128, stdout: "" }, null],
  ];
  for (const [config, expected] of cases) {
    assert.equal(filtersOk(config), expected !== null);
    const calls = [];
    const counts = { changes: 9 };
    const host = {
      View: class {}, countPorcelain, statusArgs, filterArgs, filtersOk, PINNABLE: new Set(), pinnedList: () => [], withPin: l => l, withoutPin: l => l, getCount: id => counts[id], setCount: (id, n) => { counts[id] = n; },
      spaces: () => [{ active: true, machine: null }], focused: () => ({ cwd: "/a" }),
      exec: async (cmd, args) => { calls.push(args); return args.includes("config") ? config : { code: 0, stdout: " M x\n?? y\n" }; },
    };
    const { Tabs } = functionsFrom(new URL("./main.js", import.meta.url), host, ["Tabs"]);
    await new Tabs().readChanges();
    assert.equal(counts.changes, expected);
    assert.equal(calls.some(args => args.includes("status")), expected !== null);
  }
});

test("filtersOk reads the NUL records byte for byte, and fails closed", () => {
  const raw = bytes => ({ code: 0, stdout: Buffer.from(bytes, "latin1").toString("latin1") });
  // A name with an invalid UTF-8 byte (which a git regex dot would not match) is still a filter.
  assert.equal(filtersOk(raw("local\0filter.a\xffb.clean\0")), false);
  assert.equal(filtersOk(raw("worktree\0filter.a\xffb.process\0")), false);
  assert.equal(filtersOk(raw("local\0filter.a.b.c.clean\0")), false);
  assert.equal(filtersOk(raw("global\0filter.lfs.clean\0")), true);
  assert.equal(filtersOk(raw("local\0core.editor\0")), true);
  assert.equal(filtersOk(raw("local\0filter.x.smudge\0local\0filter.clean.required\0")), true);
  assert.equal(filtersOk(raw("")), true);
  assert.equal(filtersOk({ code: 1, stdout: "" }), false);
  assert.equal(filtersOk({ code: 128, stdout: "local\0core.editor\0" }), false);
  assert.equal(filtersOk(null), false);
  // A half record cannot be told apart from a different layout: unsafe.
  assert.equal(filtersOk(raw("local\0filter.x.clean")), false);
  assert.equal(filtersOk(raw("local\0core.editor\0global")), false);
});

test("a git answer for a folder that is no longer the current one is dropped", async () => {
  let focus = "/a", release, counts = { changes: 7 };
  const { statusArgs: args } = { statusArgs };
  const host = {
    View: class {}, countPorcelain, statusArgs: args, filterArgs, filtersOk, PINNABLE: new Set(), pinnedList: () => [], withPin: l => l, withoutPin: l => l, getCount: id => counts[id], setCount: (id, n) => { counts[id] = n; },
    spaces: () => [{ active: true, machine: null }], focused: () => ({ cwd: focus }),
    exec: (cmd, a) => a.includes("config") ? Promise.resolve({ code: 0, stdout: "" }) : new Promise(resolve => { release = () => resolve({ code: 0, stdout: " M x\n" }); }),
  };
  const { Tabs } = functionsFrom(new URL("./main.js", import.meta.url), host, ["Tabs"].map(() => "Tabs"));
  const view = new Tabs();
  const pending = view.readChanges();
  await new Promise(resolve => setImmediate(resolve)); // the filter check answers first
  focus = "/b";
  release();
  assert.equal(await pending, false);
  assert.equal(counts.changes, 7, "the stale result did not overwrite the count");
});

test("a unitless line_height is a multiple of the font size, so the count badge gives px as a string", () => {
  // `.line_height(15)` on 10 px text is 150 px tall: the badge became a bar across the whole tab row.
  const source = readFileSync(new URL("./main.js", import.meta.url), "utf8");
  for (const [, value] of source.matchAll(/\.line_height\(\s*([0-9.]+)\s*\)/g)) assert.ok(Number(value) <= 3, `line_height(${value}) is ${value} times the text size`);
  assert.match(source, /cnt = [\s\S]{0,300}line_height\(small \? "13px" : "15px"\)/);
});

const fitInput = (room, extra = {}) => {
  const tools = panelTools({ children: [files, changes, search] }, null);
  return { room, main: tools.main, more: tools.more, editor: true, labels: true, count: () => 0, ...extra };
};

test("at a wide width Files and Changes show as pills with labels; Editor heads the more group of ⋯", () => {
  const fit = fitPanels(fitInput(600));
  assert.equal(fit.mode, "labels");
  assert.deepEqual(fit.pills.map(b => b.id), ["files", "changes"]);
  assert.deepEqual(fit.popup, []);
  assert.equal(fit.editor, false, "the mockup's bar has no Editor");
  assert.deepEqual(fit.tail.map(b => [b.id, b.group]), [["editor", "more"]]);
  assert.equal(fit.more, true);
  assert.deepEqual(fitPanels(fitInput(600, { editor: false })).tail, []);
});

test("a little narrower they keep to icons", () => {
  const fit = fitPanels(fitInput(150));
  assert.equal(fit.mode, "icons");
  assert.deepEqual(fit.pills.map(b => b.id), ["files", "changes"]);
  assert.deepEqual(fit.popup, []);
});

test("at a narrow width the more button stays and the main panels move to the popup", () => {
  const fit = fitPanels(fitInput(40));
  assert.equal(fit.more, true, "the ⋯ button is always drawn");
  assert.deepEqual(fit.pills, []);
  assert.equal(fit.editor, false, "Editor leaves the bar too");
  assert.deepEqual(fit.popup.map(b => b.id), ["editor", "files", "changes"], "the main panels come first, above the more group");
  assert.equal(fit.mode, "popup");
});

test("with no more panels the ⋯ button is still drawn, and Editor is left out when the editor is not installed", () => {
  const tools = panelTools({ children: [files, changes] }, null);
  const fit = fitPanels({ room: 0, main: tools.main, more: tools.more, editor: false, labels: true, count: () => 0 });
  assert.equal(fit.more, true);
  assert.deepEqual(fit.popup.map(b => b.id), ["files", "changes"]);
});

test("a count badge makes the labelled pills wider, so they fall back to icons sooner", () => {
  const need = fitPanels(fitInput(0)).need;
  assert.equal(fitPanels(fitInput(need.labels)).mode, "labels");
  assert.equal(fitPanels(fitInput(need.labels - 1, { count: b => b.id === "changes" ? 3 : 0 })).mode, "icons");
  assert.equal(fitPanels(fitInput(need.labels, { labels: false })).mode, "icons");
});

// M1 (Task 15): the counts stay when the row is narrow (drawn in counts.test.mjs).
test("a count says itself in words for its tooltip and accessibility label", () => {
  assert.equal(countWords("commissions", 1), "1 card waiting");
  assert.equal(countWords("commissions", 4), "4 cards waiting");
  assert.equal(countWords("changes", 1), "1 changed file");
  assert.equal(countWords("changes", 12), "12 changed files");
  assert.equal(countWords("changes", 0), "");
  assert.equal(badgeText(7), "7");
  assert.equal(badgeText(120), "99+");
});

test("the ⋯ button carries the waiting count of a folded Commissions, else a dot for another count", () => {
  const items = [{ id: "editor" }, { id: "commissions" }, { id: "files" }, { id: "changes" }, { id: "search", group: "more" }];
  const of = map => item => map[item.id] ?? 0;
  assert.deepEqual(moreBadge(items, of({ commissions: 3, changes: 5 })), { tone: "blocked", n: 3, words: "3 cards waiting, 5 changed files" });
  assert.deepEqual(moreBadge(items, of({ changes: 2 })), { tone: "accent", n: null, words: "2 changed files" });
  assert.equal(moreBadge(items, of({})), null);
  assert.equal(moreBadge([], of({ commissions: 3 })), null, "nothing folded: the pill keeps its own badge");
});

test("the icon's badge gives its line height in px too", () => {
  const source = readFileSync(new URL("./main.js", import.meta.url), "utf8");
  assert.match(source, /line_height\(small \? "13px" : "15px"\)/);
});

test("CI stands after Issues, with its own icon and Ctrl+Cmd+A, only while its block shows CI Dash", () => {
  const { tipOf } = functionsFrom(new URL("./main.js", import.meta.url), { View: class {}, formatShortcut, window: () => ({ platform: "macos" }) }, ["tipOf"]);
  const issues = { id: "issues", content: { mod: "issues" } }, ci = { id: "ci", type: "block", content: { mod: "ci-dash" } };
  const tools = panelTools({ children: [ci, files, changes, issues] }, null);
  assert.deepEqual(tools.more.map(b => [b.id, b.label, b.icon, b.toggle]), [["issues", "GitHub", "mods/issues/issues.svg", undefined], ["ci", "CI", "mods/ci-dash/ci.svg", "toggle-ci"]]);
  assert.ok(tools.enabled.has("ci"), "a space's choice of it is restored");
  const bindings = [{ section: "global", keys: "ctrl-cmd-a", action: "tabs-names.toggle-ci" }];
  assert.equal(tipOf("CI", "toggle-ci", bindings), "CI (⌃⌘A)");
  for (const child of [{ ...ci, hidden: true }, { id: "ci", content: { mod: "other" } }]) {
    const off = panelTools({ children: [files, child] }, ["files", "ci"]);
    assert.deepEqual(flat(off).map(b => b.id), ["files"]);
  }
  const keys = JSON.parse(readFileSync(new URL("../../../../keys.json", import.meta.url), "utf8"));
  const windows = JSON.parse(readFileSync(new URL("../../../../keys.windows.json", import.meta.url), "utf8"));
  assert.equal(keys["layout:tradaonl"]["ctrl-cmd-a"], "tabs-names.toggle-ci");
  assert.equal(windows["layout:tradaonl"]["alt-shift-a"], "tabs-names.toggle-ci");
});

test("a picked panel of the more group is pinned: it leaves ⋯ for the bar, after Files and Changes, in the order picked", () => {
  const issues = { id: "issues", content: { mod: "issues" } }, ci = { id: "ci", content: { mod: "ci-dash" } };
  const tools = panelTools({ children: [files, changes, search, issues, ci] }, null, ["ci", "search"]);
  assert.deepEqual(tools.main.map(b => b.id), ["files", "changes", "ci", "search"]);
  assert.deepEqual(tools.main.map(b => Boolean(b.pinned)), [false, false, true, true]);
  assert.deepEqual(tools.more.map(b => b.id), ["issues"]);
  // A pin whose panel is not there (switched off, not installed) shows nothing and keeps its place.
  assert.deepEqual(panelTools({ children: [files, changes] }, null, ["ci"]).main.map(b => b.id), ["files", "changes"]);
});

test("pins are read safely and only for panels that can be pinned", () => {
  assert.deepEqual(pinnedList(null), []);
  assert.deepEqual(pinnedList("not json"), []);
  assert.deepEqual(pinnedList('{"a":1}'), []);
  assert.deepEqual(pinnedList('["ci","files","nope","ci","editor"]'), ["ci", "editor"], "Files, unknown ids and repeats are dropped");
  assert.deepEqual(withPin(["ci"], "hub"), ["ci", "hub"]);
  assert.deepEqual(withPin(["ci"], "ci"), ["ci"]);
  assert.deepEqual(withPin(["ci"], "files"), ["ci"], "a main panel is never a pin");
  assert.deepEqual(withoutPin(["ci", "hub"], "ci"), ["hub"]);
});

test("a pinned Editor is a pill on the bar at its place among the pins, and leaves the popup", () => {
  const tools = panelTools({ children: [files, changes, search] }, null, ["editor", "search"]);
  const fit = fitPanels({ room: 800, main: tools.main, more: tools.more, editor: true, labels: true, pinned: ["editor", "search"] });
  assert.equal(fit.mode, "labels");
  assert.deepEqual(fit.pills.map(b => b.id), ["files", "changes", "editor", "search"]);
  assert.equal(fit.pills[2].width, EDITOR_WIDTH);
  assert.deepEqual(fit.tail, []);
  // Narrow: every pill, the pinned ones too, folds into the popup, Editor in its pinned place.
  const narrow = fitPanels({ room: 40, main: tools.main, more: tools.more, editor: true, labels: true, pinned: ["editor", "search"] });
  assert.deepEqual(narrow.popup.map(b => b.id), ["files", "changes", "editor", "search"]);
  // Without a tab selected there is no Editor to pin.
  assert.deepEqual(fitPanels({ room: 800, main: tools.main, more: tools.more, editor: false, labels: true, pinned: ["editor"] }).pills.map(b => b.id), ["files", "changes", "search"]);
});

test("a pick in ⋯ pins and opens it, an unpin puts it back, and both are stored", () => {
  const stored = new Map(), toggled = [], edited = [];
  const host = {
    View: class {}, PINNABLE, pinnedList, withPin, withoutPin, checking: () => false, focused: () => ({ tab: "t1" }),
    localStorage: { getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) },
  };
  const { Tabs } = functionsFrom(new URL("./main.js", import.meta.url), host, ["Tabs"]);
  const view = new Tabs();
  view.pinned = [];
  view.hasEditor = true;
  view.togglePanel = id => toggled.push(id);
  view.editorAction = (tab, command) => edited.push([tab, command]);
  const cx = { notify() {} };
  view.pick("ci", cx);
  view.pick("editor", cx);
  view.pick("ci", cx);
  assert.deepEqual(view.pinned, ["ci", "editor"], "pinned once, in the order picked");
  assert.equal(stored.get("pinned"), '["ci","editor"]');
  assert.deepEqual(toggled, ["ci", "ci"], "each pick also opens (or closes) it, as a click");
  assert.deepEqual(edited, [["t1", "toggle-editor"]]);
  view.pick("files", cx);
  assert.deepEqual(view.pinned, ["ci", "editor"], "a main panel is never pinned");
  view.setPinned(withoutPin(view.pinned, "ci"), cx);
  assert.equal(stored.get("pinned"), '["editor"]');
});

test("the popup's items pick (pin) what can be pinned, and a pinned pill offers Unpin on right-click", () => {
  const source = readFileSync(new URL("./main.js", import.meta.url), "utf8");
  assert.match(source, /command: PINNABLE\.has\(b\.id\) && !b\.pinned \? `pick-\$\{b\.id\}` : b\.command/);
  assert.match(source, /button\.pinned[\s\S]{0,200}on_mouse_down\("right"[\s\S]{0,400}command: `unpin-\$\{id\}`/);
});
