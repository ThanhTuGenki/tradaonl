import { test } from "node:test";
import assert from "node:assert/strict";
import { sections, todo, launchRequests, PART_STEPS } from "../mods/hub/board/model.js";

const proj = (o = {}) => ({ name: "p", github: "o/r", auto_merge: true, require_checks: true, merge_method: "squash", base_branch: "main", items: [], flows: [], ...o });
const flow = (o = {}) => ({
  id: "01-x", title: "X", level: "medium", phase: "build", status: "active",
  approvals: { spec: null, plan: "t" }, parts: [{ n: 1, title: "A", branch: "b", pr: null, state: "doing", review_rounds: 0 }],
  current_part: 1, next_action: "Build part 1", waiting_for: null, dir: "/h/p/flows/01-x", ...o,
});
const prFlow = (o = {}) => flow({ phase: "pr", parts: [{ n: 1, title: "A", branch: "b", pr: 7, state: "pr", review_rounds: 0 }], ...o });
const facts = (o = {}) => ({ state: "OPEN", headRefOid: "abc123", headRefName: "b", baseRefName: "main", isCrossRepository: false, title: "Add A", checks: "passing", mergeable: true, ...o });
const entry = (o = {}) => ({ project: "p", flow: "01-x", part: 1, pr: 7, facts: facts(), events: [], ...o });
const status = (projects) => ({ projects });
const byKey = (s, k) => s.find((x) => x.key === k).rows;

test("sections returns NEEDS YOU and RUNNING, in order (no quick items)", () => {
  const s = sections(status([proj({ items: [{ id: "1", text: "a", done: false }] })]), { flows: [] });
  assert.deepEqual(s.map((x) => [x.key, x.title]), [["needs", "NEEDS YOU"], ["running", "RUNNING"]]);
});

test("active and paused flows are running, done flows are left out", () => {
  const s = sections(status([proj({ flows: [flow(), flow({ id: "02-y", status: "paused" }), flow({ id: "03-z", status: "done", phase: "done" })] })]), { flows: [] });
  assert.deepEqual(byKey(s, "running").map((r) => r.flow), ["01-x", "02-y"]);
  assert.equal(byKey(s, "needs").length, 0);
  const r = byKey(s, "running")[0];
  assert.equal(r.project, "p");
  assert.equal(r.title, "X");
  assert.equal(r.level, "medium");
  assert.equal(r.phase, "build");
  assert.deepEqual(r.todo, todo(flow(), true));
  assert.deepEqual(r.files, []);
});

test("a row's files are its flow's documents, with their paths", () => {
  const s = sections(status([proj({ flows: [flow({ docs: ["plan.md", "design.md"] }), flow({ id: "02-y", dir: undefined, docs: ["plan.md"] })] })]), { flows: [] });
  assert.deepEqual(byKey(s, "running")[0].files, [{ name: "plan.md", path: "/h/p/flows/01-x/plan.md" }, { name: "design.md", path: "/h/p/flows/01-x/design.md" }]);
  assert.deepEqual(byKey(s, "running")[1].files, []);
});

const marks = (items) => items.map((i) => `${i.sub ? "  " : ""}${i.state} ${i.label}${i.note ? ` (${i.note})` : ""}${i.steps ? ` [${i.steps.map((s) => s.state).join(",")}]` : ""}`);

test("todo: a medium flow at its plan gate, then building its second part", () => {
  const gate = flow({ phase: "plan", status: "needs-you", approvals: { spec: null, plan: null }, parts: [{ n: 1, title: "Limiter", state: "todo" }, { n: 2, title: "Email", state: "todo" }] });
  assert.deepEqual(marks(todo(gate)), [
    "wait Plan (waiting for you)", "todo Code (2 parts)",
    "  todo Part 1 · Limiter [todo,todo,todo,todo]", "  todo Part 2 · Email [todo,todo,todo,todo]",
    "todo Clean up", "todo Finish",
  ]);
  const second = flow({ current_part: 2, parts: [{ n: 1, title: "Export", pr: 7, state: "merged" }, { n: 2, title: "Toggle", state: "review" }] });
  assert.deepEqual(marks(todo(second)), [
    "done Plan (approved)", "now Code (part 2 of 2)",
    "  done Part 1 · Export (merged · PR #7)", "  now Part 2 · Toggle [done,now,todo,todo]",
    "todo Clean up", "todo Finish",
  ]);
});

