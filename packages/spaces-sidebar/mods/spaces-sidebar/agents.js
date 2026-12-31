// Agents under their space, while the layout's Agents option is "spaces" (`under()`): each space row
// is followed by its agents, and each agent by its live helpers. The rows are the agents list's
// (agent-row.js, the same file as in mark-agents-unread), so they look and act the same: the mark
// toggles unread, a hovered row pins and closes, the icon and the chevron fold the helpers, and a
// right-click opens agent-menu.js as this mod's popup.
//
// The agents list stays in the layout in a 0 px block (the option's `set`): it settles the unread
// marks, writes the pins asked for here (agent-pins.js) and takes `mark-agents-unread.toggle`. This
// file only reads those, sets the agent order (pinned agents first in each space, spaces in sidebar
// order) and keeps which spaces have their agents folded, in localStorage `agents.folded`.
//
// Each agent's task list (tasks.js, the same file as in mark-agents-unread) goes between its row
// and its helpers, and a kept helper's under the helper, as in the list. The hidden list reads no
// tasks while the agents are here; this view reads them instead (`start()`), unless the Agent tasks
// switch is off.
//
// A space's idle agents fold behind one line (idle.js), its fold kept in localStorage
// `agents.idleOpen`; with the sidebar's Agents filter, statusRows() lists every agent by status
// (by-status.js) in place of the spaces.

import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { panes, spaces, focused, layoutOptions, machines, run, exec, appHome, window, agents, shared, setShared } from "herdr";
import { labelsOf, nameUnder, helperChoices, helpersOf, kidStatus, agentRow, subRow, RANK, twoLined, TWO_LINE, duration, portrait, STATUS_WORD } from "./agent-row.js";
import { openAgentMenu } from "./agent-menu.js";
import * as pins from "./agent-pins.js";
import * as alias from "./alias.js";
import { hidden as namesHidden, space as spaceName } from "./names.js";
import { TaskReader, TaskView } from "./tasks.js";
import { startDetails, readDetails } from "./agent-details.js";
import { splitIdle, idleLine, IdleFold } from "./idle.js";
import { groups as byStatus, RIBBON } from "./by-status.js";

const MOD = "spaces-sidebar";
const FOLDED = "agents.folded";

export const under = () => layoutOptions().agents === "spaces";

// Helpers without panes are only in terminals(). Follow live parent links up from each
// blocked helper, stopping at an already visited ancestor. The order of terminals can vary.
function blockedParents(all, listed) {
  const parents = new Map(), blocked = new Set();
  for (const t of all) {
    if (t.state !== "live" || !t.parent) continue;
    parents.set(t.address, t.parent);
    if (kidStatus(t, listed) === "blocked") blocked.add(t.parent);
  }
  // Set iteration visits the ancestors added here too, each at most once.
  for (const address of blocked) {
    const parent = parents.get(address);
    if (parent) blocked.add(parent);
  }
  return blocked;
}

// One snapshot for the badges, folded folders, rail and optional rows. A blocked helper
// raises the space's urgency without changing the agent's own status or adding to its count.
// `unified`: the agents are drawn under their spaces, so only the helpers listed under an agent
// (treeHere()) raise its space: one listed under another space warns there alone.
export function agentSnapshot(raw, all, unread, unified = false) {
  const list = raw.map((a) => a.status === "idle" && unread[a.address] ? { ...a, status: "done", unread: true } : a);
  const listed = new Map(list.map((a) => [a.address, a.status]));
  const byAddress = new Map(list.map((a) => [a.address, a]));
  const blocked = unified
    ? new Set(list.filter((a) => treeHere(all, a, byAddress).some((s) => kidStatus(s.t, listed) === "blocked")).map((a) => a.address))
    : blockedParents(all, listed);
  const activity = new Map();
  for (const a of list) {
    const own = activity.get(a.space) ?? { count: 0, status: "idle" };
    const status = blocked.has(a.address) ? "blocked" : a.status;
    own.count++;
    if (RANK[status] > RANK[own.status]) own.status = status;
    activity.set(a.space, own);
  }
  return { list, all, listed, activity };
}

