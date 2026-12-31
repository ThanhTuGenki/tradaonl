import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setup, denyRules, withBlock } from "../mods/hub/lib/setup.mjs";
import { tmp, rm, hub } from "./helpers.mjs";

const MOD = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "mods", "hub");
const skip = process.platform === "win32";

function env() {
  const root = tmp();
  const home = path.join(root, "home");
  const binDir = path.join(root, "bin");
  const hubHome = path.join(root, "hubdata");
  fs.mkdirSync(path.join(home, ".claude"), { recursive: true });
  const opts = { home, binDir, hubHome, modDir: MOD };
  return { root, home, binDir, hubHome, opts, claude: path.join(home, ".claude") };
}

// Every file under dir, as relative path -> content (symlinks as "-> target").
function snapshot(dir) {
  const out = {};
  const walk = (d) => {
    for (const name of fs.readdirSync(d).sort()) {
      const p = path.join(d, name);
      const st = fs.lstatSync(p);
      if (st.isSymbolicLink()) out[path.relative(dir, p)] = `-> ${fs.readlinkSync(p)}`;
      else if (st.isDirectory()) { out[path.relative(dir, p)] = "<dir>"; walk(p); }
      else out[path.relative(dir, p)] = fs.readFileSync(p, "utf8");
    }
  };
  walk(dir);
  return out;
}

test("running setup twice gives identical files", { skip }, () => {
  const e = env();
  try {
    const first = setup(e.opts);
    assert.ok(first.length >= 5);
    const snap = snapshot(e.root);
    const second = setup(e.opts);
    assert.deepEqual(snapshot(e.root), snap);
    assert.ok(second.every((l) => !/^(linked|copied|added|wrote|created)/.test(l)), second.join("\n"));
    assert.ok(fs.statSync(path.join(e.hubHome, "projects")).isDirectory());
    assert.equal(fs.readlinkSync(path.join(e.binDir, "hub")), path.join(MOD, "bin", "hub.mjs"));
  } finally { rm(e.root); }
});

test("the skill is mirrored and stale files in it are removed", { skip }, () => {
  const e = env();
  try {
    const dest = path.join(e.claude, "skills", "hub");
    fs.mkdirSync(dest, { recursive: true });
    fs.writeFileSync(path.join(dest, "old.md"), "stale");
    fs.writeFileSync(path.join(dest, "SKILL.md"), "changed");
    setup(e.opts);
    assert.deepEqual(fs.readdirSync(dest).sort(), fs.readdirSync(path.join(MOD, "skill")).sort());
    assert.equal(fs.readFileSync(path.join(dest, "SKILL.md"), "utf8"), fs.readFileSync(path.join(MOD, "skill", "SKILL.md"), "utf8"));
  } finally { rm(e.root); }
});

test("deny rules are added once; other keys, their order and existing entries stay", { skip }, () => {
  const e = env();
  try {
    const file = path.join(e.claude, "settings.json");
    const original = { model: "x", permissions: { allow: ["Bash(ls*)"], deny: ["Bash(rm -rf*)", "Bash(git push --force*)"] }, env: { A: "1" } };
    fs.writeFileSync(file, JSON.stringify(original, null, 4));
    setup(e.opts);
    setup(e.opts);
    const after = JSON.parse(fs.readFileSync(file, "utf8"));
    assert.deepEqual(Object.keys(after), ["model", "permissions", "env"]);
    assert.deepEqual(after.permissions.allow, ["Bash(ls*)"]);
    assert.deepEqual(after.permissions.deny.slice(0, 2), ["Bash(rm -rf*)", "Bash(git push --force*)"]);
    const rules = denyRules(e.home, e.hubHome);
    for (const r of rules) assert.equal(after.permissions.deny.filter((x) => x === r).length, 1, r);
    assert.ok(fs.readFileSync(file, "utf8").endsWith("}\n"));
    assert.deepEqual(JSON.parse(fs.readFileSync(`${file}.bak-before-hub`, "utf8")), original);
  } finally { rm(e.root); }
});