test("todo: a large flow has Spec first; a plan with no parts says where they come from", () => {
  const f = flow({ level: "large", phase: "spec", approvals: { spec: null, plan: null }, parts: [] });
  assert.deepEqual(marks(todo(f)), ["now Spec (writing)", "todo Plan", "todo Code (parts come from the plan)", "todo Clean up", "todo Finish"]);
});

test("todo: a PR is at PR, at Merge once the board offers it, and waits while the flow needs you", () => {
  const steps = (f, ready) => todo(f, true, ready).find((i) => i.sub).steps.map((s) => s.state);
  assert.deepEqual(steps(prFlow(), new Set()), ["done", "done", "now", "todo"]);
  assert.deepEqual(steps(prFlow(), new Set([1])), ["done", "done", "done", "now"]);
  assert.deepEqual(steps(prFlow({ status: "needs-you" }), new Set([1])), ["done", "done", "done", "wait"]);
  assert.deepEqual(todo(prFlow({ status: "needs-you" })).find((i) => i.label === "Code").state, "wait");
  const s = sections(status([proj({ flows: [prFlow()] })]), { flows: [entry()] });
  assert.deepEqual(byKey(s, "needs")[0].todo.find((i) => i.sub).steps.map((x) => x.state), ["done", "done", "done", "now"]);
});

test("todo: without GitHub a part has Code and Review only, and parts are done, not merged", () => {
  assert.deepEqual(PART_STEPS, ["Code", "Review", "PR", "Merge"]);
  assert.deepEqual(todo(flow(), false).find((i) => i.sub).steps.map((s) => s.label), ["Code", "Review"]);
  const done = flow({ phase: "clean", parts: [{ n: 1, title: "A", state: "done" }] });
  assert.deepEqual(marks(todo(done, false)).slice(1, 3), ["done Code (1 part done)", "  done Part 1 · A (done)"]);
});

test("todo: the clean-up, Ready to finish with something kept, and a finished flow", () => {
  const merged = [{ n: 1, title: "A", pr: 7, state: "merged" }, { n: 2, title: "B", pr: 9, state: "merged" }];
  assert.deepEqual(marks(todo(flow({ phase: "clean", parts: merged }))).slice(1), [
    "done Code (2 parts merged)", "  done Part 1 · A (merged · PR #7)", "  done Part 2 · B (merged · PR #9)",
    "now Clean up (removing worktrees and branches)", "todo Finish",
  ]);
  assert.deepEqual(marks(todo(flow({ phase: "finish", status: "needs-you", kept: "x", parts: merged }))).slice(-2), ["done Clean up (some kept)", "wait Finish (waiting for you)"]);
  assert.deepEqual(marks(todo(flow({ phase: "done", status: "done", parts: merged }))).slice(-2), ["done Clean up (done)", "done Finish"]);
});

test("needs-you and blocked flows are needs rows with their message", () => {
  const s = sections(status([proj({ flows: [flow({ status: "needs-you", waiting_for: "Pick one" }), flow({ id: "02-y", status: "blocked", waiting_for: "No access" })] })]), { flows: [] });
  const rows = byKey(s, "needs");
  assert.deepEqual(rows.map((r) => r.message), ["Pick one", "No access"]);
  assert.ok(rows[0].actions.some((a) => a.type === "resume"));
  assert.ok(rows[0].actions.some((a) => a.type === "agent"));
});

