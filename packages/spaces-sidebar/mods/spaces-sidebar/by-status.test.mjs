import test from "node:test";
import assert from "node:assert/strict";
import { groups, filterOf, FILTER, RIBBON } from "./by-status.js";

const agent = (address, status) => ({ address, status });

test("groups come in the order needs you, working, done, idle, each keeping the list's order", () => {
  const list = [agent("t1", "idle"), agent("t2", "done"), agent("t3", "blocked"), agent("t4", "working"), agent("t5", "blocked"), agent("t6", "idle")];
  assert.deepEqual(groups(list).map((g) => [g.key, g.rows.map((a) => a.address)]), [
    ["blocked", ["t3", "t5"]],
    ["working", ["t4"]],
    ["done", ["t2"]],
    ["idle", ["t1", "t6"]],
  ]);
});

test("empty groups are dropped, and an unknown status is idle", () => {
  assert.deepEqual(groups([]), []);
  assert.deepEqual(groups([agent("t1", "done"), agent("t2", "unknown")]).map((g) => [g.key, g.rows.length]), [["done", 1], ["idle", 1]]);
});

test("every group has its words for the ribbon", () => {
  assert.deepEqual(RIBBON, { blocked: "Needs you", working: "Working", done: "Done", idle: "Idle" });
});

test("the Agents filter holds only while the agents are under their spaces", () => {
  assert.equal(FILTER, "spaces-sidebar.filter");
  assert.equal(filterOf("agents", true), "agents");
  assert.equal(filterOf("all", true), "all");
  assert.equal(filterOf(undefined, true), "all");
  assert.equal(filterOf("bogus", true), "all");
  // In the list mode the agents list groups them itself: the sidebar shows everything.
  assert.equal(filterOf("agents", false), "all");
});
