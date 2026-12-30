import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { newFlow, wait, approve } from "../mods/hub/lib/flow.mjs";
import { flowDir } from "../mods/hub/lib/paths.mjs";
import { HubFileError, withLock } from "../mods/hub/lib/fsx.mjs";
import {
  listFlows, loadFlow, saveFlow, updateFlow, nextFlowId, addItem, doneItem, rmItem, listItems,
} from "../mods/hub/lib/store.mjs";

let home;
beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), "hub-test-")); process.env.HUB_HOME = home; });
afterEach(() => { fs.rmSync(home, { recursive: true, force: true }); delete process.env.HUB_HOME; });

const mk = (id) => newFlow({ id, title: id, level: "medium", notion: null });

test("saveFlow writes flow.json and appends to log.md", () => {
  saveFlow("p", mk("01-a"), "created");
  saveFlow("p", mk("01-a"), "again");
  assert.equal(loadFlow("p", "01-a").id, "01-a");
  const log = fs.readFileSync(path.join(flowDir("p", "01-a"), "log.md"), "utf8").trim().split("\n");
  assert.equal(log.length, 2);
  assert.match(log[0], /^- \d{4}-\d\d-\d\dT\S+ created$/);
  assert.deepEqual(fs.readdirSync(flowDir("p", "01-a")).sort(), ["flow.json", "log.md"]);
});

test("nextFlowId numbers and slugs", () => {
  assert.equal(nextFlowId("p", "Export PDF"), "01-export-pdf");
  saveFlow("p", mk("01-export-pdf"), "x");
  assert.equal(nextFlowId("p", "Xuất  Đẹp (PDF)!"), "02-xuat-dep-pdf");
  assert.match(nextFlowId("p", "a".repeat(80)), /^02-a{40}$/);
});

test("a corrupt flow is listed with an error and the rest still load", () => {
  saveFlow("p", mk("01-good"), "x");
  saveFlow("p", mk("02-bad"), "x");
  const bad = path.join(flowDir("p", "02-bad"), "flow.json");
  fs.writeFileSync(bad, '{"id":');
  const all = listFlows();
  assert.equal(all.length, 2);
  const err = all.find((e) => e.error);
  assert.equal(err.id, "02-bad");
  assert.ok(err.error.includes(bad));
  assert.equal(all.find((e) => e.flow).flow.id, "01-good");
  assert.throws(() => loadFlow("p", "02-bad"), (e) => e instanceof HubFileError && e.path === bad);
  assert.equal(listFlows("p").length, 2);
  assert.deepEqual(listFlows("nope"), []);
});

test("items round-trip", () => {
  const a = addItem("p", "fix the typo", "user");
  const b = addItem("p", "second\nline", "agent");
  assert.notEqual(a, b);
  let items = listItems("p");
  assert.deepEqual(items.map((i) => [i.text, i.done, i.from]), [["fix the typo", false, "user"], ["second line", false, "agent"]]);
  doneItem("p", a);
  rmItem("p", b);
  items = listItems("p");
  assert.equal(items.length, 1);
  assert.equal(items[0].done, true);
  for (const l of fs.readFileSync(path.join(home, "projects", "p", "items.md"), "utf8").trim().split("\n"))
    assert.match(l, /^- \[( |x)\] .+ <!-- id:\w+ /);
  assert.throws(() => doneItem("p", "zzz"), /no item/);
});

test("withLock excludes, releases and breaks stale locks", () => {
  const target = path.join(home, "t");
  withLock(target, () => {
    assert.ok(fs.existsSync(target + ".lock"));
  });
  assert.ok(!fs.existsSync(target + ".lock"));
  fs.mkdirSync(target + ".lock");
  const old = new Date(Date.now() - 60_000);
  fs.utimesSync(target + ".lock", old, old);
  assert.equal(withLock(target, () => 7), 7);
  assert.throws(() => withLock(target, () => { throw new Error("boom"); }), /boom/);
  assert.ok(!fs.existsSync(target + ".lock"));
});

test("a flow.json with the wrong shape is listed with an error", () => {
  saveFlow("p", mk("01-good"), "x");
  const cases = { "02-empty": "{}", "03-array": "[]", "04-id": JSON.stringify({ ...mk("zzz") }),
    "05-parts": JSON.stringify({ ...mk("05-parts"), parts: null }),
    "06-appr": JSON.stringify({ ...mk("06-appr"), approvals: undefined }),
    "07-phase": JSON.stringify({ ...mk("07-phase"), phase: "bogus" }) };
  for (const [id, text] of Object.entries(cases)) {
    fs.mkdirSync(flowDir("p", id), { recursive: true });
    fs.writeFileSync(path.join(flowDir("p", id), "flow.json"), text);
  }
  const all = listFlows("p");
  assert.equal(all.length, 7);
  assert.equal(all.filter((e) => e.flow).length, 1);
  for (const e of all.filter((x) => x.error)) assert.ok(e.error.includes(path.join(flowDir("p", e.id), "flow.json")), e.id);
  assert.throws(() => loadFlow("p", "04-id"), HubFileError);
});

test("updateFlow loads, applies and saves under one lock", () => {
  saveFlow("p", mk("01-a"), "created");
  const r = updateFlow("p", "01-a", (f) => approve(f, "plan"));
  assert.match(r.log, /approved plan/);
  assert.ok(loadFlow("p", "01-a").approvals.plan);
  assert.ok(!fs.existsSync(path.join(flowDir("p", "01-a"), "flow.json.lock")));
  const log = fs.readFileSync(path.join(flowDir("p", "01-a"), "log.md"), "utf8");
  assert.match(log, /approved plan\n$/);
});

test("updateFlow leaves flow.json and log.md alone when the rule throws", () => {
  saveFlow("p", mk("01-a"), "created");
  const dir = flowDir("p", "01-a");
  const read = () => [fs.readFileSync(path.join(dir, "flow.json"), "utf8"), fs.readFileSync(path.join(dir, "log.md"), "utf8")];
  const before = read();
  assert.throws(() => updateFlow("p", "01-a", () => { return approve(mk("x"), "spec"); }), /no separate spec gate/);
  assert.deepEqual(read(), before);
  assert.ok(!fs.existsSync(path.join(dir, "flow.json.lock")));
  assert.throws(() => updateFlow("p", "99-missing", (f) => wait(f, "x")), HubFileError);
  assert.ok(!fs.existsSync(flowDir("p", "99-missing")));
});

test("log lines never contain newlines or control characters", () => {
  saveFlow("p", mk("01-a"), "one\n- 2026-01-01 forged\r\u001b[2K");
  const lines = fs.readFileSync(path.join(flowDir("p", "01-a"), "log.md"), "utf8").trim().split("\n");
  assert.equal(lines.length, 1);
  assert.ok(!/[\u0000-\u001f\u007f-\u009f]/.test(lines[0]));
});
