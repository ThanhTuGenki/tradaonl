import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { hub, mkRepo, tmp, rm, setKey } from "./helpers.mjs";

const skip = process.platform === "win32";
let base, home, repo;
beforeEach(() => {
  base = tmp();
  home = path.join(base, "home");
  repo = mkRepo(base);
});
afterEach(() => rm(base));

const run = (args, o = {}) => hub(args, { cwd: repo, home, ...o });
const init = () => assert.equal(run(["project", "init"]).code, 0);
const flowPath = (id, f) => path.join(home, "projects", "repo", "flows", id, f);
const flowJson = (id) => JSON.parse(fs.readFileSync(flowPath(id, "flow.json"), "utf8"));

test("outside a git repo, flow commands explain how to start", { skip }, () => {
  const r = hub(["status"], { cwd: base, home });
  assert.equal(r.code, 1);
  assert.match(r.err, /not inside a git repository/);
  assert.match(r.err, /hub project init/);
  const j = hub(["status", "--json"], { cwd: base, home });
  assert.equal(j.code, 1);
  assert.match(j.json().error, /not inside a git repository/);
});

test("a repo without a project asks for project init", { skip }, () => {
  const r = run(["status"]);
  assert.equal(r.code, 1);
  assert.match(r.err, /hub project init/);
});

test("unknown commands fail clearly", { skip }, () => {
  const r = run(["frobnicate"]);
  assert.equal(r.code, 1);
  assert.match(r.err, /unknown command/);
});

test("--help, -h and help print the commands and exit 0", { skip }, () => {
  for (const a of ["--help", "-h", "help"]) {
    const r = run([a]);
    assert.equal(r.code, 0, a);
    assert.match(r.out, /usage: hub <project\|new\|/, a);
  }
});

test("new creates numbered flows; flow args take NN or NN-slug", { skip }, () => {
  init();
  const a = run(["new", "Export PDF", "--level", "medium", "--notion", "https://notion.example/x", "--json"]);
  assert.equal(a.code, 0, a.err);
  assert.equal(a.json().flow.id, "01-export-pdf");
  assert.equal(a.json().flow.notion, "https://notion.example/x");
  assert.equal(run(["new", "Second", "--level", "large"]).code, 0);
  assert.equal(run(["new", "Tiny", "--level", "small"]).code, 1);
  assert.equal(run(["new", "No level"]).code, 1);
  for (const ref of ["01", "1", "01-export-pdf"]) {
    const s = run(["show", ref, "--json"]);
    assert.equal(s.code, 0, s.err);
    assert.equal(s.json().flow.id, "01-export-pdf");
    assert.equal(s.json().dir, path.join(home, "projects", "repo", "flows", "01-export-pdf"));
  }
  const miss = run(["show", "09"]);
  assert.equal(miss.code, 1);
  assert.match(miss.err, /no flow/);
  assert.match(run(["show", "01"]).out, /Export PDF/);
});

test("--project overrides the cwd project", { skip }, () => {
  init();
  run(["new", "A thing", "--level", "medium"]);
  const r = hub(["show", "01", "--project", "repo", "--json"], { cwd: base, home });
  assert.equal(r.code, 0, r.err);
  assert.equal(r.json().flow.id, "01-a-thing");
});

test("approve without a TTY or --from-board is refused", { skip }, () => {
  init();
  run(["new", "Thing", "--level", "medium"]);
  const before = fs.readFileSync(flowPath("01-thing", "flow.json"), "utf8");
  const r = run(["approve", "01"], { input: "yes\n" });
  assert.equal(r.code, 1);
  assert.match(r.err, /only the user can approve/);
  assert.equal(fs.readFileSync(flowPath("01-thing", "flow.json"), "utf8"), before);
});

test("approve --from-board records the gate and logs it", { skip }, () => {
  init();
  run(["new", "Thing", "--level", "medium"]);
  const r = run(["approve", "01", "--from-board"]);
  assert.equal(r.code, 0, r.err);
  assert.ok(flowJson("01-thing").approvals.plan);
  const lines = fs.readFileSync(flowPath("01-thing", "log.md"), "utf8").trim().split("\n");
  assert.match(lines.at(-1), /approve plan/);
});

test("large flows approve spec first, then plan", { skip }, () => {
  init();
  run(["new", "Big", "--level", "large"]);
  run(["approve", "01", "--from-board"]);
  assert.ok(flowJson("01-big").approvals.spec);
  assert.equal(flowJson("01-big").approvals.plan, null);
  run(["approve", "01", "--from-board"]);
  assert.ok(flowJson("01-big").approvals.plan);
});

