// Hub's actions as Commissions cards: shared `hub.cards` (hubCards() in board/model.js) and the
// request channel shared `hub.request` (takeRequest() in main.js, requestFor() in board/panel.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as model from "../mods/hub/board/model.js";
import * as panel from "../mods/hub/board/panel.js";
import { runInNewContext } from "node:vm";
import { events } from "../../../docs/tests/mod-view.mjs";

const { sections, hubCards } = model;
const { requestFor, MERGE_TTL_MS } = panel;

const UPDATED = "2026-12-30T10:00:00.000Z";
const proj = (o = {}) => ({ name: "p", github: "o/r", auto_merge: true, require_checks: true, base_branch: "main", repos: ["/code/repo"], items: [], flows: [], ...o });
const flow = (o = {}) => ({
  id: "01-x", title: "X", level: "medium", phase: "build", status: "active",
  approvals: { spec: null, plan: "t" }, parts: [{ n: 1, title: "A", branch: "b", pr: null, state: "doing", review_rounds: 0 }],
  current_part: 1, next_action: "Build part 1", waiting_for: null, dir: "/h/p/flows/01-x", updated: UPDATED, ...o,
});
const planFlow = () => flow({ id: "02-plan", title: "Plan me", phase: "plan", status: "needs-you", approvals: { spec: null, plan: null }, waiting_for: "Approve the plan", parts: [] });
const mergeFlow = () => flow({ id: "03-merge", title: "Merge me", phase: "pr", parts: [{ n: 1, title: "A", branch: "b", pr: 7, state: "pr", review_rounds: 0 }] });
const blockedFlow = () => flow({ id: "04-blocked", title: "Stuck", status: "blocked", waiting_for: "Which database?", current_part: 1 });
const facts = (o = {}) => ({ state: "OPEN", headRefOid: "abc123", headRefName: "b", baseRefName: "main", isCrossRepository: false, title: "Add A", checks: "passing", mergeable: true, ...o });
const entry = (o = {}) => ({ project: "p", flow: "03-merge", part: 1, pr: 7, facts: facts(), events: [], ...o });
const STATUS = { projects: [proj({ flows: [flow(), planFlow(), mergeFlow(), blockedFlow()] })] };
const CHECK = { flows: [entry()] };

test("hubCards maps needs rows", () => {
  const cards = hubCards(sections(STATUS, CHECK));
  const since = Date.parse(UPDATED);
  assert.deepEqual(cards, [
    { id: "p/02-plan", kind: "approve-plan", title: "Plan me", flow: "02-plan", part: null, pr: null, ci: null, since },
    { id: "p/03-merge", kind: "approve-merge", title: "Merge me", flow: "03-merge", part: 1, pr: 7, ci: "pass", since },
    { id: "p/04-blocked", kind: "needs", title: "Stuck", flow: "04-blocked", part: 1, pr: null, ci: null, since },
  ]);
  // The running flow (01-x) is not in NEEDS YOU, so it is no card; neither are quick items.
  assert.ok(!cards.some((c) => c.flow === "01-x"));
});

test("hubCards: a card's PR and CI come from pr-check; rows Hub couldn't read are no cards", () => {
  const failing = flow({ id: "05-held", status: "needs-you", waiting_for: "Comment from x needs you", phase: "pr",
    parts: [{ n: 2, title: "B", branch: "c", pr: 9, state: "pr", review_rounds: 0 }], current_part: 2 });
  const s = sections({ projects: [proj({ flows: [failing, { id: "06-bad", error: "x: broken" }] }), { name: "q", error: "y: gone" }] },
    { flows: [entry({ flow: "05-held", part: 2, pr: 9, facts: facts({ headRefName: "c", checks: "failing" }) })] });
  assert.deepEqual(hubCards(s), [{ id: "p/05-held", kind: "needs", title: "X", flow: "05-held", part: 2, pr: 9, ci: "fail", since: Date.parse(UPDATED) }]);
  assert.deepEqual(hubCards(null), []);
  assert.deepEqual(hubCards(sections({ projects: [] }, null)), []);
});

test("requestFor takes a request only for a current card, a known action and within MERGE_TTL_MS", () => {
  const cards = hubCards(sections(STATUS, CHECK)), now = 1_000_000;
  assert.deepEqual(requestFor({ id: "p/03-merge", action: "approve-merge", at: now - 10 }, cards, now), { id: "p/03-merge", action: "approve-merge" });
  assert.equal(requestFor({ id: "p/03-merge", action: "merge", at: now }, cards, now), null);
  assert.equal(requestFor({ id: "p/99-gone", action: "approve", at: now }, cards, now), null);
  assert.equal(requestFor({ id: "p/02-plan", action: "approve", at: now - MERGE_TTL_MS - 1 }, cards, now), null);
  assert.equal(requestFor({ id: "p/02-plan", action: "approve", at: now + 60_000 }, cards, now), null); // from the future
  assert.equal(requestFor({ id: "p/02-plan", action: "approve" }, cards, now), null);
  for (const bad of [null, undefined, "x", 3, []]) assert.equal(requestFor(bad, cards, now), null);
});

