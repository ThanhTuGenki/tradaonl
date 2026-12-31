// The ⋯ popup (M1, Task 15): a counted panel shows its count beside its label, said in words.
import { test } from "node:test";
import assert from "node:assert/strict";
import { view } from "../../../../docs/tests/mod-view.mjs";

function mount(items) {
  const el = {}, commands = [];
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
  const cx = { notify() {}, focus_handle: () => ({ focus() {} }) };
  const mod = view(new URL("./main.js", import.meta.url), {
    div: element, svg: element, v_flex: element, Button: { new: id => element().id(id) },
    props: () => ({ items, overlay: "o1" }), run: (...c) => commands.push(c), closeOverlay() {},
    theme: () => ({ popover: "#000000", foreground: "#ffffff", muted: "#888888", accent: "#cdb27a", blocked: "#d88a8a", background: "#111111" }),
  });
  mod.init({}, cx);
  mod.render(cx);
  return { el, commands };
}

const items = [
  { id: "commissions", label: "Commissions", icon: "x.svg", group: "main", count: 3, words: "3 cards waiting" },
  { id: "files", label: "Files", icon: "x.svg", group: "main", count: 0, words: "" },
  { id: "changes", label: "Git", icon: "x.svg", group: "main", count: 120, words: "120 changed files" },
  { id: "search", label: "Search", icon: "x.svg", group: "more" },
];

test("a counted item shows its count beside its label, with its words as tooltip and label", () => {
  const { el } = mount(items);
  assert.deepEqual(el["more-count-commissions"].texts, ["3"]);
  assert.equal(el["more-count-commissions"].tooltip, "3 cards waiting");
  assert.equal(el["more-commissions"].label, "Commissions, 3 cards waiting");
  assert.deepEqual(el["more-count-changes"].texts, ["99+"]);
  assert.equal(el["more-changes"].label, "Git, 120 changed files");
});

test("an item without a count has no badge and keeps its plain label", () => {
  const { el, commands } = mount(items);
  assert.equal(el["more-count-files"], undefined);
  assert.equal(el["more-count-search"], undefined);
  assert.equal(el["more-search"].label, "Search");
  el["more-commissions"].click();
  assert.deepEqual(commands, [["tabs-names.panel-commissions"]]);
});

test("what is open, such as this tab's editor, says so in its label (and has a check)", () => {
  const { el } = mount([{ id: "editor", label: "Editor", icon: "x.svg", command: "toggle-editor", group: "more", on: true }, ...items]);
  assert.equal(el["more-editor"].label, "Editor, open");
  assert.equal(el["more-files"].label, "Files");
});
