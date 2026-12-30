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
const { requestFor, MERGE_TTL_MS, cardsValue, HEARTBEAT_MS, enterMerges, ENTER_QUIET_MS, fallbackRead, NO_WATCH_MS } = panel;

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
const SINCE = Date.parse(UPDATED);
// A request as Commissions writes it (hubRequest() in commissions/cards.js).
const ask = (id, action, o = {}) => ({ id, action, at: Date.now(), since: SINCE, ...(action === "approve" ? { gate: "plan" } : {}), ...o });

test("hubCards maps needs rows", () => {
  const cards = hubCards(sections(STATUS, CHECK));
  const since = Date.parse(UPDATED);
  assert.deepEqual(cards, [
    { id: "p/02-plan", kind: "approve-plan", title: "Plan me", flow: "02-plan", part: null, pr: null, ci: null, since, gate: "plan" },
    { id: "p/03-merge", kind: "approve-merge", title: "Merge me", flow: "03-merge", part: 1, pr: 7, ci: "pass", since, gate: null },
    { id: "p/04-blocked", kind: "needs", title: "Stuck", flow: "04-blocked", part: 1, pr: null, ci: null, since, gate: null },
  ]);
  // The running flow (01-x) is not in NEEDS YOU, so it is no card; neither are quick items.
  assert.ok(!cards.some((c) => c.flow === "01-x"));
});

test("hubCards: a card's PR and CI come from pr-check; rows Hub couldn't read are no cards", () => {
  const failing = flow({ id: "05-held", status: "needs-you", waiting_for: "Comment from x needs you", phase: "pr",
    parts: [{ n: 2, title: "B", branch: "c", pr: 9, state: "pr", review_rounds: 0 }], current_part: 2 });
  const s = sections({ projects: [proj({ flows: [failing, { id: "06-bad", error: "x: broken" }] }), { name: "q", error: "y: gone" }] },
    { flows: [entry({ flow: "05-held", part: 2, pr: 9, facts: facts({ headRefName: "c", checks: "failing" }) })] });
  assert.deepEqual(hubCards(s), [{ id: "p/05-held", kind: "needs", title: "X", flow: "05-held", part: 2, pr: 9, ci: "fail", since: Date.parse(UPDATED), gate: null }]);
  assert.deepEqual(hubCards(null), []);
  assert.deepEqual(hubCards(sections({ projects: [] }, null)), []);
});

test("requestFor takes a request only for a current card, a known action and within MERGE_TTL_MS", () => {
  const cards = hubCards(sections(STATUS, CHECK)), now = 1_000_000;
  const r = (id, action, o) => ask(id, action, { at: now, ...o });
  assert.deepEqual(requestFor(r("p/03-merge", "approve-merge", { at: now - 10 }), cards, now), { id: "p/03-merge", action: "approve-merge", gate: null });
  assert.deepEqual(requestFor(r("p/02-plan", "approve"), cards, now), { id: "p/02-plan", action: "approve", gate: "plan" });
  assert.equal(requestFor(r("p/03-merge", "merge"), cards, now), null);
  assert.equal(requestFor(r("p/99-gone", "approve"), cards, now), null);
  assert.equal(requestFor(r("p/02-plan", "approve", { at: now - MERGE_TTL_MS - 1 }), cards, now), null);
  assert.equal(requestFor(r("p/02-plan", "approve", { at: now + 60_000 }), cards, now), null); // from the future
  assert.equal(requestFor(r("p/02-plan", "approve", { at: undefined }), cards, now), null);
  for (const bad of [null, undefined, "x", 3, []]) assert.equal(requestFor(bad, cards, now), null);
});

