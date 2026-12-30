import { test } from "node:test";
import assert from "node:assert/strict";
import {
  orderCards, keyFor, actionsFor, canAnswer, canType, namesFor, waitingCount, outcome, settle, rollDay, dayKey,
  msToMidnight, age, hubCardsFrom, hubRequest, hubNamesFor, hubDetail, ribbonOf, liveMarks, HUB_FRESH_MS, HUB_TTL_MS, HUB_GRACE_MS, panelShown, shouldPoll, sharedValue, sameShared, emptyHistory, keyAction, keepFocus, moveFocus, FOCUS_QUIET_MS, bodyRows,
} from "./cards.js";
import * as alias from "./alias.js";

// A dialog card as engine.js toCard() makes it, answerable: its guard holds the dialog's text.
const dialog = (o = {}) => ({
  id: "t1:3:abc", terminal: "t1", space: "s1", kind: "question", agentName: "fix login", program: { key: "claude", name: "Claude Code", agent: true },
  title: "Run the migration?", options: [{ n: 1, label: "Run it", recommended: true }, { n: 2, label: "Not yet", recommended: false }],
  since: 1000, guard: { delivery: "dialog", msg: "Run the migration?", turn: 3, app: "claude", message: null, screen: "Run the migration? 1. Run it 2. Not yet", wizard: false },
  ...o,
});
// A finished turn that ended on a question (classify off): no options, guarded by its message hash.
const prose = (o = {}) => dialog({ id: "t2:p:4", terminal: "t2", options: [], title: "Which branch should I use?",
  guard: { delivery: "send", msg: "", turn: 4, app: "claude", message: 12345, screen: null, wizard: false }, ...o });
// No guard: Codex, a dialog not fully drawn, or a report the screen does not match.
const unguarded = (o = {}) => dialog({ id: "t3:1:s9", terminal: "t3", program: { key: "codex", name: "Codex", agent: true },
  guard: { delivery: "dialog", msg: "", turn: 1, app: "codex", message: null, screen: null, wizard: false }, ...o });
// Hub cards as shared `hub.cards` holds them (hubCards() in the hub mod's board/model.js), after hubCardsFrom().
const hubMerge = (o = {}) => ({ source: "hub", id: "p/03-delivery", kind: "approve-merge", title: "Delivery settings", flow: "03-delivery", part: 1, pr: 12, ci: "pass", since: 1000, ...o });
const hubPlan = (o = {}) => ({ source: "hub", id: "p/02-search", kind: "approve-plan", title: "Plan for search", flow: "02-search", part: null, pr: null, ci: null, since: 500, gate: "plan", ...o });
const hubNeeds = (o = {}) => ({ source: "hub", id: "p/04-db", kind: "needs", title: "Pick a database", flow: "04-db", part: 2, pr: 9, ci: "fail", since: 700, ...o });

test("scope this-space keeps only cards of the focused space", () => {
  const a = dialog({ id: "a", space: "s1" }), b = dialog({ id: "b", space: "s2" }), h = hubPlan({ space: "s2" }), g = hubMerge();
  assert.deepEqual(orderCards([a, b], [h, g], "space", "s1").map((c) => c.id), ["a"]);
  assert.deepEqual(orderCards([a, b], [h, g], "space", "s2").map((c) => c.id), [h.id, "b"]);
  assert.deepEqual(orderCards([a, b], [h, g], "all", "s1").map((c) => c.id).sort(), ["a", "b", g.id, h.id].sort());
});

test("Hub cards come after agent questions of the same age", () => {
  const a = dialog({ id: "a", since: 2000 }), old = dialog({ id: "old", since: 100 }), h = hubMerge({ since: 2000 }), early = hubPlan({ since: 50 });
  assert.deepEqual(orderCards([a, old], [h, early], "all", "s1").map((c) => c.id), [early.id, "old", "a", h.id]);
  // Blocked agents (a dialog) first among cards of the same age, then a finished turn's question.
  const p = prose({ id: "p", since: 2000 });
  assert.deepEqual(orderCards([p, a], [], "all").map((c) => c.id), ["a", "p"]);
});

