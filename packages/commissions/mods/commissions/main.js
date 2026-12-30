// Commissions: the questions, decisions and approvals agents wait on, and Hub's flows that need you, as
// cards in the right panel (stack child "commissions", first in `panel-body`; the tab bar's
// Commissions button opens it). Answers go through engine.js deliver(), which reads the terminal
// again right before any key.
//
// Two copies run: the panel, and a 0 px block (`commissions-watch`, props `{ headless: true }`) in
// the work column, which starts with the window, so the waiting count is known before the panel is
// ever opened (a copy starts only the first time it shows). They share this module, so they share
// the cards, today's history and the dismissed cards (`M`), and only one scans at a time.
//
// The scan (`scanLive()`, `hc read` of each blocked agent) runs every 2 s from a timer, only in a
// visible window while an agent is blocked or the panel shows, and for 5 s after that (the engine needs
// 3 s to see a dialog has gone). Never from render(). It publishes shared `commissions`:
// `{ waiting, doneToday }`, written only when one of them changes.
import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, InputState, ScrollHandle } from "gpui-base";
import { theme, shared, setShared, spaces, agents, focused, layout, window, run, checking, props, nextCommand, settings } from "herdr";
import * as C from "./controls.js";
import { scanLive, deliverLive } from "./terminals.js";
import {
  orderCards, keyAction, keepFocus, moveFocus, actionsFor, namesFor, waitingCount, outcome, settle, rollDay, emptyHistory, age, hubCardsFrom,
  panelShown, shouldPoll, sharedValue, sameShared, bodyRows, ribbonOf, hubRequest, hubNamesFor, hubDetail, liveMarks,
} from "./cards.js";

const MOD = "commissions";
const SCAN_MS = 2000, LINGER_MS = 5000, NOTICE_MS = 8000;
const SPARKLE = `mods/${MOD}/sparkle.svg`, PENCIL = `mods/${MOD}/pencil.svg`;
// The guide's serif chain is Iowan Old Style, Palatino, Georgia; font_family() takes one family, so
// the first one the system has (as spaces-sidebar and side-names do).
const serif = () => (!window() || window().platform === "macos" ? "Iowan Old Style" : "Georgia");

// Hub's mark, a text glyph, as the spaces sidebar draws it on a Hub worktree (in t.ansi5).
const HUB_MARK = "❖";

// Shared by both copies (see above). `version` goes up whenever something the panel draws changes.
const M = {
  agentCards: [], history: emptyHistory(Date.now()), dismissed: new Set(), notice: null, error: null,
  busy: null, toHub: new Map(), scanning: false, lastScan: 0, wantedAt: 0, version: 0,
};

// The tag says it: "(Recommended)" comes out of the label wherever it is.
const plain = (label) => squashed(String(label ?? "").replace(/\s*\(recommended\)/gi, ""));
const squashed = (s) => s.replace(/\s+/g, " ").trim();
const clock = (at) => { const d = new Date(at); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };

export default class Commissions extends View {
  init(_props, cx) {
    this.headless = props()?.headless === true;
    this.seen = -1;
    if (!this.headless) {
      this.handle = cx.focus_handle();
      this.scroll = ScrollHandle.new();
      this.input = InputState.new({ placeholder: "Your answer" });
      this.input.on("submit", (_e, cx) => this.sendTyped(cx));
      this.typing = null; // the id of the card whose "Other answer" field is open
      this.focusId = null; // the card the keys act on: only one the person picked (click, Up, Down)
      this.focusedAt = 0;
      this.showHistory = false;
      try { this.scope = localStorage.getItem("scope") === "space" ? "space" : "all"; } catch { this.scope = "all"; }
    }
    if (checking()) return;
    cx.timer.every(SCAN_MS, (cx) => this.tick(cx));
    if (!this.headless) {
      cx.spawn(async (cx) => {
        for (;;) {
          const c = await nextCommand();
          if (c === "focus") this.handle.focus();
          cx.notify();
        }
      });
    }
  }

  close() {
    this.closed = true;
  }

  // ---- scanning and publishing

