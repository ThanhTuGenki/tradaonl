import { test } from "node:test";
import assert from "node:assert/strict";
import { worktreeMap } from "../mods/hub/board/model.js";

const part = (n, state, pr = null) => ({ n, title: "T" + n, branch: `hub/01-x-${n}`, pr, state, review_rounds: 0 });
const flow = (o = {}) => ({ id: "01-x", title: "X", level: "medium", phase: "build", status: "active", parts: [], ...o });
const proj = (flows, o = {}) => ({ name: "p", github: "o/r", repos: ["/code/repo"], flows, items: [], ...o });
const check = (part, pr, checks) => ({ project: "p", flow: "01-x", part, pr, facts: { checks } });
const HOME = "/home/me";
const at = (n, repo = "repo") => `${HOME}/.herdr/worktrees/${repo}/hub-01-x-${n}`;

test("publishes one entry per running part with pr and ci", () => {
  const f = flow({ parts: [part(1, "merged", 5), part(2, "pr", 7), part(3, "doing"), part(4, "todo")] });
  const map = worktreeMap({ projects: [proj([f])] }, { flows: [check(2, 7, "failing")] }, HOME);
  assert.deepEqual(map, {
    [at(2)]: { flow: "01-x", part: 2, pr: 7, ci: "fail" },
    [at(3)]: { flow: "01-x", part: 3, pr: null, ci: null },
  });
});

test("ci comes from the checks pr-check saw, and is null where Hub has none", () => {
  const f = flow({ parts: [part(1, "pr", 7)] });
  const ci = (checks) => worktreeMap({ projects: [proj([f])] }, { flows: [check(1, 7, checks)] }, HOME)[at(1)].ci;
  assert.deepEqual(["passing", "failing", "pending", "none", undefined, "odd"].map(ci), ["pass", "fail", "pending", null, null, null]);
  assert.equal(worktreeMap({ projects: [proj([f])] }, null, HOME)[at(1)].ci, null);
  // A check of another PR number is not this part's.
  assert.equal(worktreeMap({ projects: [proj([f])] }, { flows: [check(1, 8, "passing")] }, HOME)[at(1)].ci, null);
});

test("done flows, errors and projects without a repo publish nothing; every repo gets its path", () => {
  const f = flow({ parts: [part(1, "doing")] });
  const map = worktreeMap({ projects: [
    proj([flow({ status: "done", phase: "done", parts: [part(1, "doing")] }), { id: "bad", error: "x" }]),
    { name: "q", error: "broken" },
    proj([f], { repos: ["/a/one", "/b/two/"] }),
    proj([f], { repos: [] }),
  ] }, null, HOME);
  assert.deepEqual(Object.keys(map).sort(), [at(1, "one"), at(1, "two")]);
});

test("a bad status or home publishes an empty map", () => {
  assert.deepEqual(worktreeMap(null, null, HOME), {});
  assert.deepEqual(worktreeMap({ projects: [proj([flow({ parts: [part(1, "doing")] })])] }, null, ""), {});
});