// Agent `a`'s live helpers, as tree() lists them, without a helper whose pane is in another space
// (a worker given a space of its own, e.g. with a `herdr.space` label) or that helper's own helpers:
// that space draws it, under its name. `byAddress`: the agents by address; a helper without a pane
// isn't one and stays in the tree. Exported for the tests.
export function treeHere(all, a, byAddress, addr = a.address, lead = []) {
  const kids = all.filter((k) => k.parent === addr && k.state === "live" && (byAddress.get(k.address)?.space ?? a.space) === a.space);
  return kids.flatMap((k, i) => {
    const last = i === kids.length - 1;
    return [
      { t: k, lines: [...lead, last ? "└" : "├"] },
      ...treeHere(all, a, byAddress, k.address, [...lead, last ? "" : "│"]),
    ];
  });
}

// The agents grouped by space, in the order of `list` with pinned ones first, leaving out kept
// helpers (a helper with a pane is in agents() too): its parent's tree draws it, unless the helper's
// pane is in another space (treeHere()). A pinned one keeps its own row too, as in the agents list.
// `all`: terminals(). Exported for the tests.
export function bySpace(list, all) {
  const byAddress = new Map(list.map((a) => [a.address, a]));
  const nested = new Set(list.flatMap((a) => treeHere(all, a, byAddress).map((s) => s.t.address)));
  const out = new Map();
  for (const a of list) {
    if (!a.pinned && nested.has(a.address)) continue;
    if (!out.has(a.space)) out.set(a.space, []);
    out.get(a.space).push(a);
  }
  for (const [id, own] of out) out.set(id, [...own.filter((a) => a.pinned), ...own.filter((a) => !a.pinned)]);
  return out;
}

// The agent order (setAgentOrder()): every space's agents, the spaces in `order` (the order this
// sidebar draws, which another screen's moves can leave apart from spaces()), then those of spaces
// not listed there. Folded or not. As drawn: `split(list)` (UnderSpaces.split(), splitIdle()) gives a
// space's live agents, then the idle ones behind its idle line. `blocks`: space id -> `{ quiet, rest }`,
// a project's row-less spaces (rowsOf()) and its spaces with rows: the row-less ones' live agents, then
// each of the rest (live, then idle), then the row-less ones' idle agents, at the project's end.
export function agentOrder(groups, order, blocks = new Map(), split = (list) => ({ live: list, idle: [] })) {
  const seen = new Set(order), done = new Set(), out = [];
  const one = (ids) => split(ids.flatMap((i) => groups.get(i) ?? []));
  for (const id of [...order, ...[...groups.keys()].filter((id) => !seen.has(id))]) {
    if (done.has(id)) continue;
    const block = blocks.get(id);
    if (!block) {
      done.add(id);
      const { live, idle } = one([id]);
      out.push(...live, ...idle);
      continue;
    }
    for (const i of [...block.quiet, ...block.rest]) done.add(i);
    const quiet = one(block.quiet);
    out.push(...quiet.live);
    for (const i of block.rest) { const { live, idle } = one([i]); out.push(...live, ...idle); }
    out.push(...quiet.idle);
  }
  return out.map((a) => a.address);
}

export class UnderSpaces {
  constructor() {
    this.hovered = null;
    this.tasks = new TaskReader();
    this.taskView = new TaskView();
    try { this.folded = new Set(JSON.parse(localStorage.getItem(FOLDED) ?? "[]")); } catch { this.folded = new Set(); }
    // Which spaces have their idle agents open (idle.js): closed by default.
    this.idle = new IdleFold(typeof localStorage === "undefined" ? undefined : localStorage);
  }

  // From the sidebar's `init`, outside a check: reads tasks only while the agents are drawn here.
  start(cx) {
    this.tasks.start(cx, under);
    // Model, effort and context of the Claude agents (agent-details.js): one python3 run for all of them.
    startDetails(cx, () => ({ exec, appHome, window, agents, shared, setShared }));
  }

