import test from "node:test";
import assert from "node:assert/strict";
import { stateOf, groupOf, parseRuns, parseJobs, parseWorkflows, parseArtifacts, parseBranches, totalOf, facts, plan, payload, problem,
  question, sameRepo, artifactDir, safeName, ago, duration, bytes, LIVE_MS, IDLE_MS } from "./data.js";
import { parseWorkflowInputs } from "./workflow-inputs.js";

// What `gh api repos/o/r/actions/runs?per_page=30` answers, cut to the fields the panel reads.
const RUNS = {
  total_count: 3,
  workflow_runs: [
    { id: 11, name: "CI", display_title: "Fix the login", run_number: 42, run_attempt: 1, workflow_id: 7, path: ".github/workflows/ci.yml",
      head_branch: "main", head_sha: "abc", event: "push", actor: { login: "octo" }, status: "in_progress", conclusion: null,
      created_at: "2026-12-31T10:00:00Z", run_started_at: "2026-12-31T10:00:05Z", updated_at: "2026-12-31T10:01:00Z", html_url: "https://github.com/o/r/actions/runs/11" },
    { id: 10, name: "Deploy", display_title: "Deploy", run_number: 9, run_attempt: 2, workflow_id: 8, head_branch: "main", event: "workflow_dispatch",
      status: "completed", conclusion: "failure", created_at: "2026-12-31T09:00:00Z", updated_at: "2026-12-31T09:03:30Z" },
    { id: 9, name: "CI", run_number: 41, status: "completed", conclusion: "success", head_branch: "dev", event: "pull_request" },
    { name: "no id" },
  ],
};

test("gh run list: the runs in the panel's words, without one that has no id", () => {
  const runs = parseRuns(RUNS);
  assert.equal(runs.length, 3);
  assert.deepEqual(runs[0], {
    id: 11, number: 42, attempt: 1, workflow: "CI", workflowId: 7, path: ".github/workflows/ci.yml", title: "Fix the login",
    branch: "main", sha: "abc", event: "push", actor: "octo", status: "in_progress", conclusion: null,
    created: "2026-12-31T10:00:00Z", started: "2026-12-31T10:00:05Z", updated: "2026-12-31T10:01:00Z", url: "https://github.com/o/r/actions/runs/11",
  });
  assert.equal(runs[2].title, "CI", "no display title: the workflow's name");
  assert.deepEqual(parseRuns(RUNS.workflow_runs).map((r) => r.id), [11, 10, 9], "a bare list too");
  assert.deepEqual(parseRuns(null), []);
  assert.equal(facts(runs[1], Date.parse("2026-12-31T12:00:00Z")), "failed · Deploy · main · #9 · workflow dispatch · attempt 2 · 3m 30s");
});

test("jobs and their steps", () => {
  const [job] = parseJobs([{ id: 1, name: "build", status: "completed", conclusion: "success", started_at: "a", completed_at: "b",
    steps: [{ number: 1, name: "Checkout", status: "completed", conclusion: "success" }] }, { name: "no id" }]);
  assert.equal(job.name, "build");
  assert.deepEqual(job.steps.map((s) => [s.number, s.name]), [[1, "Checkout"]]);
});

test("gh workflow list: only files under .github/workflows that are not deleted", () => {
  const list = parseWorkflows([
    { id: 1, name: "CI", path: ".github/workflows/ci.yml", state: "active" },
    { id: 2, name: "Pages", path: "dynamic/pages/pages-build-deployment", state: "active" },
    { id: 3, name: "Old", path: ".github/workflows/old.yml", state: "deleted" },
    { id: 4, name: "", path: ".github/workflows/off.yml", state: "disabled_manually" },
  ]);
  assert.deepEqual(list, [
    { id: 1, name: "CI", path: ".github/workflows/ci.yml", state: "active" },
    { id: 4, name: ".github/workflows/off.yml", path: ".github/workflows/off.yml", state: "disabled_manually" },
  ]);
});

