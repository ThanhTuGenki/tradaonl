// The Commissions panel's rules, without Herdr: which cards show and in which order, what each card
// lets the person do, what a key does, the names a card shows while hide names is on, today's
// history and the figures the panel publishes. Pure functions, tested in cards.test.mjs.
//
// Two kinds of card. An agent card is engine.js toCard()'s: { id, terminal, space, kind:
// "question" | "decision" | "approval", agentName, program, title, options, since, guard }. A Hub
// card comes from shared `hub.cards` (written by the hub mod, hubCards() in its board/model.js):
// `{ at, cards }`, each card { id (the board row's key), kind: "approve-plan" | "approve-merge" |
// "needs", title, flow, part, pr, ci, since, gate }, plus `source: "hub"` here. Its buttons write
// shared `hub.request` ({ id, action, at, since, gate? }, hubRequest()). A Hub merge is never done from here: its primary action is "confirmMerge", the
// request "approve-merge", which only opens the hub mod's own confirmation dialog.
import * as alias from "./alias.js";

const isHub = (card) => card?.source === "hub";

// Shared `hub.cards` (`{ at, cards }`), as Hub cards. Hub stamps it at least every minute while it
// runs (HEARTBEAT_MS in the hub mod's board/panel.js), so a stamp older than HUB_FRESH_MS, three of
// those, means no Hub runs: shared.json keeps the last session's cards over a restart, and they must
// not show. No stamp (absent, the old bare list, no hub mod yet): none. A card needs an id and a
// kind this panel knows.
export const HUB_KINDS = new Set(["approve-plan", "approve-merge", "needs"]);
export const HUB_FRESH_MS = 3 * 60000;
export function hubCardsFrom(value, now = Date.now()) {
  if (!value || typeof value !== "object" || !Array.isArray(value.cards)) return [];
  const at = Number(value.at);
  if (!Number.isFinite(at) || now - at > HUB_FRESH_MS || at > now + 60000) return [];
  return value.cards.filter((c) => c && typeof c.id === "string" && HUB_KINDS.has(c.kind))
    .map((c) => ({ ...c, source: "hub", since: Number.isFinite(c.since) ? c.since : 0 }));
}

// The Hub cards marked "Sent to Hub" (card id -> the `at` of its request). A mark goes when Hub no
// longer holds that request in `hub.request` (taken, refused, replaced by another) once HUB_GRACE_MS
// has passed since it was sent (time for Hub to act and read status, so the card leaves first), and
// in any case after HUB_TTL_MS, the age past which Hub ignores a request (MERGE_TTL_MS in the hub
// mod). A cancelled merge dialog or an ignored request thus never leaves a card still.
export const HUB_TTL_MS = 120000, HUB_GRACE_MS = 5000;
export function liveMarks(marks, request, now = Date.now()) {
  const out = new Map();
  for (const [id, at] of marks ?? []) {
    if (now - at > HUB_TTL_MS) continue;
    const held = request && typeof request === "object" && request.id === id && request.at === at;
    if (held || now - at <= HUB_GRACE_MS) out.set(id, at);
  }
  return out;
}

// The ribbon of each kind: its word and the name of its theme color (docs/agents/design.md,
// "Colors"). Hub's "needs" (a question, a hold) is neutral: Hub can't say how urgent it is.
const RIBBONS = {
  question: ["Question", "accent"],
  decision: ["Decision", "done"],
  approval: ["Approval", "blocked"],
  "approve-plan": ["Approve plan", "ansi5"],
  "approve-spec": ["Approve spec", "ansi5"],
  "approve-merge": ["Ready to merge", "ansi2"],
  needs: ["Needs you", "muted"],
};
// A Hub approval of the spec gate says so: "Approve spec".
export const ribbonOf = (kind, gate = null) => RIBBONS[kind === "approve-plan" && gate === "spec" ? "approve-spec" : kind] ?? RIBBONS.question;