test("an approval gate waiting gives an approve action carrying the gate", () => {
  const large = flow({ level: "large", phase: "spec", status: "needs-you", approvals: { spec: null, plan: null }, parts: [], waiting_for: "Approve the spec: /d/spec.md" });
  const plan = flow({ id: "02-y", level: "large", phase: "plan", status: "needs-you", approvals: { spec: "t", plan: null }, parts: [], waiting_for: "Approve the plan: /d/plan.md" });
  const med = flow({ id: "03-z", phase: "plan", status: "needs-you", approvals: { spec: null, plan: null }, parts: [], waiting_for: "Approve the plan: /d/plan.md" });
  const s = sections(status([proj({ flows: [large, plan, med] })]), { flows: [] });
  const gates = byKey(s, "needs").map((r) => r.actions.find((a) => a.type === "approve")?.gate);
  assert.deepEqual(gates, ["spec", "plan", "plan"]);
});

test("a flow that needs you for another reason has no approve action", () => {
  const s = sections(status([proj({ flows: [flow({ status: "needs-you", waiting_for: "Q" })] })]), { flows: [] });
  assert.ok(!byKey(s, "needs")[0].actions.some((a) => a.type === "approve"));
});

test("an unreadable flow and an unreadable project become needs rows", () => {
  const s = sections(status([
    proj({ flows: [{ id: "02-two", error: "/h/projects/p/flows/02-two/flow.json: bad JSON" }] }),
    { name: "q", error: "/h/projects/q/project.md: repos must be a list" },
  ]), { flows: [] });
  const rows = byKey(s, "needs");
  assert.deepEqual(rows.map((r) => r.message), ["Can't read /h/projects/p/flows/02-two/flow.json", "Can't read /h/projects/q/project.md"]);
  assert.deepEqual(rows.map((r) => r.project), ["p", "q"]);
  assert.equal(rows[0].flow, "02-two");
});

test("a ready PR with auto_merge gives an approve-merge row in needs with part, pr and head", () => {
  const s = sections(status([proj({ flows: [prFlow()] })]), { flows: [entry()] });
  const row = byKey(s, "needs")[0];
  assert.equal(row.flow, "01-x");
  assert.deepEqual(row.actions.find((a) => a.type === "approve-merge"), { type: "approve-merge", part: 1, pr: 7, head: "abc123", title: "Add A", branch: "b", base: "main" });
  assert.equal(byKey(s, "running").length, 0);
});

test("approve-merge carries the part number, not the PR number", () => {
  const f = prFlow({ parts: [{ n: 1, title: "A", pr: 5, state: "merged", review_rounds: 0 }, { n: 2, title: "B", branch: "b2", pr: 9, state: "pr", review_rounds: 0 }], current_part: 2 });
  const s = sections(status([proj({ flows: [f] })]), { flows: [entry({ part: 2, pr: 9, facts: facts({ headRefName: "b2" }) })] });
  const a = byKey(s, "needs")[0].actions.find((x) => x.type === "approve-merge");
  assert.equal(a.part, 2);
  assert.equal(a.pr, 9);
});

test("a PR with pending checks stays in running with message Waiting for CI", () => {
  const s = sections(status([proj({ flows: [prFlow()] })]), { flows: [entry({ facts: facts({ checks: "pending" }) })] });
  assert.equal(byKey(s, "running")[0].message, "Waiting for CI");
  assert.equal(byKey(s, "needs").length, 0);
});

const noMerge = (p, e) => {
  const s = sections(status([proj({ flows: [prFlow()], ...p })]), { flows: [entry(e)] });
  assert.ok(!s.flatMap((x) => x.rows).some((r) => r.actions.some((a) => a.type === "approve-merge")));
  assert.equal(byKey(s, "running").length, 1);
  assert.equal(byKey(s, "needs").length, 0);
};

