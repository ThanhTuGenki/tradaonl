import { test } from "node:test";
import assert from "node:assert/strict";
import { commandFor, readAnswer, repoOf, placeFor, launchCommand, filterSections, projectNames, shortHead, rowKey, ACTION_LABELS } from "../mods/hub/board/panel.js";

const row = { project: "p", flow: "01-x", title: "X", dir: "/h/projects/p/flows/01-x" };

test("approve and merge name the project, pass --from-board and start with the command word", () => {
  assert.deepEqual(commandFor({ type: "approve", gate: "plan" }, row).args, ["approve", "01-x", "--gate", "plan", "--project", "p", "--from-board", "--json"]);
  const merge = commandFor({ type: "approve-merge", part: 2, pr: 7, head: "abc1234def" }, row);
  assert.deepEqual(merge.args, ["merge", "01-x", "2", "--head", "abc1234def", "--project", "p", "--from-board", "--json"]);
  assert.deepEqual(commandFor({ type: "finish" }, row).args, ["finish", "01-x", "--project", "p", "--from-board", "--json"]);
  assert.equal(commandFor({ type: "pause" }, row).kind, "error", "pause is gone");
  assert.deepEqual(commandFor({ type: "resume" }, row).args, ["resume", "01-x", "--project", "p", "--json"]);
});

test("Continue launches /hub continue without events; open actions give a url or a file", () => {
  assert.deepEqual(commandFor({ type: "continue" }, row), { kind: "launch", task: "/hub continue 01-x" });
  assert.deepEqual(commandFor({ type: "open-pr", pr: 7, url: "https://github.com/o/r/pull/7" }, row), { kind: "url", url: "https://github.com/o/r/pull/7" });
  assert.equal(commandFor({ type: "open-pr", pr: 7 }, row).kind, "error");
  assert.deepEqual(commandFor({ type: "open-plan" }, row), { kind: "file", path: "/h/projects/p/flows/01-x/plan.md" });
  assert.deepEqual(commandFor({ type: "open-spec" }, row), { kind: "file", path: "/h/projects/p/flows/01-x/spec.md" });
  for (const type of Object.keys(ACTION_LABELS)) assert.notEqual(commandFor({ type, gate: "plan", part: 1, head: "a", url: "u" }, row).kind, undefined);
});