  wantScan(now) {
    const want = shouldPoll({ agents: agents(), visible: window()?.visible, shown: panelShown(layout()) });
    if (want) M.wantedAt = now;
    return want || now - M.wantedAt < LINGER_MS;
  }

  tick(cx) {
    const now = Date.now();
    const day = rollDay(M.history, now);
    if (day !== M.history) { M.history = day; M.version++; }
    if (M.notice && now - M.notice.at > NOTICE_MS) { M.notice = null; M.version++; }
    // Hub cards whose stamp went stale, and "Sent to Hub" marks that expired, go without a change
    // of shared state to redraw them.
    const hubIds = this.hubCards().map((c) => c.id).join("\n");
    if (hubIds !== M.hubIds) { M.hubIds = hubIds; M.version++; }
    this.pruneMarks(now);
    if (!M.scanning && now - M.lastScan >= SCAN_MS - 300 && this.wantScan(now)) cx.spawn(async (cx) => this.scan(cx));
    else this.publish();
    if (!this.headless && this.seen !== M.version) { this.seen = M.version; cx.notify(); }
  }

  async scan(cx) {
    if (M.scanning || this.closed) return;
    M.scanning = true;
    try {
      M.agentCards = await scanLive();
      M.error = null;
    } catch (e) {
      M.error = `Couldn't read the agents: ${e?.message ?? e}`;
    } finally {
      M.scanning = false;
      M.lastScan = Date.now();
    }
    const ids = new Set([...M.agentCards, ...this.hubCards()].map((c) => c.id));
    M.dismissed = new Set([...M.dismissed].filter((id) => ids.has(id)));
    M.version++;
    this.publish();
    if (!this.headless) { this.seen = M.version; cx.notify(); }
  }

  hubCards() {
    return hubCardsFrom(shared("hub.cards"), Date.now());
  }

  pruneMarks(now) {
    const live = liveMarks(M.toHub, shared("hub.request"), now);
    if (live.size !== M.toHub.size) { M.toHub = live; M.version++; }
  }

  publish() {
    if (checking()) return;
    const v = sharedValue(waitingCount(M.agentCards, this.hubCards(), M.dismissed), M.history.done);
    const now = shared(MOD);
    if (sameShared(now, v)) return;
    setShared(MOD, { ...(now && typeof now === "object" && !Array.isArray(now) ? now : {}), ...v });
  }

  // ---- actions

  act(card, k, cx) {
    if (!card || !k) return;
    if (k.action === "pick") return this.answer(card, k.n, cx, plain(card.options.find((o) => o.n === k.n)?.label));
    if (k.action === "open") return this.openTerminal(card);
    if (k.action === "dismiss") return this.dismiss(card);
    if (k.action === "other") return this.startTyping(card);
    // Hub: a request in shared `hub.request` ({ id, action, at }) the hub mod answers with its own
    // button's action. "approve-merge" only opens Hub's own confirmation dialog (confirmMerge →
    // hub.mergeYes → takeConfirmation); nothing here merges. One slot: a second request before Hub
    // takes the first replaces it. Held back while an answer is on its way. Approve, Approve &
    // merge… and Pause go once per card: the card says "Sent to Hub" until Hub takes it off
    // `hub.cards`. Open in Hub changes nothing, so it can go again.
    const req = hubRequest(card, k.action);
    if (!req || M.busy) return;
    if (req.action !== "open") {
      if (M.toHub.has(card.id)) return;
      M.toHub.set(card.id, req.at);
    }
    setShared("hub.request", req);
    M.version++;
  }

  setFocus(id) {
    if (id !== this.focusId) this.focusedAt = Date.now();
    this.focusId = id;
  }

  answer(card, choice, cx, words) {
    if (M.busy) return;
    M.busy = card.id;
    M.version++;
    cx.spawn(async (cx) => {
      await cx.sleep(0);
      let result = null, error = null;
      try {
        result = await deliverLive(card, choice, (ms) => cx.sleep(ms));
      } catch (e) {
        error = `Couldn't send the answer: ${e?.message ?? e}`;
      }
      M.busy = null;
      if (error) {
        M.notice = { text: error, error: true, at: Date.now() };
      } else {
        // "sent" and "partial" count as delivered; "stale" sent nothing and the card goes.
        M.history = settle(M.history, card, result, Date.now(), words);
        M.agentCards = M.agentCards.filter((c) => c.id !== card.id);
        const note = outcome(result).note;
        M.notice = note ? { text: note, card, at: Date.now() } : null;
        if (this.typing === card.id) this.stopTyping();
      }
      M.version++;
      this.publish();
      cx.notify();
    });
  }

