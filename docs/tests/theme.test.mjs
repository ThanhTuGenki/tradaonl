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
