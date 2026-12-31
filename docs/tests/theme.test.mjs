import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => JSON.parse(readFileSync(new URL(`../../${path}`, import.meta.url), "utf8"));
const HEX = /^#[0-9a-f]{6}$/i;

test("theme file has background, foreground, selection, 16 ansi colors, all #rrggbb", () => {
  const theme = read("themes/fantasy-glass.json");
  for (const key of ["background", "foreground", "selection"]) assert.match(theme[key], HEX, key);
  assert.equal(theme.ansi.length, 16);
  for (const color of theme.ansi) assert.match(color, HEX);
});

test("layout root dark theme is fantasy-glass and light theme is paper", () => {
  const layout = read("layouts/tradaonl.json");
  assert.deepEqual(layout.theme, { dark: "fantasy-glass", light: "paper" });
});

test("colors.accent is #cdb27a and colors.blocked is #d88a8a", () => {
  const { colors, ansi } = read("themes/fantasy-glass.json");
  assert.equal(colors.accent, "#cdb27a");
  assert.equal(colors.blocked, "#d88a8a");
  assert.equal(ansi[2], "#93c4a8");
  assert.equal(ansi[5], "#b9a6e0");
});

test("the root background names theme colors, so the light theme gets a light one", () => {
  const { background } = read("layouts/tradaonl.json");
  assert.ok(Array.isArray(background.gradient) && background.gradient.length >= 2);
  for (const stop of background.gradient) assert.doesNotMatch(stop, /^#/, `${stop} is hex: it would stay dark in the light theme`);
  const { colors } = read("themes/fantasy-glass.json");
  for (const stop of background.gradient) assert.ok(stop in colors, `${stop} is a color of the theme`);
});

test("the sidebar, the terminal and the panel are cards on the desk, the status row under them all", () => {
  const layout = read("layouts/tradaonl.json");
  const find = (n, id) => (n.id === id ? n : (n.children ?? []).map((c) => find(c, id)).find(Boolean));
  assert.equal(layout.type, "column");
  assert.deepEqual(layout.children.map((c) => c.id), ["body", "status-row"]);
  const body = find(layout, "body");
  assert.deepEqual([body.padding, body.gap, body.children.map((c) => c.id)], [10, 10, ["sidebar", "work"]]);
  for (const id of ["sidebar", "panel"]) {
    const card = find(layout, id);
    assert.deepEqual([card.background, card.border, card.radius], ["hover", { width: 1, color: "border" }, 14], id);
  }
  // The terminals' card rounds itself (radius, no `corners`, whose outside color could not match the desk
  // picture), and its 5 px padding keeps the square tab block inside the curve.
  const mainCard = find(layout, "main-card");
  assert.deepEqual([mainCard.radius, mainCard.padding, mainCard.corners], [14, 5, undefined]);
  // Each pane is a rounded frame inside it (radius 10 nests in 14 less 5 px of padding), on the card's own color.
  const pane = find(layout, "main").content.pane;
  assert.deepEqual([pane.radius, pane.border, pane.corners, find(layout, "main").background], [10, { width: 1, color: "border" }, undefined, "background"]);
  assert.deepEqual(find(layout, "sheet").gap, 10);
});

test("the desk option's glow is the mockup's picture, shipped with tradaonl Settings", () => {
  const { options } = read("layouts/tradaonl.json");
  assert.equal(options.desk.default, "glow");
  const image = options.desk.set.glow.root.background.image;
  assert.match(image, /^mods\/tradaonl-settings\//);
  assert.ok(readFileSync(new URL(`../../packages/tradaonl-settings/${image}`, import.meta.url)).length > 1000);
});