test("orderCards takes absent inputs and leaves its arguments alone", () => {
  assert.deepEqual(orderCards(null, undefined, "all", null), []);
  const list = [dialog({ id: "b", since: 9 }), dialog({ id: "a", since: 1 })];
  orderCards(list, [], "all");
  assert.deepEqual(list.map((c) => c.id), ["b", "a"]);
});

test("key 2 picks option 2", () => {
  assert.deepEqual(keyFor(dialog(), "2"), { action: "pick", n: 2 });
  assert.deepEqual(keyFor(dialog(), "1"), { action: "pick", n: 1 });
  assert.equal(keyFor(dialog(), "3"), null); // no option 3
  assert.equal(keyFor(dialog(), "0"), null);
  assert.equal(keyFor(dialog(), "a"), null);
  assert.equal(keyFor(null, "1"), null);
});

test("Enter takes the primary action, Escape dismisses", () => {
  assert.deepEqual(keyFor(dialog(), "enter"), { action: "pick", n: 1 }); // the recommended option
  const plain = dialog({ options: [{ n: 1, label: "Yes" }, { n: 2, label: "No", recommended: true }] });
  assert.deepEqual(keyFor(plain, "enter"), { action: "pick", n: 2 });
  assert.deepEqual(keyFor(dialog({ options: [{ n: 1, label: "Yes" }, { n: 2, label: "No" }] }), "enter"), { action: "pick", n: 1 });
  assert.deepEqual(keyFor(prose(), "enter"), { action: "open" });
  assert.deepEqual(keyFor(dialog(), "escape"), { action: "dismiss" });
  assert.deepEqual(keyFor(hubMerge(), "escape"), { action: "dismiss" });
});

test("Enter on a Hub merge card asks for the dialog, not merge", () => {
  assert.deepEqual(keyFor(hubMerge(), "enter"), { action: "confirmMerge" });
  assert.deepEqual(keyFor(hubPlan(), "enter"), { action: "approve" });
  assert.deepEqual(keyFor(hubNeeds(), "enter"), { action: "openHub" });
  for (const k of ["1", "2", "9"]) assert.equal(keyFor(hubMerge(), k), null);
  assert.ok(!JSON.stringify(actionsFor(hubMerge())).includes("\"merge\""));
});

test("cards with no guard get only Open terminal", () => {
  const c = unguarded();
  assert.equal(canAnswer(c), false);
  assert.equal(canType(c), false);
  assert.deepEqual(actionsFor(c), { options: [], other: false, open: true, dismiss: true, primary: "open" });
  for (const k of ["1", "2"]) assert.equal(keyFor(c, k), null);
  assert.deepEqual(keyFor(c, "enter"), { action: "open" });
  // Anything that is not a dialog's whole text is no guard.
  for (const screen of [undefined, 0, 123456, ""]) assert.equal(canAnswer(dialog({ guard: { ...dialog().guard, screen } })), false);
  assert.equal(canAnswer(dialog({ guard: undefined })), false);
  assert.equal(canAnswer(dialog({ program: { key: "x", agent: false } })), false);
});

test("a dialog card with no options is never answered from the panel", () => {
  const c = dialog({ options: [] });
  assert.equal(canAnswer(c), false);
  assert.equal(canType(c), false);
  assert.equal(actionsFor(c).primary, "open");
});

test("a finished turn's question gets Other answer and Open terminal, no options", () => {
  const c = prose();
  assert.equal(canAnswer(c), true);
  assert.equal(canType(c), true);
  assert.deepEqual(actionsFor(c), { options: [], other: true, open: true, dismiss: true, primary: "open" });
  assert.equal(canType(prose({ guard: { ...prose().guard, message: null } })), false);
});

test("Other answer only on prose cards: a dialog with Type something. offers Open terminal instead", () => {
  assert.equal(canType(dialog()), false);
  const free = dialog({ options: [{ n: 1, label: "Postgres" }, { n: 2, label: "SQLite" }, { n: 3, label: "Type something." }] });
  // Typing into a dialog (its number, then text) was not tried in a real window: no Other answer.
  assert.equal(canType(free), false);
  const a = actionsFor(free);
  assert.equal(a.other, false);
  assert.equal(a.open, true);
  assert.deepEqual(a.options.map((o) => o.n), [1, 2, 3]); // the numbered options still answer
  assert.equal(canType({ ...free, kind: "approval" }), false);
  assert.equal(canType(unguarded({ options: free.options })), false);
  assert.equal(canType(prose()), true);
});

