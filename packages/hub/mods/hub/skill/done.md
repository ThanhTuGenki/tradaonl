# Done

The flow is done when every part is merged (or done, without GitHub). The CLI sets this itself.

1. Run `hub show <flow> --json`; read `<dir>/plan.md`, the `parts/` handoffs and the `reviews/`.
2. Write the user a short summary:
   - what was built, part by part, with PR links;
   - what was left out, and open notes from reviews or handoffs.
3. Lessons: if something here would save time next time, propose one or two lessons. For each, propose where it goes and let the user pick:
   - the project notes (`hub project show` to see them; the user edits the body of its file);
   - the repo's `AGENTS.md` (as a normal change, through a PR if the repo needs one);
   - Claude memory, for the user's own habits.
   Write nothing until the user chooses. No lesson is fine.
4. If `flow.notion` is set, remind the user to update the linked Notion task, following their team rules.
5. Unfinished side work: `hub item add "<text>" --from agent` for each.
6. Each merged part's worktree (`~/.herdr/worktrees/<name>/hub-<flow>-<n>`, build.md): offer `git worktree remove <wt>` and run it when the user agrees. Never delete it any other way.

Do not start new work in this flow. New work starts with `/hub new`.
