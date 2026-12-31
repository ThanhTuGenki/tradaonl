// An agent's row and its helpers' rows, as the agents list draws them (Herdr 0.1.19's sheet-side):
// the program icon, the name, the machine, the task chip, the helpers' fold, how long since it
// changed, and the status mark, which marks an idle agent unread (unread.js). A hovered row shows
// the pin (agent-pins.js) and, for an unpinned idle agent with a pane, Close.
//
// Given the agent's details (model, effort, context %: spaces-sidebar's agent-details.js), the row
// has two lines, 40 px: a round portrait that carries the status (portrait()), the name, and under it
// the details, a mana bar of the context, the % and the time. A live sub-agent that runs another
// agent adds a handoff badge with that agent's name (handoffOf()).
//
// The same file is in mark-agents-unread and spaces-sidebar (`docs/check-shared.py`): the agents
// list draws its rows with it, and the sidebar the rows it puts under each space while the layout's
// Agents option is "spaces". Change both copies together.
//
// Helper folds are kept in shared `agents.helpersFolded` ({ address: folded }), so both draw the same.

import { div, image, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { run, shared, setShared, layoutOptions } from "herdr";
import { toggle as toggleUnread } from "./unread.js";
import * as C from "./controls.js";
import * as pins from "./agent-pins.js";
import * as alias from "./alias.js";

export const HELPERS = "agents.helpersFolded";
export const RANK = { blocked: 4, done: 3, working: 2, idle: 1 };

// Drops what an agent puts before its title: a status glyph or spinner and the separator
// after it ("✦  Working", "⠋ - Thinking"), and Codex's blinking "[ ! ] " / "[ . ] " mark.
// Stops at an opening bracket or quote, so a title that starts with one ("[web] login") keeps it,
// and at an emoji ("🔴 login", "❤️ deploy"), except for known status marks.
export const clean = (s) => (s ?? "").replace(/^(?:\[ [!.] \] |[✋⏳]️?(?=\s)|(?!(?:\p{Emoji}️|[#*]⃣))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u, "").trim();

export function leadPanes(all) {
  const leads = new Map();
  for (const p of all) {
    if (!p.terminal) continue;
    const current = leads.get(p.tab);
    // First agent, else first focused terminal, else first terminal in the tab.
    if (!current || (!current.program?.agent && (p.program?.agent || (!current.focused && p.focused)))) leads.set(p.tab, p);
  }
  return leads;
}

export function title(tab, l) {
  const prog = l?.program?.name;
  const live = clean(l?.title);
  // clean() would strip a path's leading ~ or /: test the title with only its status glyph gone.
  const path = /^[~/]|^[A-Za-z]:\\/.test((l?.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== (l?.terminal ?? l?.address) && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== l?.program?.key;
  return (tab.name === prog || !tab.named) && telling ? live : tab.name;
}

// A row reads "space · detail": the detail is a tab someone named or the agent's own title, never an
// automatic tab number unless two rows of a space would otherwise read the same.
// `list`: the agents drawn; `ps`, `sp`: panes() and spaces(), read once by the caller.
// Returns (a) => { label, more }.
export function labelsOf(list, ps, sp) {
  const tabCounts = new Map();
  for (const a of list) tabCounts.set(a.tab, (tabCounts.get(a.tab) ?? 0) + 1);
  const leads = leadPanes(ps);
  const tabs = new Map(sp.flatMap((s) => s.tabs).map((tab) => [tab.id, tab]));
  const labels = new Map(list.map((a) => {
    const tab = tabs.get(a.tab);
    const many = tabCounts.get(a.tab) > 1;
    return [a.address, tab ? title(many ? { ...tab, named: false } : tab, many ? a : leads.get(a.tab)) : (a.title || a.program?.name || "")];
  }));
  const detail = new Map(list.map((a) => [a.address, /^\d+$/.test(labels.get(a.address)) ? null : labels.get(a.address)]));
  const seen = {};
  for (const a of list) { const k = `${a.space_name}\u0000${detail.get(a.address) ?? ""}`; seen[k] = (seen[k] ?? 0) + 1; }
  for (const a of list) {
    if (detail.get(a.address) == null && seen[`${a.space_name}\u0000`] > 1) detail.set(a.address, labels.get(a.address));
  }
  return (a) => ({ label: labels.get(a.address), more: detail.get(a.address) });
}

// The name a row under its space says: its detail, else the program for an automatic tab number.
export const nameUnder = ({ label, more }, a) => more ?? (/^\d+$/.test(label) ? a.program?.name || label : label);

// A sub-agent without a pane isn't in agents(): its raw word, error counting as
// blocked. It's never done: it reports to its parent, and the parent's done is the news.
// A kept sub-agent (one with a pane) is in agents() too: it keeps its own status, done included.
export const kidStatus = (k, listed) => {
  if (listed.has(k.address)) return listed.get(k.address);
  const s = k.status;
  return s === "error" ? "blocked" : s === "done" ? "idle" : s;
};

// Live sub-agents of `addr`, depth first, each with the tree lines in front of it. `all`: terminals().
export function tree(all, addr, lead = []) {
  const kids = all.filter((k) => k.parent === addr && k.state === "live");
  return kids.flatMap((k, i) => {
    const last = i === kids.length - 1;
    return [
      { t: k, lines: [...lead, last ? "└" : "├"] },
      ...tree(all, k.address, [...lead, last ? "" : "│"]),
    ];
  });
}

export function duration(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

// The agent's icon from the app's program table: a one-color glyph or a picture.
export function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

// Sheet-side's mark. compact: a ! for blocked where a header already says "Needs you".
// Every other state sits in a 14 px slot: a spinner, an idle ring, a done dot.
export function status(t, a, compact = false) {
  if (a.status === "blocked") return h_flex().h(18).px(compact ? 4 : 6).flex_none().items_center().justify_center().rounded(5)
    .bg(t.blocked + "26").text_color(t.blocked).text_size(10.5).font_semibold().child(compact ? "!" : "Needs you");
  const slot = h_flex().w(14).flex_none().items_center().justify_center();
  if (a.status === "working") return slot.child(svg("mods/workspace-chrome/spinner.svg").size(12).text_color(t.working).spin(900));
  const dot = div().size(7).rounded_full();
  if (a.status === "idle") return slot.child(dot.border(1.5).border_color(t.idle ?? t.dim));
  return a.status === "done" ? slot.child(dot.bg(t.done)) : slot;
}

// A status in words, for a mark's label and tooltip: never said by color alone.
export const STATUS_WORD = { blocked: "Needs you", working: "Working", done: "Done", idle: "Idle" };

// The agent's portrait: its program icon in a round frame whose ring says the status.
// Needs you: a ring in `blocked` and a dot with "!". Done: a ring in `done` and a plain dot.
// Working: the spinner's arc turning around it (spin, never a timer). Idle: faded, no mark.
// It has the status in words as its label. Exported for the rail too.
export function portrait(t, a, size = 30) {
  const st = STATUS_WORD[a.status] ? a.status : "idle";
  const ring = st === "blocked" ? t.blocked : st === "done" ? t.done : st === "working" ? t.working + "55" : t.foreground + "22";
  const pic = icon(a.program, Math.round(size * 0.6), t.foreground);
  const dot = (color, mark) => h_flex().absolute().right(-2).bottom(-2).size(mark ? 13 : 10).rounded_full()
    .items_center().justify_center().bg(color).border(2).border_color(t.chrome)
    .when(Boolean(mark), (el) => el.text_size(10).font_semibold().text_color(t.background).child(mark));
  return h_flex()
    .relative()
    .size(size)
    .flex_none()
    .items_center()
    .justify_center()
    .rounded_full()
    .bg(t.foreground + "0f")
    .border(1.5)
    .border_color(ring)
    .role("image")
    .accessibility_label(STATUS_WORD[st])
    .when(st === "idle" && !a.focused, (el) => el.opacity(0.6))
    .when(Boolean(pic), (el) => el.child(pic))
    .when(st === "working", (el) => el.child(svg("mods/workspace-chrome/spinner.svg").absolute().top(-4.5).left(-4.5)
      .size(size + 6).text_color(t.working).spin(900)))
    .when(st === "blocked", (el) => el.child(dot(t.blocked, "!")))
    .when(st === "done", (el) => el.child(dot(t.done, null)));
}

// Context % -> "ok" | "working" | "blocked": the same cut as agent-details.js's contextTone(), which
// this file can't import (mark-agents-unread has no copy). A test keeps them equal.
export const manaTone = (pct) => (pct >= 80 ? "blocked" : pct >= 50 ? "working" : "ok");
const TONE = { ok: "ansi2", working: "working", blocked: "blocked" };

// The agent another agent took the work to: the program name of a live sub-agent of `a` whose
// program is an agent, and not the agent `a` runs (a helper of its own kind is no handoff). A
// program, not a person or a project: hide names leaves it as it is. `all`: terminals().
export function handoffOf(all, a) {
  const own = a.program?.name;
  const k = (all ?? []).find((k) => k.parent === a.address && k.state === "live" && k.program?.agent === true
    && Boolean(k.program.name) && k.program.name !== own);
  return k ? k.program.name : null;
}

// What a two-line row's second line says: "Opus 5.5 · high" (as agent-details.js's detailLine()) and
// the context % (0-100), each null when absent.
const detailsOf = (d) => !d || typeof d !== "object" ? { said: "", pct: null } : {
  said: [d.model, d.effort].filter((p) => typeof p === "string" && p).join(" · "),
  pct: typeof d.context === "number" && Number.isFinite(d.context) ? Math.max(0, Math.min(100, Math.round(d.context))) : null,
};

// Whether agentRow() draws two lines for these details and this time (`when`, 0: unknown): the
// caller lines up what goes under the row with it (TWO_LINE, the portrait's room).
export function twoLined(details, when) {
  if (!details || typeof details !== "object") return false;
  const { said, pct } = detailsOf(details);
  return Boolean(said) || pct !== null || Boolean(when);
}
// A two-line row's portrait and the space after it; a one-line row has 15 and 7 (the icon).
export const TWO_LINE = { icon: 30, gap: 9 };

// The second line's parts, each left out when its data is absent: "Opus 5.5 · high", the mana bar,
// "62%", the time. Null when nothing is left.
function secondLine(t, d, when, now) {
  if (!twoLined(d, when)) return null;
  const { said, pct } = detailsOf(d);
  const time = when ? duration(now - when) : null;
  const tone = pct === null ? null : t[TONE[manaTone(pct)]];
  return h_flex().min_w(0).gap(6).items_center().text_size(10.5).text_color(t.dim)
    .when(Boolean(said), (el) => el.child(div().min_w(0).truncate().child(said)))
    .when(pct !== null, (el) => el
      .child(div().w(44).h(4).flex_none().rounded(2).bg(t.border).child(div().h(4).rounded(2).w(44 * pct / 100).bg(tone)))
      .child(div().flex_none().text_color(tone).child(`${pct}%`)))
    .when(Boolean(time), (el) => el.child(div().flex_none().child(said || pct !== null ? `· ${time}` : time)));
}

function handoffBadge(t, name, mod) {
  return h_flex().h(18).px(6).gap(3).flex_none().items_center().rounded(9).bg(t.ansi5 + "22").text_color(t.ansi5).text_size(10)
    .when(Boolean(mod), (el) => el.child(svg(`mods/${mod}/forward.svg`).size(10).flex_none()))
    .child(name);
}

// Agent address -> helpers folded (true) or shown (false), as the person last chose (as sheet-side).
// Read fresh each time: another copy, or the other mod, may have changed it.
export function helperChoices() {
  const value = shared(HELPERS);
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}
export const saveHelperChoices = (choices) => setShared(HELPERS, choices);

// Whether an agent's helpers are folded: as the person chose, else as the layout's Helpers option
// says. A helper that needs you always shows (`forced`).
export function helpersOf(a, subs, listed, choices = helperChoices()) {
  const forced = subs.some((s) => kidStatus(s.t, listed) === "blocked");
  return { forced, folded: subs.length > 0 && (choices[a.address] ?? layoutOptions().helpers === "folded") && !forced };
}

const toggleHelpers = (a, folded) => (_e, cx) => {
  cx.stop_propagation();
  saveHelperChoices({ ...helperChoices(), [a.address]: !folded });
  cx.notify();
};

// The fold chevron; folded, the count too, colored by the most urgent one. Forced open by a
// blocked helper, it is only a sign.
function fold(t, a, subs, { folded, forced }, listed) {
  const sts = subs.map((s) => kidStatus(s.t, listed));
  const top = sts.reduce((m, s) => ((RANK[s] ?? 0) > (RANK[m] ?? 0) ? s : m), null);
  return h_flex()
    .id(`fold-${a.address}`)
    .gap(2)
    .flex_none()
    .items_center()
    .text_size(11.5)
    .text_color(folded ? (t[top] ?? t.dim) : t.dim)
    .when(!forced, (el) => el
      .h(18)
      .px(3)
      .rounded(4)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(folded ? "Show helpers" : "Hide helpers")
      .on_click(toggleHelpers(a, folded)))
    .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11).flex_none())
    .when(folded, (el) => el.child(String(subs.length)));
}

const NO_HELPERS = { folded: false, forced: false };

// The shown agent's row. In the spaces tree (`unified`), the Fantasy Glass card: a 1 px border, rose
// while it needs you, else gold, over a faint gold fill; in the list, the flat `t.selected`.
function selectedLook(el, t, a, unified) {
  if (!a.focused) return el;
  if (!unified) return el.bg(t.selected);
  return el.bg(t.accent + "14").border_1().border_color((a.status === "blocked" ? t.blocked : t.accent) + "55");
}

// In the spaces tree the helpers' chevron shows only under the pointer, or folded (the mockup has none
// at rest); the list keeps it.
const showsFold = (hovered, helpers, unified) => !unified || hovered || helpers.folded || helpers.forced;

function helperName(k, hidden) {
  const name = k.name || k.template;
  return name ? (hidden ? alias.label(name, k.program?.name) : name) : k.program?.name || (hidden ? "Helper" : k.address);
}

// An agent's row. `a`: the agent as drawn (pins.drawn(), an unread one's status "done" with
// `unread`). `o`:
//   name, more?, full?   what it says; `full` adds "· more" after the name (a row with no space above)
//   machine?, tip?       the machine it is on and the tooltip, as drawn (made up while names are hidden)
//   when?, now           when it last changed (ms; 0: unknown)
//   hovered, setHovered  whether the pointer is on it, and how the caller keeps that
//   onMenu               opens its right-click menu
//   subs?, helpers?, listed   its helpers (tree()), their fold (helpersOf()), address -> status
//   chip?                the task count (the agents list's tasks.js)
//   unified?             emphasize waiting and finished agents in the spaces tree
//   compactMark?         the mark's "!" in place of "Needs you"
//   pl?, h?              its left padding and height: 8 and 30 in the list
//   details?             { model, effort, context } | null: with any of them or a time, two lines of
//                        40 px and the portrait (twoLines()); without, one line as before
//   all?, mod?           terminals() for the handoff badge, and the mod folder its forward.svg is in
export function agentRow(t, a, o) {
  const { name, more = null, full = false, machine = null, tip = "", when = 0, now = Date.now(), hovered = false,
    setHovered = () => {}, onMenu = () => {}, subs = [], helpers = NO_HELPERS, listed = new Map(), chip = null,
    compactMark = false, unified = false, pl = 8, h = 30, details = null, all = null, mod = null } = o;
  const line2 = secondLine(t, details, when, now);
  if (line2) return twoLines(t, a, o, line2, all ? handoffOf(all, a) : null, mod);
  const pic = icon(a.program, 15, t.foreground);
  const idle = a.status === "idle" && !a.focused;
  const isPinned = a.pinned;
  // A box of 20 px in the room of 17 that core's pin takes, so nothing beside it moves.
  const tool = (id, path, tip, act) => C.control(t, `${id}-${a.address}`, () => {
    act();
    // The row moves away from under the pointer, and no hover-out comes.
    setHovered(null);
  }, { tip, hover: (s) => s.bg(t.hover).text_color(t.foreground) })
    .size(20).mx(-1.5).rounded(4).text_color(t.dim).child(svg(path).size(13));
  const pin = () => tool("pin", `mods/workspace-chrome/${isPinned ? "pin-off" : "pin"}.svg`, isPinned ? "Unpin" : "Pin to the top", () => pins.toggle(a));
  // Closing the pane ends the terminal. Offer it only for unpinned agents shown as idle.
  const closable = !isPinned && a.status === "idle" && Boolean(a.pane);
  const close = () => tool("close", "mods/pane/close.svg", "Close", () => run("pane.close", { pane: a.pane }));
  // The ring of an idle agent marks it unread; the dot of a marked one, read again.
  // A wider target than the dot, in the same room: the mark's 14 px slot.
  const dot = status(t, a, compactMark);
  const mark = a.unread || a.status === "idle"
    ? h_flex()
      .id(`mark-${a.address}`)
      .size(20)
      .mx(-3)
      .flex_none()
      .items_center()
      .justify_center()
      .rounded(10)
      .cursor_pointer()
      .hover((s) => s.bg(t.done + "40"))
      .tooltip(a.unread ? "Mark as read" : "Mark as unread")
      .on_click((_e, cx) => {
        cx.stop_propagation();
        toggleUnread(a.address);
      })
      .child(dot)
    : dot;
  return h_flex()
    .id(`ag-${a.address}`)
    .h(h)
    .pl(pl)
    .pr(8)
    .gap(7)
    .rounded(7)
    .flex_none()
    .items_center()
    .when(a.focused, (el) => selectedLook(el, t, a, unified))
    .hover((s) => s.bg(t.hover))
    .cursor_pointer()
    // Herdr draws an empty box for an empty tooltip.
    .when(Boolean(tip), (el) => el.tooltip(tip))
    .on_hover((on, cx) => {
      if (on) setHovered(a.address);
      else if (hovered) setHovered(null);
      cx.notify();
    })
    .on_click(() => run("pane.focus", { pane: a.pane }))
    .on_mouse_down("right", () => onMenu(a))
    // The icon folds the helpers too, unless one needs you.
    .when(Boolean(pic), (el) => el.child(div().id(`agent-fold-${a.address}`).flex_none()
      .when(subs.length > 0 && !helpers.forced, (el) => el.on_click(toggleHelpers(a, helpers.folded))).child(pic)))
    .child(h_flex().flex_1().min_w(0).items_center().gap(5)
      .child(div().min_w(0).max_w(full && more ? 112 : 200).truncate().text_color(idle ? t.muted : t.foreground)
        .when(unified && a.status === "done", (el) => el.font_semibold()).child(name))
      .when(full && Boolean(more), (el) => el.child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(`· ${more}`))))
    .when(Boolean(machine), (el) => el.child(div().text_size(10).text_color(t.dim).child(machine)))
    .when(Boolean(chip), (el) => el.child(chip))
    .when(subs.length > 0 && showsFold(hovered, helpers, unified), (el) => el.child(fold(t, a, subs, helpers, listed)))
    .when(hovered, (el) => el.child(pin()))
    .when(hovered && closable, (el) => el.child(close()))
    .when(!hovered && Boolean(when), (el) => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(duration(now - when))))
    .child(mark);
}

// The 40 px row: the portrait, the name over the second line, the handoff badge. The portrait takes
// the place of the status mark: a click on it marks an idle agent unread (or a marked one read), as
// the mark does, else folds the helpers, as the icon does.
function twoLines(t, a, o, line2, handoff, mod) {
  const { name, more = null, full = false, machine = null, tip = "", hovered = false, setHovered = () => {},
    onMenu = () => {}, subs = [], helpers = NO_HELPERS, listed = new Map(), chip = null, unified = false, pl = 8 } = o;
  const idle = a.status === "idle" && !a.focused;
  const isPinned = a.pinned;
  const tool = (id, path, tip, act) => C.control(t, `${id}-${a.address}`, () => {
    act();
    setHovered(null);
  }, { tip, hover: (s) => s.bg(t.hover).text_color(t.foreground) })
    .size(20).mx(-1.5).rounded(4).text_color(t.dim).child(svg(path).size(13));
  const closable = !isPinned && a.status === "idle" && Boolean(a.pane);
  const marks = a.unread || a.status === "idle";
  const folds = subs.length > 0 && !helpers.forced;
  const word = STATUS_WORD[a.status] ?? STATUS_WORD.idle;
  const face = div()
    .id(`portrait-${a.address}`)
    .flex_none()
    .rounded_full()
    .tooltip(marks ? `${word} · ${a.unread ? "Mark as read" : "Mark as unread"}` : word)
    .when(marks || folds, (el) => el.cursor_pointer().on_click((e, cx) => {
      if (!marks) return toggleHelpers(a, helpers.folded)(e, cx);
      cx.stop_propagation();
      toggleUnread(a.address);
    }))
    .child(portrait(t, a, TWO_LINE.icon));
  return h_flex()
    .id(`ag-${a.address}`)
    .h(40)
    .pl(pl)
    .pr(8)
    .gap(TWO_LINE.gap)
    .rounded(7)
    .flex_none()
    .items_center()
    .when(a.focused, (el) => selectedLook(el, t, a, unified))
    .hover((s) => s.bg(t.hover))
    .cursor_pointer()
    .when(Boolean(tip), (el) => el.tooltip(tip))
    .on_hover((on, cx) => {
      if (on) setHovered(a.address);
      else if (hovered) setHovered(null);
      cx.notify();
    })
    .on_click(() => run("pane.focus", { pane: a.pane }))
    .on_mouse_down("right", () => onMenu(a))
    .child(face)
    .child(v_flex().flex_1().min_w(0).gap(2)
      .child(h_flex().min_w(0).items_center().gap(5)
        .child(div().min_w(0).flex_1().truncate().text_size(13).text_color(idle ? t.muted : t.foreground)
          .when(unified && a.status === "done", (el) => el.font_semibold())
          .child(full && more ? `${name} · ${more}` : name))
        .when(Boolean(machine), (el) => el.child(div().flex_none().text_size(10).text_color(t.dim).child(machine)))
        .when(Boolean(chip), (el) => el.child(chip))
        .when(subs.length > 0 && showsFold(hovered, helpers, unified), (el) => el.child(fold(t, a, subs, helpers, listed)))
        .when(hovered, (el) => el.child(tool("pin", `mods/workspace-chrome/${isPinned ? "pin-off" : "pin"}.svg`, isPinned ? "Unpin" : "Pin to the top", () => pins.toggle(a))))
        .when(hovered && closable, (el) => el.child(tool("close", "mods/pane/close.svg", "Close", () => run("pane.close", { pane: a.pane })))))
      .child(line2))
    .when(Boolean(handoff), (el) => el.child(handoffBadge(t, handoff, mod).id(`handoff-${a.address}`).tooltip(`Handed off to ${handoff}`)));
}

// A helper's row, under its agent. `s`: one of tree()'s. `o`: { listed, shown (the address an agent
// block shows), hidden (names), chip?, compact? (the mark's "!"), pl? (28 in the list) }.
// A click focuses a kept helper and peeks at any other.
export function subRow(t, s, o) {
  const { listed, shown = null, hidden = false, chip = null, compact = false, unified = false, pl = 28 } = o;
  const k = s.t;
  const st = kidStatus(k, listed);
  const pic = icon(k.program, 14, t.foreground);
  const on = k.address === shown;
  return h_flex()
    .id(`sub-${k.address}`)
    .pl(pl)
    .pr(8)
    .rounded(7)
    .h(22)
    .flex_none()
    .items_center()
    .when(on, (el) => el.bg(t.selected))
    .hover((s) => s.bg(t.hover))
    .cursor_pointer()
    .on_click(() => (listed.has(k.address) ? run("pane.focus", { terminal: k.address }) : run("terminal.peek", { terminal: k.address })))
    .children(s.lines.map((l) => div().self_start().mt(-4).w(9).h(15).mr(4).flex_none()
      .when(Boolean(l), (el) => el.border_l(1.5).border_color(t.accent + "33"))
      .when(l === "└" || l === "├", (el) => el.border_b(1.5).rounded_bl(6))))
    .when(Boolean(pic), (el) => el.child(div().mr(8).child(pic)))
    .child(div().flex_1().truncate().text_color(on || (unified && (st === "blocked" || st === "done")) ? t.foreground : t.muted)
      .when(unified && st === "done", (el) => el.font_semibold()).child(helperName(k, hidden)))
    .when(Boolean(chip), (el) => el.child(chip))
    .child(status(t, { status: st }, compact));
}