// A Hub card's button as the request it writes in shared `hub.request`: { id, action, at, since },
// with action "approve" (approve-plan cards, plus the card's `gate`: spec and plan share the id),
// "approve-merge" (approve-merge cards: Hub opens its merge dialog), "pause" or "open" (every Hub
// card). `since` is the card's: Hub refuses the request when the flow changed since. Null for
// anything else, and for an agent card.
const HUB_REQUEST = { approve: "approve", confirmMerge: "approve-merge", pause: "pause", openHub: "open" };
export function hubRequest(card, action, now = Date.now()) {
  if (!isHub(card) || !HUB_REQUEST[action]) return null;
  if (action === "approve" && card.kind !== "approve-plan") return null;
  if (action === "confirmMerge" && card.kind !== "approve-merge") return null;
  const req = { id: card.id, action: HUB_REQUEST[action], at: now, since: card.since ?? 0 };
  return action === "approve" ? { ...req, gate: card.gate ?? null } : req;
}

// The line under a Hub card's title: its PR and what CI said, when Hub knows them.
const CI_WORDS = { pass: "Checks passed", fail: "Checks failed", pending: "Checks running" };
export function hubDetail(card) {
  return [Number.isInteger(card?.pr) ? `PR #${card.pr}` : null, CI_WORDS[card?.ci] ?? null].filter(Boolean).join(" · ");
}

// A Hub card's title and flow as it shows them. Both are project data: while hide names is on
// (`hidden`) the title is an alias.title() and the flow keeps its number with made-up words
// ("03-cache-layer"), the same for the same flow every time.
export function hubNamesFor(card, hidden) {
  const title = String(card?.title ?? ""), flow = String(card?.flow ?? "");
  if (!hidden) return { title, flow };
  const words = (s) => alias.title(s).toLowerCase().replace(/ /g, "-");
  const m = /^(\d+)-(.+)$/.exec(flow);
  return { title: alias.title(title), flow: !flow ? "" : m ? `${m[1]}-${words(m[2])}` : words(flow) };
}

// What the panel shows: the cards of the focused space (`scope` "space") or of every space ("all"),
// the ones waiting longest first. Among cards of the same age a blocked agent's dialog comes first,
// then a finished turn's question, then Hub's cards. A Hub card without a space shows only in "all".
export function orderCards(agentCards, hubCards, scope = "all", space = null) {
  const rank = (c) => (isHub(c) ? 2 : c.guard?.delivery === "send" ? 1 : 0);
  const all = [...(agentCards ?? []), ...(hubCards ?? [])].filter((c) => c && (scope !== "space" || (c.space != null && c.space === space)));
  return all.sort((a, b) => (a.since ?? 0) - (b.since ?? 0) || rank(a) - rank(b));
}

// Whether the engine would send this card's answer from the panel: deliver() checks it again right
// before any key. A finished turn's question is guarded by the hash of its last message; a dialog
// by its whole text (`guard.screen`, a string) and its options. A card whose guard.screen is null
// (Codex, a dialog not fully drawn, a report that does not match the screen) has no guard.
export function canAnswer(card) {
  if (!card || isHub(card) || !card.guard || card.program?.agent === false) return false;
  if (card.guard.delivery === "send") return Boolean(card.guard.message);
  return typeof card.guard.screen === "string" && card.guard.screen !== "" && (card.options?.length ?? 0) > 0;
}

// Typed text ("Other answer…"): only a finished turn's question (prose, `delivery: "send"`), typed at
// the agent's prompt. A question dialog's "Type something." entry would need its number pressed and
// then text typed into the dialog, a path not tried in a real window yet: such a card offers Open
// terminal for it (its numbered options still work). Never a permission prompt.
export function canType(card) {
  return canAnswer(card) && card.guard.delivery === "send";
}

// What a card offers. `options`: its option pills (1 to 9), only when the engine would send them.
// `primary`: what Enter does: "pick" (the recommended option, else the first), "open" (Open
// terminal), or for a Hub card "approve", "confirmMerge" or "openHub"; `hub`: a Hub card's buttons.
// An approval or a decision with nothing to show of what it is about (no `body`: the command, the
// diff) offers Open terminal only: no Yes on a title alone. So does one with words among its
// options that belong to no option (`loose`): the card could not show them.
export const blind = (card) => (card?.kind === "approval" || card?.kind === "decision") && card.guard?.delivery !== "send"
  && (!String(card.body ?? "").trim() || card.loose === true);

