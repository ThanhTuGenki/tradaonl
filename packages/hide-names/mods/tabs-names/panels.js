// Main buttons are pills on the tab row, in toolbar order; the rest sit in the "more" menu (tabs-more).
// Width includes the icon, padding and label at 12.5 px (a count badge is added on top, see COUNT_WIDTH).
// Files and Changes follow Herdr's preferences. Other panels opt in by layout id and mod.
// `toggle` is the command of this mod that does what the button does: its key is in the tooltip.
// `count` is read on every draw: a number shows a badge, 0 or null none.
// The Commissions panel goes first in the main group when its stack child exists: the loop skips an
// absent child. Its count is the cards waiting in every space, shared `commissions.waiting`
// (`setCount("commissions", waitingOf(shared("commissions")))` on every draw).
export const COUNT_WIDTH = 26;
// Editor pill, an icon-only button, the ⋯ button, and the gap between buttons.
export const EDITOR_WIDTH = 71;
export const TOOL_ICON_WIDTH = 28;
export const MORE_WIDTH = 28;
export const EDITOR_GAP = 4;
const counts = { changes: null, commissions: null };
export function setCount(id, value) { counts[id] = value; }
export const getCount = id => counts[id];
// The waiting count of shared `commissions` ({ waiting, doneToday }): a whole number, else null.
export const waitingOf = value => Number.isInteger(value?.waiting) && value.waiting >= 0 ? value.waiting : null;

const definitions = [
  { id: "commissions", group: "main", mod: "commissions", label: "Commissions", icon: "mods/commissions/sparkle.svg", width: 112,
    toggle: "panel-commissions", count: () => counts.commissions },
  { id: "files", group: "main", label: "Files", icon: "mods/files/file.svg", width: 64, workspace: true },
  { id: "changes", group: "main", label: "Changes", icon: "mods/changes/changes.svg", width: 86, workspace: true, count: () => counts.changes,
    // tradaonl's Git panel keeps the mockup's name, Changes, with its count; only its shortcut differs.
    variant: { mod: "git-panel", label: "Changes", width: 86, toggle: "toggle-git" } },
  { id: "search", group: "more", mod: "project-search", label: "Search", icon: "mods/workspace-chrome/search.svg", width: 78, open: "project-search.open" },
  { id: "database", group: "more", mod: "database-explorer", label: "Databases", icon: "mods/database-explorer/database.svg", width: 102, toggle: "toggle-database" },
  { id: "issues", group: "more", mod: "issues", label: "GitHub", icon: "mods/issues/issues.svg", width: 78 },
  { id: "ci", group: "more", mod: "ci-dash", label: "CI", icon: "mods/ci-dash/ci.svg", width: 52, toggle: "toggle-ci" },
  { id: "extensions", group: "more", mod: "extensions", label: "Extensions", icon: "mods/extensions/extensions.svg", width: 102 },
  { id: "hub", group: "more", mod: "hub", label: "Hub", icon: "mods/hub/hub.svg", width: 60 },
];

// Labels are on unless the shared key says false.
export const toolbarLabels = value => value !== false;

// Read flags copied from git-panel's git.js (a mod imports only from its own folder): a repository's own
// config (core.fsmonitor) must not run a program when we only count its changes.
const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false", "-c", "safe.bareRepository=explicit"];
export const statusArgs = () => [...READ, "status", "--porcelain", "--ignore-submodules=all"];

// A repository's own config can name a filter program (`filter.<x>.clean` / `.process`) that status would
// run. In this background read, ask first and count nothing when the local or worktree config has one
// (global and system filters, such as git-lfs, are the person's own and fine). `--list`, not
// `--get-regexp`: git's regex dot does not match an invalid UTF-8 byte, so a filter named with one would
// slip past a regex yet still run.
export const filterArgs = () => [...READ, "config", "--list", "--show-scope", "--name-only", "-z"];

// `git config --list --show-scope --name-only -z`: NUL-separated `scope`, `name`, `scope`, `name`, ... Only
// exit 0 is an answer. An unsafe filter is a `local` or `worktree` name that starts with `filter.` and ends
// with `.clean` or `.process`; the subsection between is not matched. A half record is no answer.
export function filtersOk(r) {
  if (!r || r.code !== 0) return false;
  const parts = String(r.stdout ?? "").split("\0");
  if (parts.pop() !== "" || parts.length % 2) return false;
  for (let i = 0; i < parts.length; i += 2) {
    const name = parts[i + 1];
    if ((parts[i] === "local" || parts[i] === "worktree") && name.startsWith("filter.") && (name.endsWith(".clean") || name.endsWith(".process"))) return false;
  }
  return true;
}

// Lines of `git status --porcelain`; null when git failed.
export function countPorcelain(stdout) {
  if (typeof stdout !== "string") return null;
  return stdout.split("\n").filter(line => line.trim()).length;
}

