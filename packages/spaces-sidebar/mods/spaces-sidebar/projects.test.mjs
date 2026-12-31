// Spaces of one project at one level drawn as one project row with each space under it (main.js
// groupProjects(), arrange() and section()).
import test from "node:test";
import assert from "node:assert/strict";
import { functionsFrom, view } from "../../../../docs/tests/mod-view.mjs";

const source = (name) => new URL(name, import.meta.url);
const { childName, groupProjects, addsInfo, drawnSpaces } = functionsFrom(source("./main.js"), { View: class {}, model: {} }, ["childName", "groupProjects", "addsInfo", "drawnSpaces"]);
const plain = (value) => JSON.parse(JSON.stringify(value));

// A sidebar over `live` spaces, with Git's answers by space id (null: not a repo), all known. `agents`:
// the agents under each space by space id, which turns the agents-under-spaces mode on.
function sidebar(live, git = {}, root = live.map((w) => w.id), agents = null, idle = false) {
  const state = { "space.folders": { root, projects: {} } };
  const model = functionsFrom(source("./model.js"), { Date, shared: (k) => state[k], setShared: (k, v) => { state[k] = v; } },
    ["load", "save", "subfolders", "parentOf", "within", "has", "admit", "moveSpace", "file", "folder", "folders", "folderOf", "removeFolder", "prune", "machineOf"]);
  const panel = view(source("./main.js"), {
    Date, model, spaces: () => live, panes: () => [], home: () => "/home/test", run: () => {},
    machines: () => [{ name: null, layout: "ready" }, { name: "box", layout: "ready" }],
  });
  const place = (w) => JSON.stringify([w.machine ?? null, w.folder]);
  panel.git = Object.fromEntries(live.map((w) => [place(w), git[w.id] ?? null]));
  panel.at = Object.fromEntries(live.map((w) => [w.id, place(w)]));
  panel.shown = new Set(live.map((w) => w.id));
  Object.assign(panel, { unsure: new Set(), born: {}, lastKey: {}, readySince: {}, stacksOf: () => [] });
  // What section() draws, as words: a project row, a space's row, a child row.
  panel.projectRow = (n, all) => `project ${n.title}: ${all.map((k) => k.w.id).join(" ")}`;
  // "plain": in the project's own checkout, so its marks are the project row's and not drawn again.
  panel.row = (r) => (r.tree ? `  child ${r.w.id}${r.member ? "" : " (worktree)"}${r.plain ? " plain" : ""}` : `space ${r.w.id}`);
  panel.compact = (r) => `cell ${r.w.id}`;
  panel.folderRow = (f) => `folder ${f.name}`;
  panel.foldedProjects = new Set();
  if (agents) {
    panel.showAgents = true;
    const rows = (_t, id) => (agents[id] ?? []).map((a) => `    agent ${a} of ${id}`);
    panel.agentsUnder = { rows, rowsOf: (t, ids) => ({ live: ids.flatMap((id) => rows(t, id)), idle: idle && ids.some((id) => agents[id]?.length) ? [`    ☾ idle of ${ids.join(" ")}`] : [] }), shows: (id) => (agents[id] ?? []).length > 0, rail: () => [] };
    panel.underRow = (el) => el;
  }
  const drawn = (collapsed = false) => plain(panel.section(panel.arrange(), {}, collapsed).map((x) => x.el));
  return { panel, drawn };
}

const repo = (top, machine = null) => JSON.stringify([machine, `${top}/.git`]);
const checkout = (top, branch, machine = null) => ({ name: top.split("/").pop(), branch, ahead: 0, behind: 0, repo: repo(top, machine), top, linked: false });
const worktree = (main, top, branch) => ({ name: main.split("/").pop(), branch, ahead: 0, behind: 0, repo: repo(main), top, linked: true });

test("two spaces in one repo are one project row with both spaces under it", () => {
  const live = [
    { id: "s1", name: "app", folder: "/work/app" },
    { id: "s2", name: "app", folder: "/work/app/src" },
    { id: "s3", name: "notes", folder: "/work/notes" },
  ];
  const { drawn } = sidebar(live, { s1: checkout("/work/app", "main"), s2: checkout("/work/app", "main") });
  assert.deepEqual(drawn(), ["project app: s1 s2", "  child s1 plain", "  child s2 plain", "space s3"]);
});

test("a named space keeps its name as a child; an unnamed one shows its branch", () => {
  const g = checkout("/work/app", "feat/search");
  assert.equal(childName({ name: "Review", named: true }, g), "Review");
  assert.equal(childName({ name: "app", named: false }, g), "feat/search");
  assert.equal(childName({ name: "app", named: false }, { ...g, branch: null }), "detached");
  assert.equal(childName({ name: "notes", named: false }, null), "notes", "outside Git: the space's name");
});

test("spaces in one folder outside Git group too", () => {
  const live = [
    { id: "a", name: "notes", folder: "/work/notes" },
    { id: "b", name: "notes", folder: "/work/notes" },
  ];
  const { panel, drawn } = sidebar(live);
  assert.deepEqual(drawn(), ["project notes: a b", "  child a", "  child b"]);
  // The project row folds its spaces.
  panel.foldedProjects.add(panel.arrange()[0].project);
  assert.deepEqual(drawn(), ["project notes: a b"]);
});