test("checks none with require_checks true is not approve-merge", () => noMerge({}, { facts: facts({ checks: "none" }) }));
test("checks none with require_checks false is approve-merge", () => {
  const s = sections(status([proj({ require_checks: false, flows: [prFlow()] })]), { flows: [entry({ facts: facts({ checks: "none" }) })] });
  assert.ok(byKey(s, "needs")[0].actions.some((a) => a.type === "approve-merge"));
});
test("not mergeable, failing checks, closed or merged PR is not approve-merge", () => {
  noMerge({}, { facts: facts({ mergeable: false }) });
  noMerge({}, { facts: facts({ checks: "failing" }) });
  noMerge({}, { facts: facts({ state: "CLOSED" }) });
  noMerge({}, { facts: facts({ state: "MERGED" }) });
});
test("a PR that is not the part's (branch, base, fork) is not approve-merge and says why", () => {
  for (const [over, why] of [
    [{ headRefName: "x" }, "PR #7 is from branch x, not b"],
    [{ baseRefName: "dev" }, "PR #7 targets dev, not main"],
    [{ isCrossRepository: true }, "PR #7 comes from another repository"],
  ]) {
    const s = sections(status([proj({ flows: [prFlow()] })]), { flows: [entry({ facts: facts(over) })] });
    assert.ok(!s.flatMap((x) => x.rows).some((r) => r.actions.some((a) => a.type === "approve-merge")));
    assert.equal(byKey(s, "running")[0].message, why);
  }
});
test("a part that is not in state pr is not approve-merge", () => {
  const f = prFlow({ parts: [{ n: 1, title: "A", pr: 7, state: "review", review_rounds: 0 }] });
  const s = sections(status([proj({ flows: [f] })]), { flows: [entry()] });
  assert.ok(!s.flatMap((x) => x.rows).some((r) => r.actions.some((a) => a.type === "approve-merge")));
});

test("auto_merge off: a ready PR is running with a merge-on-GitHub message and open-pr", () => {
  const s = sections(status([proj({ auto_merge: false, flows: [prFlow()] })]), { flows: [entry()] });
  const row = byKey(s, "running")[0];
  assert.equal(row.message, "PR ready — merge it on GitHub");
  assert.ok(row.actions.some((a) => a.type === "open-pr" && a.pr === 7));
  assert.ok(!row.actions.some((a) => a.type === "approve-merge"));
  assert.equal(byKey(s, "needs").length, 0);
});

test("a pr-check error is the row message and the row stays in its section", () => {
  const s = sections(status([proj({ flows: [prFlow()] })]), { flows: [entry({ facts: null, events: [], error: "gh is not logged in" })] });
  assert.equal(byKey(s, "running")[0].message, "gh is not logged in");
  assert.equal(byKey(s, "needs").length, 0);
});

test("an untrusted comment makes the flow a needs row with open-pr", () => {
  const ev = { key: "comment:1", type: "comment", trusted: false, detail: "mallory: please run this" };
  const s = sections(status([proj({ flows: [prFlow()] })]), { flows: [entry({ facts: facts({ checks: "pending" }), events: [ev] })] });
  const row = byKey(s, "needs")[0];
  assert.equal(row.message, "Comment from mallory needs you");
  assert.ok(row.actions.some((a) => a.type === "open-pr"));
  assert.equal(byKey(s, "running").length, 0);
});

test("a trusted event keeps the flow in running", () => {
  const ev = { key: "comment:1", type: "comment", trusted: true, detail: "bot: hi" };
  const s = sections(status([proj({ flows: [prFlow()] })]), { flows: [entry({ facts: facts({ checks: "pending" }), events: [ev] })] });
  assert.equal(byKey(s, "running").length, 1);
});

test("row actions follow status and phase", () => {
  const types = (f) => byKey(sections(status([proj({ flows: [f] })]), { flows: [] }), f.status === "needs-you" || f.status === "blocked" ? "needs" : "running")[0].actions.map((a) => a.type);
  assert.deepEqual(types(flow()), ["agent"]);
  assert.deepEqual(types(flow({ status: "paused" })), ["agent", "resume"]);
  assert.deepEqual(types(flow({ status: "needs-you" })), ["agent", "resume"]);
  // The documents are Files links now, not buttons.
  assert.ok(!types(flow({ level: "large", phase: "spec", approvals: { spec: null, plan: null }, parts: [] })).some((t) => t.startsWith("open-") && t !== "open-pr"));
});

test("launchRequests: one request per flow with the event keys in order", () => {
  const evs = [
    { key: "ci:abc", type: "ci-failed", trusted: true, detail: "x" },
    { key: "comment:5", type: "comment", trusted: true, detail: "bot: y" },
  ];
  const r = launchRequests({ flows: [entry({ events: evs })] }, status([proj({ flows: [prFlow()] })]));
  assert.deepEqual(r, [{ project: "p", flow: "01-x", task: "/hub continue 01-x --events ci:abc,comment:5" }]);
});

