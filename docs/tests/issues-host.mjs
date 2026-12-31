// Run the Issues panel under node: its own modules, with stand-ins for Herdr's. Elements accept
// any call and note which were made; the window, folder, layout and programs are the test's
// (`app`). No owner's app state or CLI is read.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const mod = new URL("../../packages/issues/mods/issues/", import.meta.url);
const app = globalThis.issuesApp = {};
export { app };

const element = globalThis.issuesElement = () => {
  const calls = new Set();
  app.drawn?.push(calls);
  const el = new Proxy(function () {}, {
    get: (_t, k) => k === Symbol.toPrimitive ? () => "" : (...a) => {
      calls.add(k);
      if (k === "id") calls.id = a[0];
      if (k === "on_click") calls.click = a[0];
      if (k === "on_mouse_down" && a[0] === "left") app.presses?.set(calls.id, a[1]);
      if (k === "on_action") app.actions?.set(a[0], a[1]);
      if (k === "child" && typeof a[0] === "string") app.texts?.push(a[0]);
      if (k === "when" && a[0]) a[1](el);
      return el;
    },
    apply: () => element(),
  });
  return el;
};

globalThis.localStorage = { data: new Map(), getItem(k) { return this.data.get(k) ?? null; }, setItem(k, v) { this.data.set(k, v); } };
export const stored = globalThis.localStorage;

const dir = mkdtempSync(join(tmpdir(), "issues-"));
writeFileSync(join(dir, "herdr.mjs"), `
const a = globalThis.issuesApp;
export const run = (...args) => { a.commands.push(args); }, openOverlay = spec => { a.commands.push(["overlay", spec]); };
export const spaces = () => [{ id: "s1", active: true, folder: a.folder, machine: a.machine, tabs: [{ id: "t1" }] }], panes = () => a.panes, focused = () => a.pane;
export const knownAgents = async o => { a.asked.push(o?.on ?? null); if (a.agentsError) throw new Error(a.agentsError); return a.agents; };
export const exec = (...args) => a.exec(...args);
export const shared = name => a.shared[name], layoutOptions = () => ({}), settings = () => ({});
export const theme = () => new Proxy({}, { get: () => "#000000" }), props = () => a.props ?? null;
export const setShared = (name, value) => { a.shared[name] = value; }, closeOverlay = id => { a.commands.push(["close", id]); };
export const window = () => ({ visible: a.visible, active: a.active, platform: a.platform }), layout = () => a.layout;
export const notify = spec => { a.commands.push(["notify", spec]); };
export const nextCommand = () => new Promise(done => { a.command = done; }), checking = () => false, keys = () => a.keymap;
`);
writeFileSync(join(dir, "kit.mjs"), `
export class View {}
const e = globalThis.issuesElement, a = globalThis.issuesApp;
export const div = e, svg = e, v_flex = e, h_flex = e, Popover = e(), Scrollbar = { vertical: () => { a.bars++; return e(); } }, TextView = e(), Input = e(), Textarea = e();
// A control: \`app.built\` maps its id to the calls made on it, in the order they are built. It needs \`app.drawn\`.
const control = { new: id => { const el = e(); a.built?.set(id, a.drawn.at(-1)); return el; } };
export const Button = control, Checkbox = control, Radio = control;
export const ScrollHandle = { new: e };
// A text field. What it is for is its placeholder, and focus() notes it in app.focus ("search" for the search field).
// say() is an event of it, for the handlers it was given.
const field = ({ value = "", placeholder = "", on = {} } = {}) => ({ value: () => value, set_value(v) { value = v; }, on(name, f) { (on[name] ??= []).push(f); }, release() { this.released = true; },
  say(name, e) { for (const f of on[name] ?? []) f(e, a.cx); },
  focus() { a.focus = placeholder.startsWith("Search") ? "search" : placeholder; }, blur() { this.left = true; } });
export const InputState = { new: field }, TextareaState = { new: o => ({ ...field(o), set_auto_grow() {} }) };
`);
for (const name of ["hub.js", "forgejo.js", "forge.js", "data.js", "pulls.js", "controls.js", "menu.js", "sh.js", "main.js"]) {
  writeFileSync(join(dir, name.replace(".js", ".mjs")), readFileSync(new URL(name, mod), "utf8")
    .replace('from "herdr"', 'from "./herdr.mjs"').replace(/from "gpui-(kit|base)"/g, 'from "./kit.mjs"').replace(/from "\.\/(\w+)\.js"/g, 'from "./$1.mjs"'));
}
export const forge = await import(pathToFileURL(join(dir, "forge.mjs")));
export const data = await import(pathToFileURL(join(dir, "data.mjs")));
export const pulls = await import(pathToFileURL(join(dir, "pulls.mjs")));
export const menu = await import(pathToFileURL(join(dir, "menu.mjs")));
const { default: Issues } = await import(pathToFileURL(join(dir, "main.mjs")));
rmSync(dir, { recursive: true, force: true });