test("requestFor refuses an approval of another gate, and any request after the flow changed", () => {
  const now = Date.now();
  // The flow moved from spec to plan after Commissions drew the spec card: its approve is refused.
  const spec = flow({ id: "02-plan", title: "Plan me", level: "large", phase: "spec", status: "needs-you", approvals: { spec: null, plan: null }, waiting_for: "Approve the spec", parts: [] });
  const specCards = hubCards(sections({ projects: [proj({ flows: [spec] })] }, null));
  assert.equal(specCards[0].gate, "spec");
  const cards = hubCards(sections(STATUS, CHECK)); // now at the plan gate, same row key
  assert.equal(requestFor(ask("p/02-plan", "approve", { gate: "spec" }), cards, now), null);
  assert.equal(requestFor(ask("p/02-plan", "approve", { gate: undefined }), cards, now), null);
  assert.ok(requestFor(ask("p/02-plan", "approve", { gate: "spec" }), specCards, now));
  // A flow changed since the card (another `updated`): approve, pause and merge are refused; open is not.
  for (const action of ["approve", "pause", "approve-merge"]) {
    const id = action === "approve-merge" ? "p/03-merge" : "p/02-plan";
    assert.equal(requestFor(ask(id, action, { since: SINCE - 1000 }), cards, now), null, action);
    assert.equal(requestFor(ask(id, action, { since: undefined }), cards, now), null, action);
  }
  assert.ok(requestFor(ask("p/02-plan", "open", { since: 1 }), cards, now));
});

test("hub.cards is stamped: written when the cards change and every HEARTBEAT_MS", () => {
  const cards = hubCards(sections(STATUS, CHECK)), now = 10_000_000;
  assert.deepEqual(cardsValue(cards, null, now), { at: now, cards });
  assert.deepEqual(cardsValue(cards, cards, now), { at: now, cards }); // the old bare list: written anew
  assert.equal(cardsValue(cards, { at: now - 1000, cards }, now), null);
  assert.deepEqual(cardsValue(cards, { at: now - HEARTBEAT_MS, cards }, now), { at: now, cards });
  assert.deepEqual(cardsValue([], { at: now - 1000, cards }, now), { at: now, cards: [] });
});

test("the merge dialog's Enter: never a held key, not before a key-up or ENTER_QUIET_MS", () => {
  const at = 1_000_000;
  assert.equal(enterMerges({ key: "enter", is_held: true }, true, at, at + 5000), false);
  assert.equal(enterMerges({ key: "enter" }, false, at, at + ENTER_QUIET_MS - 1), false);
  assert.equal(enterMerges({ key: "enter" }, false, at, at + ENTER_QUIET_MS), true);
  assert.equal(enterMerges({ key: "enter" }, true, at, at + 10), true);
  assert.equal(enterMerges({ key: "escape" }, true, at, at + 5000), false);
  assert.equal(enterMerges({ key: "enter" }, false, undefined, at), false);
});

// main.js as a plain script: its imports (some span two lines, which docs/tests/mod-view.mjs's
// view() does not strip) come from the host instead. One module per call, as Herdr loads it once
// for every copy: `make()` is a copy, `setLeader()`/`leader()` reach its runner.
function load(host) {
  const url = new URL("../mods/hub/main.js", import.meta.url);
  const src = readFileSync(url, "utf8").replace(/^import [\s\S]*?from "[^"]+";$/gm, "")
    .replace("export default class ", "const Mod = class ");
  return runInNewContext(`${src};\n({ make: () => new Mod(), setLeader: (h) => { LEADER = h; }, leader: () => LEADER })`,
    { View: class {}, ...host }, { filename: url.pathname });
}

// events()'s cx, with timers recorded and never run: the merge's 2-minute expiry would hold the test open.
function tasks() {
  const e = events();
  e.cx.timer = { after: (ms, fn) => ({ ms, fn, cancel() {} }), every() {} };
  return e;
}

// A host of spies: no Herdr, no CLI. `exec` and `sh` record every program run.
function hostOf(store, spy, extra = {}) {
  return {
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
    exists: async () => false,
    localStorage: { getItem: () => null, setItem() {} },
    ...extra,
  };
}