test("an answerable dialog's options are its pills", () => {
  const a = actionsFor(dialog());
  assert.deepEqual(a.options.map((o) => o.n), [1, 2]);
  assert.equal(a.primary, "pick");
  assert.equal(a.other, false);
  // Options above 9 have no key and no pill.
  const many = dialog({ options: Array.from({ length: 11 }, (_, i) => ({ n: i + 1, label: `o${i + 1}` })) });
  assert.equal(actionsFor(many).options.length, 9);
  assert.equal(keyFor(many, "9").n, 9);
});

test("hidden names alias space and agent names", () => {
  const c = dialog({ agentName: "fix login redirect", program: { key: "claude", name: "Claude Code" } });
  assert.deepEqual(namesFor(c, "billing-api", false), { agent: "fix login redirect", space: "billing-api" });
  const shown = namesFor(c, "billing-api", true);
  assert.equal(shown.agent, alias.label("fix login redirect", "Claude Code"));
  assert.equal(shown.space, alias.project("billing-api"));
  assert.notEqual(shown.agent, "fix login redirect");
  assert.notEqual(shown.space, "billing-api");
  // A program's own name is no one's name: it stays.
  assert.equal(namesFor(dialog({ agentName: "Claude Code" }), "", true).agent, "Claude Code");
});

test("waiting count covers all spaces", () => {
  const cards = [dialog({ id: "a", space: "s1" }), dialog({ id: "b", space: "s2" }), prose({ id: "c", space: "s3" })];
  assert.equal(waitingCount(cards, [hubMerge()], new Set()), 4);
  assert.equal(waitingCount(cards, [hubMerge()], new Set(["b"])), 3);
  assert.equal(waitingCount(null, null, null), 0);
});

test("deliver results: sent and partial count as delivered, stale drops the card", () => {
  assert.deepEqual(outcome("sent"), { delivered: true, note: null });
  assert.deepEqual(outcome("partial"), { delivered: true, note: "Number sent; check the terminal" });
  assert.deepEqual(outcome("stale"), { delivered: false, note: "Resolved in terminal" });
  assert.notEqual(outcome("partial").note, outcome("stale").note);
  assert.deepEqual(outcome(undefined), { delivered: false, note: "Resolved in terminal" });
});

test("settle records a delivered card in today's history and drops a stale one", () => {
  const now = new Date(2026, 11, 31, 10, 0).getTime();
  let h = emptyHistory(now);
  h = settle(h, dialog({ id: "a" }), "sent", now, "Run it");
  assert.equal(h.done, 1);
  assert.deepEqual(h.items.map((i) => [i.id, i.note, i.answer]), [["a", null, "Run it"]]);
  h = settle(h, dialog({ id: "b" }), "partial", now + 1, "Not yet");
  assert.equal(h.done, 2);
  assert.equal(h.items[0].id, "b"); // newest first
  assert.equal(h.items[0].note, "Number sent; check the terminal");
  const before = h;
  h = settle(h, dialog({ id: "c" }), "stale", now + 2);
  assert.equal(h.done, 2);
  assert.equal(h.items.length, 2);
  assert.deepEqual(h.gone, { c: "Resolved in terminal" });
  assert.equal(before.gone.c, undefined); // a new object, the old one unchanged
});

test("today's count and history reset at local midnight", () => {
  const evening = new Date(2026, 11, 31, 23, 59).getTime(), next = new Date(2027, 0, 1, 0, 1).getTime();
  let h = settle(emptyHistory(evening), dialog(), "sent", evening);
  assert.equal(rollDay(h, evening), h);
  h = rollDay(h, next);
  assert.equal(h.done, 0);
  assert.deepEqual(h.items, []);
  assert.equal(h.day, dayKey(next));
  assert.notEqual(dayKey(evening), dayKey(next));
  assert.equal(msToMidnight(new Date(2026, 11, 31, 23, 0).getTime()), 3600000);
  // settle on a new day starts from zero
  const late = settle(settle(emptyHistory(evening), dialog({ id: "x" }), "sent", evening), dialog({ id: "y" }), "sent", next);
  assert.equal(late.done, 1);
});