// The body's lines broken to `cols` cells (every character past ASCII counts as two, so a row errs
// narrow; the box scrolls sideways too, should a row still not fit), so a long line is
// shown whole on rows of its own rather than cut at the box's edge, broken after a space where it
// can be. Joined, a line's rows give the line back.
const cells = (ch) => (ch.codePointAt(0) > 0x7e ? 2 : 1);
export function bodyRows(body, cols) {
  const width = Math.max(8, Math.floor(cols) || 8), rows = [];
  for (const line of String(body ?? "").split("\n")) {
    let row = [];
    const used = (r) => r.reduce((n, ch) => n + cells(ch), 0);
    for (const ch of line) {
      if (row.length && used(row) + cells(ch) > width) {
        // Break after the row's last space when it is in the row's second half, else mid-word.
        const space = row.lastIndexOf(" ");
        const cut = space >= row.length / 2 ? space + 1 : row.length;
        rows.push(row.slice(0, cut).join(""));
        row = row.slice(cut);
      }
      row.push(ch);
    }
    rows.push(row.join(""));
  }
  return rows;
}
export function actionsFor(card) {
  if (isHub(card)) {
    // "…" on Approve & merge: Hub asks in its dialog first (design.md, "Wording").
    const main = card.kind === "approve-merge" ? ["confirmMerge", "Approve & merge…"] : card.kind === "approve-plan" ? ["approve", "Approve"] : ["openHub", "Open in Hub"];
    const hub = [{ action: main[0], label: main[1], primary: true }, { action: "pause", label: "Pause", primary: false }];
    if (main[0] !== "openHub") hub.push({ action: "openHub", label: "Open in Hub", primary: false });
    return { options: [], other: false, open: false, dismiss: true, primary: main[0], hub };
  }
  if (blind(card)) return { options: [], other: false, open: true, dismiss: true, primary: "open" };
  const dialog = canAnswer(card) && card.guard.delivery !== "send";
  const options = dialog ? card.options.filter((o) => Number.isInteger(o.n) && o.n >= 1 && o.n <= 9) : [];
  return { options, other: canType(card), open: true, dismiss: true, primary: options.length ? "pick" : "open" };
}

// A key pressed while the panel has the keyboard, for the focused card: 1 to 9 picks that option,
// Enter takes the primary action, Escape dismisses. Null: the key does nothing.
export function keyFor(card, key) {
  if (!card) return null;
  if (key === "escape") return { action: "dismiss" };
  const a = actionsFor(card);
  if (key === "enter") {
    if (a.primary !== "pick") return { action: a.primary };
    return { action: "pick", n: (a.options.find((o) => o.recommended) ?? a.options[0]).n };
  }
  if (/^[1-9]$/.test(key ?? "")) {
    const n = Number(key);
    return a.options.some((o) => o.n === n) ? { action: "pick", n } : null;
  }
  return null;
}

// The keys' focus. Only a card the person put the focus on (a click, Up or Down) takes keys:
// when it goes, the focus goes with it (null, no gold border) and never slides to another card.
export const FOCUS_QUIET_MS = 500;
export const keepFocus = (list, focusId) => (focusId != null && (list ?? []).some((c) => c.id === focusId) ? focusId : null);
// Up or Down from the focus (none: the first card for Down, the last for Up). Null: no cards.
export function moveFocus(list, focusId, key) {
  const n = (list ?? []).length;
  if (!n) return null;
  const i = list.findIndex((c) => c.id === focusId);
  const next = i < 0 ? (key === "up" ? n - 1 : 0) : Math.min(n - 1, Math.max(0, i + (key === "up" ? -1 : 1)));
  return list[next].id;
}
// What a key does, with the focus as it is: nothing without a focused card shown, nothing for a
// key held down (its repeats), and no answer (Enter, 1 to 9) in the FOCUS_QUIET_MS after the focus
// moved, so a key meant for one card can't land on the next. Escape still dismisses.
export function keyAction(list, focusId, key, { held = false, now = 0, focusedAt = 0 } = {}) {
  if (held) return null;
  const card = (list ?? []).find((c) => c.id === focusId);
  if (!card) return null;
  if ((key === "enter" || /^[1-9]$/.test(key ?? "")) && now - focusedAt < FOCUS_QUIET_MS) return null;
  return keyFor(card, key);
}

