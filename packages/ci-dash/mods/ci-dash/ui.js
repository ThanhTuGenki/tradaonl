// The pieces the Runs, Dispatch and Artifacts views share: a row of a list, the bar above a view
// with its back button, the icon of a state, and the question before a run, a rerun or a cancel.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { settings } from "herdr";
import { stateOf, ICONS, colorOf } from "./data.js";
import * as C from "./controls.js";

// A theme color made see-through, when it is one of six hex digits.
const tint = (color, alpha) => (/^#[0-9a-f]{6}$/i.test(color ?? "") ? color + alpha : color);

export const mono = () => settings()?.font_family ?? "JetBrains Mono";

// The icon of a run, a job or a step: its kind's SVG in its color, turning while it runs.
export function stateIcon(t, item, size = 12) {
  const { kind } = stateOf(item);
  const glyph = svg(ICONS[kind]).size(size).flex_none();
  return div().flex_none().text_color(colorOf(kind, t)).child(kind === "running" ? glyph.spin(900) : glyph);
}

// A row of a list, which a click, Enter or Space opens. `o.title` and `o.end` (11 px, a time or a
// size) on the first line, `o.detail` (11 px) under it; `o.mark` an icon at the left. `o.dense`: one
// line of 26 px, the dense row of the panels.
export function row(t, id, action, o) {
  const el = C.control(t, id, action, { name: o.name ?? o.title, hover: (s) => s.bg(t.hover) })
    .w_full().justify_start().px(8).gap(7).rounded(7).text_size(12.5);
  if (o.dense) el.h(26).items_center(); else el.py(4).items_start();
  if (o.mark) el.child(o.dense ? o.mark : div().pt(4).flex_none().child(o.mark));
  const top = h_flex().w_full().gap(8).items_center()
    .child(div().flex_1().min_w(0).truncate().text_color(o.dim ? t.muted : t.foreground).child(o.title));
  if (o.end) top.child(div().flex_none().text_size(11).text_color(t.muted).child(o.end));
  const words = v_flex().flex_1().min_w(0).child(top);
  if (o.detail) words.child(div().w_full().truncate().text_size(11).text_color(t.muted).child(o.detail));
  return el.child(words);
}

// The bar above a view that went in one step: back, its title, and buttons at the right.
export function bar(t, back, title, ...right) {
  return h_flex().h(32).flex_none().px(8).gap(4).items_center()
    .child(C.icon(t, "back", C.chrome("chevron-left"), "Back (Esc)", back))
    .child(div().flex_1().min_w(0).truncate().px(2).font_medium().child(title))
    .children(right.filter(Boolean));
}

// A question that sends something to GitHub, drawn as Database Explorer's review of a write: what it
// does, then each fact on a line of its own, then Cancel and the red button. Nothing else sends it:
// Enter in a field of the form does nothing, and the button acts on a click, or on Enter or Space once
// Tab has reached it. `facts`: [label, value, code], `code` in the terminals' font.
export function ask(t, id, o) {
  const lines = v_flex().gap(3).text_size(12);
  for (const [label, value, code] of o.facts) {
    lines.child(h_flex().gap(8).items_start()
      .child(div().w(76).flex_none().truncate().text_size(11.5).text_color(t.dim).child(label))
      .child(div().flex_1().min_w(0).text_color(value === "" ? t.dim : t.foreground).when(Boolean(code), (el) => el.font_family(mono()))
        .child(value === "" ? "(empty)" : String(value))));
  }
  const buttons = h_flex().h(24).flex_none().gap(6).items_center()
    .child(C.button(t, `${id}-cancel`, "Cancel", o.cancel, { place: "panel", still: o.busy }))
    .child(div().flex_1())
    .child(C.button(t, `${id}-yes`, o.yes, o.confirm, { place: "panel", kind: "red", spin: o.busy, still: o.busy, tip: o.tip }));
  return v_flex().id(id).flex_none().mx(6).my(6).p(12).gap(8).rounded(8)
    .border_1().border_color(tint(t.blocked, "66")).bg(tint(t.blocked, "12"))
    .child(v_flex().gap(2)
      .child(div().text_size(13).font_semibold().text_color(t.blocked).child(o.title))
      .child(div().text_color(t.foreground).child(o.warning)))
    .child(lines)
    .when(Boolean(o.error), (el) => el.child(div().text_size(12).text_color(t.ansi1).child(o.error)))
    .child(buttons);
}
