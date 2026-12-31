import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { parseFrontmatter } from "../mods/hub/lib/frontmatter.mjs";
import { parseGithubRemote } from "../mods/hub/lib/project.mjs";
import { COMMANDS, SUBCOMMANDS } from "../mods/hub/lib/commands.mjs";
import { runGh } from "../mods/hub/lib/gh.mjs";
import { hub, git, mkRepo, tmp, rm } from "./helpers.mjs";

const skip = process.platform === "win32";
let base, home;
beforeEach(() => { base = tmp(); home = path.join(base, "home"); });
afterEach(() => rm(base));

const projectFile = (name) => path.join(home, "projects", name, "project.md");

test("parseGithubRemote handles https, scp and ssh urls", () => {
  assert.equal(parseGithubRemote("https://github.com/octo/repo.git"), "octo/repo");
  assert.equal(parseGithubRemote("git@github.com:octo/repo.git"), "octo/repo");
  assert.equal(parseGithubRemote("ssh://git@github.com/octo/repo"), "octo/repo");
  assert.equal(parseGithubRemote("https://gitlab.com/octo/repo.git"), null);
  assert.equal(parseGithubRemote(""), null);
});

test("COMMANDS and SUBCOMMANDS list the surface", () => {
  for (const c of ["project", "new", "status", "show", "advance", "approve", "part", "review", "pr", "merged", "wait", "block", "resume", "cleaned", "finish", "rename", "session", "log", "item", "pr-check", "merge", "setup"]) {
    assert.ok(COMMANDS.includes(c), c);
  }
  assert.deepEqual(SUBCOMMANDS, { project: ["init", "show", "set"], part: ["add", "start", "review"], item: ["add", "done", "rm", "list"] });
});

test("runGh answers from the fixture and records calls", () => {
  const fx = path.join(base, "gh.json");
  fs.writeFileSync(fx, JSON.stringify({ "api user --jq .login": "octo\n", "pr view 1": { a: 1 }, "boom": { error: "offline" } }));
  process.env.HUB_GH_FIXTURE = fx;
  try {
    assert.equal(runGh(["api", "user", "--jq", ".login"]).stdout, "octo\n");
    assert.equal(runGh(["pr", "view", "1"]).stdout, JSON.stringify({ a: 1 }));
    assert.throws(() => runGh(["boom"]), /offline/);
    assert.equal(fs.readFileSync(`${fx}.calls`, "utf8"), "api user --jq .login\npr view 1\nboom\n");
  } finally {
    delete process.env.HUB_GH_FIXTURE;
  }
});

test("project init records the repo and defaults", { skip }, () => {
  const repo = mkRepo(base);
  const r = hub(["project", "init"], { cwd: repo, home });
  assert.equal(r.code, 0, r.err);
  const { data } = parseFrontmatter(fs.readFileSync(projectFile("repo"), "utf8"));
  assert.deepEqual(data.repos, [repo]);
  assert.equal(data.base_branch, "main");
  assert.equal(data.merge_method, "squash");
  assert.equal(data.auto_merge, false);
  assert.equal(data.require_checks, true);
  assert.ok(!("github" in data));
});

test("project init reads github, base branch and the logged-in user", { skip }, () => {
  const repo = mkRepo(base);
  git(repo, "remote", "add", "origin", "git@github.com:octo/widgets.git");
  const fx = path.join(base, "gh.json");
  fs.writeFileSync(fx, JSON.stringify({ "api user --jq .login": "octo" }));
  const r = hub(["project", "init", "--name", "widgets", "--json"], { cwd: repo, home, env: { HUB_GH_FIXTURE: fx } });
  assert.equal(r.code, 0, r.err);
  const { data } = parseFrontmatter(fs.readFileSync(projectFile("widgets"), "utf8"));
  assert.equal(data.github, "octo/widgets");
  assert.equal(data.auto_merge, true);
  assert.equal(r.json().project.name, "widgets");

  const other = mkRepo(base, "other");
  git(other, "remote", "add", "origin", "https://github.com/someone/else.git");
  hub(["project", "init"], { cwd: other, home, env: { HUB_GH_FIXTURE: fx } });
  assert.equal(parseFrontmatter(fs.readFileSync(projectFile("other"), "utf8")).data.auto_merge, false);
});

test("project init survives gh failing", { skip }, () => {
  const repo = mkRepo(base);
  git(repo, "remote", "add", "origin", "https://github.com/octo/widgets.git");
  const fx = path.join(base, "gh.json");
  fs.writeFileSync(fx, JSON.stringify({ "api user --jq .login": { error: "not logged in" } }));
  const r = hub(["project", "init"], { cwd: repo, home, env: { HUB_GH_FIXTURE: fx } });
  assert.equal(r.code, 0, r.err);
  assert.equal(parseFrontmatter(fs.readFileSync(projectFile("repo"), "utf8")).data.auto_merge, false);
});