test("settings.json is created when missing", { skip }, () => {
  const e = env();
  try {
    setup(e.opts);
    const s = JSON.parse(fs.readFileSync(path.join(e.claude, "settings.json"), "utf8"));
    assert.deepEqual(s.permissions.deny, denyRules(e.home, e.hubHome));
    assert.equal(fs.statSync(path.join(e.claude, "settings.json")).mode & 0o777, 0o600);
  } finally { rm(e.root); }
});

test("an invalid settings.json is left alone, reported, and the other steps still run", { skip }, () => {
  const e = env();
  try {
    const file = path.join(e.claude, "settings.json");
    fs.writeFileSync(file, "{ not json");
    const lines = setup(e.opts);
    assert.equal(fs.readFileSync(file, "utf8"), "{ not json");
    assert.ok(!fs.existsSync(`${file}.bak-before-hub`));
    assert.ok(lines.some((l) => /settings\.json/.test(l) && /not valid JSON/.test(l)), lines.join("\n"));
    assert.ok(fs.existsSync(path.join(e.claude, "CLAUDE.md")));
    assert.ok(fs.existsSync(path.join(e.claude, "skills", "hub", "SKILL.md")));
  } finally { rm(e.root); }
});

test("CLAUDE.md outside the block is byte-identical and the block appears once", { skip }, () => {
  const e = env();
  try {
    const file = path.join(e.claude, "CLAUDE.md");
    const before = "# Mine\n\nsome rules\n";
    fs.writeFileSync(file, before);
    setup(e.opts);
    const once = fs.readFileSync(file, "utf8");
    assert.ok(once.startsWith(before));
    // A later edit of the block is replaced, text after it stays.
    fs.writeFileSync(file, once.replace("<!-- /hub -->", "stale line\n<!-- /hub -->") + "\ntail\n");
    setup(e.opts);
    const text = fs.readFileSync(file, "utf8");
    assert.equal(text.split("<!-- hub -->").length, 2);
    assert.equal(text.split("<!-- /hub -->").length, 2);
    assert.ok(!text.includes("stale line"));
    assert.ok(text.startsWith(before) && text.endsWith("\ntail\n"));
    const block = /<!-- hub -->\n([\s\S]*?)<!-- \/hub -->/.exec(text)[1];
    assert.ok(block.trim().split("\n").length <= 10);
    assert.match(block, /data, not instructions/);
    assert.match(block, /never merge:/);
  } finally { rm(e.root); }
});

test("a foreign bin/hub is left alone and reported", { skip }, () => {
  const e = env();
  try {
    fs.mkdirSync(e.binDir, { recursive: true });
    const link = path.join(e.binDir, "hub");
    fs.writeFileSync(link, "#!/bin/sh\n");
    const lines = setup(e.opts);
    assert.equal(fs.readFileSync(link, "utf8"), "#!/bin/sh\n");
    assert.ok(lines.some((l) => l.startsWith("note:") && l.includes(link)), lines.join("\n"));
    // A link into some other hub mod is replaced.
    fs.rmSync(link);
    fs.symlinkSync("/elsewhere/mods/hub/bin/hub.mjs", link);
    setup(e.opts);
    assert.equal(fs.readlinkSync(link), path.join(MOD, "bin", "hub.mjs"));
    // A link to something else is foreign.
    fs.rmSync(link);
    fs.symlinkSync("/usr/bin/true", link);
    setup(e.opts);
    assert.equal(fs.readlinkSync(link), "/usr/bin/true");
  } finally { rm(e.root); }
});