// The agent's and the space's names as the card shows them. `agentName` is raw (the engine never
// aliases); while hide names is on (`hidden`) both go through alias.js, as every mod draws them.
export function namesFor(card, spaceName, hidden) {
  const agent = String(card?.agentName ?? "");
  const space = String(spaceName ?? card?.project ?? "");
  if (!hidden) return { agent, space };
  return { agent: alias.label(agent, card?.program?.name), space: alias.project(space) };
}

// The cards waiting, in every space: what the tab button and the status row count.
export function waitingCount(agentCards, hubCards, dismissed) {
  const off = dismissed ?? new Set();
  return [...(agentCards ?? []), ...(hubCards ?? [])].filter((c) => c && !off.has(c.id)).length;
}

// What deliver()'s answer means for the panel. "sent": done. "partial": the number went but Enter
// was held back; it counts as delivered, and the person should look at the terminal (never
// "resolved in terminal"). "stale" (or anything else): nothing was sent, the dialog changed or went.
export function outcome(result) {
  if (result === "sent") return { delivered: true, note: null };
  if (result === "partial") return { delivered: true, note: "Number sent; check the terminal" };
  return { delivered: false, note: "Resolved in terminal" };
}

// Today's history, in memory only: { day, done, items (newest first), gone (card id -> note, for a
// card that went stale) }.
const pad = (n) => String(n).padStart(2, "0");
export const dayKey = (now) => { const d = new Date(now); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
export const msToMidnight = (now) => { const d = new Date(now); d.setHours(24, 0, 0, 0); return d.getTime() - now; };
export const emptyHistory = (now) => ({ day: dayKey(now), done: 0, items: [], gone: {} });
export const rollDay = (h, now) => (h && h.day === dayKey(now) ? h : emptyHistory(now));
const KEEP = 100;

// A card's answer came back from deliver() (or a Hub action went): a new history. `answer`: the
// words that went, for the history row.
export function settle(history, card, result, now, answer = null) {
  const h = rollDay(history, now), { delivered, note } = outcome(result);
  if (!delivered) return { ...h, gone: { ...h.gone, [card.id]: note } };
  const item = { id: card.id, kind: card.kind, title: card.title ?? "", agentName: card.agentName ?? "", program: card.program ?? null,
    space: card.space ?? null, project: card.project ?? null, answer, note, at: now };
  return { ...h, done: h.done + 1, items: [item, ...h.items].slice(0, KEEP) };
}

// How long a card has waited, at the end of its header: "now", "4m", "2h", "3d".
export function age(ms) {
  if (!Number.isFinite(ms) || ms < 60000) return "now";
  const m = Math.floor(ms / 60000);
  return m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`;
}

// The shared `commissions` value. The status row reads `shared("commissions")?.doneToday`
// (hide-names/status-parts.js) and the tab button `shared("commissions")?.waiting`.
export const sharedValue = (waiting, doneToday) => ({ waiting, doneToday });
export const sameShared = (a, b) => Boolean(a && b) && a.waiting === b.waiting && a.doneToday === b.doneToday;

function find(node, id) {
  if (!node || typeof node !== "object") return null;
  if (node.id === id) return node;
  for (const child of node.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The right panel is open on the commissions child of `panel-body`.
export function panelShown(tree) {
  const panel = find(tree, "panel"), body = find(panel, "panel-body");
  return Boolean(panel && !panel.hidden && body?.active === "commissions");
}

// Scan only in a visible window, and there only while an agent is blocked or the panel shows. Hidden,
// nothing scans (a blocked agent too: Herdr's own toast and sound say it needs you); the first tick
// after the window shows again scans, so the count catches up within SCAN_MS.
export function shouldPoll({ agents, visible, shown }) {
  if (visible !== true) return false;
  return shown === true || (agents ?? []).some((a) => a?.status === "blocked");
}