test("the shared value has the status row's shape and is written only when it changes", () => {
  const v = sharedValue(3, 12);
  assert.deepEqual(v, { waiting: 3, doneToday: 12 });
  assert.equal(sameShared(v, { waiting: 3, doneToday: 12 }), true);
  assert.equal(sameShared(v, { waiting: 2, doneToday: 12 }), false);
  assert.equal(sameShared(v, undefined), false);
});

test("the panel is shown when the panel is open on the commissions child", () => {
  const tree = (hidden, active) => ({ id: "root", children: [{ id: "panel", hidden, children: [{ id: "panel-body", active, children: [{ id: "commissions" }] }] }] });
  assert.equal(panelShown(tree(false, "commissions")), true);
  assert.equal(panelShown(tree(true, "commissions")), false);
  assert.equal(panelShown(tree(false, "files")), false);
  assert.equal(panelShown(null), false);
});

test("the scan runs only in a visible window, while an agent is blocked or the panel shows", () => {
  const blocked = [{ status: "idle" }, { status: "blocked" }], calm = [{ status: "working" }, { status: "done" }];
  assert.equal(shouldPoll({ agents: blocked, visible: true, shown: false }), true);
  // A hidden window scans nothing, for a blocked agent too (nobody sees the count meanwhile).
  assert.equal(shouldPoll({ agents: blocked, visible: false, shown: false }), false);
  assert.equal(shouldPoll({ agents: blocked, visible: undefined, shown: true }), false);
  assert.equal(shouldPoll({ agents: calm, visible: true, shown: true }), true);
  assert.equal(shouldPoll({ agents: calm, visible: true, shown: false }), false);
  assert.equal(shouldPoll({ agents: calm, visible: false, shown: true }), false);
  assert.equal(shouldPoll({ agents: null, visible: undefined, shown: true }), false);
});

test("shared hub.cards: absent means no Hub cards", () => {
  const now = 50_000_000;
  for (const v of [undefined, null, {}, "x", 3, [{ id: "m", kind: "needs" }], { cards: [{ id: "m", kind: "needs" }] }]) assert.deepEqual(hubCardsFrom(v, now), []);
  const got = hubCardsFrom({ at: now - 1000, cards: [{ id: "m", kind: "approve-merge", since: 5 }, { id: "n", kind: "needs" }, { id: "p", kind: "approve-plan", since: 7 },
    { id: "x", kind: "other" }, { id: "old", kind: "merge" }, { id: "old2", kind: "plan" }, { kind: "needs" }, null] }, now);
  assert.deepEqual(got.map((c) => [c.id, c.source, c.since]), [["m", "hub", 5], ["n", "hub", 0], ["p", "hub", 7]]);
});

test("Hub cards a restart left in shared.json, with no Hub stamping them, do not show", () => {
  const now = 50_000_000, cards = [{ id: "m", kind: "needs" }];
  assert.equal(hubCardsFrom({ at: now - HUB_FRESH_MS, cards }, now).length, 1);
  assert.deepEqual(hubCardsFrom({ at: now - HUB_FRESH_MS - 1, cards }, now), []);
  assert.deepEqual(hubCardsFrom({ at: now + 120_000, cards }, now), []); // from the future
  assert.deepEqual(hubCardsFrom({ at: "x", cards }, now), []);
  assert.equal(HUB_FRESH_MS, 180000); // three of Hub's one-minute heartbeats
});

test("Sent to Hub marks expire, and go when Hub no longer holds the request", () => {
  const now = 9_000_000, marks = new Map([["a", now - 1000], ["b", now - HUB_GRACE_MS - 1], ["c", now - HUB_TTL_MS - 1], ["d", now - 60_000]]);
  // Hub still holds b's request: it stays; d's was taken (or replaced) a while ago: it goes; c is too old.
  const live = liveMarks(marks, { id: "b", action: "approve", at: now - HUB_GRACE_MS - 1 }, now);
  assert.deepEqual([...live.keys()], ["a", "b"]);
  // Held, but past the TTL: gone, as Hub ignores it.
  assert.deepEqual([...liveMarks(new Map([["c", now - HUB_TTL_MS - 1]]), { id: "c", at: now - HUB_TTL_MS - 1 }, now).keys()], []);
  // Another request in the slot (replaced): the old mark goes after the grace period.
  assert.deepEqual([...liveMarks(new Map([["b", now - 10_000]]), { id: "b", at: now - 1 }, now).keys()], []);
  assert.equal(liveMarks(null, null, now).size, 0);
});