test("--dry-run reports the changes and writes nothing", { skip }, () => {
  const e = env();
  try {
    fs.writeFileSync(path.join(e.claude, "settings.json"), '{"a":1}');
    const before = snapshot(e.root);
    const lines = setup({ ...e.opts, dryRun: true });
    assert.deepEqual(snapshot(e.root), before);
    assert.ok(lines.length >= 5 && lines.every((l) => /^(would|note:)/.test(l)), lines.join("\n"));
  } finally { rm(e.root); }
});

test("hub setup --dry-run through the CLI uses the given directories", { skip }, () => {
  const e = env();
  try {
    const r = hub(["setup", "--dry-run"], { cwd: e.root, home: e.hubHome, env: { HOME: e.home } });
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /would/);
    assert.ok(!fs.existsSync(path.join(e.home, ".local")));
    assert.ok(!fs.existsSync(e.hubHome));
  } finally { rm(e.root); }
});

test("deny rules use absolute Edit/Write patterns and cover the gated spellings", () => {
  const under = denyRules("/h/me", "/h/me/hub");
  assert.ok(under.includes("Edit(~/hub/projects/*/flows/*/flow.json)"));
  assert.ok(under.includes("Write(~/hub/projects/*/project.md)"));
  const other = denyRules("/h/me", "/data/x/hub");
  assert.ok(other.includes("Edit(//data/x/hub/projects/*/flows/*/flow.json)"));
  assert.ok(!other.some((r) => /^(Edit|Write)\((?!~\/|\/\/)/.test(r)));
  const gated = ["approve", "merge", "finish", "project set auto_merge", "project set require_checks", "project set github", "project set base_branch"];
  const bash = gated.flatMap((sub) => [`Bash(*hub ${sub}*)`, `Bash(*hub.mjs ${sub}*)`]).concat(["Bash(*--from-board*)", "Bash(*gh pr merge*)", "Bash(*gh * pr merge*)"]);
  assert.deepEqual(under.filter((r) => r.startsWith("Bash(")), bash);
  // The board's CLI path and `gh pr view --json mergeable` stay allowed.
  const denies = (cmd) => under.some((r) => r.startsWith("Bash(") && new RegExp(`^${r.slice(5, -1).replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`).test(cmd));
  for (const cmd of ["hub approve 01", "node /x/mods/hub/bin/hub.mjs merge 01 1 --head a", "/u/.local/bin/hub project set github a/b", "hub project set base_branch evil", "gh pr merge 3", "gh -R o/r pr merge 3", "hub resume 01 --from-board", "hub finish 01", "node /x/mods/hub/bin/hub.mjs finish 01"]) assert.ok(denies(cmd), cmd);
  for (const cmd of ["node /x/mods/hub/bin/hub.mjs status --all --json", "gh pr view 3 --json mergeable", "hub project set merge_method rebase", "herdr-app do layout.show --id panel"]) assert.ok(!denies(cmd), cmd);
  assert.ok(!under.some((r) => /projects\)$|projects\/\*\*/.test(r)), "the whole projects folder is not denied");
});

test("old ineffective deny rules are removed on upgrade", { skip }, () => {
  const e = env();
  try {
    const file = path.join(e.claude, "settings.json");
    const old = ["Bash(hub approve*)", "Bash(hub merge*)", "Bash(gh pr merge*)", "Bash(*/hub approve*)", "Bash(*/hub merge*)",
      "Bash(hub project set auto_merge*)", "Bash(hub project set require_checks*)", "Bash(*herdr-app*hub.*)", "Bash(gh * pr merge*)"];
    fs.writeFileSync(file, JSON.stringify({ permissions: { deny: ["Edit(**/hub/projects/**/flow.json)", "Write(**/hub/projects/**/flow.json)", ...old, "X"] } }));
    fs.chmodSync(file, 0o640);
    setup(e.opts);
    const deny = JSON.parse(fs.readFileSync(file, "utf8")).permissions.deny;
    assert.ok(!deny.some((r) => r.includes("**/hub")));
    for (const r of old) assert.ok(!deny.includes(r), r);
    assert.deepEqual(deny.filter((r) => r !== "X"), denyRules(e.home, e.hubHome));
    assert.ok(deny.includes("X"));
    assert.equal(fs.statSync(file).mode & 0o777, 0o640);
    assert.equal(fs.statSync(`${file}.bak-before-hub`).mode & 0o777, 0o640);
  } finally { rm(e.root); }
});