test("the full part lifecycle through the CLI", { skip }, () => {
  init();
  run(["new", "Thing", "--level", "medium"]);
  assert.equal(run(["part", "add", "01", "First part"]).code, 0);
  assert.equal(run(["part", "start", "01", "1"]).code, 1, "plan not approved yet");
  run(["approve", "01", "--from-board"]);
  assert.equal(run(["advance", "01", "build"]).code, 0);
  assert.equal(run(["part", "start", "01", "1"]).code, 0);
  assert.equal(run(["part", "review", "01", "1"]).code, 0);
  const report = path.join(base, "r.md");
  fs.writeFileSync(report, "# Review\nlooks good\n");
  const bad = run(["review", "01", "1", "--status", "MAYBE", "--file", report]);
  assert.equal(bad.code, 1);
  const rv = run(["review", "01", "1", "--status", "APPROVED", "--file", report]);
  assert.equal(rv.code, 0, rv.err);
  assert.equal(fs.readFileSync(flowPath("01-thing", "reviews/review_01.md"), "utf8"), "# Review\nlooks good\n");
  assert.equal(flowJson("01-thing").parts[0].state, "done", "project has no github key");
  assert.match(fs.readFileSync(flowPath("01-thing", "log.md"), "utf8"), /review of part 1: APPROVED/);
});

test("with a github project, review leads to pr and merged", { skip }, () => {
  init();
  setKey(home, "repo", "github", "octo/repo");
  run(["new", "Thing", "--level", "medium"]);
  run(["part", "add", "01", "P"]);
  run(["approve", "01", "--from-board"]);
  run(["part", "start", "01", "1"]);
  run(["part", "review", "01", "1"]);
  const report = path.join(base, "r.md");
  fs.writeFileSync(report, "ok");
  assert.equal(run(["review", "01", "1", "--status", "APPROVED_WITH_NOTES", "--file", report]).code, 0);
  assert.equal(flowJson("01-thing").parts[0].state, "pr");
  // No PR to read here (the fixture has none): the number is recorded, and the merge checks it.
  const gh = path.join(base, "gh.json");
  fs.writeFileSync(gh, "{}");
  assert.equal(run(["pr", "01", "1", "42"], { env: { HUB_GH_FIXTURE: gh } }).code, 0);
  assert.equal(flowJson("01-thing").parts[0].pr, 42);
  assert.equal(run(["merged", "01", "1"]).code, 0);
  assert.equal(flowJson("01-thing").phase, "clean");
  assert.equal(flowJson("01-thing").status, "active");
});

test("cleaned, then finish: only the user finishes, from the board or a terminal", { skip }, () => {
  init();
  run(["new", "Thing", "--level", "medium"]);
  run(["part", "add", "01", "P"]);
  run(["approve", "01", "--from-board"]);
  run(["part", "start", "01", "1"]);
  run(["part", "review", "01", "1"]);
  const report = path.join(base, "r.md");
  fs.writeFileSync(report, "ok");
  run(["review", "01", "1", "--status", "APPROVED", "--file", report]);
  assert.equal(flowJson("01-thing").phase, "clean");
  assert.match(run(["finish", "01", "--from-board"]).err, /only after its clean-up/);
  assert.equal(run(["cleaned", "01", "--kept", "worktree hub-01-thing-1: changes not committed"]).code, 0);
  assert.equal(flowJson("01-thing").phase, "finish");
  assert.equal(flowJson("01-thing").waiting_for, "Ready to finish. Kept: worktree hub-01-thing-1: changes not committed");
  const agent = run(["finish", "01"]);
  assert.equal(agent.code, 1, "an agent (no terminal, no --from-board) cannot finish");
  assert.match(agent.err, /only the user/);
  assert.equal(flowJson("01-thing").phase, "finish");
  assert.equal(run(["finish", "--from-board", "01"]).code, 1, "flags go after the flow");
  assert.equal(run(["finish", "01", "--from-board"]).code, 0);
  assert.equal(flowJson("01-thing").status, "done");
  assert.match(fs.readFileSync(flowPath("01-thing", "log.md"), "utf8"), /finished/);
});

test("rename changes the title and keeps the id", { skip }, () => {
  init();
  run(["new", "auth rl", "--level", "medium"]);
  assert.equal(run(["rename", "01", "Limit wrong-password tries on login"]).code, 0);
  assert.equal(flowJson("01-auth-rl").title, "Limit wrong-password tries on login");
  assert.equal(run(["rename", "01", "  "]).code, 1);
  assert.equal(run(["pause", "01"]).code, 1, "pause is gone");
});

