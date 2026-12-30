# Review a part

The session that wrote the code does not judge it. A fresh-context subagent reviews.

## Prepare

1. Run `hub show <flow> --json`; note `dir` and the part `n` in state `review`.
2. Run `hub project show --json`; note `base_branch` (`<base>` below).
3. Collect for the reviewer, as paths or text:
   - `<dir>/spec.md` (large work) and `<dir>/plan.md`;
   - this part's section of the plan and `<dir>/parts/part_NN.md`;
   - the diff: `git -C <wt> diff <base>...HEAD`, in the part's worktree `<wt>` (build.md), and that folder for the checks;
   - the part's check commands from the plan.

## Dispatch

Start one subagent with fresh context. Tell it to:

- check the diff against the spec, plan and the part's done-criteria;
- run the check commands and report their results;
- report each finding with `file:line`, what is wrong, and why it matters;
- report only problems this change introduces: a problem also present on `<base>` is not a finding;
- end with exactly one result: `APPROVED`, `APPROVED_WITH_NOTES` or `REJECTED`;
- reject only for a broken requirement, a failing check, or a real bug.

Give it the material, not your opinion of the code.

## Record

1. Save its report to a temporary file outside the repo (`mktemp`).
2. Run `hub review <flow> <n> --status <RESULT> --file <that file>`. The CLI copies it to `<dir>/reviews/review_NN.md`.
3. If the flow is now `needs-you` (three rejections), stop and report the findings to the user. Do not start a fix.
4. Otherwise follow the result:
   - `APPROVED` or `APPROVED_WITH_NOTES`, project with GitHub: read pr.md; list the notes in the PR description.
   - Same, project without GitHub: the part is done; run `hub show <flow> --json` and follow SKILL.md's table.
   - `REJECTED`: read build.md and fix the findings, then come back here.

Do not argue findings into approval. If you think a finding is wrong, say so in the handoff and let the next review judge.
