// Main buttons are pills on the tab row, in toolbar order; the rest sit in the "more" menu (tabs-more).
// Width includes the icon, padding and label at 12.5 px (a count badge is added on top, see COUNT_WIDTH).
// Files and Changes follow Herdr's preferences. Other panels opt in by layout id and mod.
// `toggle` is the command of this mod that does what the button does: its key is in the tooltip.
// `count` is read on every draw: a number shows a badge, 0 or null none.
// The Commissions panel goes first in the main group when its stack child exists (a later task adds
// `{ id: "commissions", mod: "commissions", group: "main", count }` here): the loop skips an absent child.
export const COUNT_WIDTH = 26;
const counts = { changes: null };
export function setCount(id, value) { counts[id] = value; }
export const getCount = id => counts[id];

const definitions = [
  { id: "files", group: "main", label: "Files", icon: "mods/files/file.svg", width: 64, workspace: true },
  { id: "changes", group: "main", label: "Changes", icon: "mods/changes/changes.svg", width: 86, workspace: true, count: () => counts.changes,
    variant: { mod: "git-panel", label: "Git", width: 54, toggle: "toggle-git" } },
  { id: "search", group: "more", mod: "project-search", label: "Search", icon: "mods/workspace-chrome/search.svg", width: 78, open: "project-search.open" },
  { id: "database", group: "more", mod: "database-explorer", label: "Databases", icon: "mods/database-explorer/database.svg", width: 102, toggle: "toggle-database" },
  { id: "issues", group: "more", mod: "issues", label: "Issues", icon: "mods/issues/issues.svg", width: 74 },
  { id: "extensions", group: "more", mod: "extensions", label: "Extensions", icon: "mods/extensions/extensions.svg", width: 102 },
  { id: "hub", group: "more", mod: "hub", label: "Hub", icon: "mods/hub/hub.svg", width: 60 },
];

// Labels are on unless the shared key says false.
export const toolbarLabels = value => value !== false;

// Read flags copied from git-panel's git.js (a mod imports only from its own folder): a repository's own
// config (core.fsmonitor) must not run a program when we only count its changes.
const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false", "-c", "safe.bareRepository=explicit"];
export const statusArgs = () => [...READ, "status", "--porcelain"];

// Lines of `git status --porcelain`; null when git failed.
export function countPorcelain(stdout) {
  if (typeof stdout !== "string") return null;
  return stdout.split("\n").filter(line => line.trim()).length;
}

export function panelTools(body, workspace) {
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
  return { main, more, enabled };
}