test("a card's age", () => {
  assert.equal(age(5000), "now");
  assert.equal(age(NaN), "now");
  assert.equal(age(4 * 60000), "4m");
  assert.equal(age(125 * 60000), "2h");
  assert.equal(age(3 * 1440 * 60000), "3d");
});

test("an approval or decision with no body offers Open terminal only", () => {
  for (const kind of ["approval", "decision"]) {
    const a = actionsFor(dialog({ kind, body: null }));
    assert.deepEqual([a.options, a.other, a.open, a.primary], [[], false, true, "open"], kind);
    assert.equal(keyFor(dialog({ kind, body: "  " }), "1"), null);
    assert.equal(actionsFor(dialog({ kind, body: "$ npm test" })).options.length, 2);
  }
  // A question's title is what it asks: its options stay without a body.
  assert.equal(actionsFor(dialog({ kind: "question", body: null })).options.length, 2);
});

test("keys act only on the focused card, never on a held key or within the quiet time", () => {
  const list = [dialog({ id: "a" }), dialog({ id: "b" })];
  const calm = { now: 5000, focusedAt: 1000 };
  assert.equal(keyAction(list, null, "enter", calm), null, "no focus: nothing");
  assert.equal(keyAction(list, "gone", "1", calm), null, "a focus on a card no longer shown: nothing");
  assert.deepEqual(keyAction(list, "b", "2", calm), { action: "pick", n: 2 });
  assert.equal(keyAction(list, "b", "2", { ...calm, held: true }), null, "a held key's repeats do nothing");
  assert.equal(keyAction(list, "b", "enter", { now: 1400, focusedAt: 1000 }), null, "Enter right after the focus moved");
  assert.equal(keyAction(list, "b", "1", { now: 1000 + FOCUS_QUIET_MS - 1, focusedAt: 1000 }), null);
  assert.deepEqual(keyAction(list, "b", "1", { now: 1000 + FOCUS_QUIET_MS, focusedAt: 1000 }), { action: "pick", n: 1 });
  assert.deepEqual(keyAction(list, "b", "escape", { now: 1100, focusedAt: 1000 }), { action: "dismiss" });
});

test("an approval with words under no option offers Open terminal only", () => {
  const a = actionsFor(dialog({ kind: "approval", body: "rm -rf build", loose: true }));
  assert.deepEqual([a.options, a.primary], [[], "open"]);
  assert.equal(actionsFor(dialog({ kind: "approval", body: "rm -rf build", loose: false })).options.length, 2);
});

test("a long body line is broken into rows that give it back whole", () => {
  const long = `rm -rf ${"a/".repeat(40)}THE-TAIL`;
  const rows = bodyRows(`short\n${long}`, 20);
  assert.equal(rows[0], "short");
  assert.ok(rows.slice(1).every((r) => r.length <= 20));
  assert.equal(rows.slice(1).join(""), long);
  assert.ok(rows.at(-1).endsWith("THE-TAIL"));
  // Wide characters take two cells; blank lines stay rows.
  assert.deepEqual(bodyRows("日本語テキスト\n\nx", 8), ["日本語テ", "キスト", "", "x"]);
  // Every character past ASCII counts as two, so rows err narrow.
  assert.deepEqual(bodyRows("é".repeat(8), 8), ["éééé", "éééé"]);
});

test("the focus never slides to another card", () => {
  const list = [dialog({ id: "a" }), dialog({ id: "b" })];
  assert.equal(keepFocus(list, "b"), "b");
  assert.equal(keepFocus(list, "gone"), null);
  assert.equal(keepFocus([], "a"), null);
  assert.equal(moveFocus(list, null, "down"), "a");
  assert.equal(moveFocus(list, null, "up"), "b");
  assert.equal(moveFocus(list, "a", "down"), "b");
  assert.equal(moveFocus(list, "b", "down"), "b");
  assert.equal(moveFocus([], "a", "down"), null);
});