  // Once per render, before the rows.
  prepare({ list, all, listed }, width) {
    this.width = width;
    this.now = Date.now();
    this.listed = listed;
    this.all = all;
    this.groups = bySpace(pins.drawn(list), all);
    this.byAddress = new Map(list.map((a) => [a.address, a]));
    this.labelOf = labelsOf(list, panes(), spaces());
    this.choices = helperChoices();
    this.shown = focused()?.agent ?? null;
    this.hidden = namesHidden();
  }

  // Wakes this view once the instant look of a pin still unwritten has ended (agent-pins.js): the
  // agents list's own wake redraws only that list. The request stays, for the list to write.
  wake(cx) {
    const at = pins.nextExpiry();
    if (at === null || at === this.pinWake) return;
    this.pinWake = at;
    cx.spawn(async (cx) => {
      await cx.sleep(Math.max(0, at - Date.now()) + 20);
      cx.notify();
    });
  }

  count(id) {
    return this.groups?.get(id)?.length ?? 0;
  }

  isFolded(id) {
    return this.folded.has(id);
  }

  toggle(id) {
    if (this.folded.has(id)) this.folded.delete(id);
    else this.folded.add(id);
    localStorage.setItem(FOLDED, JSON.stringify([...this.folded]));
  }

  // Folds of spaces that are gone, once every machine's layout is readable (a space may only be
  // unlisted while its layout loads).
  prune(sp) {
    if ((!this.folded.size && !this.idle.open.size) || !machines().every((m) => m.layout === "ready")) return;
    const ids = new Set(sp.map((s) => s.id));
    this.idle.prune(ids);
    const kept = [...this.folded].filter((id) => ids.has(id));
    if (kept.length === this.folded.size) return;
    this.folded = new Set(kept);
    localStorage.setItem(FOLDED, JSON.stringify(kept));
  }

  // The rows under space `id`, `pl` in: lined up with the space's name. Its idle agents, two or more,
  // go behind one line after the others (idle.js); a click on it shows them, after it.
  rows(t, id, pl) {
    if (this.folded.has(id)) return [];
    return this.folding(t, this.groups?.get(id) ?? [], id, pl);
  }

  // Whether space `id` has rows to show under it (rows() gives some).
  shows(id) {
    return !this.folded.has(id) && (this.groups?.get(id)?.length ?? 0) > 0;
  }

  // The agents of the spaces a project row draws no row for (`ids`, in their order): `live`, drawn
  // straight under that row, and `idle`, the one idle fold for them all (the mockup's one "☾ N idle"
  // line per project, keyed `<key>:project`, `key` the project's first space) and its open rows,
  // drawn at the end of the project, after its child rows.
  rowsOf(t, ids, key, pl) {
    const { live, idle, oldest } = this.split(ids.flatMap((id) => (this.folded.has(id) ? [] : this.groups?.get(id) ?? [])));
    const fold = `${key}:project`, open = this.idle.isOpen(fold);
    return {
      live: live.flatMap((a) => this.agentRows(t, a, pl)),
      idle: idle.length ? [this.idleRow(t, fold, pl, idleLine(idle.length, oldest, duration), open), ...(open ? idle.flatMap((a) => this.agentRows(t, a, pl)) : [])] : [],
    };
  }

  // `list`'s rows, two or more idle agents behind one line (fold `fold`).
  // `list`'s live agents and the idle ones behind a line (splitIdle()), as drawn and as ordered.
  split(list) {
    // A lead whose helper needs you stays: folded, the helper's row and its mark would go with it.
    const waits = (a) => treeHere(this.all, a, this.byAddress).some((s) => kidStatus(s.t, this.listed) === "blocked");
    return splitIdle(list, this.now ?? Date.now(), waits);
  }

