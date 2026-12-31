// The ribbon of a flow's card on the board: its word and the name of its theme color
// (docs/agents/design.md, "Colors"). No imports, so both Herdr and `node --test` can load it.
//
// The kinds Commissions draws for Hub cards (RIBBONS in commissions/cards.js) are copied here word
// for word: each mod ships its own code. test/board-model.test.mjs checks that the two stay equal.
// Running, Paused, Can't read, Ready to finish and Cleaning up are the board's own.
export const RIBBONS = {
  "approve-plan": ["Approve plan", "ansi5"],
  "approve-spec": ["Approve spec", "ansi5"],
  "approve-merge": ["Ready to merge", "ansi2"],
  needs: ["Needs you", "muted"],
  running: ["Running", "working"],
  paused: ["Paused", "muted"],
  unreadable: ["Can't read", "ansi1"],
  finish: ["Ready to finish", "ansi2"],
  clean: ["Cleaning up", "working"],
};

// The kind of a flow row (board/model.js sections()) in its section ("needs" or "running"). The
// kinds of NEEDS YOU are those of `hub.cards` (hubCards()), with the spec gate's own word. A row
// with no status is a file Hub couldn't read.
export function ribbonKind(row, section) {
  if (row.status == null) return "unreadable";
  const merge = row.actions?.some((a) => a.type === "approve-merge");
  const approve = row.actions?.find((a) => a.type === "approve");
  if (merge) return "approve-merge";
  if (row.actions?.some((a) => a.type === "finish")) return "finish";
  if (approve) return approve.gate === "spec" ? "approve-spec" : "approve-plan";
  if (section === "needs" || row.status === "needs-you" || row.status === "blocked") return "needs";
  if (row.status === "paused") return "paused";
  return row.phase === "clean" ? "clean" : "running";
}

// [word, color name] for the row's ribbon.
export const ribbonFor = (row, section) => RIBBONS[ribbonKind(row, section)];