test("a Hub card's buttons write hub.request in the brief's shape", () => {
  const now = 42;
  assert.deepEqual(hubRequest(hubMerge(), "confirmMerge", now), { id: "p/03-delivery", action: "approve-merge", at: 42, since: 1000 });
  // An approval names its gate (spec and plan share the id) and the card's since.
  assert.deepEqual(hubRequest(hubPlan(), "approve", now), { id: "p/02-search", action: "approve", at: 42, since: 500, gate: "plan" });
  assert.deepEqual(hubRequest(hubPlan({ gate: "spec" }), "approve", now), { id: "p/02-search", action: "approve", at: 42, since: 500, gate: "spec" });
  for (const c of [hubMerge(), hubPlan(), hubNeeds()]) {
    assert.deepEqual(hubRequest(c, "pause", now), { id: c.id, action: "pause", at: 42, since: c.since });
    assert.deepEqual(hubRequest(c, "openHub", now), { id: c.id, action: "open", at: 42, since: c.since });
  }
  // Only the card's own action: no approve on a merge card, no merge on a plan or needs card.
  assert.equal(hubRequest(hubMerge(), "approve", now), null);
  assert.equal(hubRequest(hubPlan(), "confirmMerge", now), null);
  assert.equal(hubRequest(hubNeeds(), "confirmMerge", now), null);
  assert.equal(hubRequest(hubNeeds(), "approve", now), null);
  assert.equal(hubRequest(hubMerge(), "merge", now), null);
  assert.equal(hubRequest(dialog(), "approve", now), null); // an agent card never writes hub.request
});

test("a Hub card's buttons and words", () => {
  const labels = (c) => actionsFor(c).hub.map((b) => [b.action, b.label, b.primary]);
  assert.deepEqual(labels(hubMerge()), [["confirmMerge", "Approve & merge…", true], ["pause", "Pause", false], ["openHub", "Open in Hub", false]]);
  assert.deepEqual(labels(hubPlan()), [["approve", "Approve", true], ["pause", "Pause", false], ["openHub", "Open in Hub", false]]);
  assert.deepEqual(labels(hubNeeds()), [["openHub", "Open in Hub", true], ["pause", "Pause", false]]);
  assert.deepEqual(ribbonOf("approve-plan"), ["Approve plan", "ansi5"]);
  assert.deepEqual(ribbonOf("approve-plan", "plan"), ["Approve plan", "ansi5"]);
  assert.deepEqual(ribbonOf("approve-plan", "spec"), ["Approve spec", "ansi5"]);
  assert.deepEqual(ribbonOf("approve-merge"), ["Ready to merge", "ansi2"]);
  assert.deepEqual(ribbonOf("needs"), ["Needs you", "muted"]);
  assert.deepEqual(ribbonOf("approval"), ["Approval", "blocked"]);
  assert.equal(hubDetail(hubMerge()), "PR #12 · Checks passed");
  assert.equal(hubDetail(hubNeeds()), "PR #9 · Checks failed");
  assert.equal(hubDetail(hubNeeds({ ci: "pending" })), "PR #9 · Checks running");
  assert.equal(hubDetail(hubPlan()), "");
  assert.equal(hubDetail(hubNeeds({ pr: null, ci: null, part: undefined })), "");
});

test("hidden names alias a Hub card's flow and title", () => {
  const c = hubMerge();
  assert.deepEqual(hubNamesFor(c, false), { title: "Delivery settings", flow: "03-delivery" });
  const shown = hubNamesFor(c, true);
  assert.equal(shown.title, alias.title("Delivery settings"));
  assert.notEqual(shown.title, "Delivery settings");
  assert.match(shown.flow, /^03-[a-z-]+$/); // the number stays, the words are made up
  assert.ok(!shown.flow.includes("delivery"));
  assert.equal(hubNamesFor(c, true).flow, shown.flow); // the same every time
  assert.deepEqual(hubNamesFor(hubNeeds({ title: "", flow: "" }), true), { title: "", flow: "" });
});