  openTerminal(card) {
    const agent = agents().find((a) => a.address === card.terminal);
    run(agent?.pane ? "agent.focus" : "terminal.peek", { terminal: card.terminal });
  }

  dismiss(card) {
    M.dismissed.add(card.id);
    if (this.typing === card.id) this.stopTyping();
    M.version++;
    this.publish();
  }

  startTyping(card) {
    this.typing = card.id;
    this.setFocus(card.id);
    this.input.set_value("");
    this.input.focus();
  }

  stopTyping() {
    this.typing = null;
    this.input.set_value("");
    this.input.blur();
    this.handle.focus();
  }

  sendTyped(cx) {
    const card = this.shown?.find((c) => c.id === this.typing), text = this.input.value().trim();
    if (!card || !text || card.guard?.delivery !== "send") return;
    this.answer(card, { text }, cx, text);
  }

  setScope(scope) {
    this.scope = scope;
    try { localStorage.setItem("scope", scope); } catch {}
  }

  onKey(e, cx) {
    if (Object.values(e.modifiers ?? {}).some(Boolean)) return;
    if (this.typing) {
      if (e.key === "escape") { cx.stop_propagation(); this.stopTyping(); cx.notify(); }
      return;
    }
    // A held key's repeats do nothing: one press, one answer.
    if (e.is_held) return;
    const list = this.shown ?? [];
    if (e.key === "up" || e.key === "down") {
      const next = moveFocus(list, this.focusId, e.key);
      if (next == null) return;
      this.setFocus(next);
      this.scroll.scroll_to_item(list.findIndex((c) => c.id === next));
      cx.stop_propagation();
      cx.notify();
      return;
    }
    // Only the card the person focused, and no answer key just after the focus moved.
    const k = keyAction(list, this.focusId, e.key, { now: Date.now(), focusedAt: this.focusedAt });
    if (!k) return;
    cx.stop_propagation();
    this.act(list.find((c) => c.id === this.focusId), k, cx);
    cx.notify();
  }

  // ---- drawing

  render(cx) {
    // Nothing starts here: the scan is the timer's (tick()).
    if (this.headless) return div().id("commissions-watch").size(0);
    return C.tabbed(this, cx, this.handle, () => this.draw());
  }