test("artifacts: of the repository or of a run, with their run and size", () => {
  const answer = { total_count: 120, artifacts: [
    { id: 5, name: "app.zip", size_in_bytes: 2048, expired: false, created_at: "t", workflow_run: { id: 11, head_branch: "main" } },
    { id: 6, name: "old", size_in_bytes: 10, expired: true, workflow_run: { id: 9 } },
    { id: 7 },
  ] };
  assert.deepEqual(parseArtifacts(answer), [
    { id: 5, name: "app.zip", size: 2048, expired: false, created: "t", runId: 11, branch: "main" },
    { id: 6, name: "old", size: 10, expired: true, created: "", runId: 9, branch: "" },
  ]);
  assert.equal(totalOf(answer), 120);
  assert.equal(parseArtifacts([{ id: 1, name: "x" }]).length, 1, "a run's list is a bare list after --slurp");
});

test("branches: the default first, then the current one, then by name", () => {
  assert.deepEqual(parseBranches([{ name: "b" }, { name: "dev" }, { name: "main" }, { name: "a" }, { name: "dev" }], "main", "dev"), ["main", "dev", "a", "b"]);
});

test("status words: each state says itself in a word, not by color alone", () => {
  const cases = [
    [{ status: "in_progress" }, "running", "running", "live"],
    [{ status: "queued" }, "queued", "queued", "live"],
    [{ status: "waiting" }, "queued", "waiting", "live"],
    [{ status: "completed", conclusion: "success" }, "success", "passed", "passed"],
    [{ status: "completed", conclusion: "failure" }, "failure", "failed", "attention"],
    [{ status: "completed", conclusion: "timed_out" }, "failure", "timed out", "attention"],
    [{ status: "completed", conclusion: "startup_failure" }, "failure", "startup failure", "attention"],
    [{ status: "completed", conclusion: "action_required" }, "waiting", "action required", "attention"],
    [{ status: "completed", conclusion: "cancelled" }, "neutral", "cancelled", "other"],
    [{ status: "completed", conclusion: "skipped" }, "neutral", "skipped", "other"],
  ];
  for (const [item, kind, word, group] of cases) {
    assert.deepEqual([stateOf(item).kind, stateOf(item).word, groupOf(item)], [kind, word, group], JSON.stringify(item));
  }
  assert.equal(stateOf({ status: "in_progress" }).done, false);
  assert.equal(stateOf({ status: "completed", conclusion: "cancelled" }).done, true);
});

test("nothing runs out of sight: the timer's plan", () => {
  const base = { enabled: true, shown: true, moved: false, age: 0, live: false };
  assert.equal(plan({ ...base, shown: false, moved: true, age: Infinity }), "none", "hidden, another app in front: nothing, not even for a new folder");
  assert.equal(plan({ ...base, enabled: false, moved: true, force: true }), "none", "the feature off: nothing, not even on ↻");
  assert.equal(plan({ ...base, shown: false, force: true }), "place", "↻ is finished out of sight");
  assert.equal(plan({ ...base, moved: true }), "place");
  assert.equal(plan({ ...base, age: LIVE_MS - 1, live: true }), "none");
  assert.equal(plan({ ...base, age: LIVE_MS, live: true }), "runs", "a run in progress: read again soon");
  assert.equal(plan({ ...base, age: LIVE_MS, live: false }), "none", "nothing runs: seldom");
  assert.equal(plan({ ...base, age: IDLE_MS }), "runs");
  assert.ok(LIVE_MS >= 10000 && LIVE_MS <= 15000 && IDLE_MS === 60000);
});