export const settle = async () => { for (let k = 0; k < 6; k++) await new Promise(r => setTimeout(r, 0)); };

// The right panel's part of a layout, in the sheet.
export const tree = ({ hidden = false, active = "issues" } = {}) => ({ type: "row", children: [{ id: "sheet", type: "row", children: [
  { id: "panel", type: "column", hidden, children: [{ id: "panel-body", type: "stack", active, children: [
    { id: "files", type: "block" }, { id: "issues", type: "block", content: { mod: "issues" } }] }] }] }] });

// An issue as GitHub answers it, and one it waits on, blocks or belongs to, in `me/a` unless said otherwise.
export const related = (number, repo = "me/a", state = "OPEN") => ({ number, state, title: `t${number}`, url: `https://github.com/${repo}/issues/${number}`, repository: { nameWithOwner: repo } });
export const node = (number, { title = `t${number}`, names = [], ...more } = {}) => ({ number, title, url: `https://x/${number}`, body: "",
  createdAt: "2026-01-01", updatedAt: `2026-01-0${number}`, comments: { totalCount: 0 }, assignees: { nodes: [] },
  labels: { nodes: names.map(name => ({ name, color: "000000" })) }, blockedBy: { nodes: [] }, blocking: { nodes: [] }, ...more });

// A pull request as GitHub answers it, in `me/a` and by a member unless said otherwise: its branch is `b<number>`.
export const pr = (number, { title = `p${number}`, ...more } = {}) => ({ number, title, url: `https://github.com/me/a/pull/${number}`, body: "",
  createdAt: "2026-01-01", updatedAt: `2026-01-01T00:00:${String(number % 60).padStart(2, "0")}Z`, author: { login: "dev" }, authorAssociation: "MEMBER", isDraft: false,
  headRefName: `b${number}`, baseRefName: "main", isCrossRepository: false, headRepository: { name: "a", owner: { login: "me" } },
  additions: 3, deletions: 1, changedFiles: 1, reviewDecision: null, mergeable: "MERGEABLE", comments: { totalCount: 0 },
  reviewRequests: { nodes: [] }, latestReviews: { nodes: [] }, statusCheckRollup: null, closingIssuesReferences: { nodes: [] }, ...more });

