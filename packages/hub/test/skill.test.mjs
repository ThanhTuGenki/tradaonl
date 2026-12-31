import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { COMMANDS, SUBCOMMANDS } from "../mods/hub/lib/commands.mjs";

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "mods", "hub", "skill");
const STAGES = ["triage", "small", "spec", "plan", "build", "review", "pr", "clean"].map((s) => `${s}.md`);
const read = (f) => fs.readFileSync(path.join(DIR, f), "utf8");
const lines = (t) => t.replace(/\n$/, "").split("\n");
const files = () => fs.readdirSync(DIR).filter((f) => f.endsWith(".md"));

test("SKILL.md and every stage file exist", () => {
  assert.ok(fs.existsSync(path.join(DIR, "SKILL.md")));
  for (const s of STAGES) assert.ok(fs.existsSync(path.join(DIR, s)), `missing ${s}`);
});

test("SKILL.md is at most 80 lines and each stage at most 60", () => {
  assert.ok(lines(read("SKILL.md")).length <= 80, "SKILL.md is longer than 80 lines");
  for (const f of files().filter((f) => f !== "SKILL.md")) {
    assert.ok(lines(read(f)).length <= 60, `${f} is longer than 60 lines`);
  }
});

test("frontmatter keeps the skill out of auto-triggering", () => {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(read("SKILL.md"));
  assert.ok(m, "no frontmatter");
  assert.match(m[1], /^name: hub$/m);
  assert.match(m[1], /^description: Use only when the user types \/hub/m);
  assert.match(m[1], /^disable-model-invocation: true$/m);
});

test("every stage file named in SKILL.md exists, and every stage is named", () => {
  const named = new Set([...read("SKILL.md").matchAll(/\b([a-z]+\.md)\b/g)].map((m) => m[1]));
  for (const f of named) assert.ok(fs.existsSync(path.join(DIR, f)), `SKILL.md names missing ${f}`);
  for (const s of STAGES) assert.ok(named.has(s), `SKILL.md does not name ${s}`);
});

test("every `hub <word>` is a real command (and subcommand)", () => {
  // A slash command (`/hub continue`) and a path (`~/hub`) are not the CLI.
  const re = /(?<![\w/~.-])hub ([a-z][a-z-]*)(?: ([a-z][a-z-]*))?/g;
  let seen = 0;
  for (const f of files()) {
    for (const m of read(f).matchAll(re)) {
      seen++;
      assert.ok(COMMANDS.includes(m[1]), `${f}: "hub ${m[1]}" is not a hub command`);
      if (SUBCOMMANDS[m[1]]) {
        assert.ok(SUBCOMMANDS[m[1]].includes(m[2]), `${f}: "hub ${m[1]} ${m[2] ?? ""}" is not a subcommand`);
      }
    }
  }
  assert.ok(seen > 20, "the skill should name the hub commands it uses");
});

test("pr.md marks agent comments", () => {
  assert.ok(read("pr.md").includes("<!-- hub:agent -->"));
});

test("merging and board-only paths appear only as prohibitions", () => {
  for (const f of files()) {
    for (const l of lines(read(f))) {
      assert.ok(!l.includes("gh pr merge --auto"), `${f}: GitHub auto-merge`);
      // "never" must come before the first forbidden string on the line.
      const at = l.search(/gh pr merge|--from-board|(?<![\w/~.-])hub (?:approve|merge|finish)\b/);
      if (at >= 0) assert.match(l.slice(0, at), /\bnever\b/i, `${f}: forbidden command outside a never-rule: ${l}`);
    }
  }
});

test("no file points the agent at the repo's docs/superpowers", () => {
  for (const f of files()) assert.ok(!read(f).includes("docs/superpowers"), `${f} mentions docs/superpowers`);
});

// Flags the CLI accepts per command (--json and --project work everywhere).
const FLAGS = {
  project: ["--name"], new: ["--level", "--notion"], status: ["--all"], review: ["--status", "--file"],
  log: ["--undo"], item: ["--from"], "pr-check": ["--claim"], approve: ["--gate", "--from-board"],
  merge: ["--head", "--from-board"], cleaned: ["--kept"], finish: ["--from-board"],
};
const GLOBAL_FLAGS = ["--json", "--project"];

test("every flag in a `hub …` code span is one the command accepts", () => {
  let seen = 0;
  for (const f of files()) {
    // Spans starting with "hub " are CLI calls; "/hub …" (with --events) is the skill's own invocation.
    for (const m of read(f).matchAll(/`hub ([a-z-]+)([^`]*)`/g)) {
      for (const flag of m[2].match(/--[a-z-]+/g) ?? []) {
        seen++;
        const ok = GLOBAL_FLAGS.includes(flag) || (FLAGS[m[1]] ?? []).includes(flag);
        assert.ok(ok, `${f}: "hub ${m[1]}" does not take ${flag}`);
      }
    }
  }
  assert.ok(seen > 10, "expected flags in the skill's hub calls");
});

test("SKILL.md states the general rules", () => {
  const s = read("SKILL.md");
  for (const needle of ["flow.json", "hub wait", "needs-you", "test-driven-development", "verification-before-completion", "file:line", "trusted:false", "/hub continue <flow> --events"]) {
    assert.ok(s.includes(needle), `SKILL.md lacks ${needle}`);
  }
});

test("spec.md and plan.md ask for approval with the words the board looks for", () => {
  // board/model.js offers Approve only when waiting_for starts with "Approve the <gate>".
  assert.ok(read("spec.md").includes('hub wait <flow> "Approve the spec: '));
  assert.ok(read("plan.md").includes('hub wait <flow> "Approve the plan: '));
  const model = fs.readFileSync(path.join(DIR, "..", "board", "model.js"), "utf8");
  assert.ok(model.includes("startsWith(`Approve the ${gate}`)"));
});

test("pr.md handles merged and closed before looking in pr-check", () => {
  const t = read("pr.md");
  const merged = t.indexOf("`merged:<pr>`"), check = t.indexOf("hub pr-check --json");
  assert.ok(merged >= 0 && check >= 0 && merged < check, "merged/closed come first");
});

test("build.md works in a worktree per part and never switches the main checkout", () => {
  const t = read("build.md");
  assert.match(t, /git (?:-C \S+ )?worktree add \S+ -b <branch> origin\/<base_branch>/);
  assert.ok(t.includes("~/.herdr/worktrees"));
  for (const l of lines(t)) if (/git switch|git checkout/.test(l)) assert.match(l, /\bnever\b/i, l);
  assert.match(read("clean.md"), /git (?:-C \S+ )?worktree remove/);
  assert.ok(!read("clean.md").includes("rm -rf"));
});