test("spaces on different machines never group, nor spaces at home", () => {
  const live = [
    { id: "here", name: "notes", folder: "/work/notes" },
    { id: "box/there", name: "notes", machine: "box", folder: "/work/notes" },
    { id: "h1", name: "~", folder: "/home/test" },
    { id: "h2", name: "~", folder: "/home/test" },
  ];
  const { panel } = sidebar(live);
  const top = panel.arrange();
  assert.deepEqual(plain(top.map((n) => n.project ?? null)), [null, null, null, null]);
  assert.deepEqual(plain(panel.section(top, {}, false, null).map((x) => x.el)), ["space here", "space h1", "space h2"]);
  assert.deepEqual(plain(panel.section(top, {}, false, "box").map((x) => x.el)), ["space box/there"]);
});

test("a single space draws as before, its worktrees under it", () => {
  const live = [
    { id: "s1", name: "app", folder: "/work/app" },
    { id: "w1", name: "search", folder: "/wt/app/search" },
  ];
  const { panel, drawn } = sidebar(live, { s1: checkout("/work/app", "main"), w1: worktree("/work/app", "/wt/app/search", "feat/search") });
  assert.deepEqual(drawn(), ["space s1", "  child w1 (worktree)"]);
  assert.equal(panel.arrange()[0].project, undefined);
});

test("a project's worktrees join its spaces, after them; on the rail each space is a cell", () => {
  const live = [
    { id: "s1", name: "app", folder: "/work/app" },
    { id: "w1", name: "search", folder: "/wt/app/search" },
    { id: "s2", name: "Review", named: true, folder: "/work/app" },
  ];
  const { drawn } = sidebar(live, {
    s1: checkout("/work/app", "main"), s2: checkout("/work/app", "main"), w1: worktree("/work/app", "/wt/app/search", "feat/search"),
  });
  assert.deepEqual(drawn(), ["project app: s1 s2 w1", "  child s1 plain", "  child s2 plain", "  child w1 (worktree)"]);
  assert.deepEqual(drawn(true), ["cell s1", "cell s2", "cell w1"]);
});

test("spaces of one repo in different folders are not grouped across the folders", () => {
  const live = [
    { id: "s1", name: "app", folder: "/work/app" },
    { id: "s2", name: "app", folder: "/work/app" },
  ];
  const root = ["s1", { id: "f", name: "Clients", folded: false, on: null, spaces: ["s2"] }];
  const { drawn } = sidebar(live, { s1: checkout("/work/app", "main"), s2: checkout("/work/app", "main") }, root);
  assert.deepEqual(drawn(), ["space s1", "folder Clients", "space s2"]);
});

test("groupProjects keeps folders and spaces of other projects in place, the group where its first space was", () => {
  const n = (id) => ({ r: { w: { id } }, kids: [] });
  const keys = { a: "repo:x", b: "repo:y", c: "repo:x" };
  const out = groupProjects([n("a"), { f: { id: "folder" } }, n("b"), n("c")], (node) => keys[node.r.w.id]);
  assert.deepEqual(plain(out.map((e) => e.f ? "folder" : e.project ? `${e.r.w.id}+${e.members}` : e.r.w.id)), ["a+c", "folder", "b"]);
});

test("three unnamed spaces in one folder outside Git: the project row and their agents, no child rows", () => {
  const live = [
    { id: "a", name: "atlas", folder: "/work/atlas", active: true },
    { id: "b", name: "atlas", folder: "/work/atlas" },
    { id: "c", name: "atlas", folder: "/work/atlas" },
  ];
  const { drawn } = sidebar(live, {}, undefined, { a: ["claude"], b: ["codex", "shell"], c: ["opus"] });
  assert.deepEqual(drawn(), ["project atlas: a b c", "    agent claude of a", "    agent codex of b", "    agent shell of b", "    agent opus of c"]);
});

test("two unnamed spaces on the same checkout and branch draw no child rows", () => {
  const live = [
    { id: "s1", name: "app", folder: "/work/app" },
    { id: "s2", name: "app", folder: "/work/app/src" },
  ];
  const { drawn } = sidebar(live, { s1: checkout("/work/app", "main"), s2: checkout("/work/app", "main") }, undefined, { s1: ["claude"], s2: ["codex"] });
  assert.deepEqual(drawn(), ["project app: s1 s2", "    agent claude of s1", "    agent codex of s2"]);
});

test("a named space and an unnamed one: only the named gets a row, the other's agents sit under the project", () => {
  const live = [
    { id: "a", name: "notes", folder: "/work/notes" },
    { id: "b", name: "Review", named: true, folder: "/work/notes" },
  ];
  const { drawn } = sidebar(live, {}, undefined, { a: ["claude"], b: ["codex"] });
  assert.deepEqual(drawn(), ["project notes: a b", "    agent claude of a", "  child b", "    agent codex of b"]);
});