test("a linked worktree resolves to the same project", { skip }, () => {
  const repo = mkRepo(base);
  hub(["project", "init"], { cwd: repo, home });
  const wt = path.join(base, "wt");
  git(repo, "worktree", "add", "-q", "-b", "side", wt);
  const r = hub(["project", "show", "--json"], { cwd: wt, home });
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.json().project.repos, [repo]);
  // init from the worktree does not add the worktree path
  hub(["project", "init"], { cwd: wt, home });
  assert.deepEqual(parseFrontmatter(fs.readFileSync(projectFile("repo"), "utf8")).data.repos, [repo]);
});

test("project init in a second repo with the same name adds the repo", { skip }, () => {
  const a = mkRepo(base, "a");
  const b = mkRepo(base, "b");
  hub(["project", "init", "--name", "both"], { cwd: a, home });
  hub(["project", "init", "--name", "both"], { cwd: b, home });
  assert.deepEqual(parseFrontmatter(fs.readFileSync(projectFile("both"), "utf8")).data.repos, [a, b]);
});

test("project set changes a key and validates it", { skip }, () => {
  const repo = mkRepo(base);
  hub(["project", "init"], { cwd: repo, home });
  assert.equal(hub(["project", "set", "merge_method", "rebase"], { cwd: repo, home }).code, 0);
  const { data } = parseFrontmatter(fs.readFileSync(projectFile("repo"), "utf8"));
  assert.equal(data.merge_method, "rebase");
  const bad = hub(["project", "set", "merge_method", "yolo"], { cwd: repo, home });
  assert.equal(bad.code, 1);
  assert.match(bad.err, /merge_method/);
  assert.equal(hub(["project", "set", "nope", "x"], { cwd: repo, home }).code, 1);
});

test("a hand-broken project.md is named in the error", { skip }, () => {
  const repo = mkRepo(base);
  hub(["project", "init"], { cwd: repo, home });
  fs.writeFileSync(projectFile("repo"), "---\nrepos:\n  - /x\n");
  const r = hub(["project", "show"], { cwd: repo, home, });
  assert.equal(r.code, 1);
  assert.ok(r.err.includes(projectFile("repo")), r.err);
});

test("project init refuses a second repo of the same name with another GitHub origin", { skip }, () => {
  const fx = path.join(base, "gh.json");
  fs.writeFileSync(fx, JSON.stringify({ "api user --jq .login": "octo" }));
  const a = mkRepo(path.join(base, "one"), "api");
  git(a, "remote", "add", "origin", "git@github.com:octo/api.git");
  assert.equal(hub(["project", "init"], { cwd: a, home, env: { HUB_GH_FIXTURE: fx } }).code, 0);
  const before = fs.readFileSync(projectFile("api"), "utf8");
  const b = mkRepo(path.join(base, "two"), "api");
  git(b, "remote", "add", "origin", "git@github.com:some-org/api.git");
  const r = hub(["project", "init"], { cwd: b, home, env: { HUB_GH_FIXTURE: fx } });
  assert.equal(r.code, 1);
  assert.match(r.err, /project api already tracks octo\/api; pass --name <other>/);
  assert.equal(fs.readFileSync(projectFile("api"), "utf8"), before);
  // a repo without GitHub does not join a GitHub project either
  const c = mkRepo(path.join(base, "three"), "api");
  assert.equal(hub(["project", "init"], { cwd: c, home }).code, 1);
  // a second clone of the same origin joins
  const d = mkRepo(path.join(base, "four"), "api");
  git(d, "remote", "add", "origin", "https://github.com/octo/api.git");
  assert.equal(hub(["project", "init"], { cwd: d, home, env: { HUB_GH_FIXTURE: fx } }).code, 0);
  assert.deepEqual(parseFrontmatter(fs.readFileSync(projectFile("api"), "utf8")).data.repos, [a, d]);
  assert.equal(hub(["project", "init", "--name", "api-org"], { cwd: b, home, env: { HUB_GH_FIXTURE: fx } }).code, 0);
});

test("project set repos stores the real path", { skip }, () => {
  const repo = mkRepo(base);
  hub(["project", "init"], { cwd: repo, home });
  const other = mkRepo(base, "other");
  const link = path.join(base, "link");
  fs.symlinkSync(other, link);
  assert.equal(hub(["project", "set", "repos", link], { cwd: repo, home }).code, 0);
  assert.deepEqual(parseFrontmatter(fs.readFileSync(projectFile("repo"), "utf8")).data.repos, [repo, fs.realpathSync(other)]);
  assert.equal(hub(["project", "set", "repos", path.join(base, "missing")], { cwd: repo, home }).code, 1);
});