// The Hub copy that runs (the leader), without init(): its board is set by hand.
function hubView({ request, status = STATUS, prCheck = CHECK } = {}) {
  const store = new Map([["hub.request", request]]);
  const spy = { exec: [], sh: [], overlays: [], runs: [], sets: [] };
  const mod = load(hostOf(store, spy));
  const hub = mod.make();
  Object.assign(hub, { status, prCheck, pending: null, busy: new Map(), errors: new Map(), recent: new Map(), launched: new Set(), dialog: null, closed: false });
  mod.setLeader(hub);
  return { hub, spy, store, mod };
}

test("approve-merge request opens the confirm dialog and never runs hub merge directly", async () => {
  const { hub, spy, store } = hubView({ request: ask("p/03-merge", "approve-merge") });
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
  store.set("hub.request", ask("p/03-merge", "approve-merge"));
  hub.takeRequest(cx);
  await settle();
  assert.equal(spy.overlays.length, 1);
  assert.deepEqual(spy.exec, []);
});

test("a request carrying a merge token is still only a dialog", async () => {
  // A foreign token in the request is ignored: only the dialog's Merge answers a pending merge.
  const { hub, spy } = hubView({ request: ask("p/03-merge", "approve-merge", { token: "f".repeat(24) }) });
  hub.runHub = () => assert.fail("merge path reached");
  const { cx, settle } = tasks();
  hub.takeRequest(cx);
  await settle();
  assert.equal(spy.overlays.length, 1);
  assert.notEqual(hub.pending.token, "f".repeat(24));
  assert.deepEqual(spy.exec, []);
});

test("request for an unknown id is ignored", async () => {
  const { hub, spy, store } = hubView({ request: ask("p/99-gone", "approve") });
  const { cx, settle } = tasks();
  hub.takeRequest(cx);
  await settle();
  assert.deepEqual([spy.exec, spy.overlays, spy.runs], [[], [], []]);
  assert.equal(store.get("hub.request"), null); // cleared all the same
});

test("stale request (older than MERGE_TTL_MS) is ignored", async () => {
  const { hub, spy, store } = hubView({ request: ask("p/03-merge", "approve-merge", { at: Date.now() - MERGE_TTL_MS - 1000 }) });
  const { cx, settle } = tasks();
  hub.takeRequest(cx);
  await settle();
  assert.deepEqual([spy.exec, spy.overlays, spy.runs], [[], [], []]);
  assert.equal(hub.pending, null);
  assert.equal(store.get("hub.request"), null);
});

test("a request for an action the card does not offer is ignored", async () => {
  // Approve on a merge card, approve-merge on a plan card: the row has no such button.
  for (const request of [ask("p/03-merge", "approve"), ask("p/02-plan", "approve-merge")]) {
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
    const { hub } = hubView({ request: ask(id, action) });
    hub.act = (row, a) => seen.push([rowKeyOf(row), a]);
    const { cx, settle } = tasks();
    hub.takeRequest(cx);
    await settle();
  }
  assert.deepEqual(plain(seen), [["p/02-plan", { type: "approve", gate: "plan" }], ["p/04-blocked", { type: "pause" }]]);
  const { hub, spy } = hubView({ request: ask("p/04-blocked", "open") });
  hub.act = () => assert.fail("open acts on nothing");
  const { cx, settle } = tasks();
  hub.takeRequest(cx);
  await settle();
  assert.deepEqual(plain(spy.runs), [["layout.select", { stack: "panel-body", child: "hub" }], ["layout.show", { id: "panel" }]]);
  assert.deepEqual(spy.exec, []);
});

test("a request waits while the board has no status yet, and only one copy takes it", async () => {
  const request = ask("p/02-plan", "approve");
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
  // A copy that does not run Hub never takes one.
  const three = hubView({ request });
  three.mod.setLeader(null);
  three.hub.act = () => assert.fail("a follower acted");
  three.hub.takeRequest(cx);
  await settle();
  assert.deepEqual(three.store.get("hub.request"), request);
});