test("a worktree or another branch keeps its row; a quiet space with no agent keeps its row, or nothing would reach it", () => {
  const live = [
    { id: "s1", name: "app", folder: "/work/app" },
    { id: "s2", name: "app", folder: "/work/app" },
    { id: "s3", name: "app", folder: "/work/app" },
    { id: "w1", name: "search", folder: "/wt/app/search" },
  ];
  const { drawn } = sidebar(live, {
    s1: checkout("/work/app", "main"), s2: checkout("/work/app", "main"), s3: checkout("/work/app", "main"), w1: worktree("/work/app", "/wt/app/search", "feat/search"),
  }, undefined, { s1: ["claude"], w1: ["codex"] });
  assert.deepEqual(drawn(), ["project app: s1 s2 s3 w1", "    agent claude of s1", "  child s2 plain", "  child s3 plain", "  child w1 (worktree)", "    agent codex of w1"]);
  const lead = { w: { id: "s1" }, g: checkout("/work/app", "main") };
  assert.equal(addsInfo({ w: { id: "x" }, g: checkout("/work/app", "fix/login") }, lead, true), true, "another branch");
  assert.equal(addsInfo({ w: { id: "x" }, g: checkout("/work/app", "main") }, lead, false), true, "a nested worktree");
  assert.equal(addsInfo({ w: { id: "x" }, g: null }, { w: { id: "y" }, g: null }, true), false, "the same folder outside Git");
});

test("the agents' order follows the drawn order: a row-less space after a named one goes before it", () => {
  const live = [
    { id: "lead", name: "app", folder: "/work/app" },
    { id: "named", name: "Review", named: true, folder: "/work/app" },
    { id: "third", name: "app", folder: "/work/app" },
  ];
  const g = { lead: checkout("/work/app", "main"), named: checkout("/work/app", "main"), third: checkout("/work/app", "main") };
  const { panel, drawn } = sidebar(live, g, undefined, { lead: ["claude"], named: ["codex"], third: ["opus"] });
  assert.deepEqual(drawn(), ["project app: lead named third", "    agent claude of lead", "    agent opus of third", "  child named plain", "    agent codex of named"]);
  assert.deepEqual(plain(panel.agentSpaces()), ["lead", "third", "named"]);
  assert.deepEqual(plain(drawnSpaces(["x", "a", "b", "c", "y"], new Map([["a", ["a", "c", "b"]]]))), ["x", "a", "c", "b", "y"]);
  assert.deepEqual(plain(drawnSpaces(["x", "y"], new Map())), ["x", "y"]);
});

test("section() tells the project row which stacks a kept row draws, and records the row-less spaces for the agents' order", () => {
  const live = [
    { id: "lead", name: "Review", named: true, folder: "/work/app" },
    { id: "s2", name: "app", folder: "/work/app", active: true },
    { id: "s3", name: "app", folder: "/work/app" },
  ];
  const g = { lead: checkout("/work/app", "main"), s2: checkout("/work/app", "main"), s3: checkout("/work/app", "main") };
  const { panel, drawn } = sidebar(live, g, undefined, { lead: ["claude"], s2: ["codex"], s3: ["opus"] });
  // Containers as arrange() would find them (it asks only while the stack timer runs).
  const arrange = panel.arrange.bind(panel);
  panel.arrange = () => {
    const top = arrange();
    panel.stackMap = Object.fromEntries(live.map((w) => [w.id, [{ id: `web-${w.id === "lead" ? "kept" : "same"}` }]]));
    return top;
  };
  const seen = [];
  panel.projectRow = (n, _all, _t, _at, _folded, shown, bare, drawnStacks) => {
    seen.push([shown?.w.id ?? null, bare, [...drawnStacks]]);
    return `project ${n.title}`;
  };
  assert.deepEqual(drawn(), ["project app", "    agent codex of s2", "    agent opus of s3", "  child lead plain", "    agent claude of lead"]);
  assert.deepEqual(plain(seen), [["s2", true, ["web-kept"]]]);
  const block = { quiet: ["s2", "s3"], rest: ["lead"] };
  assert.deepEqual(plain([...panel.quietBlocks]), [["s2", block], ["s3", block]]);
});

test("the row-less spaces' idle line comes after the project's live agents and its kept rows, as the mockup", () => {
  const live = [
    { id: "lead", name: "Review", named: true, folder: "/work/app" },
    { id: "s2", name: "app", folder: "/work/app" },
    { id: "s3", name: "app", folder: "/work/app" },
    { id: "other", name: "notes", folder: "/work/notes" },
  ];
  const g = { lead: checkout("/work/app", "main"), s2: checkout("/work/app", "main"), s3: checkout("/work/app", "main") };
  const { drawn } = sidebar(live, g, undefined, { lead: ["claude"], s2: ["codex"], s3: ["opus"], other: ["gpt"] }, true);
  assert.deepEqual(drawn(), [
    "project app: lead s2 s3", "    agent codex of s2", "    agent opus of s3", "  child lead plain", "    agent claude of lead", "    ☾ idle of s2 s3",
    "space other", "    agent gpt of other",
  ]);
});