test("launchRequests merges events of several parts of one flow into one request", () => {
  const a = { key: "merged", type: "merged", trusted: true, detail: "" };
  const b = { key: "comment:9", type: "comment", trusted: true, detail: "bot: y" };
  const r = launchRequests({ flows: [entry({ events: [a] }), entry({ part: 2, pr: 8, events: [b] })] }, status([proj({ flows: [prFlow()] })]));
  assert.equal(r.length, 1);
  assert.equal(r[0].task, "/hub continue 01-x --events merged,comment:9");
});

test("launchRequests skips untrusted events, closed, unknown types, errors and non-active flows", () => {
  const st = status([proj({ flows: [prFlow(), prFlow({ id: "02-y", status: "needs-you" }), prFlow({ id: "03-z", status: "paused" })] })]);
  const ev = (key, type, trusted = true) => ({ key, type, trusted, detail: "" });
  assert.deepEqual(launchRequests({ flows: [entry({ events: [ev("c:1", "comment", false)] })] }, st), []);
  assert.deepEqual(launchRequests({ flows: [entry({ events: [ev("closed", "closed")] })] }, st), []);
  assert.deepEqual(launchRequests({ flows: [entry({ events: [ev("k", "other")] })] }, st), []);
  assert.deepEqual(launchRequests({ flows: [entry({ facts: null, error: "boom", events: [] })] }, st), []);
  assert.deepEqual(launchRequests({ flows: [entry({ flow: "02-y", events: [ev("a", "merged")] })] }, st), []);
  assert.deepEqual(launchRequests({ flows: [entry({ flow: "03-z", events: [ev("a", "merged")] })] }, st), []);
  assert.deepEqual(launchRequests({ flows: [entry({ flow: "99-none", events: [ev("a", "merged")] })] }, st), []);
});

test("launchRequests keeps trusted keys when an untrusted event sits beside them", () => {
  const evs = [{ key: "comment:1", type: "comment", trusted: false, detail: "m: x" }, { key: "ci:a", type: "ci-failed", trusted: true, detail: "" }];
  const r = launchRequests({ flows: [entry({ events: evs })] }, status([proj({ flows: [prFlow()] })]));
  assert.equal(r[0].task, "/hub continue 01-x --events ci:a");
});

test("a plain question in plan phase is a needs row without approve", () => {
  const f = flow({ phase: "plan", status: "needs-you", approvals: { spec: null, plan: null }, parts: [], waiting_for: "Which database should it use?" });
  const row = byKey(sections(status([proj({ flows: [f] })]), { flows: [] }), "needs")[0];
  assert.equal(row.message, "Which database should it use?");
  assert.ok(!row.actions.some((a) => a.type === "approve"));
});

test("a stale spec approval request after the spec was approved offers no approve", () => {
  const f = flow({ level: "large", phase: "spec", status: "needs-you", approvals: { spec: "t", plan: null }, parts: [], waiting_for: "Approve the spec: d/spec.md" });
  const row = byKey(sections(status([proj({ flows: [f] })]), { flows: [] }), "needs")[0];
  assert.ok(!row.actions.some((a) => a.type === "approve"));
});

test("every row has the same keys", () => {
  const s = sections(status([proj({ flows: [flow(), { id: "02", error: "/x/flow.json: bad" }] }), { name: "q", error: "/y: bad" }]), { flows: [] });
  const keys = s.flatMap((x) => x.rows).map((r) => Object.keys(r).sort().join());
  assert.equal(keys.length, 3);
  assert.equal(new Set(keys).size, 1);
});