test("readAnswer never throws and prefers the CLI's error text", () => {
  assert.deepEqual(readAnswer({ code: 0, stdout: '{"projects":[]}\n', stderr: "" }), { json: { projects: [] } });
  assert.deepEqual(readAnswer({ code: 1, stdout: '{"error":"not merged: PR is CLOSED"}\n', stderr: "" }), { error: "not merged: PR is CLOSED" });
  assert.deepEqual(readAnswer({ code: 1, stdout: "", stderr: "boom\nTypeError: x\n" }), { error: "TypeError: x" });
  assert.deepEqual(readAnswer({ code: 2, stdout: "{trunc", stderr: "" }), { error: "hub exited with code 2" });
  assert.deepEqual(readAnswer({ code: 0, stdout: "not json", stderr: "" }), { error: "hub gave no answer" });
  assert.match(readAnswer({ failed: "spawn node ENOENT" }).error, /Couldn't run hub/);
  assert.match(readAnswer(null).error, /Couldn't run hub/);
});

test("repoOf matches a folder inside a repository, not a sibling with the same prefix", () => {
  assert.equal(repoOf("/w/app/src", ["/w/app"]), "/w/app");
  assert.equal(repoOf("/w/app", ["/w/app/"]), "/w/app");
  assert.equal(repoOf("/w/app2", ["/w/app"]), null);
  assert.equal(repoOf("/w/app/sub/x", ["/w/app", "/w/app/sub"]), "/w/app/sub");
  assert.equal(repoOf(null, ["/w/app"]), null);
});

test("placeFor picks a local space with a terminal in the repo, the shown one first", () => {
  const spaces = [
    { id: "s1", machine: null, active: false, tabs: [{ id: "t1" }] },
    { id: "s2", machine: null, active: true, tabs: [{ id: "t2" }] },
    { id: "s3", machine: "vps", active: false, tabs: [{ id: "t3" }] },
  ];
  const panes = [
    { terminal: "a", tab: "t1", cwd: "/w/app/src" },
    { terminal: "b", tab: "t2", cwd: "/w/app" },
    { terminal: "c", tab: "t3", cwd: "/w/app" },
  ];
  assert.deepEqual(placeFor(["/w/app"], spaces, panes), { space: "s2", folder: "/w/app" });
  assert.deepEqual(placeFor(["/w/app"], spaces, panes.slice(0, 1)), { space: "s1", folder: "/w/app" });
  assert.deepEqual(placeFor(["/w/app"], spaces, [panes[2], { terminal: null, mod: "hub", tab: "t2", cwd: "/w/app" }]), { space: null, folder: "/w/app" });
  assert.deepEqual(placeFor([], spaces, panes), { space: null, folder: null });
});

test("launchCommand opens a tab in that space, or a new space with the title as its tab", () => {
  assert.deepEqual(launchCommand({ space: "s2", folder: "/w/app" }, ["claude"], "/hub continue 01-x", "X", false),
    ["tab.new", { space: "s2", folder: "/w/app", argv: ["claude"], task: "/hub continue 01-x", name: "X", focus: false }]);
  assert.deepEqual(launchCommand({ space: null, folder: "/w/app" }, ["claude"], "t", "X"),
    ["space.new", { folder: "/w/app", machine: "", argv: ["claude"], task: "t", tab: "X", focus: true }]);
});

test("filterSections keeps every row for all projects or a project that is gone", () => {
  const s = [{ key: "needs", rows: [{ project: "a" }, { project: "b" }] }];
  assert.equal(filterSections(s, "", ["a", "b"]), s);
  assert.equal(filterSections(s, "gone", ["a", "b"]), s);
  assert.deepEqual(filterSections(s, "b", ["a", "b"])[0].rows, [{ project: "b" }]);
  assert.deepEqual(projectNames({ projects: [{ name: "a" }, { name: "b", error: "x" }] }), ["a", "b"]);
});

test("small helpers", () => {
  assert.equal(shortHead("abcdef1234"), "abcdef1");
  assert.equal(rowKey({ project: "p", flow: "01-x" }), "p/01-x");
  assert.equal(rowKey({ project: "p", flow: null, itemId: "i3" }), "p#i3");
});

test("merge tokens are long and random", async () => {
  const { newToken } = await import("../mods/hub/board/panel.js");
  const a = newToken(), b = newToken();
  assert.match(a, /^[0-9a-f]{24}$/);
  assert.notEqual(a, b);
  assert.match(newToken(() => 0.5), /^(8000){6}$/);
});

test("a second Continue press within 10 s is ignored", async () => {
  const { pressedAgain, RELAUNCH_MS } = await import("../mods/hub/board/panel.js");
  const recent = new Map();
  assert.equal(pressedAgain(recent, "p\0f\0t", 0), false);
  assert.equal(pressedAgain(recent, "p\0f\0t", RELAUNCH_MS - 1), true);
  assert.equal(pressedAgain(recent, "p\0g\0t", 5), false, "another flow");
  assert.equal(pressedAgain(recent, "p\0f\0t", RELAUNCH_MS + 1), false);
});

test("Continue on a flow at its PR passes the events no agent handled", async () => {
  const { continueTask, needsEvents } = await import("../mods/hub/board/panel.js");
  const atPr = { current_part: 2, parts: [{ n: 1, state: "merged" }, { n: 2, state: "pr", pr: 8 }] };
  assert.equal(needsEvents(atPr), true);
  assert.equal(needsEvents({ current_part: 2, parts: [{ n: 1, state: "pr" }, { n: 2, state: "doing" }] }), false);
  assert.equal(needsEvents(null), false);
  assert.equal(continueTask("01-x", ["ci:a", "comment:5"]), "/hub continue 01-x --events ci:a,comment:5");
  assert.equal(continueTask("01-x", []), "/hub continue 01-x");
  assert.equal(continueTask("01-x", null), "/hub continue 01-x");
});

test("after a board merge the next part, or the clean-up, starts only while the flow is active", async () => {
  const { afterMerge } = await import("../mods/hub/board/panel.js");
  const next = { id: "01-x", status: "active", parts: [{ n: 1, state: "merged" }, { n: 2, state: "todo" }] };
  assert.equal(afterMerge(next, 7), "/hub continue 01-x --events merged:7");
  assert.equal(afterMerge({ ...next, status: "paused" }, 7), null);
  assert.equal(afterMerge({ ...next, parts: [{ n: 1, state: "merged" }, { n: 2, state: "pr" }] }, 7), null);
  assert.equal(afterMerge({ ...next, status: "done", parts: [{ n: 1, state: "merged" }] }, 7), null);
  assert.equal(afterMerge({ ...next, phase: "clean", parts: [{ n: 1, state: "merged" }] }, 7), "/hub continue 01-x --events merged:7");
  assert.equal(afterMerge({ ...next, phase: "clean", status: "blocked", parts: [{ n: 1, state: "merged" }] }, 7), null);
  assert.equal(afterMerge(undefined, 7), null);
});

test("the dialog's Merge is taken only for the pending merge's id and token, within 2 minutes", async () => {
  const { confirmedMerge, MERGE_TTL_MS } = await import("../mods/hub/board/panel.js");
  const pending = { id: "ab12cd34", token: "f".repeat(24), key: "p/01-x", args: [], at: 1000 };
  const yes = { id: "ab12cd34", token: "f".repeat(24), at: 1500 };
  assert.equal(confirmedMerge(pending, yes, 2000), pending);
  assert.equal(confirmedMerge(pending, { ...yes, token: "e".repeat(24) }, 2000), null, "another token");
  assert.equal(confirmedMerge(pending, { ...yes, id: "00000000" }, 2000), null, "another id");
  assert.equal(confirmedMerge(pending, yes, 1000 + MERGE_TTL_MS), null, "expired");
  assert.equal(confirmedMerge(null, yes, 2000), null);
  assert.equal(confirmedMerge(pending, null, 2000), null);
  assert.equal(confirmedMerge(pending, "f".repeat(24), 2000), null);
});

test("tokens come from crypto.getRandomValues when it is there", async () => {
  const { newToken } = await import("../mods/hub/board/panel.js");
  const saved = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  let used = 0;
  Object.defineProperty(globalThis, "crypto", { configurable: true, value: { getRandomValues: (a) => { used++; a.fill(0xabcd); return a; } } });
  try {
    assert.equal(newToken(), "abcd".repeat(6));
    assert.equal(used, 1);
  } finally {
    if (saved) Object.defineProperty(globalThis, "crypto", saved); else delete globalThis.crypto;
  }
  Object.defineProperty(globalThis, "crypto", { configurable: true, value: undefined });
  try {
    assert.match(newToken(), /^[0-9a-f]{24}$/, "falls back to Math.random");
  } finally {
    if (saved) Object.defineProperty(globalThis, "crypto", saved); else delete globalThis.crypto;
  }
});

test("the merge dialog names the PR's number, title, head branch and short commit", async () => {
  const { mergeDialog } = await import("../mods/hub/board/panel.js");
  const d = mergeDialog({ project: "p", title: "Flow X" }, { pr: 7, head: "abc1234def", title: "Add the thing", branch: "hub/01-x-1", base: "main" });
  assert.equal(d.title, "Merge PR #7?");
  assert.match(d.detail, /“Add the thing” from hub\/01-x-1 into main at commit abc1234/);
  assert.match(d.detail, /“Flow X” in p/);
  const long = mergeDialog({ project: "p", title: "F" }, { pr: 7, head: "a", title: "t".repeat(300), branch: "b" });
  assert.ok(long.detail.length < 400);
  const bare = mergeDialog({ project: "p", title: "F" }, { pr: 7, head: "a" });
  assert.match(bare.detail, /unknown title/);
});

// ---- the board as drawn: draw() and rowView() of main.js on a test host

import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import * as model from "../mods/hub/board/model.js";
import * as panelHelpers from "../mods/hub/board/panel.js";
import * as ribbons from "../mods/hub/board/ribbons.js";
import { summaryLine, age } from "../mods/hub/board/panel.js";

// Every element records its calls in order (`calls`: [name, ...args]) and its children (`kids`).
// .when(cond, fn) applies fn when cond holds. svg("mods/hub/sparkle.svg") reads as "[sparkle]".
function el(...tag) {
  const kids = [], calls = [];
  const self = new Proxy(function () {}, { get: (_t, k) => {
    if (k === "then") return undefined;
    if (k === "kids") return kids;
    if (k === "calls") return calls;
    if (k === "tag") return tag;
    return (...a) => {
      calls.push([k, ...a]);
      if (k === "child" || k === "trigger" || k === "content") kids.push(a[0]);
      else if (k === "children") kids.push(...a[0]);
      else if (k === "when" && a[0]) a[1](self);
      return self;
    };
  } });
  return self;
}
const svg = (path) => { const e = el("svg"); e.kids.push(`[${String(path).split("/").pop().replace(".svg", "")}]`); return e; };
// The controls: each is an element tagged with its builder and its label.
const C = new Proxy({}, { get: (_t, name) => (...a) => {
  if (name === "tabbed") return a[3]();
  const e = el("C", name, ...a.slice(1));
  if (name === "heading") e.kids.push(`${a[2]} ${a[3]}`);
  else if (name === "button") e.kids.push(a[2]);
  else if (name === "message") e.kids.push(a[1]);
  return e;
} });
// A theme whose colors are their own names.
const THEME = new Proxy({}, { get: (_t, k) => String(k) });
const texts = (n) => (n == null || n === false ? [] : typeof n === "string" ? [n] : n.kids.flatMap(texts));
const all = (n) => (n == null || typeof n !== "function" ? [] : [n, ...n.kids.flatMap(all)]);
const call = (n, name) => n.calls.find((c) => c[0] === name)?.slice(1);
const byId = (root, id) => all(root).find((n) => call(n, "id")?.[0] === id);
const withText = (root, s) => all(root).filter((n) => n.kids.includes(s));

// main.js as a script: its imports (some span lines) left out, the class kept as Mod. The host gives
// what they imported.
const MAIN = readFileSync(new URL("../mods/hub/main.js", import.meta.url), "utf8")
  .replace(/^import [^;]*;$/gm, "").replace("export default class ", "const Mod = class ");

function board(status, prCheck = { flows: [] }, platform = "macos", herdr = {}) {
  const host = {
    div: () => el("div"), svg, v_flex: () => el("v_flex"), h_flex: () => el("h_flex"), Popover: { new: () => el("Popover") },
    theme: () => THEME, props: () => ({}), layout: () => null, shared: () => null, window: () => ({ platform }),
    C, localStorage: { getItem: () => null, setItem() {} },
    ...model, ...panelHelpers, ...ribbons, ...herdr,
  };
  const mod = runInNewContext(`${MAIN}\nnew Mod()`, { View: class {}, ...host });
  Object.assign(mod, { status, prCheck, statusError: null, checkError: null, statusRun: null, checkingPrs: false,
    errors: new Map(), busy: new Map(), pending: null, project: "", menu: null, handle: {}, menuFocus: {} });
  return mod.draw();
}

const flowOf = (o = {}) => ({
  id: "01-x", title: "Board look", level: "medium", phase: "build", status: "active", approvals: { plan: "t" },
  parts: [{ n: 1, title: "A", branch: "b", pr: null, state: "doing" }, { n: 2, title: "B", branch: "c", pr: null, state: "todo" }],
  current_part: 1, next_action: "Build part 1", waiting_for: null, dir: "/h/p/flows/01-x", updated: new Date(Date.now() - 3 * 3600e3).toISOString(), ...o,
});
const projectOf = (flows, items = []) => ({ name: "demo", github: "o/r", auto_merge: true, require_checks: true, base_branch: "main", items, flows });

test("summaryLine counts the shown flows that need you and run; age is short", () => {
  const secs = (n, r) => [{ key: "needs", rows: Array(n).fill({}) }, { key: "running", rows: Array(r).fill({}) }, { key: "items", rows: [{}] }];
  assert.equal(summaryLine(secs(2, 1)), "2 need you · 1 running");
  assert.equal(summaryLine(secs(1, 0)), "1 needs you · 0 running");
  assert.equal(age(30e3), "now");
  assert.equal(age(5 * 60e3), "5m");
  assert.equal(age(3 * 3600e3), "3h");
  assert.equal(age(2 * 86400e3), "2d");
});

test("the header: Hub in the serif at 17 px in gold, the summary in 11 px dim, the gold line with its sparkle", () => {
  const ask = flowOf({ id: "02-y", status: "needs-you", phase: "plan", waiting_for: "Approve the plan", approvals: {} });
  const root = board({ projects: [projectOf([flowOf(), ask, flowOf({ id: "03-z", status: "needs-you", waiting_for: "Which DB?" })])] });
  const [title] = withText(root, "Hub");
  assert.deepEqual([call(title, "font_family")[0], call(title, "text_size")[0], call(title, "text_color")[0]], ["Iowan Old Style", 17, "accent"]);
  const header = all(root).find((n) => n.kids.includes(title));
  assert.equal(call(header, "h")[0], 40);
  // the project dropdown and Refresh stay at the right
  assert.ok(all(header).some((n) => n.tag[1] === "dropdown"));
  assert.ok(all(header).some((n) => n.tag[1] === "icon" && n.tag[2] === "hub-refresh"));
  const [summary] = withText(root, "2 need you · 1 running");
  assert.deepEqual([call(summary, "text_size")[0], call(summary, "text_color")[0]], [11, "dim"]);
  const line = root.kids[root.kids.indexOf(summary) + 1];
  assert.deepEqual(texts(line), ["[sparkle]"]);
  assert.deepEqual(line.kids.filter((k) => call(k, "h")?.[0] === 1).map((k) => call(k, "bg")[0]), ["accent55", "accent55"]);
  assert.equal(call(line.kids[1], "text_color")[0], "accent");
  // off macOS the serif is Georgia
  const [other] = withText(board({ projects: [] }, { flows: [] }, "windows"), "Hub");
  assert.equal(call(other, "font_family")[0], "Georgia");
});

test("a flow is a glass card: head line, ribbon, title with its level, phase with the steps, message, buttons", () => {
  const root = board({ projects: [projectOf([flowOf()])] });
  const card = byId(root, "row-demo/01-x");
  assert.deepEqual(card.calls.filter((c) => ["p", "gap", "rounded", "bg", "border_1", "border_color"].includes(c[0])),
    [["p", 10], ["gap", 6], ["rounded", 13], ["bg", "surface"], ["border_1"], ["border_color", "border"]]);
  const [head, ribbon, title, phase, message, buttons] = card.kids;
  assert.deepEqual(texts(head), ["demo · Part 1/2", "3h"]);
  assert.deepEqual([call(head, "text_size")[0], call(head, "text_color")[0]], [11, "muted"]);
  assert.deepEqual(texts(ribbon), ["[sparkle]", "Running"]);
  assert.equal(call(ribbon, "text_color")[0], "working");
  const word = ribbon.kids[1];
  assert.deepEqual([call(word, "font_family")[0], call(word, "text_size")[0]], ["Iowan Old Style", 11.5]);
  assert.deepEqual(texts(title), ["Board look", "medium"]);
  assert.equal(call(title.kids[0], "text_size")[0], 13);
  assert.equal(texts(phase)[0], "Code");
  assert.equal(call(phase.kids[1], "id")[0], "steps-demo/01-x");
  assert.deepEqual(texts(message), ["Build part 1"]);
  assert.deepEqual(texts(buttons), ["Continue", "Open plan"]);
});

test("each ribbon on the board has its word and color", () => {
  const cases = [
    [flowOf({ status: "needs-you", phase: "plan", waiting_for: "Approve the plan", approvals: {} }), "Approve plan", "ansi5"],
    [flowOf({ status: "needs-you", phase: "spec", level: "large", waiting_for: "Approve the spec", approvals: {} }), "Approve spec", "ansi5"],
    [flowOf({ status: "needs-you", waiting_for: "Which DB?" }), "Needs you", "muted"],
    [flowOf(), "Running", "working"],
    [flowOf({ status: "paused" }), "Paused", "muted"],
    [{ id: "01-x", error: "flow.json: bad" }, "Can't read", "ansi1"],
  ];
  for (const [f, word, color] of cases) {
    const ribbon = byId(board({ projects: [projectOf([f])] }), "row-demo/01-x").kids[1];
    assert.deepEqual([texts(ribbon)[1], call(ribbon, "text_color")[0]], [word, color], word);
  }
  const pr = flowOf({ phase: "pr", parts: [{ n: 1, title: "A", branch: "b", pr: 7, state: "pr" }] });
  const facts = { state: "OPEN", headRefOid: "abc", headRefName: "b", baseRefName: "main", isCrossRepository: false, title: "A", checks: "passing", mergeable: true };
  const ribbon = byId(board({ projects: [projectOf([pr])] }, { flows: [{ project: "demo", flow: "01-x", part: 1, pr: 7, facts, events: [] }] }), "row-demo/01-x").kids[1];
  assert.deepEqual([texts(ribbon)[1], call(ribbon, "text_color")[0]], ["Ready to merge", "ansi2"]);
});

// The section reaches the card: an active flow held by a stranger's comment is under NEEDS YOU.
test("an active flow under NEEDS YOU for an untrusted comment reads Needs you, not Running", () => {
  const check = { flows: [{ project: "demo", flow: "01-x", part: 1, pr: 7, facts: null, events: [{ type: "comment", key: "c1", trusted: false, login: "eve" }] }] };
  const root = board({ projects: [projectOf([flowOf()])] }, check);
  assert.deepEqual(all(root).filter((n) => n.tag[1] === "heading").map((n) => n.tag[2]), ["section-needs"]);
  assert.deepEqual(texts(byId(root, "row-demo/01-x").kids[1]), ["[sparkle]", "Needs you"]);
});

test("Continue reads Go to agent while the flow's agent tab is open", () => {
  const status = { projects: [projectOf([flowOf()])] };
  const herdr = (address) => ({
    shared: (k) => (k === "hub.agents" ? { "demo/01-x": { tab: "tb1", terminal: "t7", at: 0, queue: [] } } : null),
    spaces: () => [{ id: "s", machine: null, tabs: [{ id: "tb1" }] }], agents: () => [{ address, tab: "tb1", status: "idle" }],
  });
  const words = (h) => texts(byId(board(status, { flows: [] }, "macos", h), "row-demo/01-x")).filter((s) => ["Continue", "Go to agent", "Starting…"].includes(s));
  assert.deepEqual(words(herdr("t7")), ["Go to agent"]);
  assert.deepEqual(words({}), ["Continue"]);
  // while the tab is being opened there is nothing to go to yet
  const opening = { ...herdr("t7"), shared: (k) => (k === "hub.agents" ? { "demo/01-x": { tab: null, terminal: null, at: Date.now(), queue: [] } } : null) };
  assert.deepEqual(words(opening), ["Starting…"]);
});

test("a card with no date shows no age", () => {
  const card = byId(board({ projects: [projectOf([{ id: "01-x", error: "flow.json: bad" }])] }), "row-demo/01-x");
  assert.deepEqual(texts(card.kids[0]), ["demo"]);
});

test("quick items stay 26 px rows and the section headings stay C.heading", () => {
  const root = board({ projects: [projectOf([flowOf()], [{ id: "i1", text: "Buy milk", done: false }])] });
  const item = byId(root, "item-demo#i1");
  assert.equal(call(item, "h")[0], 26);
  assert.ok(!item.calls.some((c) => c[0] === "bg"));
  assert.deepEqual(all(root).filter((n) => n.tag[1] === "heading").map((n) => n.tag[2]), ["section-running", "section-items"]);
});
