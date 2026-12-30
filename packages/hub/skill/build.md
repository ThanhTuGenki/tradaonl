# Build a part

Work on one part at a time: the lowest-numbered part whose state is `todo` or `doing`.

## Start

1. Run `hub show <flow> --json`; note `dir`, the part's `n`, `title` and `branch`.
2. Read `<dir>/plan.md` (and `<dir>/spec.md` for large work); find this part's done-criteria and commands.
3. Run `hub project show --json`; note `base_branch`.
4. State `todo`: run `hub part start <flow> <n>`, then `git switch -c <branch> origin/<base_branch>` (fetch first; use `<base_branch>` if there is no remote).
5. State `doing`: `git switch <branch>`. If `<dir>/reviews/` has a REJECTED report for this part, fix its findings first.

## Work

- Use the Superpowers skill test-driven-development: a failing test first, then the code.
- Stay inside the part's scope. Work outside the plan: stop and `hub wait <flow> "<question>"`.
- Anything irreversible (data, deletes, force-push): stop and `hub wait <flow> "<question>"`.
- Record decisions the plan did not make: `hub log <flow> "<decision>" --undo "<how>"`.
- Commit on the part branch as you go, with the repo's commit style.
- Two attempts with no progress on the same problem: stop and `hub wait <flow> "<what is stuck>"`.

## Finish

1. Use the Superpowers skill verification-before-completion: run every command the plan names for this part, read the output, and fix until it passes.
2. Write the handoff `<dir>/parts/part_NN.md` (`NN` = two-digit part number), overwriting an older one:
   - what was done, and why where it differs from the plan;
   - files changed;
   - commands run and their results;
   - what is left or known to be weak.
3. Run `hub part review <flow> <n>`.
4. Read review.md.

Never review your own part in this session: review.md hands it to a fresh subagent.
