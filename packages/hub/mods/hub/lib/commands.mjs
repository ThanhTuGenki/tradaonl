// The CLI surface: first words and subcommands. Kept apart from bin/hub.mjs so
// tests and the skill can import it without running the CLI.
export const COMMANDS = [
  "project", "new", "status", "show", "advance", "approve", "part", "review", "pr", "merged",
  "wait", "block", "resume", "cleaned", "finish", "rename", "session", "log", "item", "pr-check", "merge", "setup",
];

export const SUBCOMMANDS = {
  project: ["init", "show", "set"],
  part: ["add", "start", "review"],
  item: ["add", "done", "rm", "list"],
};
