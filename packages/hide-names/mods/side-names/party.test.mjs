import test from "node:test";
import assert from "node:assert/strict";
import { partyCount, TITLE } from "./party.js";

const agent = (status) => ({ status });

test("the footer counts every agent, and those that need you as the status row does (blocked)", () => {
  assert.deepEqual(partyCount([agent("blocked"), agent("working"), agent("idle"), agent("blocked"), agent("done")]), { agents: "5 agents", need: "2 need you" });
  assert.deepEqual(partyCount([agent("blocked")]), { agents: "1 agent", need: "1 needs you" });
  // None waiting: no second part. None at all: still a count.
  assert.deepEqual(partyCount([agent("working"), agent("done")]), { agents: "2 agents", need: null });
  assert.deepEqual(partyCount([]), { agents: "0 agents", need: null });
});

test("the sidebar's title is the layout's, not a name hide names changes", () => {
  assert.equal(TITLE, "Herdr · Party");
});
