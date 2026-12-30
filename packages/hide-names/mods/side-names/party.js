// names: the Fantasy Glass header and footer of the sidebar (main.js `top()` and `footer()`). Pure: no
// import, so the tests load it as it is.

// The sidebar's title, the layout's own: no name of a project, so hide names leaves it.
export const TITLE = "Herdr · Party";

// The footer's count, as the status row (hide-names) counts: every agent, and those that need you
// (blocked). `need` is null when none waits.
export function partyCount(list) {
  const n = list.length;
  const k = list.filter((a) => a.status === "blocked").length;
  return { agents: `${n} ${n === 1 ? "agent" : "agents"}`, need: k ? `${k} ${k === 1 ? "needs" : "need"} you` : null };
}
