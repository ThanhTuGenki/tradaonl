import { test } from "node:test";
import assert from "node:assert/strict";
import {
  HubRuleError, newFlow, approve, advance, addPart, startPart, partToReview,
  recordReview, recordPr, partMerged, partClosed, wait, block, pause, resume,
} from "../mods/hub/lib/flow.mjs";

const large = () => newFlow({ id: "01-x", title: "X", level: "large", notion: null });
const medium = () => newFlow({ id: "01-x", title: "X", level: "medium", notion: null });
const iso = /^\d{4}-\d\d-\d\dT/;

test("new flows start in the right phase and small is rejected", () => {
  assert.equal(large().phase, "spec");
  assert.equal(medium().phase, "plan");
  assert.deepEqual(medium().dispatched, {});
  assert.throws(() => newFlow({ id: "1", title: "t", level: "small" }), /small work has no flow/);
});

test("large flow cannot leave spec before the spec is approved", () => {
  assert.throws(() => advance(large(), "plan"), (e) => e instanceof HubRuleError && /spec is not approved/.test(e.message));
});

test("medium approval of plan records both gates", () => {
  const { flow: f } = approve(medium(), "plan");
  assert.match(f.approvals.spec, iso);
  assert.match(f.approvals.plan, iso);
  assert.equal(f.status, "active");
});

test("approve clears waiting_for and does not mutate its input", () => {
  const w = wait(medium(), "which db?").flow;
  assert.equal(w.status, "needs-you");
  const { flow: f } = approve(w, "plan");
  assert.equal(f.waiting_for, null);
  assert.equal(w.approvals.plan, null);
});

test("build needs an approved plan and at least one part", () => {
  let f = medium();
  assert.throws(() => advance(f, "build"), /plan is not approved/);
  f = approve(f, "plan").flow;
  assert.throws(() => advance(f, "build"), /no parts/);
  f = addPart(f, "first").flow;
  const r = advance(f, "build");
  assert.equal(r.flow.phase, "build");
  assert.equal(typeof r.log, "string");
});

test("a third REJECTED review stops the flow", () => {
  let f = approve(medium(), "plan").flow;
  f = addPart(f, "p").flow;
  f = advance(f, "build").flow;
  f = recordReview(f, 1, "REJECTED", true).flow;
  f = recordReview(f, 1, "REJECTED", true).flow;
  assert.equal(f.phase, "build");
  assert.equal(f.status, "active");
  assert.equal(f.parts[0].review_rounds, 2);
  f = recordReview(f, 1, "REJECTED", true).flow;
  assert.equal(f.status, "needs-you");
  assert.match(f.waiting_for, /rejected 3 times/);
});

function ready(parts = 1) {
  let f = approve(medium(), "plan").flow;
  for (let i = 1; i <= parts; i++) f = addPart(f, `p${i}`).flow;
  f = advance(f, "build").flow;
  f = startPart(f, 1).flow;
  return partToReview(f, 1).flow;
}

test("APPROVED review goes to pr with GitHub and to done without", () => {
  const gh = recordReview(ready(), 1, "APPROVED", true).flow;
  assert.equal(gh.parts[0].state, "pr");
  assert.equal(gh.parts[0].pr, null);
  assert.equal(gh.phase, "pr");
  const no = recordReview(ready(), 1, "APPROVED_WITH_NOTES", false).flow;
  assert.equal(no.parts[0].state, "done");
  assert.equal(no.phase, "done");
  assert.equal(no.status, "done");
  const two = recordReview(ready(2), 1, "APPROVED", false).flow;
  assert.equal(two.parts[0].state, "done");
  assert.equal(two.current_part, 2);
  assert.equal(two.phase, "build");
});

test("merging a part starts the next one", () => {
  let f = recordReview(ready(2), 1, "APPROVED", true).flow;
  f = recordPr(f, 1, 14).flow;
  assert.equal(f.parts[0].pr, 14);
  f = partMerged(f, 1).flow;
  assert.equal(f.parts[0].state, "merged");
  assert.equal(f.current_part, 2);
  assert.equal(f.phase, "build");
  assert.equal(f.parts[1].state, "todo");
  f = startPart(f, 2).flow;
  f = partToReview(f, 2).flow;
  f = recordReview(f, 2, "APPROVED", true).flow;
  f = recordPr(f, 2, 15).flow;
  f = partMerged(f, 2).flow;
  assert.equal(f.phase, "done");
  assert.equal(f.status, "done");
});

test("a closed PR needs the user", () => {
  let f = recordReview(ready(), 1, "APPROVED", true).flow;
  f = recordPr(f, 1, 14).flow;
  f = partClosed(f, 1).flow;
  assert.equal(f.status, "needs-you");
  assert.match(f.waiting_for, /PR #14 was closed/);
  assert.notEqual(f.parts[0].state, "merged");
});

test("wait, block, pause, resume", () => {
  let f = medium();
  f = block(f, "no access").flow;
  assert.equal(f.status, "blocked");
  assert.equal(f.waiting_for, "no access");
  f = resume(f).flow;
  assert.equal(f.status, "active");
  assert.equal(f.waiting_for, null);
  f = pause(f).flow;
  assert.equal(f.status, "paused");
});

test("rules reject bad input", () => {
  assert.throws(() => advance(medium(), "nope"), HubRuleError);
  assert.throws(() => approve(medium(), "spec"), HubRuleError);
  assert.throws(() => approve(large(), "plan"), /spec is not approved/);
  assert.throws(() => startPart(medium(), 9), /no part 9/);
  assert.throws(() => recordReview(ready(), 1, "MAYBE", true), HubRuleError);
});
