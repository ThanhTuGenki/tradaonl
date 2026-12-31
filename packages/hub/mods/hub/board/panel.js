// The board panel's pure helpers: what a button runs, how a CLI answer is read, where an agent
// starts. No imports, so both Herdr and `node --test` can load it (test/board-panel.test.mjs).

// The words on each button. "…" where a dialog asks first (docs/agents/design.md, "Wording"). The
// flow agent's button says what it does as its tab is (agentLabel()), a PR's its number (prLabel()).
// Mark answered is `hub resume`: the flow goes on after a question, a hold or a block.
export const ACTION_LABELS = {
  "approve": "Approve",
  "approve-merge": "Approve & merge…",
  "agent": "Start",
  "resume": "Mark answered",
  "finish": "Finish",
  "open-pr": "Open PR",
};
export const prLabel = (action) => (action.pr ? `PR #${action.pr}` : ACTION_LABELS["open-pr"]);

// The two that act for the user on GitHub or on a gate: the primary buttons.
export const PRIMARY = new Set(["approve", "approve-merge", "finish"]);

export const shortHead = (head) => String(head ?? "").slice(0, 7);

// The merge confirmation's words: the PR's number, its real title, head and base branches (from
// pr-check's facts), the commit the board saw, and the flow. Long text is cut short; the CLI checks the rest.
export function mergeDialog(row, action) {
  const cut = (s, n) => {
    const t = String(s ?? "").replace(/\s+/g, " ").trim();
    return t.length > n ? `${t.slice(0, n - 1)}…` : t;
  };
  const title = cut(action.title, 120);
  return {
    title: `Merge PR #${action.pr}?`,
    detail: `${title ? `“${title}”` : "(unknown title)"} from ${cut(action.branch, 80) || "(unknown branch)"} into ${cut(action.base, 80) || "(unknown base)"} at commit ${shortHead(action.head)}, for “${cut(row.title, 80)}” in ${row.project}. Hub merges it only if GitHub still has this commit on the part's branch, every check passed and the PR can merge.`,
  };
}

// What a button does, as data: `hub` (CLI arguments, the first word the command, so the deny rules
// `Bash(*hub approve*)` keep matching), `launch` (the flow's agent: Start, Go to agent or Resume) or
// `pr` (the PR in the GitHub panel, else its `url`).
// Every hub call names its project, since the board runs outside any checkout.
export function commandFor(action, row) {
  const project = ["--project", row.project];
  switch (action.type) {
    case "approve":
      return { kind: "hub", args: ["approve", row.flow, "--gate", action.gate, ...project, "--from-board", "--json"] };
    case "approve-merge":
      return { kind: "hub", args: ["merge", row.flow, String(action.part), "--head", action.head, ...project, "--from-board", "--json"] };
    case "resume":
      return { kind: "hub", args: ["resume", row.flow, ...project, "--json"] };
    case "finish":
      return { kind: "hub", args: ["finish", row.flow, ...project, "--from-board", "--json"] };
    case "agent":
      return { kind: "launch", task: `/hub continue ${row.flow}` };
    case "open-pr":
      return action.url ? { kind: "pr", repo: action.repo, pr: action.pr, url: action.url } : { kind: "error", error: "This project has no GitHub repository" };
    default:
      return { kind: "error", error: `Unknown action ${action.type}` };
  }
}

const lastLine = (s) => String(s ?? "").trim().split("\n").filter((l) => l.trim()).pop() ?? "";

// An exec result of `hub … --json` as `{ json }` or `{ error }`, never a throw. A non-zero exit
// gives the CLI's `error` text, else the last line of stderr, else the exit code.
export function readAnswer(r) {
  if (!r || r.failed) return { error: r?.failed ? `Couldn't run hub: ${r.failed}` : "Couldn't run hub" };
  let json = null;
  try {
    json = JSON.parse(lastLine(r.stdout));
  } catch {}
  if (r.code !== 0) return { error: (json && typeof json.error === "string" && json.error) || lastLine(r.stderr) || `hub exited with code ${r.code}` };
  if (!json || typeof json !== "object") return { error: "hub gave no answer" };
  if (typeof json.error === "string") return { error: json.error };
  return { json };
}

const trim = (p) => String(p ?? "").replace(/[\\/]+$/, "");
// The repository of `repos` that `cwd` is in (the deepest, when one holds another), or null.
export function repoOf(cwd, repos) {
  const c = trim(cwd);
  if (!c) return null;
  let best = null;
  for (const r of repos ?? []) {
    const root = trim(r);
    if (root && (c === root || c.startsWith(root + "/")) && (!best || root.length > best.length)) best = root;
  }
  return best;
}

