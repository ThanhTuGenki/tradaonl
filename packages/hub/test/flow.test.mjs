import { test } from "node:test";
import assert from "node:assert/strict";
import {
  HubRuleError, newFlow, approve, advance, addPart, startPart, partToReview,
  recordReview, recordPr, partMerged, partClosed, wait, block, resume, holdFor, cleaned, finish, rename,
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
  f = startPart(f, 1).flow;
  f = partToReview(f, 1).flow;
  f = recordReview(f, 1, "REJECTED", true).flow;
  f = partToReview(startPart(f, 1).flow, 1).flow;
  f = recordReview(f, 1, "REJECTED", true).flow;
  assert.equal(f.phase, "build");
  assert.equal(f.status, "active");
  assert.equal(f.parts[0].review_rounds, 2);
  f = partToReview(startPart(f, 1).flow, 1).flow;
  f = recordReview(f, 1, "REJECTED", true).flow;
  assert.equal(f.status, "needs-you");
  assert.match(f.waiting_for, /rejected 3 times/);
  assert.throws(() => partToReview(startPart(f, 1).flow, 1), /resume the flow first/);
  f = resume(f).flow;
  f = partToReview(startPart(f, 1).flow, 1).flow;
  assert.equal(f.parts[0].state, "review");
});

function ready(parts = 1) {
  let f = approve(medium(), "plan").flow;
  for (let i = 1; i <= parts; i++) f = addPart(f, `p${i}`).flow;
  f = advance(f, "build").flow;
  f = startPart(f, 1).flow;
  return partToReview(f, 1).flow;
}

test("APPROVED review goes to pr with GitHub and, the last part, to the clean-up without", () => {
  const gh = recordReview(ready(), 1, "APPROVED", true).flow;
  assert.equal(gh.parts[0].state, "pr");
  assert.equal(gh.parts[0].pr, null);
  assert.equal(gh.phase, "pr");
  const no = recordReview(ready(), 1, "APPROVED_WITH_NOTES", false).flow;
  assert.equal(no.parts[0].state, "done");
  assert.equal(no.phase, "clean");
  assert.equal(no.status, "active");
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
  assert.equal(f.phase, "clean", "the last merge leads to the clean-up, not to done");
  assert.equal(f.status, "active");
});

test("the clean-up, then Finish: the flow is done only when the user finishes it", () => {
  let f = recordReview(ready(), 1, "APPROVED", false).flow;
  assert.equal(f.phase, "clean");
  assert.throws(() => finish(f), /only after its clean-up/);
  assert.throws(() => advance(f, "finish"), /hub cleaned and hub finish/);
  assert.throws(() => advance(f, "done"), /hub cleaned and hub finish/);
  const kept = cleaned(f, "worktree hub-01-1 has changes not committed").flow;
  assert.equal(kept.phase, "finish");
  assert.equal(kept.status, "needs-you");
  assert.equal(kept.kept, "worktree hub-01-1 has changes not committed");
  assert.equal(kept.waiting_for, "Ready to finish. Kept: worktree hub-01-1 has changes not committed");
  f = cleaned(f, "").flow;
  assert.equal(f.kept, null);
  assert.equal(f.waiting_for, "Ready to finish");
  assert.throws(() => cleaned(f, ""), /not clean/);
  f = finish(f).flow;
  assert.equal(f.phase, "done");
  assert.equal(f.status, "done");
  assert.equal(f.waiting_for, null);
  assert.throws(() => finish(f), /already done/);
  assert.throws(() => cleaned(medium(), ""), /not clean/);
});

test("rename gives a flow a clearer title, on one line, and refuses an empty or long one", () => {
  const f = rename(medium(), "  Limit wrong-password\ntries on login  ").flow;
  assert.equal(f.title, "Limit wrong-password tries on login");
  assert.equal(f.id, medium().id);
  assert.throws(() => rename(medium(), " \t "), /empty/);
  assert.throws(() => rename(medium(), "x".repeat(121)), /longer than 120/);
  assert.equal(rename(medium(), "x".repeat(120)).flow.title.length, 120);
});