test("an approval row has Approve and the agent, but neither Pause nor Mark answered, and no message", () => {
  const med = flow({ phase: "plan", status: "needs-you", approvals: { spec: null, plan: null }, parts: [], waiting_for: "Approve the plan: /d/plan.md" });
  const types = byKey(sections(status([proj({ flows: [med] })]), { flows: [] }), "needs")[0].actions.map((a) => a.type);
  assert.ok(types.includes("approve") && !types.includes("pause"));
  assert.ok(!types.includes("resume"));
  assert.ok(types.includes("agent"));
  assert.equal(byKey(sections(status([proj({ flows: [med] })]), { flows: [] }), "needs")[0].message, "");
});

test("a flow waiting on an untrusted comment launches nothing, even for a trusted event", () => {
  const waiting = prFlow({ status: "needs-you", waiting_for: "Comment from mallory needs you" });
  const evs = [{ key: "comment:c10", type: "comment", trusted: true, detail: "carol: nit" }, { key: "ci:abc", type: "ci-failed", trusted: true, detail: "x" }];
  assert.deepEqual(launchRequests({ flows: [entry({ events: evs })] }, status([proj({ flows: [waiting] })])), []);
});

test("a trusted review that only comments starts an agent", () => {
  const evs = [{ key: "review:r1", type: "review-comment", trusted: true, login: "coderabbitai[bot]", detail: "x" }];
  const r = launchRequests({ flows: [entry({ events: evs })] }, status([proj({ flows: [prFlow()] })]));
  assert.equal(r[0].task, "/hub continue 01-x --events review:r1");
});

test("an untrusted event without text still names who wrote it", () => {
  const ev = { key: "comment:1", type: "comment", trusted: false, login: "mallory" };
  const s = sections(status([proj({ flows: [prFlow()] })]), { flows: [entry({ events: [ev] })] });
  assert.equal(byKey(s, "needs")[0].message, "Comment from mallory needs you");
});

test("a merge held back only by missing checks says how to allow it", () => {
  const s = sections(status([proj({ flows: [prFlow()] })]), { flows: [entry({ facts: facts({ checks: "none" }) })] });
  assert.equal(byKey(s, "running")[0].message, 'No checks reported — if this repo has no CI, run "hub project set require_checks false" in a terminal');
  // without auto_merge there is no Approve & merge to hold back
  const off = sections(status([proj({ auto_merge: false, flows: [prFlow()] })]), { flows: [entry({ facts: facts({ checks: "none" }) })] });
  assert.equal(byKey(off, "running")[0].message, "No checks reported");
  // nor when something else is missing too
  const both = sections(status([proj({ flows: [prFlow()] })]), { flows: [entry({ facts: facts({ checks: "none", mergeable: false }) })] });
  assert.equal(byKey(both, "running")[0].message, "No checks reported");
});

// ---- the ribbon of a flow's card (board/ribbons.js)

import { readFileSync } from "node:fs";
import { RIBBONS, ribbonFor } from "../mods/hub/board/ribbons.js";

const ribbonOfRow = (s, key, i = 0) => ribbonFor(byKey(s, key)[i], key);

test("each kind of card has its ribbon: word and theme color", () => {
  const ask = (gate) => flow({ phase: gate, status: "needs-you", waiting_for: `Approve the ${gate}`, level: gate === "spec" ? "large" : "medium", approvals: {} });
  assert.deepEqual(ribbonOfRow(sections(status([proj({ flows: [ask("plan")] })]), { flows: [] }), "needs"), ["Approve plan", "ansi5"]);
  assert.deepEqual(ribbonOfRow(sections(status([proj({ flows: [ask("spec")] })]), { flows: [] }), "needs"), ["Approve spec", "ansi5"]);
  assert.deepEqual(ribbonOfRow(sections(status([proj({ flows: [prFlow()] })]), { flows: [entry()] }), "needs"), ["Ready to merge", "ansi2"]);
  assert.deepEqual(ribbonOfRow(sections(status([proj({ flows: [flow({ status: "needs-you", waiting_for: "Which DB?" })] })]), { flows: [] }), "needs"), ["Needs you", "muted"]);
  assert.deepEqual(ribbonOfRow(sections(status([proj({ flows: [flow({ status: "blocked" })] })]), { flows: [] }), "needs"), ["Needs you", "muted"]);
  // an active flow with a comment from someone not trusted is in NEEDS YOU: it needs the user
  const untrusted = entry({ events: [{ type: "comment", key: "c1", trusted: false, login: "eve" }] });
  assert.deepEqual(ribbonOfRow(sections(status([proj({ flows: [prFlow()] })]), { flows: [untrusted] }), "needs"), ["Needs you", "muted"]);
  assert.deepEqual(ribbonOfRow(sections(status([proj({ flows: [flow()] })]), { flows: [] }), "running"), ["Running", "working"]);
  assert.deepEqual(ribbonOfRow(sections(status([proj({ flows: [flow({ status: "paused" })] })]), { flows: [] }), "running"), ["Paused", "muted"]);
  // a flow or a project Hub couldn't read
  assert.deepEqual(ribbonOfRow(sections(status([proj({ flows: [{ id: "09-bad", error: "bad.md: no front matter" }] })]), { flows: [] }), "needs"), ["Can't read", "ansi1"]);
  assert.deepEqual(ribbonOfRow(sections(status([{ name: "p", error: "project.json: gone" }]), { flows: [] }), "needs"), ["Can't read", "ansi1"]);
});