// A panel in a fresh window, whose folder `/a` is the repository `me/a` (on `app.host`), on this computer
// unless `app.machine` names another. `app.agents` is what the machine's agents are said to be, and
// `app.asked` the machines asked for them. `app.platform` is this computer's system, and `app.uname`
// what `uname -s` says on any machine. A folder's git root is itself, or what `app.roots` says. `ran()` lists the programs
// run since it was last asked, `draw()` renders and `tick()` is the panel's timer.
export async function open({ kept = {}, ...state } = {}) {
  stored.data.clear();
  for (const [k, v] of Object.entries(kept)) stored.setItem(k, JSON.stringify(v));
  Object.assign(app, { folder: "/a", machine: null, host: "github.com", roots: {}, repos: {}, visible: true, active: true, layout: tree(), refs: "1", issues: [], labels: ["P1"], shared: {},
    commands: [], calls: [], texts: null, total: null, more: false, bars: 0, panes: [], pane: null, copied: undefined, focus: null, programs: [], urls: [], sleeping: null, drawn: null, built: null, presses: null, actions: null, command: null, keymap: [], bound: [],
    agents: [{ key: "claude", name: "Claude Code", run: ["claude"], installed: true }, { key: "agy", name: "Antigravity", run: ["agy"], installed: true }, { key: "codex", name: "Codex", run: ["codex"], installed: false }],
    asked: [], agentsError: null, props: null, platform: "macos", uname: "Linux",
    pulls: [], pullsTotal: null, viewer: "me", reviewing: [], branches: [], gitFails: null,
    upstreams: {}, refOids: {}, remoteList: null, commitsOf: { "refs/remotes/origin/HEAD": "def0001", HEAD: "c0ffee0" }, configDiff: {}, ownEdits: [], diffs: [], gitBroken: null, trees: {}, blobs: {}, realGit: null, ownChanges: {}, remoteHead: null, lsRemotes: [], cutGit: null, worktrees: "", ancestors: [], heads: {} }, state);
  app.exec = async (cmd, args, { cwd, on } = {}) => {
    // The launch guard's reads through `sh` with an end mark (pulls.js, GIT_READ): answered as git's, with the
    // mark after a good answer. `app.cutGit` names a git command whose answer comes cut, without the mark.
    // On Windows sh.js looks for Git's own sh.exe: there is none here, so it runs `sh` as on the other systems.
    if (cmd.endsWith("sh.exe")) throw new Error("program not found");
    if (cmd === "sh" && args[0] === "-c" && args[1] === pulls.GIT_READ) {
      const r = await app.exec("git", args.slice(3), { cwd, on });
      return r.code === 0 && app.cutGit !== args[3] ? { ...r, stdout: r.stdout + pulls.GIT_END } : r;
    }
    app.programs.push(`${cmd} ${args[0]}`); app.calls.push(Object.assign([...args], { cwd, on }));
    // What a machine's system says it is: `app.uname`, or no such program when that is null.
    if (cmd === "uname") { if (app.uname === null) throw new Error("uname: no such program"); return { code: 0, stdout: `${app.uname}\n`, stderr: "" }; }
    if (cmd === "tea") throw new Error("tea: no such program");
    // The launch guard (main.js, configCheck()). `app.commitsOf`: what a ref is (a branch is `oid-<name>`
    // unless it says otherwise; anything else isn't there). `app.configDiff["<a> <b>"]`: the agent
    // configuration paths a branch at b changed since it left a (`git diff a...b`; `app.diffs` lists the
    // pairs asked), and `app.ownEdits` those changed and not committed. `app.trees[commit]`: the symbolic
    // links and submodules at a commit, as `git ls-tree -r -z` lists them, and `app.blobs[oid]` where a link
    // points (read with `git show`). `app.gitBroken` names a git command that fails. `app.realGit(args)`, when set, answers the
    // guard's and a check-out's git commands from a real repository instead (it gets the folder too).
    const fail = stderr => ({ code: 128, stdout: "", stderr });
    if (cmd === "git" && app.gitBroken === args[0]) return fail(`fatal: ${args[0]} broke`);
    // `app.remoteHead`: the default branch `git ls-remote --symref` names, or it fails when null.
    if (args[0] === "ls-remote") { app.lsRemotes.push(args.at(-2)); return app.remoteHead ? { code: 0, stdout: `ref: refs/heads/${app.remoteHead}\tHEAD\nabc\tHEAD\n`, stderr: "" } : fail("fatal: unable to access"); }
    const guard = ["diff", "ls-tree", "show"].includes(args[0]) || (args[0] === "rev-parse" && args[1] === "--verify") || args[0] === "remote";
    const checkout = ["show-ref", "fetch", "branch", "config", "worktree", "merge-base", "symbolic-ref"].includes(args[0]) || (args[1] === "--show-toplevel" && cwd !== app.folder) || (args[0] === "rev-parse" && args[1]?.startsWith("refs/heads/"));
    if (cmd === "git" && app.realGit && (guard || checkout)) return app.realGit(args, cwd);
    // `ls-tree -l` adds each blob's size: that of `app.blobs[oid]`, else 4.
    if (args[0] === "ls-tree") return { code: 0, stdout: (app.trees[args.at(-1)] ?? "").split("\0").filter(Boolean).map(e => {
      const [head, path] = e.split("\t"), [mode, type, oid] = head.split(" ");
      return `${mode} ${type} ${oid} ${type === "commit" ? "-" : new TextEncoder().encode(app.blobs[oid] ?? "1234").length}\t${path}\0`;
    }).join(""), stderr: "" };
    if (args[0] === "show") return { code: 0, stdout: args.slice(2).map(oid => app.blobs[oid] ?? "").join(""), stderr: "" };
    if (args[0] === "rev-parse" && args[1] === "--verify") {
      const ref = args[3].replace(/\^\{commit\}$/, ""), oid = app.commitsOf[ref] ?? (ref.startsWith("refs/heads/") ? `oid-${ref.slice(11)}` : null);
      return oid ? { code: 0, stdout: `${oid}\n`, stderr: "" } : { code: 1, stdout: "", stderr: "" };
    }
    // Every path git lists (`-z`, no pathspec): `app.configDiff["<a> <b>"]` between two commits, of which the
    // branch at b changed itself (`a...b`) `app.ownChanges["<a> <b>"]`, all of them unless it says otherwise.
    if (args[0] === "diff" && args.includes("--name-only")) {
      const revs = args.slice(5), z = list => ({ code: 0, stdout: list.map(p => `${p}\0`).join(""), stderr: "" });
      if (revs.length === 1 && !revs[0].includes("...")) return z(app.ownEdits);
      if (revs.length === 1) { const pair = revs[0].replace("...", " "); return z(app.ownChanges[pair] ?? app.configDiff[pair] ?? []); }
      const pair = revs.join(" ");
      app.diffs.push(pair);
      return z(app.configDiff[pair] ?? []);
    }
    // What a local branch tracks, from its configuration: `app.upstreams[<branch>]`, as `<remote>/<branch>`.
    if (args[0] === "config" && args[1] === "--get") {
      const [, name, key] = /^branch\.(.+)\.(remote|merge)$/.exec(args[2]), up = app.upstreams[name];
      return up ? { code: 0, stdout: `${key === "remote" ? up.split("/")[0] : `refs/heads/${up.split("/").slice(1).join("/")}`}\n`, stderr: "" } : { code: 1, stdout: "", stderr: "" };
    }
    // `app.worktrees`: what `git worktree list --porcelain` says. `app.ancestors`: the "<a> <b>" pairs where a is b's ancestor.
    if (args[0] === "worktree") return { code: 0, stdout: app.worktrees, stderr: "" };
    // `app.heads`: the branch a folder is on, as `refs/heads/<name>`.
    if (args[0] === "symbolic-ref") return { code: app.heads[cwd] ? 0 : 1, stdout: `${app.heads[cwd] ?? ""}\n`, stderr: "" };
    if (args[0] === "merge-base") return { code: app.ancestors.includes(args.slice(2).join(" ")) ? 0 : 1, stdout: "", stderr: "" };
    if (args[0] === "rev-parse" && args[1]?.startsWith("refs/heads/")) return { code: 0, stdout: `${args.slice(1).map(ref => app.refOids[ref] ?? ref).join("\n")}\n`, stderr: "" };
    if (args[0] === "for-each-ref" && args.includes("refs/heads/")) return { code: 0, stdout: app.branches.map(b => `${b}\n`).join(""), stderr: "" };
    // A pull request's branch made ready for a worktree: `app.branches` are the local ones, and `app.gitFails`
    // names a command of git that fails.
    if (args[0] === "show-ref") return { code: app.branches.includes(args.at(-1).replace("refs/heads/", "")) ? 0 : 1, stdout: "", stderr: "" };
    if (["fetch", "branch", "config"].includes(args[0])) return app.gitFails === args[0] ? { code: 128, stdout: "", stderr: `fatal: ${args[0]} refused` } : { code: 0, stdout: "", stderr: "" };
    // The pull requests' query: `app.pulls`, read by `app.viewer`, whose review is asked for `app.reviewing` (GitHub's search).
    if (args.some(a => a.startsWith("query=") && a.includes("pullRequests("))) {
      const name = ["owner=", "name="].map(k => args.find(a => a.startsWith(k))?.slice(k.length)).join("/");
      return { code: 0, stderr: "", stdout: JSON.stringify({ data: { viewer: { login: app.viewer }, search: { nodes: app.reviewing.map(number => ({ number })) },
        repository: { nameWithOwner: name, defaultBranchRef: app.defaultBranch ? { name: app.defaultBranch } : null, pullRequests: { totalCount: app.pullsTotal ?? app.pulls.length, nodes: app.pulls } } } }) };
    }
    // The remotes: `app.remoteList`, else `origin` at the repository.
    if (args[0] === "remote") return { code: 0, stdout: app.remoteList ?? `origin\thttps://${app.host}/${app.repos[cwd] ?? `me${cwd}`}.git (fetch)\n`, stderr: "" };
    // The repository's labels, which an unfolded card reads, are one JSON object a line.
    const out = args[0] === "rev-parse" ? app.roots[cwd] ?? cwd : args[0] === "for-each-ref" ? app.refs : args[0] === "repo" ? `https://${app.host}/${app.repos[cwd] ?? `me${cwd}`}`
      : args.some(a => /^repos\/[^/]+\/[^/]+\/labels\?/.test(a)) ? app.labels.map(name => JSON.stringify({ name, color: "000000" })).join("\n")
      : JSON.stringify({ data: { repository: { nameWithOwner: ["owner=", "name="].map(k => args.find(a => a.startsWith(k))?.slice(k.length)).join("/"), labels: { nodes: app.labels.map(name => ({ name })) }, issues: { totalCount: app.total ?? app.issues.length, pageInfo: { hasNextPage: app.more, endCursor: "next" }, nodes: app.issues } } } });
    return { code: 0, stdout: out, stderr: "" };
  };
  const cx = app.cx = { notify() {}, bind_keys(list) { app.bound.push(...list); }, open_url(url) { app.urls.push(url); }, write_to_clipboard(text) { app.copied = text; }, stop_propagation() {},
    sleep: async () => { await app.sleeping?.(); }, spawn(f) { f(cx); },
    focus_handle: () => { const h = { focus() { app.focus = h; }, is_focused: () => app.focus === h }; return h; },
    timer: { every(_ms, f) { app.tick = () => f(cx); }, after(_ms, f) { app.later = () => f(cx); } } };
  const panel = new Issues();
  panel.init({}, cx);
  await settle();
  return { panel, cx, ran: () => app.programs.splice(0), draw: async () => { panel.render(cx); await settle(); }, tick: async () => { app.tick(); await settle(); } };
}
