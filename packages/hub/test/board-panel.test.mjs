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

test("merge tokens are long and random; a pending merge is taken only with its token, within 2 minutes", async () => {
  const { newToken, takeMerge, MERGE_TTL_MS } = await import("../mods/hub/board/panel.js");
  const a = newToken(), b = newToken();
  assert.match(a, /^[0-9a-f]{24}$/);
  assert.notEqual(a, b);
  const pending = { token: a, key: "p/01-x", args: [], at: 1000 };
  assert.equal(takeMerge(pending, a, 1000 + MERGE_TTL_MS - 1), pending);
  assert.equal(takeMerge(pending, a, 1000 + MERGE_TTL_MS), null, "expired");
  assert.equal(takeMerge(pending, b, 1001), null, "another token");
  assert.equal(takeMerge(pending, "1", 1001), null);
  assert.equal(takeMerge(null, a, 1001), null, "nothing pending");
});

test("a second Continue press within 10 s is ignored", async () => {
  const { pressedAgain, RELAUNCH_MS } = await import("../mods/hub/board/panel.js");
  const recent = new Map();
  assert.equal(pressedAgain(recent, "p\0f\0t", 0), false);
  assert.equal(pressedAgain(recent, "p\0f\0t", RELAUNCH_MS - 1), true);
  assert.equal(pressedAgain(recent, "p\0g\0t", 5), false, "another flow");
  assert.equal(pressedAgain(recent, "p\0f\0t", RELAUNCH_MS + 1), false);
});
