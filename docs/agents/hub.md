# `hub`

Notes for agents on the mod in `packages/hub/mods/hub/`. The index and what holds for every mod are in `AGENTS.md`.

Hub tracks work for one person and their agents across every project: a Node CLI (`bin/hub.mjs`) that owns all state, the `/hub` skill (`skill/`) that tells an agent which command to run when, and this board, a side panel in the tradaonl panel stack. It is not a clone. The feature page is `docs/hub.md`; the recipe is `packages/hub/RECIPE.md`.

## What is where

- `main.js`: the board. `refreshStatus()` runs `status --all --json` (one at a time; a request during a read asks for one more read after it). `watch()` waits on `watchFolder(~/hub)` and reads status after each burst of changes; while `~/hub` does not exist it looks again every 30 s. `tick()` (every 15 s) starts `checkPrs()` once its interval has passed; `checkPrs()` runs `pr-check --json --claim`, reads status, then hands `launchRequests()` to `launch()`. `act()` turns a button into what `commandFor()` says: `runHub()` for approve, merge, pause and resume, `launch()` for Continue, `openUrl()` and `openFile()`. `confirmMerge()` opens Herdr's `confirm` dialog, whose yes comes back as the command `hub.merge <n>` (`command()`). `nodePath()` finds the `node` to run the CLI with. `draw()` is the panel, `rowView()` a row, `stepBar()` its steps, `projectMenu()` the project dropdown.
- `board/model.js`: the sections, rows, steps, buttons and launch requests, from the CLI's JSON (Task 6 of the plan; `test/board-model.test.mjs`).
- `board/panel.js`: what each button runs (`commandFor()`), how an answer is read (`readAnswer()`), where an agent starts (`placeFor()`, `launchCommand()`), the project filter (`filterSections()`). No imports; `test/board-panel.test.mjs`.
- `controls.js` and `sh.js`: shared copies (`docs/check-shared.py`).
- `hub.svg` (the tab bar button), `refresh.svg` (the header).
- `bin/`, `lib/`, `skill/`: the CLI and the skill; `hub setup` links the command and the skill and adds the deny rules.
- State: the data is in `~/hub` (`HUB_HOME` overrides it for the CLI; the board watches `~/hub`). The board keeps only the chosen project in its `localStorage` (`hub.project`), and in memory the agents it started this session.
- The button: `tabs-names/panels.js` draws **Hub** after Extensions while the layout's `hub` block shows the mod.
- Keys: none in `keys.json`. `pane.go` reaches the panel (`"focusable": true`); Tab goes through the project dropdown, Refresh and the rows' buttons (`C.tabbed()`).

## How to try it

In a scratch git repository outside this checkout: `node <repo>/packages/hub/mods/hub/bin/hub.mjs project init`, then `… new "Board smoke" --level medium`, then `… wait 01 "Approve the plan"`. Open the panel with the Hub button (or `herdr-app do layout.select --stack panel-body --child hub` and `layout.show --id panel`). The flow shows under NEEDS YOU with Approve; after Approve it moves to RUNNING. Remove the scratch project afterwards: its files under `~/hub/projects/<name>` with `rm`, its folders with `rmdir`.

## Behavior to preserve

- **Only the user approves and merges.** The board's Approve passes `--from-board` and the gate it showed (`--gate`). Approve & merge asks first in a dialog naming the PR and the short head, then runs `hub merge <flow> <part> --head <head> --from-board`, which merges only when all four hold: the user pressed the button for that PR, `headRefOid` still equals the head the board showed, every status check passed, and GitHub reports it mergeable. The CLI checks them again at merge time; the board never runs `gh` itself and never uses GitHub's auto-merge. The first word of every call is the command, so the deny rules `Bash(hub approve*)` and `Bash(hub merge*)` keep matching agents.
- **The claim.** The board runs `pr-check --claim`, so an event is handed out once, also with two boards open; in a session it also remembers each flow and task it started (`launched`). Agents start only from a check's answer, never from `render()`. Automatic launches pass `focus: false`, so a poll never takes the screen; Continue (a click) shows the new tab. A launch that fails shows its reason under the row and is not tried again: the event is claimed, so the user presses Continue.
- **The polling cadence.** `pr-check` every 90 s while Herdr's window is visible and 180 s while it is hidden, never two at once (a tick while one runs does nothing), and nothing while Herdr is closed. Status is read on start, on changes under `~/hub`, after each check and after every button, never on a timer.
- **Nothing crashes on a bad answer.** Every call has `--json`; `readAnswer()` takes the CLI's `error`, else stderr's last line, else the exit code. Errors of a button are red under its row; of status or `pr-check`, red under the header, with the last good list kept.
- **`node` is found, not assumed.** Herdr's `exec` gets the login PATH, where a version manager's node (nvm) is often missing: `nodePath()` then asks the person's interactive login shell (`$SHELL -ilc "command -v node"`, through `sh.js`). Without that, every call failed with "cannot run node".
- The CLI is the mod's own copy (`<app home>/mods/hub/bin/hub.mjs`), not `hub` from PATH, so the board works before `hub setup` and does not depend on an agent's PATH. Each call names its project (`--project`), since the board runs outside any checkout.
- Agents start in a space on this computer with a terminal inside one of the project's repositories (the shown space first), in a new tab named after the flow; else in a new space in the first repository. Spaces on other machines are skipped (Hub does not support remote spaces yet).
- Open spec and Open plan open `<flow dir>/spec.md` or `plan.md` in the shown tab's File Editor, as `editor-links` does; a file not written yet says so under the row.

## Tried by hand, and not

- 2026-12-30: synced into Herdr, `herdr-app check` passed and `herdr-app status` showed no errors. The panel showed "Couldn't run hub: … cannot run node" under the header on a machine with nvm's node (the reason for `nodePath()`), then, after the fix, the scratch flow under NEEDS YOU with Approve, Resume, Pause and Open plan. Running the exact command Approve runs moved it to RUNNING by itself (the watch), and the log said `approve plan (board)`. With the project removed the panel showed the empty text.
- Not tried by hand: pressing the buttons with the pointer (a shell cannot drive pointer presses), the merge dialog, an automatic launch from a real PR event, Open PR, Open spec and plan, the light theme and the keyboard path.
