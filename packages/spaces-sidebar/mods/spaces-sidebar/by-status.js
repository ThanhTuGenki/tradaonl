// The sidebar's Agents filter (shared `spaces-sidebar.filter`, "all" or "agents"): with "agents", and
// the agents under their spaces, the sidebar lists every agent by status under ribbon headings, in
// place of the spaces. In the list mode the agents list groups them itself, so the filter is ignored.
// Pure: no import, so the tests load it as it is.

export const FILTER = "spaces-sidebar.filter";
const ORDER = ["blocked", "working", "done", "idle"];
// agent-row.js's STATUS_WORD, the words of each group's heading.
export const RIBBON = { blocked: "Needs you", working: "Working", done: "Done", idle: "Idle" };

// The filter drawn: "agents" only while the agents are under their spaces (`under`).
export const filterOf = (value, under) => (under && value === "agents" ? "agents" : "all");

// [{ key, rows }] in the order needs you, working, done, idle, each in the list's order; an empty
// group is left out, and a status the sidebar doesn't know counts as idle.
export function groups(list) {
  const by = new Map(ORDER.map((key) => [key, []]));
  for (const a of list) by.get(ORDER.includes(a.status) ? a.status : "idle").push(a);
  return ORDER.filter((key) => by.get(key).length).map((key) => ({ key, rows: by.get(key) }));
}