test("workflow_dispatch inputs: types, defaults, required and choices", () => {
  const yaml = `
name: Deploy
on:
  push:
  workflow_dispatch:
    inputs:
      environment:
        description: Where to
        type: choice
        required: true
        options: [staging, production]
        default: staging
      dry_run:
        type: boolean
        default: true
      count:
        type: number
      note:
        description: Free text
      target:
        type: environment
      odd:
        type: weird
      bad_default:
        type: choice
        options: [a, b]
        default: c
`;
  const parsed = parseWorkflowInputs(yaml);
  assert.equal(parsed.dispatchable, true);
  assert.equal(parsed.name, "Deploy");
  const by = Object.fromEntries(parsed.inputs.map((i) => [i.name, i]));
  assert.deepEqual(by.environment, { name: "environment", type: "choice", description: "Where to", required: true, default: "staging", options: ["staging", "production"] });
  assert.equal(by.dry_run.type, "boolean");
  assert.equal(by.dry_run.default, "true");
  assert.deepEqual([by.count.type, by.count.default], ["number", "0"]);
  assert.deepEqual([by.note.type, by.note.default, by.note.required], ["string", "", false]);
  assert.equal(by.target.type, "environment");
  assert.equal(by.odd.type, "string");
  assert.equal(by.bad_default.default, "a");
  assert.equal(parsed.warnings.length, 2, "the unknown type and the default that is no option");
  assert.equal(parseWorkflowInputs("on: workflow_dispatch").dispatchable, true);
  assert.equal(parseWorkflowInputs("on: [push, workflow_dispatch]").inputs.length, 0);
  assert.equal(parseWorkflowInputs("on: push").dispatchable, false);
  assert.throws(() => parseWorkflowInputs("on: [unclosed"), /Couldn't read the workflow file/);
});

test("the form: what is wrong, and the values as strings", () => {
  const fields = [
    { name: "env", type: "choice", required: true, options: ["a", "b"], value: "a" },
    { name: "n", type: "number", required: false, options: [], value: "12" },
    { name: "flag", type: "boolean", required: false, options: [], value: "true" },
  ];
  assert.equal(problem(fields), null);
  assert.deepEqual(payload(fields), { env: "a", n: "12", flag: "true" });
  assert.deepEqual(problem([{ ...fields[0], value: "" }]), { name: "env", error: "env is required." });
  assert.deepEqual(problem([{ ...fields[1], value: "x" }]), { name: "n", error: "n must be a number." });
  assert.deepEqual(problem([{ ...fields[0], required: false, value: "c" }]), { name: "env", error: "env must be one of a, b." });
  assert.equal(payload([{ name: "flag", type: "boolean", value: "yes" }]).flag, "false");
});

test("the question is frozen with what it sends", () => {
  const repo = { host: "github.com", owner: "o", name: "r", slug: "o/r", defaultBranch: "main" };
  const fields = [{ name: "env", type: "string", value: "staging" }];
  const q = question({ repo, on: null, workflow: { id: 8, name: "Deploy", path: ".github/workflows/deploy.yml", extra: 1 }, ref: "main", fields });
  fields[0].value = "production";
  assert.equal(q.inputs.env, "staging", "typing after the question changes nothing it sends");
  assert.ok(Object.isFrozen(q) && Object.isFrozen(q.inputs) && Object.isFrozen(q.repo));
  assert.ok(sameRepo(q.repo, repo));
  assert.ok(!sameRepo(q.repo, { ...repo, slug: "o/other" }));
  assert.ok(!sameRepo(q.repo, null));
});

test("where an artifact goes", () => {
  assert.equal(artifactDir("/work/app/", 11, "app build"), "/work/app/.ci-dash/artifacts/11/app build");
  assert.equal(artifactDir("C:/work/app", 11, "a:b"), "C:/work/app/.ci-dash/artifacts/11/a_b");
  assert.equal(artifactDir("C:\\work\\app", 11, "x"), "C:\\work\\app\\.ci-dash\\artifacts\\11\\x");
  assert.equal(safeName("../evil"), "__evil", "no way out of the folder");
  assert.equal(safeName(""), "artifact");
});

test("times and sizes", () => {
  const now = Date.parse("2026-12-31T12:00:00Z");
  assert.equal(ago("2026-12-31T11:57:00Z", now), "3m");
  assert.equal(ago("2026-12-30T12:00:00Z", now), "1d");
  assert.equal(ago("", now), "");
  assert.equal(duration("2026-12-31T11:00:00Z", now), "1h 00m");
  assert.equal(bytes(2048), "2.0 KB");
});