test("a closed PR needs the user", () => {
  let f = recordReview(ready(), 1, "APPROVED", true).flow;
  f = recordPr(f, 1, 14).flow;
  f = partClosed(f, 1).flow;
  assert.equal(f.status, "needs-you");
  assert.match(f.waiting_for, /PR #14 was closed/);
  assert.notEqual(f.parts[0].state, "merged");
});

test("wait, block, resume", () => {
  let f = medium();
  f = block(f, "no access").flow;
  assert.equal(f.status, "blocked");
  assert.equal(f.waiting_for, "no access");
  f = resume(f).flow;
  assert.equal(f.status, "active");
  assert.equal(f.waiting_for, null);
  // A flow paused before pause was removed: resume takes it on.
  f = resume({ ...wait(f, "x").flow, status: "paused" }).flow;
  assert.equal(f.status, "active");
});

test("rules reject bad input", () => {
  assert.throws(() => advance(medium(), "nope"), HubRuleError);
  assert.throws(() => approve(medium(), "spec"), HubRuleError);
  assert.throws(() => approve(large(), "plan"), /spec is not approved/);
  assert.throws(() => startPart(medium(), 9), /no part 9/);
  assert.throws(() => recordReview(ready(), 1, "MAYBE", true), HubRuleError);
});

test("a repeated merge event is refused and changes nothing", () => {
  let f = recordReview(ready(2), 1, "APPROVED", true).flow;
  f = recordPr(f, 1, 14).flow;
  f = partMerged(f, 1).flow;
  f = wait(f, "question").flow;
  const before = structuredClone(f);
  assert.throws(() => partMerged(f, 1), (e) => e instanceof HubRuleError && /already merged/.test(e.message));
  assert.deepEqual(f, before);
  assert.throws(() => partMerged(f, 2), /no open PR/);
});

test("merging needs a PR number", () => {
  const f = recordReview(ready(), 1, "APPROVED", true).flow;
  assert.throws(() => partMerged(f, 1), /no open PR/);
});

test("finishing a later part never ends the flow while an earlier one is open", () => {
  let f = approve(medium(), "plan").flow;
  f = addPart(addPart(f, "a").flow, "b").flow;
  f = startPart(f, 2).flow;
  f = partToReview(f, 2).flow;
  f = recordReview(f, 2, "APPROVED", false).flow;
  assert.equal(f.status, "active");
  assert.equal(f.phase, "build");
  assert.equal(f.current_part, 1);
  assert.throws(() => advance(f, "clean"), /not every part/);
});

test("partClosed needs an open PR", () => {
  let f = recordReview(ready(), 1, "APPROVED", true).flow;
  assert.throws(() => partClosed(f, 1), /no open PR/);
  f = recordPr(f, 1, 14).flow;
  f = partMerged(f, 1).flow;
  assert.throws(() => partClosed(f, 1), /no open PR/);
});

test("recordPr only works on a part waiting for its PR", () => {
  let f = recordReview(ready(2), 1, "APPROVED", true).flow;
  assert.throws(() => recordPr(f, 2, 20), /not waiting for a PR/);
  f = recordPr(f, 1, 14).flow;
  assert.equal(recordPr(f, 1, 14).flow.parts[0].pr, 14);
  assert.throws(() => recordPr(f, 1, 15), /already has PR #14/);
  f = partMerged(f, 1).flow;
  assert.throws(() => recordPr(f, 1, 14), /not waiting for a PR/);
});

test("a review needs a part in review", () => {
  let f = approve(medium(), "plan").flow;
  f = addPart(f, "p").flow;
  assert.throws(() => recordReview(f, 1, "APPROVED", true), /not in review/);
  f = startPart(f, 1).flow;
  assert.throws(() => recordReview(f, 1, "APPROVED_WITH_NOTES", false), /not in review/);
  f = recordReview(partToReview(f, 1).flow, 1, "APPROVED", true).flow;
  assert.throws(() => recordReview(f, 1, "APPROVED", true), /not in review/);
  assert.throws(() => recordReview(newFlow({ id: "1-a", title: "t", level: "medium" }), 1, "APPROVED", true), /no part 1/);
});

// Two parts both waiting on their PRs (#14 and #15).
function twoPrs() {
  let f = recordReview(ready(2), 1, "APPROVED", true).flow;
  f = recordPr(f, 1, 14).flow;
  f = partToReview(startPart(f, 2).flow, 2).flow;
  f = recordReview(f, 2, "APPROVED", true).flow;
  return recordPr(f, 2, 15).flow;
}

test("a part merging keeps a block or a question about something else", () => {
  const q = partMerged(wait(twoPrs(), "Comment from mallory needs you").flow, 2).flow;
  assert.equal(q.status, "needs-you");
  assert.equal(q.waiting_for, "Comment from mallory needs you");
  assert.equal(q.current_part, 1);
  const b = partMerged(block(twoPrs(), "no access").flow, 1).flow;
  assert.equal(b.status, "blocked");
  assert.equal(b.waiting_for, "no access");
});

test("a part merging clears a hold that was about that part", () => {
  const closed = partMerged(partClosed(twoPrs(), 1).flow, 1).flow;
  assert.equal(closed.status, "active");
  assert.equal(closed.waiting_for, null);
  const other = partMerged(partClosed(twoPrs(), 1).flow, 2).flow;
  assert.equal(other.status, "needs-you", "the closed PR of part 1 still needs the user");
  assert.match(other.waiting_for, /PR #14 was closed/);
});

test("holdFor waits on an active flow and adds to an existing hold", () => {
  const a = holdFor(medium(), "Comment from bob needs you").flow;
  assert.equal(a.status, "needs-you");
  assert.equal(a.waiting_for, "Comment from bob needs you");
  const q = holdFor(wait(medium(), "which db?").flow, "Comment from bob needs you").flow;
  assert.equal(q.status, "needs-you");
  assert.equal(q.waiting_for, "which db?; Comment from bob needs you");
  const p = holdFor({ ...medium(), status: "paused" }, "Comment from bob needs you").flow;
  assert.equal(p.status, "paused");
  assert.equal(p.waiting_for, "Comment from bob needs you");
  const b = holdFor(block(medium(), "no access").flow, "Comment from bob needs you").flow;
  assert.equal(b.status, "blocked");
  assert.equal(b.waiting_for, "no access; Comment from bob needs you");
});

test("stored wait, block, part and notion text has no line breaks or control characters", () => {
  const bad = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e]/;
  assert.ok(!bad.test(wait(medium(), "a\nb\u001b[2J").flow.waiting_for));
  assert.ok(!bad.test(block(medium(), "a\r\nb").flow.waiting_for));
  assert.ok(!bad.test(addPart(medium(), "p\u2028q").flow.parts[0].title));
  assert.ok(!bad.test(newFlow({ id: "01-x", title: "X", level: "medium", notion: "https://n.example/x\nforged" }).notion));
});

test("a part merging takes only its own hold off waiting_for", () => {
  let f = partClosed(twoPrs(), 1).flow;
  f = holdFor(f, "Comment from mallory needs you").flow;
  assert.match(f.waiting_for, /; Comment from mallory needs you$/);
  const m = partMerged(f, 1).flow;
  assert.equal(m.status, "needs-you");
  assert.equal(m.waiting_for, "Comment from mallory needs you");
  // nothing else waits: active again
  const alone = partMerged(partClosed(twoPrs(), 1).flow, 1).flow;
  assert.equal(alone.status, "active");
  assert.equal(alone.waiting_for, null);
  // part 12's hold is not part 1's
  const other = { ...partClosed(twoPrs(), 1).flow, waiting_for: "PR #9 was closed without merging; decide what to do with part 12" };
  assert.equal(partMerged(other, 1).flow.status, "needs-you");
});