// Where an agent for this project starts: a space on this computer with a terminal in one of the
// project's repositories (the shown space first), as `{ space, folder }`, else `{ space: null,
// folder }` with the first repository, for a new space.
export function placeFor(repos, spaceList, paneList) {
  const tabsOf = new Map();
  for (const s of spaceList ?? []) {
    if (s.machine) continue;
    for (const t of s.tabs ?? []) tabsOf.set(t.id, s);
  }
  const hits = [];
  for (const p of paneList ?? []) {
    if (!p.terminal) continue;
    const s = tabsOf.get(p.tab), folder = s && repoOf(p.cwd, repos);
    if (folder) hits.push({ space: s.id, folder, active: Boolean(s.active) });
  }
  const hit = hits.find((h) => h.active) ?? hits[0];
  if (hit) return { space: hit.space, folder: hit.folder };
  return { space: null, folder: repos?.[0] ?? null };
}

// The `tab.new` or `space.new` command that starts `argv` with `task` there.
export function launchCommand(place, argv, task, title, focus = true) {
  const name = String(title ?? "").slice(0, 40);
  if (place.space) return ["tab.new", { space: place.space, folder: place.folder, argv, task, name, focus }];
  return ["space.new", { ...(place.folder ? { folder: place.folder } : {}), machine: "", argv, task, tab: name, focus }];
}

// The flow agent's button: Go to agent while the tab the board opened for it has its agent (Starting…,
// off, while that tab opens); else Start before the plan is approved, a new agent; else Resume: the
// session that last worked on the flow again (`hub session`), with what it has to do now.
export const GO_LABEL = "Go to agent";
export function agentLabel(live, phase) {
  if (live) return live.tab ? GO_LABEL : "Starting…";
  return phase === "spec" || phase === "plan" ? "Start" : "Resume";
}

