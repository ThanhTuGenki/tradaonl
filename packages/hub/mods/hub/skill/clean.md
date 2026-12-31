# Clean up

Every part is merged (or done, without GitHub): the flow is in phase `clean`. You leave the machine as it was before the flow, then the user presses Finish. You never run `hub finish`: only the user does.

## Remove what the flow left

1. Run `hub show <flow> --json` and `hub project show --json`. `<repo>` is the main checkout, `<name>` its folder name.
2. For each part `n`, its worktree `<wt>` is `~/.herdr/worktrees/<name>/hub-<flow>-<n>` (build.md):
   - gone: nothing to do;
   - `git -C <wt> status --porcelain` prints anything: keep it, and note "worktree <wt>: changes not committed";
   - else run `git -C <repo> worktree remove <wt>`. Never delete it any other way.
3. Run `git -C <repo> worktree prune`.
4. For each part's local branch `hub/<flow>-<n>` that still exists:
   - `git -C <repo> branch -d <branch>`;
   - refused (a squash or rebase merge): compare `git -C <repo> rev-parse <branch>` with the merged PR's `headRefOid` (`gh pr view <pr> --repo <github> --json headRefOid`). Equal: `git -C <repo> branch -D <branch>`. Different (commits that never reached the PR): keep it, and note why.
5. Remote branches are GitHub's: leave them.
6. Temporary files you made for this flow outside the repo (named in the part handoffs): remove those, one by one. Nothing else.
7. Run `hub cleaned <flow>`, adding `--kept "<what and why>"` when anything was kept.

## Tell the user

1. Read `<dir>/plan.md`, the `parts/` handoffs and the `reviews/`. Write a short summary:
   - what was built, part by part, with PR links;
   - what was left out, open notes from reviews or handoffs, and what was kept on the machine.
2. Lessons: if something here would save time next time, propose one or two. For each, propose where it goes and let the user pick:
   - the project notes (`hub project show` to see them; the user edits the body of its file);
   - the repo's `AGENTS.md` (as a normal change, through a PR if the repo needs one);
   - Claude memory, for the user's own habits.
   Write nothing until the user chooses. No lesson is fine.
3. If `flow.notion` is set, remind the user to update the linked Notion task, following their team rules.
4. Unfinished side work: `hub item add "<text>" --from agent` for each.
5. Say the flow is ready: the user presses Finish on the board, which closes this tab. Then stop.

Do not start new work in this flow. New work starts with `/hub new`.
