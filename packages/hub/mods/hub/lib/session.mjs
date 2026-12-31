// What the board's Resume and Files need from disk: the documents of a flow for its reader, and the
// Claude Code session that last worked on a flow, to open again as `claude --resume <id>`.
import fs from "node:fs";
import path from "node:path";

// The flow folder's own documents, for the user: the `.md` files at its top (spec.md, plan.md, a PRD,
// a design or a flow document), never log.md, the parts' handoffs or the reviews (in folders of their
// own). The PRD, the spec and the plan first, as the work reads them, then the rest by name.
const FIRST = ["prd.md", "spec.md", "plan.md"];
export function flowDocs(dir) {
  let names;
  try {
    names = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile() && /\.md$/i.test(e.name) && e.name.toLowerCase() !== "log.md").map((e) => e.name);
  } catch {
    return [];
  }
  const rank = (n) => { const i = FIRST.indexOf(n.toLowerCase()); return i < 0 ? FIRST.length : i; };
  return names.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

// Claude Code keeps each session as `<claude home>/projects/<folder>/<session id>.jsonl`, the folder
// being the path it ran in with every character but a letter or a digit made `-`.
export const projectFolder = (p) => String(p).replace(/[^A-Za-z0-9]/g, "-");

// How far back, and how many transcripts at most, a lookup reads: the newest first.
export const SESSION_DAYS = 30, SESSION_FILES = 80;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Where a session may have worked on the flow: inside one of the project's repositories, or in one of
// the flow's own worktrees, `<home>/.herdr/worktrees/<repo folder name>/hub-<flow>-<n>` (build.md).
// Whole path parts only: /w/app2 is not inside /w/app, and hub-01-x-two-1 is not 01-x's.
export function inFlowPlace(cwd, flowId, repos, home) {
  if (typeof cwd !== "string" || !path.isAbsolute(cwd)) return false;
  const c = path.resolve(cwd);
  const inside = (dir) => c === dir || c.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);
  for (const r of repos ?? []) {
    const repo = path.resolve(String(r));
    if (inside(repo)) return true;
    const wts = path.join(home, ".herdr", "worktrees", path.basename(repo));
    if (!inside(wts) || c === wts) continue;
    const top = path.relative(wts, c).split(path.sep)[0];
    if (top.startsWith(`hub-${flowId}-`) && /^\d+$/.test(top.slice(`hub-${flowId}-`.length))) return true;
  }
  return false;
}

// What a transcript line says the session did with a flow: only what the person typed (a prompt) or a
// shell command the agent ran counts, never a tool's output or text the agent read, which could name
// any flow. Returns the line's cwd when it names the flow, else null.
function namesFlow(line, named) {
  let d;
  try { d = JSON.parse(line); } catch { return null; }
  const c = d?.message?.content;
  const said = [];
  if (d?.type === "user" && typeof c === "string") said.push(c);
  if (d?.type === "user" && Array.isArray(c)) for (const x of c) if (x?.type === "text" && typeof x.text === "string") said.push(x.text);
  if (d?.type === "assistant" && Array.isArray(c)) {
    for (const x of c) if (x?.type === "tool_use" && x.name === "Bash" && typeof x.input?.command === "string") said.push(x.input.command);
  }
  return said.some((t) => named.test(t)) ? (typeof d.cwd === "string" ? d.cwd : "") : null;
}

// The newest session that ran a hub command on this flow (`hub show <flow>`, `/hub continue <flow>`
// and the like) in a folder of the project's repositories or of the flow's worktrees: `{ session,
// cwd }`, or null. `cwd` is where it ran (the transcript says), for `claude --resume` to start there;
// a session whose cwd is not one of those places is skipped (inFlowPlace()).
export function findSession(flowId, repos, { claudeHome, home, now = Date.now() } = {}) {
  const root = path.join(claudeHome, "projects");
  // A first, cheap sift by folder name; the cwd check below is the one that decides.
  const prefixes = [
    ...(repos ?? []).map((r) => projectFolder(String(r).replace(/\/+$/, ""))),
    ...(repos ?? []).map((r) => projectFolder(path.join(home, ".herdr", "worktrees", path.basename(String(r).replace(/\/+$/, "")), `hub-${flowId}-`))),
  ];
  let folders = [];
  try {
    folders = fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory() && prefixes.some((p) => e.name === p || e.name.startsWith(p))).map((e) => e.name);
  } catch {
    return null;
  }
  const since = now - SESSION_DAYS * 86400000, files = [];
  for (const folder of folders) {
    let names = [];
    try { names = fs.readdirSync(path.join(root, folder)); } catch { continue; }
    for (const name of names) {
      if (!name.endsWith(".jsonl") || !ID.test(name.slice(0, -6))) continue;
      const file = path.join(root, folder, name);
      try {
        const m = fs.statSync(file).mtimeMs;
        if (m >= since) files.push({ file, m, session: name.slice(0, -6) });
      } catch {}
    }
  }
  files.sort((a, b) => b.m - a.m);
  const esc = flowId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const named = new RegExp(`hub [a-z-]+ ${esc}(?![\\w-])`);
  for (const { file, session } of files.slice(0, SESSION_FILES)) {
    let text;
    try { text = fs.readFileSync(file, "utf8"); } catch { continue; }
    if (!text.includes(flowId)) continue;
    for (const line of text.split("\n")) {
      if (!line.includes(flowId)) continue;
      const cwd = namesFlow(line, named);
      if (cwd !== null && inFlowPlace(cwd, flowId, repos, home)) return { session, cwd: path.resolve(cwd) };
    }
  }
  return null;
}