test("wait, block, resume and log", { skip }, () => {
  init();
  run(["new", "Thing", "--level", "medium"]);
  run(["wait", "01", "pick a colour"]);
  assert.equal(flowJson("01-thing").status, "needs-you");
  assert.equal(flowJson("01-thing").waiting_for, "pick a colour");
  run(["block", "01", "no network"]);
  assert.equal(flowJson("01-thing").status, "blocked");
  run(["resume", "01"]);
  assert.equal(flowJson("01-thing").status, "active");
  assert.equal(run(["log", "01", "use sqlite", "--undo", "revert commit abc"]).code, 0);
  const last = fs.readFileSync(flowPath("01-thing", "log.md"), "utf8").trim().split("\n").at(-1);
  assert.match(last, /use sqlite/);
  assert.match(last, /undo: revert commit abc/);
  assert.equal(run(["log", "01", "use sqlite"]).code, 1, "--undo is required");
});

test("items", { skip }, () => {
  init();
  const a = run(["item", "add", "fix typo", "--from", "agent", "--json"]);
  assert.equal(a.code, 0, a.err);
  const id = a.json().id;
  assert.equal(run(["item", "list", "--json"]).json().items[0].from, "agent");
  run(["item", "done", id]);
  assert.equal(run(["item", "list", "--json"]).json().items[0].done, true);
  run(["item", "rm", id]);
  assert.deepEqual(run(["item", "list", "--json"]).json().items, []);
  assert.equal(run(["item", "rm", "zzzzzz"]).code, 1);
});

test("status --all --json lists flows of every project with their phase and status", { skip }, () => {
  init();
  run(["new", "One", "--level", "medium"]);
  run(["new", "Two", "--level", "large"]);
  run(["item", "add", "todo later"]);
  const other = mkRepo(base, "other");
  hub(["project", "init"], { cwd: other, home });
  hub(["new", "Three", "--level", "medium"], { cwd: other, home });
  fs.writeFileSync(flowPath("02-two", "flow.json"), '{"id":');

  const r = hub(["status", "--all", "--json"], { cwd: base, home });
  assert.equal(r.code, 0, r.err);
  const { projects } = r.json();
  assert.deepEqual(projects.map((p) => p.name), ["other", "repo"]);
  const repoP = projects.find((p) => p.name === "repo");
  assert.equal(repoP.merge_method, "squash");
  assert.equal(repoP.base_branch, "main");
  assert.equal(repoP.auto_merge, false);
  assert.equal(repoP.require_checks, true);
  assert.deepEqual(repoP.repos, [repo]);
  assert.equal(repoP.items.length, 1);
  const one = repoP.flows.find((f) => f.id === "01-one");
  assert.equal(one.phase, "plan");
  assert.equal(one.status, "active");
  assert.equal(one.dir, path.join(home, "projects", "repo", "flows", "01-one"));
  const bad = repoP.flows.find((f) => f.id === "02-two");
  assert.ok(bad.error.includes("flow.json"));
  assert.equal(projects.find((p) => p.name === "other").flows[0].phase, "plan");

  const text = hub(["status", "--all"], { cwd: base, home });
  assert.equal(text.code, 0);
  assert.match(text.out, /01-one/);
});

test("status in a project shows only that project", { skip }, () => {
  init();
  run(["new", "One", "--level", "medium"]);
  const r = run(["status", "--json"]);
  assert.equal(r.json().projects.length, 1);
  assert.equal(r.json().projects[0].name, "repo");
});

test("the first word must be the command, so flags before it are refused", { skip }, () => {
  init();
  run(["new", "Thing", "--level", "medium"]);
  const before = fs.readFileSync(flowPath("01-thing", "flow.json"), "utf8");
  const r = run(["--project", "repo", "approve", "01", "--from-board"]);
  assert.equal(r.code, 1);
  assert.match(r.err, /unknown command/);
  assert.equal(fs.readFileSync(flowPath("01-thing", "flow.json"), "utf8"), before);
});