test("a request approving a gate the flow has left is refused by the hub mod", async () => {
  const { hub, spy } = hubView({ request: ask("p/02-plan", "approve", { gate: "spec" }) });
  hub.act = () => assert.fail("approved another gate");
  const { cx, settle } = tasks();
  hub.takeRequest(cx);
  await settle();
  assert.deepEqual(spy.exec, []);
});

test("render takes requests, after the draw", () => {
  const src = readFileSync(new URL("../mods/hub/main.js", import.meta.url), "utf8");
  const render = src.slice(src.indexOf("  render(cx) {"), src.indexOf("  render(cx) {") + 200);
  assert.match(render, /this\.takeRequest\(cx\)/);
  const take = src.slice(src.indexOf("  takeRequest(cx) {"));
  assert.ok(take.indexOf("await cx.sleep(0)") > 0 && take.indexOf("await cx.sleep(0)") < take.indexOf("setShared(REQUEST, null)"));
});

test("hub.cards is published with status, only when it changes, with its stamp", () => {
  const { hub, spy } = hubView();
  const before = Date.now();
  hub.publishCards();
  hub.publishCards();
  const writes = spy.sets.filter(([k]) => k === "hub.cards");
  assert.equal(writes.length, 1);
  assert.deepEqual(plain(writes[0][1].cards), plain(hubCards(sections(STATUS, CHECK))));
  assert.ok(writes[0][1].at >= before);
});

// Element builders that only record the key handlers of the merge dialog.
function recorder() {
  const handlers = {};
  const el = () => {
    const e = new Proxy({}, { get: (_, m) => (a, b) => {
      if (m === "on_key_down") handlers.down = a;
      if (m === "on_key_up") handlers.up = a;
      if (m === "when" && a) b(e);
      return e;
    } });
    return e;
  };
  return { handlers, div: el, v_flex: el, h_flex: el, C: { esc: el, button: el } };
}

test("a held Enter or an early Enter does not merge; a deliberate Enter after the quiet period does", () => {
  const store = new Map(), spy = { exec: [], sh: [], overlays: [], runs: [], sets: [] }, closed = [];
  const r = recorder();
  const mod = load(hostOf(store, spy, { div: r.div, v_flex: r.v_flex, h_flex: r.h_flex, C: r.C, props: () => ({ overlay: "o9" }), closeOverlay: (id) => closed.push(id) }));
  const dialog = mod.make();
  const now = Date.now();
  Object.assign(dialog, { dialog: { id: "d1", token: "t".repeat(24), title: "Merge PR #7?", detail: "…" }, openedAt: now, enterUp: false });
  const press = (e) => { dialog.drawDialog(); r.handlers.down(e, { stop_propagation() {} }); };
  const merged = () => spy.sets.filter(([k]) => k === "hub.mergeYes").length;
  // The Enter held down on the Commissions card goes on repeating into the dialog: nothing.
  press({ key: "enter", is_held: true });
  assert.equal(merged(), 0);
  // A fresh Enter at once (no key-up yet, inside ENTER_QUIET_MS): nothing.
  press({ key: "enter", is_held: false });
  assert.equal(merged(), 0);
  // After the quiet period, still a held repeat: nothing.
  dialog.openedAt = now - ENTER_QUIET_MS - 1;
  press({ key: "enter", is_held: true });
  assert.equal(merged(), 0);
  // A deliberate Enter after it: Merge.
  press({ key: "enter", is_held: false });
  assert.equal(merged(), 1);
  assert.equal(plain(spy.sets.find(([k]) => k === "hub.mergeYes")[1]).token, "t".repeat(24));
  // Or early, after the held key was let go in the dialog.
  const again = mod.make();
  Object.assign(again, { dialog: { id: "d2", token: "u".repeat(24), title: "", detail: "" }, openedAt: Date.now(), enterUp: false });
  again.drawDialog();
  r.handlers.up({ key: "enter" }, {});
  r.handlers.down({ key: "enter" }, { stop_propagation() {} });
  assert.equal(merged(), 2);
});

