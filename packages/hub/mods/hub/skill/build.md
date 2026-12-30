# Build a part

Work on one part at a time: the lowest-numbered part whose state is `todo` or `doing`.
Each part has its own git worktree, so the user's main checkout is never switched: you never run `git switch` or `git checkout` there.

## Start

1. Run `hub show <flow> --json`; note `dir`, the part's `n`, `title` and `branch`.
2. Read `<dir>/plan.md` (and `<dir>/spec.md` for large work); find this part's done-criteria and commands.
3. Run `hub project show --json`; note `base_branch`. `<repo>` is the main checkout (the repo you are in), `<name>` its folder name.
4. The worktree `<wt>` is `~/.herdr/worktrees/<name>/hub-<flow>-<n>` (Herdr's worktree folder).
5. State `todo`: run `hub part start <flow> <n>`, `git -C <repo> fetch origin`, then `git -C <repo> worktree add <wt> -b <branch> origin/<base_branch>` (`<base_branch>` if there is no remote).
6. State `doing`: reuse `<wt>` if it exists; else `git -C <repo> worktree add <wt> <branch>`. If `<dir>/reviews/` has a REJECTED report for this part, fix its findings first.
7. If a step needs the main checkout itself and it has uncommitted changes, never touch them: `hub wait <flow> "<what you need>"` and stop.

## Work

- Run every command for this part with `<wt>` as its folder (`cd <wt>`, or `git -C <wt>`); edit files under `<wt>`.
- Use the Superpowers skill test-driven-development: a failing test first, then the code.
- Stay inside the part's scope. Work outside the plan: stop and `hub wait <flow> "<question>"`.
- Anything irreversible (data, deletes, force-push): stop and `hub wait <flow> "<question>"`.
- Record decisions the plan did not make: `hub log <flow> "<decision>" --undo "<how>"`.
- Commit on the part branch as you go, with the repo's commit style.
- Two attempts with no progress on the same problem: stop and `hub wait <flow> "<what is stuck>"`.

## Finish

1. Use the Superpowers skill verification-before-completion: run every command the plan names for this part in `<wt>`, read the output, and fix until it passes.
2. Write the handoff `<dir>/parts/part_NN.md` (`NN` = two-digit part number), overwriting an older one:
   - what was done, and why where it differs from the plan;
   - the worktree `<wt>` and the files changed;
   - commands run and their results;
   - what is left or known to be weak.
3. Run `hub part review <flow> <n>`.
4. Read review.md.

Never review your own part in this session: review.md hands it to a fresh subagent.