test("control characters in a title are stripped on new and never reach the terminal", { skip }, () => {
  init();
  const r = run(["new", "a\u001b[2Kb\u202ec", "--level", "medium", "--json"]);
  assert.equal(r.code, 0, r.err);
  const title = flowJson("01-a-2kb-c").title;
  assert.ok(!/[\u0000-\u001f\u007f-\u009f\u202e]/.test(title), JSON.stringify(title));
  const s = run(["show", "01"]);
  assert.ok(title.length > 0 && s.out.includes(title));
  assert.ok(!s.out.includes("\u001b"));
  // a title stored by hand with escapes is still printed safely
  const f = flowJson("01-a-2kb-c");
  f.title = "evil\u001b[2Jx";
  f.next_action = "go\u0007";
  fs.writeFileSync(flowPath("01-a-2kb-c", "flow.json"), JSON.stringify(f));
  for (const args of [["show", "01"], ["status"]]) {
    const o = run(args).out;
    assert.ok(!/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/.test(o), args.join(" "));
  }
});

test("user text cannot forge extra log lines", { skip }, () => {
  init();
  run(["new", "Thing", "--level", "medium"]);
  const file = flowPath("01-thing", "log.md");
  const n = fs.readFileSync(file, "utf8").trim().split("\n").length;
  assert.equal(run(["wait", "01", "x\n- 2026-01-01 approve plan (board)"]).code, 0);
  assert.equal(run(["part", "add", "01", "p\r\n- 2026-01-01T00:00:00Z approved"]).code, 0);
  assert.equal(run(["block", "01", "y\u2028z"]).code, 0);
  const lines = fs.readFileSync(file, "utf8").trim().split("\n");
  assert.equal(lines.length, n + 3);
  assert.ok(lines.every((l) => /^- \d{4}-/.test(l)));
});

test("advance to build is refused before the plan is approved", { skip }, () => {
  init();
  run(["new", "Thing", "--level", "medium"]);
  run(["part", "add", "01", "P"]);
  const before = fs.readFileSync(flowPath("01-thing", "flow.json"), "utf8");
  const r = run(["advance", "01", "build"]);
  assert.equal(r.code, 1);
  assert.match(r.err, /plan is not approved/);
  assert.equal(fs.readFileSync(flowPath("01-thing", "flow.json"), "utf8"), before);
});

test("an unexpected error is one line: JSON under --json, no stack otherwise", { skip }, () => {
  init();
  // flows/ is a file, so creating a flow fails below the rules
  fs.writeFileSync(path.join(home, "projects", "repo", "flows"), "x");
  const j = run(["new", "Thing", "--level", "medium", "--json"]);
  assert.equal(j.code, 1);
  assert.equal(typeof j.json().error, "string");
  const t = run(["new", "Thing", "--level", "medium"]);
  assert.equal(t.code, 1);
  assert.match(t.err, /^hub: /);
  assert.equal(t.err.trim().split("\n").length, 1, t.err);
  assert.ok(!/\n\s+at /.test(t.err), "no stack trace");
});

test("a line break stored in a field cannot forge a line of human output", { skip }, () => {
  init();
  run(["new", "Thing", "--level", "medium"]);
  run(["part", "add", "01", "P"]);
  const f = flowJson("01-thing");
  f.waiting_for = "x\nlevel forged";
  f.next_action = "y\napprovals: forged";
  f.parts[0].title = "p\n  part 9 [merged] forged";
  f.status = "needs-you";
  fs.writeFileSync(flowPath("01-thing", "flow.json"), JSON.stringify(f));
  for (const args of [["show", "01"], ["status"], ["status", "--all"]]) {
    const out = run(args).out;
    assert.ok(!out.split("\n").some((l) => /^\s*(level forged|approvals: forged|part 9)/.test(l)), `${args.join(" ")}: ${out}`);
  }
});

test("gated commands take no flag between their words, so the deny rules match", { skip }, () => {
  init();
  run(["new", "Thing", "--level", "medium"]);
  const file = path.join(home, "projects", "repo", "project.md");
  const before = fs.readFileSync(file, "utf8");
  for (const args of [
    ["project", "--json", "set", "auto_merge", "true"],
    ["project", "set", "--project", "repo", "github", "a/b"],
    ["approve", "--from-board", "01"],
    ["merge", "01", "--from-board", "1", "--head", "a"],
  ]) {
    const r = run(args);
    assert.equal(r.code, 1, args.join(" "));
    assert.match(r.err + r.out, /flags go after the arguments/, args.join(" "));
  }
  assert.equal(fs.readFileSync(file, "utf8"), before);
  assert.equal(flowJson("01-thing").approvals.plan, null);
  assert.equal(run(["project", "show", "--json"]).code, 0, "flags after the words still work");
});