  folding(t, list, fold, pl) {
    const { live, idle, oldest } = this.split(list);
    if (!idle.length) return live.flatMap((a) => this.agentRows(t, a, pl));
    const open = this.idle.isOpen(fold);
    return [
      ...live.flatMap((a) => this.agentRows(t, a, pl)),
      this.idleRow(t, fold, pl, idleLine(idle.length, oldest, duration), open),
      ...(open ? idle.flatMap((a) => this.agentRows(t, a, pl)) : []),
    ];
  }

  // The rail's portraits of space `id`: one 26 px portrait per agent in a cell of the rail's 32 px (its
  // status dot and arc stay inside it), the status as its ring. A click focuses the agent; the tooltip
  // says its name (aliased while names are hidden) and its status. A space folded in the list keeps
  // the agents that need you or are done: a warning survives folding. No name is drawn. Two or more
  // idle agents (idle.js, as rows() folds them) are one "+N" cell while the space's idle fold is
  // closed; a click on it opens the same fold, and the portraits follow.
  rail(t, id) {
    const folded = this.folded.has(id);
    const list = (this.groups?.get(id) ?? []).filter((a) => !folded || a.status === "blocked" || a.status === "done");
    const waits = (a) => treeHere(this.all, a, this.byAddress).some((s) => kidStatus(s.t, this.listed) === "blocked");
    const { live, idle } = splitIdle(list, this.now ?? Date.now(), waits);
    const open = this.idle.isOpen(id);
    const cell = (inner) => h_flex().flex_none().justify_center().child(inner);
    const shown = (open ? [...live, ...idle] : live).map((a) => {
      const { label, more } = this.labelOf(a);
      const name = nameUnder({ label, more }, a) || a.program?.name || "Agent";
      const said = this.hidden ? alias.label(name, a.program?.name) : name;
      // Wrapped as the rail's other cells are (`railCell()` in main.js), so it centers in the rail.
      return cell(h_flex().id(`rail-agent-${a.address}`).flex_none().w(32).h(32).items_center().justify_center()
        .rounded(6).cursor_pointer().hover((s) => s.bg(t.hover))
        .tooltip(`${said} · ${STATUS_WORD[a.status] ?? STATUS_WORD.idle}`)
        .on_click(() => run("pane.focus", { pane: a.pane }))
        .child(portrait(t, a, 26)));
    });
    if (open || !idle.length) return shown;
    return [...shown, cell(h_flex().id(`rail-idle-${id}`).flex_none().w(32).h(22).items_center().justify_center()
      .rounded(6).cursor_pointer().text_size(10).text_color(t.dim).hover((s) => s.bg(t.hover))
      .tooltip(`${idle.length} idle`)
      .on_click((_e, cx) => { this.idle.toggle(id); cx?.notify?.(); })
      .child(`+${idle.length}`))];
  }