// A word for a POSIX shell, quoted.
const q = (s) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${String(s).replace(/'/g, "'\\''")}'`);
// The agent's command to open a session again: `run` (the agent's argv from programs.json) with
// `--resume <session>`; as one shell line, going to `cwd` first, for the shell left in its old tab.
export const resumeArgv = (run, session) => [...run, "--resume", session];
export const resumeLine = (run, session, cwd) => `${cwd ? `cd ${q(cwd)} && ` : ""}${resumeArgv(run, session).map(q).join(" ")}`;

// The agent of a flow, from its record in shared `hub.agents` (`{ tab, terminal, at, queue }`, the tab
// the board opened for it): `{ tab, agent }`, or null when there is none: the tab was closed, or its
// agent exited and left a shell. An agent reports its status some seconds after its tab opens, and
// again after Herdr starts (`born`, when this module loaded), so for START_MS after either a tab
// without one still counts, with `agent` null. `tab` is null while the tab is being opened.
export const START_MS = 60000;
export function agentOf(rec, spaceList, agentList, now = Date.now(), born = 0) {
  if (!rec || typeof rec !== "object" || !Number.isFinite(rec.at)) return null;
  const opening = now - rec.at < START_MS;
  if (!rec.tab) return opening ? { tab: null, agent: null } : null;
  if (!(spaceList ?? []).some((s) => !s.machine && (s.tabs ?? []).some((t) => t.id === rec.tab))) return null;
  const agent = (agentList ?? []).find((a) => a.address === rec.terminal && a.tab === rec.tab);
  if (agent) return { tab: rec.tab, agent };
  return opening || now - born < START_MS ? { tab: rec.tab, agent: null } : null;
}

// The id of the layout block that shows `mod` (the GitHub panel's, for PR #n), or null.
export function blockOf(node, mod) {
  if (!node || typeof node !== "object") return null;
  if (node.content?.mod === mod) return node.id ?? null;
  for (const c of node.children ?? []) {
    const id = blockOf(c, mod);
    if (id) return id;
  }
  return null;
}

// The project names of a status answer, in order.
export const projectNames = (status) => (status?.projects ?? []).map((p) => p.name);

// The sections with only one project's rows ("" or a gone name: all of them).
export function filterSections(sections, project, names = []) {
  if (!project || !names.includes(project)) return sections;
  return sections.map((s) => ({ ...s, rows: s.rows.filter((r) => r.project === project) }));
}

// Continue on a flow whose current part waits on its PR passes the events handed out for it that no
// agent has handled yet (`hub show --json`'s `unhandled`), so a claimed event is never lost.
export function needsEvents(flow) {
  const p = (flow?.parts ?? []).find((x) => x.n === flow.current_part);
  return p?.state === "pr";
}
export const continueTask = (flow, keys) => (keys?.length ? `/hub continue ${flow} --events ${keys.join(",")}` : `/hub continue ${flow}`);

// After Approve & merge: the next part's agent, when the flow (as `hub merge` answered it) is still
// active and a part is still to do (spec §4), or the clean-up after the last part (clean.md).
export function afterMerge(flow, pr) {
  if (!flow || flow.status !== "active") return null;
  if (flow.phase !== "clean" && !(flow.parts ?? []).some((p) => p.state === "todo")) return null;
  return `/hub continue ${flow.id} --events merged:${pr}`;
}

// A merge waiting for its confirmation: one at a time, under an unguessable token, for 2 minutes.
export const MERGE_TTL_MS = 120000;
const hex4 = (n) => n.toString(16).padStart(4, "0");
export function newToken(rand) {
  const c = globalThis.crypto;
  if (!rand && typeof c?.getRandomValues === "function") return Array.from(c.getRandomValues(new Uint16Array(6)), hex4).join("");
  const r = rand ?? Math.random;
  return Array.from({ length: 6 }, () => hex4(Math.floor(r() * 0x10000))).join("");
}
// The dialog's Merge comes back in shared state as `{ id, token, at }`. The pending merge if that
// answer is for it (id and token) and it has not expired, else null.
export function confirmedMerge(pending, answer, now = Date.now()) {
  if (!pending || !answer || typeof answer !== "object") return null;
  if (answer.id !== pending.id || typeof answer.token !== "string" || answer.token !== pending.token) return null;
  return now - pending.at < MERGE_TTL_MS ? pending : null;
}

// Shared `hub.request` (`{ id, action, at, since, gate? }`, written by the Commissions panel): the
// request to act on, as `{ id, action, gate }`, only when `id` is one of the current `hub.cards`,
// `action` one of REQUESTS, `at` no older than MERGE_TTL_MS (and at most 5 s ahead of now: clocks of
// one machine), `since` the card's `since` (the flow has not changed since the card was drawn; not
// asked of "open", which changes nothing), and for "approve" `gate` the card's gate ("spec" or
// "plan": spec and plan approvals share a row key). Else null. Anything else it carries (a token) is
// not read: "approve-merge" only opens the merge dialog, whose own Merge answers it.
export const REQUESTS = new Set(["approve", "approve-merge", "open"]);
export function requestFor(req, cards, now = Date.now()) {
  if (!req || typeof req !== "object" || typeof req.id !== "string" || !REQUESTS.has(req.action)) return null;
  const at = Number(req.at);
  if (!Number.isFinite(at) || at > now + 5000 || now - at > MERGE_TTL_MS) return null;
  const card = (cards ?? []).find((c) => c.id === req.id);
  if (!card) return null;
  if (req.action !== "open" && req.since !== card.since) return null;
  if (req.action === "approve" && (!card.gate || req.gate !== card.gate)) return null;
  return { id: req.id, action: req.action, gate: req.action === "approve" ? card.gate : null };
}

// Shared `hub.cards` as `{ at, cards }`: the value to write, or null when there is no need. The cards
// go when they changed, and every HEARTBEAT_MS anyway with a new stamp: Commissions shows them only
// while the stamp is younger than three heartbeats, so cards a restart left in shared.json, with no
// Hub running, do not show.
export const HEARTBEAT_MS = 60000;
export function cardsValue(cards, current, now = Date.now()) {
  const same = current && typeof current === "object" && JSON.stringify(current.cards) === JSON.stringify(cards);
  if (same && now - Number(current.at) < HEARTBEAT_MS) return null;
  return { at: now, cards };
}

// The merge dialog's Enter merges only on purpose: not a held key's repeat (an Enter held down on a
// Commissions card would else reach the dialog it opened), and only after a key-up of Enter in the
// dialog or ENTER_QUIET_MS after it opened. A click on Merge needs neither.
export const ENTER_QUIET_MS = 300;
export function enterMerges(e, keyUpSeen, openedAt, now = Date.now()) {
  if (!e || e.key !== "enter" || e.is_held) return false;
  return Boolean(keyUpSeen) || now - Number(openedAt) >= ENTER_QUIET_MS;
}

// The watch of ~/hub failed (no folder yet, or Herdr refused the watch). Every NO_FOLDER_MS the runner
// looks whether the folder is there; it reads status only when the folder has just appeared, or at
// most every NO_WATCH_MS while it is there and cannot be watched. Never while it is missing.
export const NO_FOLDER_MS = 30000;
export const NO_WATCH_MS = 300000;
export function fallbackRead(there, wasThere, lastRead, now = Date.now()) {
  if (!there) return false;
  if (wasThere === false) return true;
  return now - lastRead >= NO_WATCH_MS;
}

// A manual launch of the same flow and task within this long is a second press: ignored.
export const RELAUNCH_MS = 10000;
export function pressedAgain(recent, once, now = Date.now()) {
  const at = recent.get(once);
  if (at != null && now - at < RELAUNCH_MS) return true;
  recent.set(once, now);
  return false;
}

// The key of a row, for its error line and its busy button.
export const rowKey = (row) => `${row.project}/${row.flow}`;

// The line under the board's title, from the shown sections: "2 need you · 1 running".
export function summaryLine(sections) {
  const count = (key) => (sections ?? []).find((s) => s.key === key)?.rows.length ?? 0;
  const needs = count("needs");
  return `${needs} ${needs === 1 ? "needs" : "need"} you · ${count("running")} running`;
}

// How long ago, short: "now", "5m", "3h", "2d" (as age() in commissions/cards.js).
export function age(ms) {
  if (!Number.isFinite(ms) || ms < 60000) return "now";
  const m = Math.floor(ms / 60000);
  return m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`;
}