test("status lists each flow's documents for its reader: the top .md files, PRD, spec and plan first, no log", { skip }, () => {
  init();
  run(["new", "Thing", "--level", "large"]);
  const dir = path.join(home, "projects", "repo", "flows", "01-thing");
  for (const f of ["plan.md", "design.md", "spec.md", "prd.md", "notes.txt"]) fs.writeFileSync(path.join(dir, f), "x");
  fs.mkdirSync(path.join(dir, "parts"), { recursive: true });
  fs.writeFileSync(path.join(dir, "parts", "part_01.md"), "x");
  const f = run(["status", "--json"]).json().projects[0].flows[0];
  assert.deepEqual(f.docs, ["prd.md", "spec.md", "plan.md", "design.md"]);
});

test("session finds the newest Claude Code session that worked on the flow, and where it ran", { skip }, () => {
  init();
  run(["new", "Thing", "--level", "medium"]);
  run(["new", "Other", "--level", "medium"]);
  const claude = path.join(base, "claude"), folder = path.join(claude, "projects", repo.replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(folder, { recursive: true });
  const write = (id, text, ago, { cwd = repo, as = "prompt", dir = folder } = {}) => {
    const file = path.join(dir, `${id}.jsonl`);
    const line = as === "prompt" ? { type: "user", cwd, message: { role: "user", content: text } }
      : as === "bash" ? { type: "assistant", cwd, message: { content: [{ type: "tool_use", name: "Bash", input: { command: text } }] } }
      : { type: "user", cwd, message: { content: [{ type: "tool_result", content: text }] } };
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(line) + "\n");
    const t = new Date(Date.now() - ago);
    fs.utimesSync(file, t, t);
  };
  write("11111111-1111-4111-8111-111111111111", "ran hub show 01-thing --json", 3000, { as: "bash" });
  write("22222222-2222-4222-8222-222222222222", "/hub continue 01-thing", 1000);
  write("33333333-3333-4333-8333-333333333333", "hub show 02-other", 0); // newer, another flow
  write("44444444-4444-4444-8444-444444444444", "hub show 01-thing-two", 0); // a longer id is not this flow
  const env = { CLAUDE_CONFIG_DIR: claude };
  const r = run(["session", "01", "--json"], { env });
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.json(), { flow: "01-thing", session: "22222222-2222-4222-8222-222222222222", cwd: repo });
  assert.equal(run(["session", "02", "--json"], { env }).json().session, "33333333-3333-4333-8333-333333333333");
  assert.deepEqual(run(["session", "01", "--json"], { env: { CLAUDE_CONFIG_DIR: path.join(base, "none") } }).json(), { flow: "01-thing", session: null, cwd: null });
  // Newer, but not this flow's: named only in a tool's output; run in a sibling folder whose name
  // starts with the repository's (repo2); run with no cwd at all.
  const sibling = path.join(claude, "projects", `${repo.replace(/[^A-Za-z0-9]/g, "-")}2`);
  write("55555555-5555-4555-8555-555555555555", "hub show 01-thing", 0, { as: "output" });
  write("66666666-6666-4666-8666-666666666666", "hub show 01-thing", 0, { cwd: `${repo}2`, dir: sibling });
  write("77777777-7777-4777-8777-777777777777", "hub show 01-thing", 0, { cwd: null });
  assert.equal(run(["session", "01", "--json"], { env }).json().session, "22222222-2222-4222-8222-222222222222");
});

test("inFlowPlace: a project's repository or the flow's own worktree, by whole path parts", async () => {
  const { inFlowPlace } = await import("../mods/hub/lib/session.mjs");
  const repos = ["/w/app"], home = "/home/me";
  assert.equal(inFlowPlace("/w/app", "01-x", repos, home), true);
  assert.equal(inFlowPlace("/w/app/src/x", "01-x", repos, home), true);
  assert.equal(inFlowPlace("/w/app2", "01-x", repos, home), false);
  assert.equal(inFlowPlace("/w/app/../other", "01-x", repos, home), false);
  assert.equal(inFlowPlace("/home/me/.herdr/worktrees/app/hub-01-x-2", "01-x", repos, home), true);
  assert.equal(inFlowPlace("/home/me/.herdr/worktrees/app/hub-01-x-2/pkg", "01-x", repos, home), true);
  assert.equal(inFlowPlace("/home/me/.herdr/worktrees/app/hub-01-x-two-1", "01-x", repos, home), false);
  assert.equal(inFlowPlace("/home/me/.herdr/worktrees/app/hub-02-y-1", "01-x", repos, home), false);
  assert.equal(inFlowPlace("/home/me/.herdr/worktrees/app", "01-x", repos, home), false);
  for (const bad of [null, "", "relative/app", 3]) assert.equal(inFlowPlace(bad, "01-x", repos, home), false);
});
