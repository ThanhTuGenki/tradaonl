# Plan

Re-entry: if `<dir>/plan.md` exists and the flow is `needs-you` waiting for the plan approval, run nothing, tell the user it waits for their approval, and stop.

1. Run `hub show <flow> --json`. Write to `<dir>/plan.md`, where `<dir>` is its `dir` field.
2. Large: read `<dir>/spec.md` first; the plan implements it and adds nothing new.
3. Medium: start `plan.md` with a short spec: Goal, Facts (`file:line`), Assumptions, Decisions, Requirements, each requirement with a check.
4. Split the work into parts. Each part:
   - fits one PR and can be reviewed on its own;
   - lists the files it touches;
   - has done-criteria tied to requirement numbers;
   - names the exact commands that prove it (tests, lint, build).
5. Order parts so each one leaves the repo working.
6. Record each decision: `hub log <flow> "<decision>" --undo "<how to undo>"`.
7. Register each part not yet in `flow.parts` (compare titles), in order: `hub part add <flow> "<part title>"`. Never add a part twice.
8. Re-read: every requirement maps to a part; every part has a check command.
9. Run `hub wait <flow> "Approve the plan: <dir>/plan.md"` and stop.

Do not write code before the plan is approved.
For medium work this one approval covers spec and plan.
The user approves on the board or in a terminal; you never run the approval yourself.
If the user asks for changes, edit `plan.md`, add parts with `hub part add` if needed, and wait again.
When a later session finds the plan approved, read build.md.