  // "☾ 3 idle · oldest 9d", 22 px as a helper row, 11 px `t.dim`, with the fold's chevron.
  idleRow(t, id, pl, text, open) {
    return h_flex().id(`idle-${id.replace(":", "-")}`).h(22).flex_none().pl(pl).pr(8).gap(6).items_center().rounded(7)
      .text_size(11).text_color(t.dim).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(open ? "Hide idle agents" : "Show idle agents")
      // Its own press: a press under a space's row may begin a drag of that space.
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.idle.toggle(id);
        cx.notify();
      })
      .child(div().min_w(0).truncate().child(text))
      .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none());
  }

  // The Agents filter (by-status.js): every agent by status, needs you first, under a heading per
  // status, each row saying its space after its name. `sp`: spaces().
  statusRows(t, sp) {
    const names = new Map(sp.map((s) => [s.id, s.name]));
    const list = [...(this.groups?.values() ?? [])].flat();
    if (!list.length) return [div().p(8).text_size(12).text_color(t.dim).child("No agents")];
    return byStatus(list).flatMap(({ key, rows }) => [
      this.ribbon(t, key, rows.length),
      ...rows.flatMap((a) => this.agentRows(t, a, 8, names.has(a.space) ? { full: true, more: spaceName(names.get(a.space)) } : {})),
    ]);
  }

  // A status heading: the sidebar heading's 11.5 px `font_medium`, the words in the status's color
  // and the count apart in `t.dim`.
  ribbon(t, key, n) {
    const tone = { blocked: t.blocked, working: t.working, done: t.done }[key] ?? t.muted;
    return h_flex().id(`ribbon-${key}`).h(26).flex_none().px(8).gap(6).items_center().text_size(11.5).font_medium()
      .child(div().text_color(tone).child(RIBBON[key]))
      .child(div().text_color(t.dim).child(String(n)));
  }

  // One agent's rows: its own, its tasks, its helpers and theirs. `extra`: more for agentRow() (the
  // space after the name, in the Agents filter).
  agentRows(t, a, pl, extra = {}) {
    const subs = treeHere(this.all, a, this.byAddress);
    const helpers = helpersOf(a, subs, this.listed, this.choices);
    // Model, effort and context (agent-details.js): with them the row has two lines and a 30 px
    // portrait, and what goes under it lines up with that (twoLined()).
    const details = readDetails(a.address);
    const two = twoLined(details, this.sinceOf(a));
    const r = this.row(t, a, pl, subs, helpers, details, extra);
    // Its tasks between the row and its helpers, lined up with its icon (tasks.js).
    const tasks = this.taskView.rows(t, a, this.tasks.get(a.address), { indent: pl, hidden: this.hidden, ...(two ? TWO_LINE : {}) });
    if (helpers.folded) return [r, ...tasks];
    // The helpers' tree starts under the icon: the middle of the portrait on a two-line row.
    const subPl = two ? pl + TWO_LINE.icon / 2 : pl + 4;
    return [r, ...tasks, ...subs.flatMap((s) => {
      // A kept helper's tasks under it, lined up with its icon (13 px a tree line).
      const agent = this.byAddress.get(s.t.address);
      const own = agent ? this.tasks.get(s.t.address) : null;
      return [subRow(t, s, {
        unified: true, listed: this.listed, shown: this.shown, hidden: this.hidden, pl: subPl,
        compact: this.width - pl - 13 * s.lines.length < 205,
        chip: agent ? this.taskView.chip(t, agent, own) : null,
      }), ...(agent ? this.taskView.rows(t, agent, own, { indent: subPl + 13 * s.lines.length, hidden: this.hidden }) : [])];
    })];
  }

  sinceOf(a) {
    return typeof a.since === "number" ? Math.min(a.since, this.now) : 0;
  }

  // `details`: readDetails(a.address), read by agentRows(). `extra`: more options for agentRow().
  row(t, a, pl, subs, helpers, details = readDetails(a.address), extra = {}) {
    const { label, more } = this.labelOf(a);
    const name = nameUnder({ label, more }, a) || a.program?.name || "Agent";
    // Use the short warning and drop the age before squeezing out the name.
    const compactMark = a.status === "blocked" && this.width - pl < 205;
    const machine = a.address.includes("/") ? a.address.split("/")[0] : null;
    const hidden = this.hidden;
    const shownMore = hidden && more ? alias.label(more, a.program?.name) : more;
    const shownMachine = hidden && machine ? alias.machine(machine) : machine;
    // With details the row keeps its time, on the second line, even when the short warning would
    // drop it.
    const since = this.sinceOf(a);
    return agentRow(t, a, {
      unified: true,
      compactMark,
      name: hidden ? alias.label(name, a.program?.name) : name,
      machine: shownMachine,
      tip: [shownMore, shownMachine].filter(Boolean).join(" · "),
      when: details || !compactMark ? since : 0,
      details,
      all: this.all,
      mod: MOD,
      now: this.now,
      hovered: this.hovered === a.address,
      setHovered: (h) => { this.hovered = h; },
      onMenu: (a) => openAgentMenu(MOD, a),
      subs,
      helpers,
      listed: this.listed,
      chip: this.taskView.chip(t, a, this.tasks.get(a.address)),
      pl,
      ...extra,
    });
  }
}