// Pins: panels of the more group, and Editor, that a pick in the ⋯ popup put on the bar (Pin, below).
// Kept in this mod's localStorage `pinned`, in the order picked; right-click a pinned pill to unpin it.
export const PINNABLE = new Set(["editor", ...definitions.filter(d => d.group === "more").map(d => d.id)]);
// The stored pins, read safely: a list of pinnable ids, each once. Anything else is no pins.
export function pinnedList(text) {
  try {
    const value = JSON.parse(text ?? "[]");
    return Array.isArray(value) ? [...new Set(value.filter(id => PINNABLE.has(id)))] : [];
  } catch { return []; }
}
export const withPin = (list, id) => PINNABLE.has(id) && !list.includes(id) ? [...list, id] : list;
export const withoutPin = (list, id) => list.filter(x => x !== id);

// `pinned`: the pinned ids. A pinned panel of the more group goes to the end of main, in pin order,
// marked `pinned`; a pin whose panel is not there shows nothing (and stays stored).
export function panelTools(body, workspace, pinned = []) {
  // Keep other panels a personal layout lists for restoration, without inventing buttons for them.
  const enabled = new Set(workspace ?? ["files", "changes"]);
  const main = [], more = [];
  for (const button of definitions) {
    const child = body?.children?.find(node => node.id === button.id);
    const mod = child?.content?.mod;
    const available = button.workspace ? enabled.has(button.id) : mod === button.mod;
    if (!child || child.hidden || !available) {
      enabled.delete(button.id);
      continue;
    }
    enabled.add(button.id);
    (button.group === "main" ? main : more).push(button.variant && button.variant.mod === mod ? { ...button, ...button.variant } : button);
  }
  const pins = (pinned ?? []).map(id => more.find(b => b.id === id)).filter(Boolean);
  return { main: [...main, ...pins.map(b => ({ ...b, pinned: true }))], more: more.filter(b => !pins.includes(b)), enabled };
}

// How the panel buttons share `room` px (what the tab strip leaves once the active tab has its minimum).
// The ⋯ button is always drawn. Main panels are pills with labels when they fit, else icons; when even
// icons do not fit they leave the bar and head the popup of ⋯, above the more group. Editor is never on
// the bar (the Fantasy Glass mockup has Commissions, Files and Changes): it heads the more group of the
// popup (`tail`), or the main group when the main panels are in the popup too.
// `count(button)` is the badge number of a button (0: none). `need` says how much room each mode takes.
export const EDITOR_ITEM = { id: "editor", label: "Editor", icon: "mods/workspace-chrome/square-pen.svg", command: "toggle-editor", group: "main" };
// A pinned Editor (`pinned` holds "editor") is a pill of the bar like a pinned panel, at its place
// among the pins, and is no longer in the popup's more group.
export function fitPanels({ room, main: panels, more, editor, labels, count = () => 0, pinned = [] }) {
  const moreWidth = MORE_WIDTH + EDITOR_GAP;
  const editorPinned = Boolean(editor) && (pinned ?? []).includes("editor");
  let main = panels;
  if (editorPinned) {
    const at = pinned.indexOf("editor");
    const after = panels.findIndex(b => b.pinned && pinned.indexOf(b.id) > at);
    const pill = { ...EDITOR_ITEM, width: EDITOR_WIDTH, pinned: true };
    main = after < 0 ? [...panels, pill] : [...panels.slice(0, after), pill, ...panels.slice(after)];
  }
  editor = editor && !editorPinned;
  const need = {
    labels: main.reduce((sum, b) => sum + b.width + (count(b) > 0 ? COUNT_WIDTH : 0) + EDITOR_GAP, moreWidth),
    popup: moreWidth,
    icons: main.length * (TOOL_ICON_WIDTH + EDITOR_GAP) + moreWidth,
  };
  const mode = labels && room >= need.labels ? "labels" : room >= need.icons ? "icons" : "popup";
  const inBar = mode !== "popup";
  return {
    mode, need, more: true,
    pills: inBar ? main : [],
    editor: false,
    popup: inBar ? [] : [...(editor ? [EDITOR_ITEM] : []), ...main],
    tail: inBar && editor ? [{ ...EDITOR_ITEM, group: "more" }] : [],
  };
}

// A count in words, for the tooltip and accessibility label of its badge: the badge itself is a bare
// number in a color, and nothing is said by color alone.
export function countWords(id, n) {
  if (!(n > 0)) return "";
  if (id === "commissions") return n === 1 ? "1 card waiting" : `${n} cards waiting`;
  if (id === "changes") return n === 1 ? "1 changed file" : `${n} changed files`;
  return String(n);
}
// A badge's text; past 99 it stays short.
export const badgeText = n => n > 99 ? "99+" : String(n);
// What the ⋯ button carries for counted panels folded into its popup, so a narrow row never loses the
// waiting count: the Commissions count (tone `blocked`, as its own badge) when above 0, else a dot
// (tone `accent`) for another count; `words` lists every folded count. null when none is above 0.
// `items`: the popup's items; `count(item)`: its badge number (0: none).
export function moreBadge(items, count) {
  const counted = (items ?? []).map(item => ({ item, n: count(item) })).filter(({ n }) => n > 0);
  if (!counted.length) return null;
  const waiting = counted.find(({ item }) => item.id === "commissions");
  return {
    tone: waiting ? "blocked" : "accent",
    n: waiting ? waiting.n : null,
    words: counted.map(({ item, n }) => countWords(item.id, n)).join(", "),
  };
}