// main.js as a plain script: its imports (some span two lines, which docs/tests/mod-view.mjs's
// view() does not strip) come from the host instead.
function view(url, host) {
  const src = readFileSync(url, "utf8").replace(/^import [\s\S]*?from "[^"]+";$/gm, "")
    .replace("export default class ", "const Mod = class ");
  return runInNewContext(`${src}\nnew Mod()`, { View: class {}, ...host }, { filename: url.pathname });
}

// events()'s cx, with timers recorded and never run: the merge's 2-minute expiry would hold the test open.
function tasks() {
  const e = events();
  e.cx.timer = { after: (ms, fn) => ({ ms, fn, cancel() {} }), every() {} };
  return e;
}

// The Hub view with a host of spies: no Herdr, no CLI. `exec` and `sh` record every program run.
function hubView({ request, status = STATUS, prCheck = CHECK } = {}) {
  const store = new Map([["hub.request", request]]);
  const spy = { exec: [], sh: [], overlays: [], runs: [], sets: [] };
  const host = {
    ...model, ...panel,
    C: {}, sh: (...a) => { spy.sh.push(a); return Promise.resolve({ code: 0, stdout: "{}" }); },
    exec: (...a) => { spy.exec.push(a); return Promise.resolve({ code: 0, stdout: "{}", stderr: "" }); },
    shared: (k) => store.get(k) ?? null,
    setShared: (k, v) => { spy.sets.push([k, v]); store.set(k, v); },
    openOverlay: (o) => { spy.overlays.push(o); return "o1"; },
    run: (...a) => spy.runs.push(a),
    checking: () => false, appHome: () => "/app", home: () => "/home/me", props: () => ({}),
    theme: () => ({}), layout: () => null, spaces: () => [], panes: () => [], focused: () => null, window: () => null,
    knownAgents: async () => [], watchFolder: () => new Promise(() => {}), readTextFile: async () => null, closeOverlay() {}, nextCommand: () => new Promise(() => {}),
    localStorage: { getItem: () => null, setItem() {} },
  };
  const hub = view(new URL("../mods/hub/main.js", import.meta.url), host);
  Object.assign(hub, { status, prCheck, pending: null, busy: new Map(), errors: new Map(), recent: new Map(), launched: new Set(), dialog: null, closed: false });
  return { hub, spy, store };
}

test("approve-merge request opens the confirm dialog and never runs hub merge directly", async () => {
  const { hub, spy, store } = hubView({ request: { id: "p/03-merge", action: "approve-merge", at: Date.now() } });
  const merges = [];
  hub.runHub = (...a) => merges.push(a); // the merge path: never reached from a request
  const { cx, settle } = tasks();
  hub.takeRequest(cx);
  await settle();
  // The dialog opened, for that PR and commit; nothing ran.
  assert.equal(spy.overlays.length, 1);
  assert.deepEqual(plain([spy.overlays[0].mod, spy.overlays[0].kind, spy.overlays[0].props]), ["hub", "dialog", { confirm: true }]);
  assert.equal(hub.pending?.key, "p/03-merge");
  assert.equal(hub.pending?.pr, 7);
  assert.deepEqual(merges, []);
  assert.deepEqual(spy.exec, []);
  assert.deepEqual(spy.sh, []);
  // The merge still waits for the dialog's own Merge (hub.mergeYes with the token), which no request carries.
  assert.ok(!spy.sets.some(([k]) => k === "hub.mergeYes"));
  assert.equal(store.get("hub.request"), null);
  // A second request while the dialog waits does not open another one.
  store.set("hub.request", { id: "p/03-merge", action: "approve-merge", at: Date.now() });
  hub.takeRequest(cx);
  await settle();
  assert.equal(spy.overlays.length, 1);
  assert.deepEqual(spy.exec, []);
});

test("a request carrying a merge token is still only a dialog", async () => {
  // A foreign token in the request is ignored: only the dialog's Merge answers a pending merge.
  const { hub, spy } = hubView({ request: { id: "p/03-merge", action: "approve-merge", at: Date.now(), token: "f".repeat(24) } });
  hub.runHub = () => assert.fail("merge path reached");
  const { cx, settle } = tasks();
  hub.takeRequest(cx);
  await settle();
  assert.equal(spy.overlays.length, 1);
  assert.notEqual(hub.pending.token, "f".repeat(24));
  assert.deepEqual(spy.exec, []);
});

