# Small work

No flow, no `hub` state. Work in the repo you are in.

1. Find the one place to change; cite `file:line`.
2. Write a test that fails before the change. Run it and see it fail.
3. Make the smallest change that makes it pass.
4. Run the test again and the repo's related checks; read the output.
5. Self-review the diff (`git diff`): only the intended change, no debug code, no stray files.
6. Report: what changed, the test, the command and its result.

Stop and go back to triage.md when:

- the change grows past one place, or
- it touches a signal from the triage table (interface, data, concurrency, open decision).

Tell the user why, and propose the new level.

If you must leave it unfinished, run `hub item add "<what is left>" --from agent`.
Commit only when the user's own rules allow it; a small change has no Hub PR flow.
