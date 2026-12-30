// Ported from Agent Ask (sachin-philip/herdr-agent-ask@ec8fe1a9ab16, mods/tabs-asks/state.js, MIT).
// Changes in tradaonl: no `herdr` import. The asks live in memory (one store per loaded module),
// not in shared state; nothing writes files (the decisions log and asks.json are gone); the
// helpers that looked a terminal up in terminals() moved to terminals.js and take the record.

export const MAX_ASKS = 60;
export const KEEP_MS = 24 * 3600 * 1000;
const MAX_CHECKED = 300;

// Claude Code's AskUserQuestion with several questions (a "wizard") draws a tab bar over the
// dialog: "←  ☐ Focus  ☐ Skill doctor  ✔ Submit  →". Its status report names only the first
// question and never changes from tab to tab, so a number key plus Enter would answer the next
// question with whatever is highlighted. Nothing presses keys while that bar is up.
const TABBAR = /^\s*←\s+(.*[☐☒].*?)\s+→\s*$/;
export function wizardOn(text) {
  const lines = (text ?? "").replace(/\r/g, "").split("\n").slice(-40);
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = TABBAR.exec(lines[i]);
    if (m) return m[1].split(/\s{2,}/).map((s) => s.trim().replace(/^[☐☒]\s*/, "")).filter((s) => s && !/^✔/.test(s));
  }
  return null;
}
// The person said no to the dialog in the terminal: not an answer, whatever the status says.
export function declinedOn(text) {
  const lines = (text ?? "").replace(/\r/g, "").split("\n");
  let start = Math.max(0, lines.length - 15);
  for (let i = lines.length - 1; i >= 0; i--) if (/^❯\s+\S/.test(lines[i]) && !/^❯\s*\d{1,2}\.\s/.test(lines[i])) { start = i; break; }
  return /User declined to answer|doesn't want to proceed|Request interrupted|Interrupted ·/.test(lines.slice(start).join("\n"));
}

// tradaonl: the store. `asks` are the cards in Agent Ask's shape, `checked` the finished turns
// already read (each once), `started` whether a scan has run (the first skips idle turns).
export function createStore() { return { asks: [], checked: [], started: false }; }
let store = createStore();
export function defaultStore() { return store; }
export function resetState() { store = createStore(); }
export function trim(s, now) {
  if (s.checked.length > MAX_CHECKED) s.checked = s.checked.slice(-MAX_CHECKED);
  s.asks = s.asks.filter((a) => a.state === "pending" || now - (a.ended_at ?? a.answered_at ?? a.detected_at) < KEEP_MS).slice(0, MAX_ASKS);
}

export function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}

// hc ls describes status as {app, state, kind?, msg?}; the app flattens it to a word and
// keeps the report in `report`. Accept either shape.
export function statusOf(t) {
  return typeof t?.status === "string" ? t.status : t?.status?.state ?? null;
}
export function reportOf(t) {
  if (t?.report && typeof t.report === "object") return t.report;
  return typeof t?.status === "object" && t.status ? t.status : null;
}
export function msgOf(t) { return reportOf(t)?.msg ?? ""; }

// tradaonl: an agent's terminal, never a shell or another program. An agents() entry, or a
// program the table marks as an agent.
export function isAgent(t) {
  if (!t || (t.state != null && t.state !== "live")) return false;
  if (t.program && t.program.agent === false) return false;
  return Boolean(t.agent) || t.program?.agent === true;
}

// The agent still sits at the same dialog it did when the ask was made.
export function stillAsking(ask, t) {
  return isAgent(t) && statusOf(t) === "blocked" && msgOf(t) === ask.msg;
}

// A prose question (the agent ended its turn asking) is still open while the agent sits on
// that same turn, not working and not at a dialog.
export function stillIdle(ask, t) {
  const st = statusOf(t);
  return isAgent(t) && (st === "idle" || st === "done") && (t.turn ?? 0) === (ask.turn ?? 0);
}

// The sidebar's name for an agent: a named tab, else what the terminal says, else the program.
export function agentName(a, t) {
  if (!a) return t?.name || t?.address || "agent";
  const tab = a.tab_name ?? "";
  if (tab && !/^\d+$/.test(tab)) return tab;
  const title = (a.title ?? "").replace(/^[^\p{L}\p{N}]+/u, "").trim();
  if (title && title !== a.program?.name && !/^[~/]/.test(title)) return title;
  return a.program?.name || tab || a.address;
}