  // The kind's word, and after it the short form of what it is about ("Bash · cat > plan.txt").
  ribbon(t, kind, brief = null, gate = null) {
    const [word, color] = ribbonOf(kind, gate);
    const c = t[color];
    return h_flex().gap(5).items_center().text_color(c)
      .child(svg(SPARKLE).size(11).flex_none())
      .child(div().flex_none().font_family(serif()).text_size(11.5).child(word))
      .when(Boolean(brief), (el) => el.child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.muted).child(`· ${brief}`)));
  }

  // The dialog's body in the terminal's font, every word of it: a line wider than the box is broken
  // onto rows of its own (bodyRows), never cut at the edge. Up to 8 rows show, then the box scrolls
  // and "N more lines" under it says so. The box's height is set from 18 px rows: a scroll area left
  // to size itself came out a row too tall and the card under it a row too short (its last row drawn
  // over the border; seen in Herdr 0.1.21). The rows' width comes from the box's measured width, at
  // 0.7 em a character so rows err narrow; the box scrolls sideways too, so no estimate clips a word.
  body(t, card) {
    const ROW = 18, SHOWN = 8, CHAR = 11.5 * 0.7;
    const cols = Math.floor(((this.bodyWidth || 300) - 16 - 10) / CHAR);
    const rows = bodyRows(card.body, cols), more = rows.length - SHOWN;
    return v_flex().flex_none().gap(3)
      .child(v_flex().id(`body-${card.id}`).flex_none().h(Math.min(SHOWN, rows.length) * ROW + 12).overflow_scrollbar().px(8).py(6).rounded(8).bg(t.raised)
        .font_family(settings()?.font_family ?? "JetBrains Mono").text_size(11.5).text_color(t.foreground)
        .on_size_change((size, cx) => {
          const w = size.width / (settings()?.zoom || 1);
          if (Math.abs(w - (this.bodyWidth ?? 0)) > 2) { this.bodyWidth = w; cx.notify(); }
        })
        .children(rows.map((l) => div().flex_none().h(ROW).whitespace_nowrap().child(l || " "))))
      .when(more > 0, (el) => el.child(div().text_size(11).text_color(t.dim).child(`${more} more ${more === 1 ? "line" : "lines"}: scroll the box`)));
  }

  programIcon(t, p) {
    if (!p?.icon) return null;
    return p.tint ? svg(p.icon).size(14).flex_none().text_color(t.foreground) : image(p.icon).w(14).h(14).flex_none();
  }

  // The frame of a card: a click on it gives the panel the keyboard on this card. Gold while it is
  // the card the keys act on.
  frame(t, card, on) {
    return v_flex().id(`card-${card.id}`).flex_none().p(10).gap(6).rounded(13).bg(t.surface).border_1()
      .border_color(on ? t.accent : t.border)
      .on_click((_e, cx) => { this.setFocus(card.id); this.handle.focus(); cx.notify(); });
  }

  agentCard(t, card, on, names) {
    const key = card.id, a = actionsFor(card), busy = M.busy === card.id;
    // An approval's or a decision's dialog as drawn (the command, the diff): read before any pill.
    const shows = (card.kind === "approval" || card.kind === "decision") && Boolean(card.body);
    const head = h_flex().gap(6).items_center().text_size(11).text_color(t.muted)
      .when(Boolean(card.program?.icon), (el) => el.child(this.programIcon(t, card.program)))
      .child(div().flex_shrink(1).min_w(0).truncate().text_size(12.5).font_medium().text_color(t.foreground).child(names.agent || card.program?.name || "Agent"))
      .when(Boolean(names.space), (el) => el.child(div().flex_shrink(1).min_w(0).truncate().child(`· ${names.space}`)))
      .child(div().flex_1())
      .child(div().flex_none().child(age(Date.now() - (card.since ?? Date.now()))));
    const options = a.options.map((o) => {
      // An approval's or a decision's option says all the screen says under it (`full`).
      const label = plain(o.full ?? o.label);
      const pill = C.control(t, `opt-${key}-${o.n}`, (cx) => this.answer(card, o.n, cx, label), {
        name: `${o.n} ${label}${o.recommended ? ", recommended" : ""}`, still: Boolean(M.busy), hover: (s) => s.bg(t.selected),
      }).justify_start().w_full().min_h(30).px(10).py(6).gap(8).rounded(15).text_size(12).text_color(t.foreground)
        .bg(o.recommended ? t.accent + "10" : t.hover);
      if (o.recommended) pill.border_color(t.accent + "88");
      return pill
        .child(h_flex().size(17).flex_none().items_center().justify_center().rounded_full().border_1().border_color(t.input)
          .text_size(10).text_color(t.muted).child(String(o.n)))
        // A long label wraps: the whole of what an option does is read before it is pressed.
        .child(div().flex_1().min_w(0).whitespace_normal().child(label))
        .when(o.recommended, (el) => el.child(div().flex_none().text_size(10.5).text_color(t.accent).child("recommended")));
    });
    const typing = this.typing === card.id;
    return this.frame(t, card, on)
      .child(head)
      .child(this.ribbon(t, card.kind, shows ? card.brief : null))
      .when(Boolean(card.title), (el) => el.child(div().text_size(13).whitespace_normal().text_color(t.foreground).child(card.title)))
      .when(shows, (el) => el.child(this.body(t, card)))
      .when(!a.options.length && card.options?.length > 0, (el) => el.child(div().text_size(11).text_color(t.dim).child("Answer in the terminal")))
      .when(options.length > 0, (el) => el.child(v_flex().gap(5).children(options)))
      .when(busy, (el) => el.child(h_flex().gap(6).items_center().text_size(11).text_color(t.dim)
        .child(svg(C.chrome("spinner")).size(12).spin(900)).child("Sending…")))
      .when(typing, (el) => el.child(v_flex().gap(6)
        .child(C.field(t, this.input, { place: "panel" }))
        .child(h_flex().gap(6).justify_end()
          .child(C.button(t, `type-cancel-${key}`, "Cancel", () => this.stopTyping(), { place: "panel" }))
          .child(C.button(t, `type-send-${key}`, "Send", (cx) => this.sendTyped(cx), { place: "panel", kind: "primary", still: Boolean(M.busy) })))))
      .child(h_flex().gap(2).items_center()
        .when(a.other && !typing, (el) => el.child(C.tool(t, `other-${key}`, "Other answer…", () => this.startTyping(card), { icon: PENCIL })))
        .child(C.tool(t, `open-${key}`, "Open terminal", () => this.openTerminal(card), { icon: C.chrome("terminal") }))
        .child(div().flex_1())
        .child(C.icon(t, `dismiss-${key}`, C.chrome("x"), "Dismiss (Esc)", () => this.dismiss(card), { place: "row" })));
  }

  // A Hub card: ❖ Hub, its flow and part (aliased under hide names), the ribbon, the title, its PR
  // and CI, then its buttons, each a request to the hub mod (act()).
  hubCard(t, card, on, hidden) {
    const key = card.id, sent = M.toHub.has(card.id), a = actionsFor(card), names = hubNamesFor(card, hidden), detail = hubDetail(card);
    const where = [names.flow, Number.isInteger(card.part) ? `Part ${card.part}` : null].filter(Boolean).join(" · ");
    return this.frame(t, card, on)
      .child(h_flex().gap(6).items_center().text_size(11).text_color(t.muted)
        .child(div().flex_none().text_size(12.5).text_color(t.ansi5).child(HUB_MARK))
        .child(div().flex_none().text_size(12.5).font_medium().text_color(t.foreground).child("Hub"))
        .when(Boolean(where), (el) => el.child(div().flex_shrink(1).min_w(0).truncate().child(`· ${where}`)))
        .child(div().flex_1())
        .child(div().flex_none().child(age(Date.now() - (card.since || Date.now())))))
      .child(this.ribbon(t, card.kind, null, card.gate))
      .when(Boolean(names.title), (el) => el.child(div().text_size(13).whitespace_normal().text_color(t.foreground).child(names.title)))
      .when(Boolean(detail), (el) => el.child(div().text_size(11).text_color(t.muted).child(detail)))
      .child(h_flex().gap(6).items_center().flex_wrap()
        .children(a.hub.map((b) => C.button(t, `hub-${b.action}-${key}`, b.label, (cx) => this.act(card, { action: b.action }, cx),
          { place: "panel", kind: b.primary ? "primary" : undefined, still: Boolean(M.busy) || (sent && b.action !== "openHub") })))
        .when(sent, (el) => el.child(div().text_size(11).text_color(t.muted).child("Sent to Hub")))
        .child(div().flex_1())
        .child(C.icon(t, `dismiss-${key}`, C.chrome("x"), "Dismiss (Esc)", () => this.dismiss(card), { place: "row" })));
  }

  historyView(t, hidden) {
    const items = M.history.items;
    if (!items.length) return C.message(t, "Nothing answered today");
    const spaceName = new Map(spaces().map((s) => [s.id, s.name]));
    return v_flex().id("commissions-history").max_h(180).overflow_y_scrollbar().px(6).gap(2).children(items.map((it, i) => {
      const color = t[ribbonOf(it.kind)[1]];
      const names = namesFor(it, spaceName.get(it.space) ?? it.project, hidden);
      return v_flex().id(`done-${i}`).flex_none().px(8).py(4).gap(1).rounded(7)
        .child(h_flex().gap(7).items_center()
          .child(svg(SPARKLE).size(11).flex_none().text_color(color))
          .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.foreground).child(it.title || names.agent))
          .child(div().flex_none().text_size(11).text_color(t.muted).child(clock(it.at))))
        .child(div().pl(18).truncate().text_size(11).text_color(t.muted)
          .child([names.agent, it.answer].filter(Boolean).join(" · ")))
        .when(Boolean(it.note), (el) => el.child(div().pl(18).text_size(11).text_color(t.muted).child(it.note)));
    }));
  }

  draw() {
    const t = theme(), hidden = Boolean(shared("names.hidden"));
    const space = focused()?.space ?? spaces().find((s) => s.active)?.id ?? null;
    const visible = (list) => list.filter((c) => !M.dismissed.has(c.id));
    const agentCards = visible(M.agentCards), hubCards = visible(this.hubCards());
    const list = orderCards(agentCards, hubCards, this.scope, space);
    const waiting = agentCards.length + hubCards.length;
    this.shown = list;
    // A card gone takes the focus with it: no other card gets the keys until the person picks one.
    this.focusId = keepFocus(list, this.focusId);
    for (const id of M.toHub.keys()) if (!hubCards.some((c) => c.id === id)) M.toHub.delete(id);
    M.toHub = liveMarks(M.toHub, shared("hub.request"), Date.now());
    if (this.typing && !list.some((c) => c.id === this.typing)) this.typing = null;
    const spaceName = new Map(spaces().map((s) => [s.id, s.name]));
    const notice = M.notice;
    const cards = list.map((c) => c.source === "hub" ? this.hubCard(t, c, c.id === this.focusId, hidden)
      : this.agentCard(t, c, c.id === this.focusId, namesFor(c, spaceName.get(c.space), hidden)));
    const empty = list.length ? null : v_flex().items_center().py(26).gap(6)
      .child(svg(SPARKLE).size(17).text_color(t.accent))
      .child(div().text_size(12).text_color(t.dim).child(this.scope === "space" && waiting ? "Nothing waiting in this space" : "Nothing waiting for you"))
      .when(this.scope === "space" && waiting > 0, (el) => el.child(C.link(t, "show-all", `Show all ${waiting}`, () => this.setScope("all"))));
    return v_flex().id("commissions").track_focus(this.handle).size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(12.5)
      .on_key_down((e, cx) => this.onKey(e, cx))
      .child(h_flex().h(40).flex_none().pl(14).pr(8).gap(8).items_center()
        .child(div().flex_1().min_w(0).truncate().font_family(serif()).text_size(17).text_color(t.accent).child("Commissions"))
        .child(C.segmented(t, "commissions-scope", [["space", "This space"], ["all", "All"]], this.scope, (v) => this.setScope(v), { place: "panel" })))
      .child(div().flex_none().px(14).text_size(11).text_color(t.dim).child(`${waiting} waiting · ${M.history.done} done today`))
      .child(h_flex().flex_none().px(14).py(8).gap(6).items_center()
        .child(div().flex_1().h(1).bg(t.accent + "55"))
        .child(svg(SPARKLE).size(9).flex_none().text_color(t.accent))
        .child(div().flex_1().h(1).bg(t.accent + "55")))
      .when(Boolean(M.error), (el) => el.child(C.message(t, M.error, true).flex_none().mx(6).whitespace_normal()))
      .when(Boolean(notice), (el) => el.child(h_flex().flex_none().mx(10).mb(6).gap(6).items_center()
        .child(div().flex_1().min_w(0).whitespace_normal().text_size(12).text_color(notice.error ? t.ansi1 : t.muted).child(notice.text))
        .when(Boolean(notice.card), (el) => el.child(C.tool(t, "notice-open", "Open terminal", () => this.openTerminal(notice.card), { icon: C.chrome("terminal") })))))
      .child(v_flex().id("commissions-list").track_scroll(this.scroll).flex_1().min_h(0).overflow_y_scrollbar().px(10).pb(10).gap(8)
        .children(cards)
        .when(Boolean(empty), (el) => el.child(empty)))
      .when(this.showHistory, (el) => el.child(this.historyView(t, hidden)))
      .child(h_flex().h(32).flex_none().px(8).items_center().border_t_1().border_color(t.border)
        .child(C.tool(t, "commissions-history-toggle", `Done ${M.history.done}`, () => { this.showHistory = !this.showHistory; },
          { icon: C.chrome(this.showHistory ? "chevron-down" : "chevron-right"), on: this.showHistory })));
  }
}
