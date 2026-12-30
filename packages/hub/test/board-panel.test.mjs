import { test } from "node:test";
import assert from "node:assert/strict";
import { commandFor, readAnswer, repoOf, placeFor, launchCommand, filterSections, projectNames, shortHead, rowKey, ACTION_LABELS } from "../mods/hub/board/panel.js";

const row = { project: "p", flow: "01-x", title: "X", dir: "/h/projects/p/flows/01-x" };

test("approve and merge name the project, pass --from-board and start with the command word", () => {
  assert.deepEqual(commandFor({ type: "approve", gate: "plan" }, row).args, ["approve", "01-x", "--gate", "plan", "--project", "p", "--from-board", "--json"]);
  const merge = commandFor({ type: "approve-merge", part: 2, pr: 7, head: "abc1234def" }, row);
  assert.deepEqual(merge.args, ["merge", "01-x", "2", "--head", "abc1234def", "--project", "p", "--from-board", "--json"]);
  assert.deepEqual(commandFor({ type: "pause" }, row).args, ["pause", "01-x", "--project", "p", "--json"]);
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

test("after a board merge the next part starts only when the flow is active with a part to do", async () => {
  const { afterMerge } = await import("../mods/hub/board/panel.js");
  const next = { id: "01-x", status: "active", parts: [{ n: 1, state: "merged" }, { n: 2, state: "todo" }] };
  assert.equal(afterMerge(next, 7), "/hub continue 01-x --events merged:7");
  assert.equal(afterMerge({ ...next, status: "paused" }, 7), null);
  assert.equal(afterMerge({ ...next, parts: [{ n: 1, state: "merged" }, { n: 2, state: "pr" }] }, 7), null);
  assert.equal(afterMerge({ ...next, status: "done", parts: [{ n: 1, state: "merged" }] }, 7), null);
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