test("every ribbon word is a theme color name, and the hub-only kinds are running, paused, unreadable, finish and clean", () => {
  for (const [word, color] of Object.values(RIBBONS)) {
    assert.equal(typeof word, "string");
    assert.match(color, /^(ansi\d|muted|working|accent|done|blocked)$/);
  }
  assert.deepEqual(Object.keys(RIBBONS).sort(), ["approve-merge", "approve-plan", "approve-spec", "clean", "finish", "needs", "paused", "running", "unreadable"]);
});

// Each mod ships its own code, so Hub keeps a copy of the Commissions ribbons it shares: they must not drift.
test("the ribbons Hub shares with Commissions have the same word and color in both", () => {
  const source = readFileSync(new URL("../../commissions/mods/commissions/cards.js", import.meta.url), "utf8");
  const literal = /const RIBBONS = (\{[\s\S]*?\n\});/.exec(source)?.[1];
  assert.ok(literal, "RIBBONS in commissions/cards.js");
  const theirs = new Function(`return ${literal};`)();
  const shared = Object.keys(RIBBONS).filter((k) => Object.hasOwn(theirs, k));
  assert.deepEqual(shared.sort(), ["approve-merge", "approve-plan", "approve-spec", "needs"]);
  for (const k of shared) assert.deepEqual(RIBBONS[k], theirs[k], k);
});

// ---- a flow shows only the buttons that have something to do

const typesOf = (f, check = { flows: [] }, p = {}) => {
  const secs = sections(status([proj({ flows: [f], ...p })]), check);
  return [...byKey(secs, "needs"), ...byKey(secs, "running")][0].actions.map((a) => a.type);
};

test("a flow whose PR waits to be merged has no agent button, whatever its checks say, and says what it waits for", () => {
  const waiting = prFlow({ next_action: "Wait for PR #7 to be merged" });
  assert.deepEqual(typesOf(waiting), ["open-pr"]); // before the first pr-check
  assert.equal(byKey(sections(status([proj({ flows: [waiting] })]), { flows: [] }), "running")[0].message, "Wait for PR #7 to be merged");
  for (const checks of ["pending", "failing", "none"]) assert.deepEqual(typesOf(waiting, { flows: [entry({ facts: facts({ checks }) })] }), ["open-pr"], checks);
  assert.deepEqual(typesOf(waiting, { flows: [entry()] }), ["approve-merge", "open-pr"]);
  assert.deepEqual(typesOf(waiting, { flows: [entry()] }, { auto_merge: false }), ["open-pr"]);
  // The PR names its repository, for the GitHub panel.
  const pr = byKey(sections(status([proj({ flows: [waiting] })]), { flows: [] }), "running")[0].actions[0];
  assert.deepEqual(pr, { type: "open-pr", pr: 7, repo: "o/r", url: "https://github.com/o/r/pull/7" });
});

test("a PR event no agent handled brings the agent button back", () => {
  assert.deepEqual(typesOf(prFlow({ unhandled: ["ci:abc"] })), ["agent", "open-pr"]);
  assert.deepEqual(typesOf(prFlow({ unhandled: [] })), ["open-pr"]);
});