test("one runner: of two copies only one reads status and checks pull requests", async () => {
  const store = new Map(), spy = { exec: [], sh: [], overlays: [], runs: [], sets: [] };
  const answers = { status: { projects: [proj()] }, "pr-check": { flows: [] } };
  const mod = load(hostOf(store, spy, {
    exec: (cmd, args) => {
      spy.exec.push([cmd, args]);
      const word = args?.[1];
      return Promise.resolve({ code: 0, stdout: answers[word] ? JSON.stringify(answers[word]) : "v1", stderr: "" });
    },
    watchFolder: () => Object.assign(new Promise(() => {}), { cancel() {} }),
    props: () => ({ headless: true }),
  }));
  const timers = [];
  const cx = { focus_handle: () => ({ focus() {} }), notify() {}, spawn(fn) { fn(cx); }, sleep: (ms = 0) => new Promise((r) => setTimeout(r, ms)),
    timer: { every: (ms, fn) => timers.push([ms, fn]), after: () => ({ cancel() {} }) } };
  const a = mod.make(), b = mod.make();
  a.init({}, cx);
  b.init({}, cx);
  await new Promise((r) => setTimeout(r, 30));
  const calls = (word) => spy.exec.filter(([, args]) => args?.[1] === word).length;
  assert.equal(mod.leader(), a);
  assert.equal(calls("status"), 2); // the first read, then the one after pr-check
  assert.equal(calls("pr-check"), 1);
  // Every timer, the follower's too: no second check (the leader's interval has not passed).
  for (const [, fn] of timers) fn(cx);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(calls("pr-check"), 1);
  assert.deepEqual(plain(b.status), answers.status);
  // The leader closes: the follower takes over at its next follow() and reads again, once.
  await a.close();
  b.follow(cx);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(mod.leader(), b);
  assert.equal(calls("pr-check"), 2);
});

test("with Hub switched off, no copy polls", async () => {
  const store = new Map([["tradaonl.features", { hub: false }]]), spy = { exec: [], sh: [], overlays: [], runs: [], sets: [] };
  const mod = load(hostOf(store, spy, { props: () => ({ headless: true }) }));
  const cx = { focus_handle: () => ({ focus() {} }), notify() {}, spawn(fn) { fn(cx); }, sleep: () => Promise.resolve(), timer: { every() {}, after: () => ({}) } };
  mod.make().init({}, cx);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(mod.leader(), null);
  assert.deepEqual(spy.exec, []);
});

const rowKeyOf = (row) => `${row.project}/${row.flow}`;

// Values made in the view's own realm, compared by value.
const plain = (v) => JSON.parse(JSON.stringify(v));

test("the layout has a headless Hub beside the Commissions watcher, hidden in the file until the status row shows it", () => {
  const layout = JSON.parse(readFileSync(new URL("../../../layouts/tradaonl.json", import.meta.url), "utf8"));
  const find = (n, id) => (n?.id === id ? n : (n?.children ?? []).map((c) => find(c, id)).find(Boolean) ?? null);
  const watch = find(layout, "hub-watch");
  assert.deepEqual(watch.content, { mod: "hub", props: { headless: true } });
  assert.equal(watch.size.px, 0);
  // Optional: hidden in the file, so the layout loads without the hub package; the status row
  // (hide-names, manageFeatures) shows it once the package is installed and enabled.
  assert.equal(watch.hidden, true);
  const parent = (n) => (n.children ?? []).some((c) => c.id === "hub-watch") ? n : (n.children ?? []).map(parent).find(Boolean);
  assert.ok(parent(layout).children.some((c) => c.id === "commissions-watch"));
});

