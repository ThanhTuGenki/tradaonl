# Spec (large work)

Medium work has no separate spec: go to plan.md.

Re-entry: if `<dir>/spec.md` exists and the flow is `needs-you` waiting for the spec approval, run nothing, tell the user it waits for their approval, and stop.

1. Run `hub show <flow> --json`. Write to `<dir>/spec.md`, where `<dir>` is its `dir` field.
2. Read the code first. Ask the user only what the code cannot answer, one question at a time.
3. Write `spec.md` with these sections:
   - **Goal**: one paragraph, the user's intent and why.
   - **Facts**: what the code and the user say, each with `file:line` or "user said".
   - **Assumptions**: what you believe but did not verify.
   - **Decisions**: each choice, the options weighed, and why.
   - **Requirements**: numbered; each has a check (a test, a command, or an observable result).
   - **Out of scope**: what this work will not do.
   - **Must not happen**: outcomes that would be wrong even if the code runs.
4. Record each decision: `hub log <flow> "<decision>" --undo "<how to undo>"`.
5. Re-read the spec: every requirement has a check; no TODO or placeholder.
6. Run `hub wait <flow> "Approve the spec: <dir>/spec.md"` and stop.

Do not write the plan or any code before the spec is approved.
The user approves on the board or in a terminal; you never run the approval yourself.
When a later session finds the spec approved, run `hub advance <flow> plan` and read plan.md.