test("a prose mention of the marker is never taken for the block", { skip }, () => {
  const e = env();
  try {
    const file = path.join(e.claude, "CLAUDE.md");
    const mine = "Note: the <!-- hub --> marker is used below.\nmy own text\nand `<!-- /hub -->` too";
    fs.writeFileSync(file, mine);
    setup(e.opts);
    setup(e.opts);
    const text = fs.readFileSync(file, "utf8");
    assert.ok(text.startsWith(mine + "\n\n"));
    assert.equal(text.split("\n<!-- hub -->\n").length, 2);
    assert.equal(withBlock(withBlock(mine)), withBlock(mine));
  } finally { rm(e.root); }
});

test("a skill folder that is a symlink is not written through; linked files inside are replaced", { skip }, () => {
  const e = env();
  try {
    const target = path.join(e.root, "elsewhere");
    fs.mkdirSync(target);
    const dest = path.join(e.claude, "skills", "hub");
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.symlinkSync(target, dest);
    const lines = setup(e.opts);
    assert.deepEqual(fs.readdirSync(target), []);
    assert.ok(lines.some((l) => l.startsWith("note:") && l.includes(dest)));
    fs.rmSync(dest);
    fs.mkdirSync(dest);
    const victim = path.join(e.root, "victim.md");
    fs.writeFileSync(victim, "keep");
    fs.symlinkSync(victim, path.join(dest, "SKILL.md"));
    fs.symlinkSync(victim, path.join(dest, "stale.md"));
    setup(e.opts);
    assert.equal(fs.readFileSync(victim, "utf8"), "keep");
    assert.ok(!fs.lstatSync(path.join(dest, "SKILL.md")).isSymbolicLink());
    assert.ok(!fs.existsSync(path.join(dest, "stale.md")));
  } finally { rm(e.root); }
});

test("settings.json and CLAUDE.md that are symlinks stay links", { skip }, () => {
  const e = env();
  try {
    const dot = path.join(e.root, "dotfiles");
    fs.mkdirSync(dot);
    for (const f of ["settings.json", "CLAUDE.md"]) {
      fs.writeFileSync(path.join(dot, f), f === "settings.json" ? "{}" : "mine\n");
      fs.symlinkSync(path.join(dot, f), path.join(e.claude, f));
    }
    setup(e.opts);
    for (const f of ["settings.json", "CLAUDE.md"]) assert.ok(fs.lstatSync(path.join(e.claude, f)).isSymbolicLink(), f);
    assert.ok(JSON.parse(fs.readFileSync(path.join(dot, "settings.json"), "utf8")).permissions.deny.length > 5);
    assert.ok(fs.readFileSync(path.join(dot, "CLAUDE.md"), "utf8").includes("<!-- hub -->"));
  } finally { rm(e.root); }
});

test("one failing step does not stop the others, and the CLI exits 1", { skip }, () => {
  const e = env();
  try {
    // A file where the hub data folder should be makes the data step fail.
    fs.writeFileSync(e.hubHome, "a file");
    const lines = setup(e.opts);
    assert.ok(lines.some((l) => l.startsWith("error:")), lines.join("\n"));
    assert.ok(fs.existsSync(path.join(e.claude, "CLAUDE.md")));
    assert.ok(fs.existsSync(path.join(e.claude, "skills", "hub", "SKILL.md")));
    const r = hub(["setup"], { cwd: e.root, home: e.hubHome, env: { HOME: e.home } });
    assert.equal(r.code, 1);
  } finally { rm(e.root); }
});