// A runner of one headless copy, its CLI answering `answers`, its watch and its sleeps under the
// test's control: `release()` ends the pending sleep.
function runner(answers, extra = {}) {
  const store = new Map(), spy = { exec: [], sh: [], overlays: [], runs: [], sets: [] };
  const sleeps = [];
  const mod = load(hostOf(store, spy, {
    exec: (cmd, args) => {
      spy.exec.push([cmd, args]);
      const word = args?.[1];
      return Promise.resolve({ code: 0, stdout: answers[word] ? JSON.stringify(answers[word]) : "v1", stderr: "" });
    },
    props: () => ({ headless: true }),
    ...extra,
  }));
  const timers = [];
  const cx = { focus_handle: () => ({ focus() {} }), notify() {}, spawn(fn) { fn(cx); },
    sleep: (ms = 0) => (ms === 0 ? Promise.resolve() : new Promise((r) => sleeps.push(r))),
    timer: { every: (ms, fn) => timers.push([ms, fn]), after: () => ({ cancel() {} }) } };
  const calls = (word) => spy.exec.filter(([, args]) => args?.[1] === word).length;
  const flush = () => new Promise((r) => setTimeout(r, 10));
  const release = async () => { sleeps.splice(0).forEach((r) => r()); await flush(); };
  return { mod, cx, timers, calls, flush, release, store };
}

test("no tracked project: no pull request check, at start or on the tick", async () => {
  const r = runner({ status: { projects: [] }, "pr-check": { flows: [] } },
    { watchFolder: () => Object.assign(new Promise(() => {}), { cancel() {} }) });
  const hub = r.mod.make();
  hub.init({}, r.cx);
  await r.flush();
  assert.equal(r.calls("status"), 1);
  assert.equal(r.calls("pr-check"), 0);
  hub.lastCheck = 0; // the interval has passed
  for (const [, fn] of r.timers) fn(r.cx);
  await r.flush();
  assert.equal(r.calls("pr-check"), 0);
  // A project appears (a status read lists one): the next tick checks.
  hub.status = { projects: [proj()] };
  for (const [, fn] of r.timers) fn(r.cx);
  await r.flush();
  assert.equal(r.calls("pr-check"), 1);
});

test("while ~/hub is missing the runner only looks for the folder, and reads status once it appears", async () => {
  let there = false, looks = 0;
  const failing = () => { const p = Promise.reject(new Error("no folder")); p.cancel = () => {}; return p; };
  const r = runner({ status: { projects: [] } }, {
    watchFolder: failing,
    exists: async (dir) => { looks++; assert.equal(dir, "/home/me/hub"); return there; },
  });
  r.mod.make().init({}, r.cx);
  await r.flush();
  assert.equal(r.calls("status"), 1); // the read at start
  for (let i = 0; i < 5; i++) await r.release(); // five NO_FOLDER_MS later: five looks, no read
  assert.equal(looks, 5);
  assert.equal(r.calls("status"), 1);
  there = true; // the first `hub` command made it
  await r.release();
  assert.equal(r.calls("status"), 2);
  for (let i = 0; i < 5; i++) await r.release(); // there, still not watchable: no read every 30 s
  assert.equal(r.calls("status"), 2);
});

test("fallbackRead: never while missing, at once when it appears, else at most every NO_WATCH_MS", () => {
  const now = 10_000_000;
  assert.equal(fallbackRead(false, null, 0, now), false);
  assert.equal(fallbackRead(false, false, 0, now), false);
  assert.equal(fallbackRead(true, false, now - 1, now), true);
  assert.equal(fallbackRead(true, null, 0, now), true); // the first look finds it: one read
  assert.equal(fallbackRead(true, true, now - 30_000, now), false);
  assert.equal(fallbackRead(true, true, now - NO_WATCH_MS, now), true);
});
