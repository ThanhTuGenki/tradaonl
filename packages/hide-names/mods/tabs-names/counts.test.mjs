// M1 (Task 15): the Commissions waiting count and the Git changes count stay on a narrow tab row:
// a small badge on the icon, beside each label in the ⋯ popup, and a badge or dot on ⋯ itself.
import { test } from "node:test";
import assert from "node:assert/strict";
import { view } from "../../../../docs/tests/mod-view.mjs";
import { countWords, badgeText, moreBadge, EDITOR_ITEM } from "./panels.js";

const commissions = { id: "commissions", group: "main", label: "Commissions", icon: "mods/commissions/sparkle.svg", toggle: "panel-commissions", count: () => 3 };
const files = { id: "files", group: "main", label: "Files", icon: "mods/files/file.svg" };
const git = { id: "changes", group: "main", label: "Git", icon: "mods/changes/changes.svg", toggle: "toggle-git", count: () => 5 };
const search = { id: "search", group: "more", label: "Search", icon: "mods/workspace-chrome/search.svg" };

// The tab row drawn with `main` fitted in `mode`; per element id, its tooltip, accessibility label,
// text children and click.
function mount(mode, main = [commissions, files, git]) {
  const el = {}, overlays = [];
  const element = () => {
    let id;
    const self = new Proxy({}, { get: (_, name) => (...args) => {
      if (name === "id") { id = args[0]; el[id] ??= { texts: [] }; }
      else if (id && name === "tooltip") el[id].tooltip = args[0];
      else if (id && name === "accessibility_label") el[id].label = args[0];
      else if (id && name === "child" && typeof args[0] === "string") el[id].texts.push(args[0]);
      else if (id && name === "on_click") el[id].click = args[0];
      else if (name === "when" && args[0]) args[1](self);
      return self;
    } });
    return self;
  };
  const cx = { notify() {}, spawn() {}, focus_handle: () => ({ focus() {}, is_focused: () => false }), timer: { after: () => ({ cancel() {} }) } };
  const fitPanels = () => ({ mode, need: { labels: 0, icons: 0, popup: 0 }, more: true, editor: mode !== "popup",
    pills: mode === "popup" ? [] : main, popup: mode === "popup" ? [EDITOR_ITEM, ...main] : [] });
  const tabs = [{ id: "t1", name: "1", active: true }];
  const mod = view(new URL("./main.js", import.meta.url), {
    svg: element, div: element, image: element, h_flex: element, v_flex: element, Button: { new: id => element().id(id) },
    PathBuilder: { fill: element }, Background: { linear_gradient() {} }, window: Object.assign(() => ({}), { paint_path: element }),
    ScrollHandle: { new: () => ({ scroll_to_item() {} }) },
    SIDEBAR: { id: "sidebar" }, DEFAULT_SIDEBAR_WIDTH: 252, expanded: () => true, findNode: () => null, sidebarMode: () => "rail", rememberWidth() {},
    panelTools: () => ({ main, more: [search], enabled: new Set() }), toolbarLabels: value => value !== false, fitPanels, TOOL_ICON_WIDTH: 28,
    countWords, badgeText, moreBadge, PINNABLE: new Set(), pinnedList: () => [], withPin: l => l, withoutPin: l => l,
    statusArgs: () => [], filterArgs: () => [], filtersOk: () => true, setCount() {}, getCount: () => null, waitingOf: () => null,
    exec: async () => ({ code: 1, stdout: "" }), agents: () => [], goodie: () => null, toggleSidebar() {},
    spaces: () => [{ id: "s1", active: true, tabs }],
    props: () => ({}), panes: () => [], theme: () => ({ background: "#111111", foreground: "#ffffff", accent: "#cdb27a", blocked: "#d88a8a" }),
    settings: () => ({ zoom: 1 }), shared: () => null, layout: () => null, keys: () => [], checking: () => true, focused: () => null, closeOverlay() {},
    openOverlay: overlay => overlays.push(overlay), run() {}, localStorage: { getItem: () => null, setItem() {} },
  });
  mod.init({}, cx);
  mod.render(cx);
  return { el, overlays };
}

test("with labels the counts sit beside the labels, and the pill's tooltip says them in words", () => {
  const { el } = mount("labels");
  assert.deepEqual(el["count-panel-commissions"].texts, ["3"]);
  assert.deepEqual(el["count-panel-changes"].texts, ["5"]);
  assert.equal(el["panel-commissions"].label, "Commissions, 3 cards waiting");
  assert.equal(el["panel-commissions"].tooltip, "Commissions: 3 cards waiting");
  assert.equal(el["panel-files"].tooltip, undefined, "a pill with a label and no count keeps no tooltip");
});

test("in icon mode each count stays as a small badge on its icon, said in words", () => {
  const { el } = mount("icons");
  assert.deepEqual(el["count-panel-commissions"].texts, ["3"]);
  assert.deepEqual(el["count-panel-changes"].texts, ["5"]);
  assert.equal(el["panel-commissions"].label, "Commissions, 3 cards waiting");
  assert.equal(el["panel-commissions"].tooltip, "Commissions: 3 cards waiting");
  assert.equal(el["panel-changes"].tooltip, "Git: 5 changed files");
  assert.equal(el["panel-files"].tooltip, "Files");
  assert.equal(el["count-panel-more"], undefined, "nothing folded: ⋯ has no badge");
});

test("folded into ⋯, the waiting count goes on the ⋯ button and beside each label in its popup", () => {
  const { el, overlays } = mount("popup");
  assert.equal(el["panel-commissions"], undefined, "the pills left the bar");
  assert.deepEqual(el["count-panel-more"].texts, ["3"]);
  assert.equal(el["panel-more"].tooltip, "More panels: 3 cards waiting, 5 changed files");
  assert.equal(el["panel-more"].label, "More panels: 3 cards waiting, 5 changed files");
  el["panel-more"].click();
  const items = overlays[0].props.items;
  assert.equal(JSON.stringify(items.map(i => [i.id, i.count, i.words])), JSON.stringify([
    ["editor", 0, ""], ["commissions", 3, "3 cards waiting"], ["files", 0, ""], ["changes", 5, "5 changed files"], ["search", 0, ""]]));
});

test("folded with only the changes counted, ⋯ shows a dot, not a number", () => {
  const { el } = mount("popup", [{ ...commissions, count: () => 0 }, files, git]);
  assert.deepEqual(el["count-panel-more"].texts, []);
  assert.equal(el["panel-more"].tooltip, "More panels: 5 changed files");
});

test("with nothing counted ⋯ stays plain", () => {
  const { el } = mount("popup", [files]);
  assert.equal(el["count-panel-more"], undefined);
  assert.equal(el["panel-more"].tooltip, "More panels");
});