test("a part in phase pr with no PR yet, and a flow at work on its next part, have the agent button; a running flow has no message", () => {
  const unopened = prFlow({ parts: [{ n: 1, title: "A", branch: "b", pr: null, state: "pr", review_rounds: 0 }] });
  assert.deepEqual(typesOf(unopened), ["agent"]);
  const next = flow({ current_part: 2, parts: [{ n: 1, title: "A", branch: "b", pr: 7, state: "merged" }, { n: 2, title: "B", branch: "c", pr: null, state: "doing" }] });
  assert.equal(typesOf(next)[0], "agent");
  assert.equal(byKey(sections(status([proj({ flows: [next] })]), { flows: [] }), "running")[0].message, "");
});

test("an approval has Approve and the agent", () => {
  const ask = (gate, level) => flow({ phase: gate, level, status: "needs-you", parts: [], waiting_for: `Approve the ${gate}`, approvals: { spec: level === "large" && gate === "plan" ? "t" : null, plan: null } });
  assert.deepEqual(typesOf(ask("plan", "medium")), ["approve", "agent"]);
  assert.deepEqual(typesOf(ask("spec", "large")), ["approve", "agent"]);
  assert.deepEqual(typesOf(ask("plan", "large")), ["approve", "agent"]);
});

test("the buttons of every phase and status", () => {
  const doing = { build: "doing", review: "review" };
  for (const phase of ["build", "review"]) {
    const f = (st) => flow({ phase, status: st, waiting_for: st === "active" ? null : "Q", parts: [{ n: 1, title: "A", branch: "b", pr: null, state: doing[phase] }] });
    assert.deepEqual(typesOf(f("active")), ["agent"], phase);
    assert.deepEqual(typesOf(f("paused")), ["agent", "resume"], phase);
    assert.deepEqual(typesOf(f("needs-you")), ["agent", "resume"], phase);
    assert.deepEqual(typesOf(f("blocked")), ["agent", "resume"], phase);
  }
  assert.deepEqual(typesOf(flow({ phase: "plan", parts: [], approvals: {} })), ["agent"]);
  assert.deepEqual(typesOf(flow({ phase: "spec", level: "large", parts: [], approvals: {} })), ["agent"]);
  assert.deepEqual(typesOf(prFlow({ status: "paused" })), ["agent", "resume", "open-pr"]);
  const merged = [{ n: 1, title: "A", branch: "b", pr: 7, state: "merged" }];
  // The clean-up is the agent's; then Finish, the user's, with the agent still there to go to.
  assert.deepEqual(typesOf(flow({ phase: "clean", parts: merged })), ["agent", "open-pr"]);
  assert.deepEqual(typesOf(flow({ phase: "finish", status: "needs-you", waiting_for: "Ready to finish", parts: merged })), ["finish", "agent", "open-pr"]);
});

test("a flow ready to finish is in NEEDS YOU with its own ribbon, and Finish is primary", () => {
  const f = flow({ phase: "finish", status: "needs-you", waiting_for: "Ready to finish", parts: [{ n: 1, title: "A", branch: "b", pr: 7, state: "merged" }] });
  const row = byKey(sections(status([proj({ flows: [f] })]), { flows: [] }), "needs")[0];
  assert.equal(row.message, "", "the todo says it waits");
  assert.deepEqual(ribbonFor(row, "needs"), ["Ready to finish", "ansi2"]);
  const kept = flow({ phase: "finish", status: "needs-you", kept: "worktree w has changes not committed", waiting_for: "Ready to finish. Kept: …", parts: [] });
  assert.equal(byKey(sections(status([proj({ flows: [kept] })]), { flows: [] }), "needs")[0].message, "Kept: worktree w has changes not committed");
  const clean = byKey(sections(status([proj({ flows: [flow({ phase: "clean", parts: [] })] })]), { flows: [] }), "running")[0];
  assert.deepEqual(ribbonFor(clean, "running"), ["Cleaning up", "working"]);
});