test("request for an unknown id is ignored", async () => {
  const { hub, spy, store } = hubView({ request: { id: "p/99-gone", action: "approve", at: Date.now() } });
  const { cx, settle } = tasks();
  hub.takeRequest(cx);
  await settle();
  assert.deepEqual([spy.exec, spy.overlays, spy.runs], [[], [], []]);
  assert.equal(store.get("hub.request"), null); // cleared all the same
});

test("stale request (older than MERGE_TTL_MS) is ignored", async () => {
  const { hub, spy, store } = hubView({ request: { id: "p/03-merge", action: "approve-merge", at: Date.now() - MERGE_TTL_MS - 1000 } });
  const { cx, settle } = tasks();
  hub.takeRequest(cx);
  await settle();
  assert.deepEqual([spy.exec, spy.overlays, spy.runs], [[], [], []]);
  assert.equal(hub.pending, null);
  assert.equal(store.get("hub.request"), null);
});

test("a request for an action the card does not offer is ignored", async () => {
  // Approve on a merge card, approve-merge on a plan card: the row has no such button.
  for (const request of [{ id: "p/03-merge", action: "approve", at: Date.now() }, { id: "p/02-plan", action: "approve-merge", at: Date.now() }]) {
    const { hub, spy } = hubView({ request });
    hub.runHub = () => assert.fail("ran a hub command");
    const { cx, settle } = tasks();
    hub.takeRequest(cx);
    await settle();
    assert.deepEqual([spy.exec, spy.overlays], [[], []]);
  }
});

test("approve and pause run the board's own buttons; open shows the Hub panel", async () => {
  const seen = [];
  for (const [id, action] of [["p/02-plan", "approve"], ["p/04-blocked", "pause"]]) {
    const { hub } = hubView({ request: { id, action, at: Date.now() } });
    hub.act = (row, a) => seen.push([rowKeyOf(row), a]);
    const { cx, settle } = tasks();
    hub.takeRequest(cx);
    await settle();
  }
  assert.deepEqual(plain(seen), [["p/02-plan", { type: "approve", gate: "plan" }], ["p/04-blocked", { type: "pause" }]]);
  const { hub, spy } = hubView({ request: { id: "p/04-blocked", action: "open", at: Date.now() } });
  hub.act = () => assert.fail("open acts on nothing");
  const { cx, settle } = tasks();
  hub.takeRequest(cx);
  await settle();
  assert.deepEqual(plain(spy.runs), [["layout.select", { stack: "panel-body", child: "hub" }], ["layout.show", { id: "panel" }]]);
  assert.deepEqual(spy.exec, []);
});

test("a request waits while the board has no status yet, and only one copy takes it", async () => {
  const request = { id: "p/02-plan", action: "approve", at: Date.now() };
  const { hub, store } = hubView({ request, status: null });
  const { cx, settle } = tasks();
  hub.takeRequest(cx);
  await settle();
  assert.deepEqual(store.get("hub.request"), request); // left for when status is read
  // Two renders (or two copies) before the sleep ends: the request is acted on once.
  const two = hubView({ request });
  let acts = 0;
  two.hub.act = () => acts++;
  two.hub.takeRequest(cx);
  two.hub.takeRequest(cx);
  await settle();
  assert.equal(acts, 1);
});

test("render takes requests, after the draw", () => {
  const src = readFileSync(new URL("../mods/hub/main.js", import.meta.url), "utf8");
  const render = src.slice(src.indexOf("  render(cx) {"), src.indexOf("  render(cx) {") + 200);
  assert.match(render, /this\.takeRequest\(cx\)/);
  const take = src.slice(src.indexOf("  takeRequest(cx) {"));
  assert.ok(take.indexOf("await cx.sleep(0)") > 0 && take.indexOf("await cx.sleep(0)") < take.indexOf("setShared(REQUEST, null)"));
});

test("hub.cards is published with status, only when it changes", () => {
  const { hub, spy } = hubView();
  hub.publishCards();
  hub.publishCards();
  const writes = spy.sets.filter(([k]) => k === "hub.cards");
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0][1], hubCards(sections(STATUS, CHECK)));
});

const rowKeyOf = (row) => `${row.project}/${row.flow}`;

// Values made in the view's own realm, compared by value.
const plain = (v) => JSON.parse(JSON.stringify(v));
