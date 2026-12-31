# tradaonl Hub

Part of [tradaonl](../README.md): maximise your agentic productivity and visibility. A board for the work you hand to agents, across every project: what waits for your approval, what is running, and the pull requests ready to merge, with the buttons to approve, merge, continue and finish. Pull request events (a failed check, requested changes, a trusted comment, a merge) start an agent for the flow by themselves. All state is kept by the `hub` command in `~/hub`; the `/hub` skill drives the agents.

## What you see

A side panel in the right sheet (stack `panel-body`, block id `hub`), drawn bare there: no background, border or radius of its own; elsewhere `rounded(10)`, `background`, a 1px `border`.

- **Header**, 40px, `pl(14) pr(8)`: "Hub" at 17px in the serif (Iowan Old Style on macOS, else Georgia), `accent`; at the right end the project dropdown (24px, `raised`, "All projects" or a project's name, a chevron in `dim`) and a 24px Refresh icon button (`refresh.svg`), which becomes the spinner while a read runs. Under it the summary, "2 need you · 1 running" (11px `dim`, the shown projects), then a 1px gold line (`accent` + `55`) with a 9px sparkle (`sparkle.svg`, `accent`) in its middle.
- **Errors** of `hub status` or `hub pr-check`: 12px `ansi1` lines under the header; the last good list stays under them.
- **Sections** in this order, each only when it has rows: **NEEDS YOU**, **RUNNING** (quick items are not on the board). A heading is 26px, 11px capitals, `muted` `font_medium`, its count in `dim`.
- **A flow card**, `p(10) gap(7) rounded(13)`, `surface`, a 1px `border`, 6px between cards:
  - the head: the ribbon, an 11px sparkle and its word in 11.5px serif, in one color: Approve plan and Approve spec `ansi5`, Ready to merge and Ready to finish `ansi2`, Needs you `muted`, Running and Cleaning up `working`, Paused `muted`, Can't read `ansi1`; and at the right how long ago the flow changed ("now", "5m", "3h", "2d"), 11px `muted`;
  - the title line: the project in a gold chip (`accent` text on `accent` + `1f`), the title (13px `foreground`, wraps) and its size in an outlined pill (10.5px `muted`, `border`). Hovered, a pencil follows the title; the pencil or a double-click turns the title into a field, "Enter to save · Esc to cancel" under it;
  - the to-do list on `hover`, `rounded(9)`: Spec (large only), Plan, Code, one indented "Part n · title" line per part, Clean up, Finish; drawn marks: a check (`check.svg`, `muted`) when done, a 6px `accent` dot now, a red "!" (`blocked`) when it waits for you, a 7px `dim` ring still to come; a note at the right of a line, and for the part at work its steps Code, Review, PR, Merge between 8px chevrons (two steps without GitHub) with the current one colored;
  - the message, 12px (what it waits for when the list cannot say it, "Kept: …", "No agent is running for this flow", or why a file could not be read, then in `ansi1`);
  - Files: 11.5px links to the flow's top `.md` files;
  - the buttons, 24px panel buttons that wrap: **Approve**, **Approve & merge…** and **Finish** primary (`solid`), the rest secondary: the agent button (**Start** before the plan is approved, **Go to agent** while its tab has the agent, **Starting…**, off, while its tab opens, else **Resume**), **Mark answered**, **PR #n**;
  - a failed button's error in 12px `ansi1`.
- **Empty:** "No tracked work. Type /hub in an agent to start." (12px `dim`, `p(8)`); "Loading the board…" before the first answer; "No tracked work in <project>" when the filter hides everything.

## How it behaves

- Status (`hub status --all --json`) is read when the panel starts, when anything under `~/hub` changes, after each pull request check and after every button.
- `hub pr-check --json --claim` runs every 90s while Herdr's window is visible, 180s while it is hidden, never two at once. The claim hands each event out once, across boards. For each active flow with trusted events the board starts Claude Code with `/hub continue <flow> --events <keys>`: in a new tab (named after the flow, not focused) of a space on this computer that has a terminal inside the project's repository, the shown space first; else in a new space in the repository. Each flow and task starts once a session. While the tab the board opened for that flow still has its agent, the task goes there: it waits in shared `hub.agents` (`{ ["<project>/<flow>"]: { tab, terminal, at, queue } }`) and `hc send --if idle` types it once the agent is idle. A task leaves the queue only when `hc` exits 0 (`hc()` stops at 30 s, behind a person's draft). No tab is opened before `machines()` says this computer's layout is `ready`: until then every tab looks closed.
- **Approve** runs `hub approve <flow> --gate <gate> --project <p> --from-board --json`, then gives `/hub continue <flow>` to the flow's agent the same way, once for each approval. **Approve & merge…** opens this mod as a small dialog ("Merge PR #7?", naming the PR's title, head and base branches, the flow, the project and the short head; Esc and Cancel close it, Enter or Merge confirms; Enter only when it is not a held key's repeat, and after a key-up of Enter in the dialog or 300 ms); one merge waits at a time under a random token for 2 minutes, and the row's Approve & merge is disabled meanwhile. Merge writes shared `hub.mergeYes` `{ id, token, at }`; the panel holding that merge takes it in `render()` and runs `hub merge <flow> <part> --head <head> --project <p> --from-board --json`, which merges only when the PR is the part's own (head branch `hub/<flow>-<n>`, base the project's `base_branch`, not from a fork), the head is unchanged, every check passed and GitHub reports the PR mergeable. When a part is still to do, it then starts `/hub continue <flow> --events merged:<pr>`. **Pause** and **Resume** run `hub pause|resume`. **Continue** is absent while the current part's PR waits for the merge with no `unhandled` event. While the flow's agent tab is open it reads **Go to agent** and only shows that tab (`agent.focus`). Else it starts Claude Code with `/hub continue <flow>` in a focused tab (a second press within 10 s does nothing); when the flow's current part waits on its PR it adds `--events` with `hub show <flow> --json`'s `unhandled` keys. A flow waiting for an approval has Approve, Pause and the gate's file (Open spec or Open plan), no Resume. **Open PR** opens the GitHub URL (`open`, `xdg-open` or `explorer.exe`). **Open spec** and **Open plan** open the flow folder's `spec.md` or `plan.md` in File Editor, as `editor-links` does.
- The dropdown filters the rows to one project; the choice is kept (`localStorage` `hub.project`). Up, Down and Enter work in its list.
- Tab goes through the dropdown, Refresh and the buttons; `pane.go` gives the panel the keyboard.

## Built from

- The layout block `{"id":"hub","type":"block","content":{"mod":"hub"}}`, last child of `panel-body`, and `hub-watch`, a 0 px block with props `{ "headless": true }` beside `commissions-watch` at the end of the work column, `"hidden": true` in the file so the feature switch can turn it off (the status row's `manageFeatures` shows it once the hub package is installed, preference `hub` in shared `tradaonl.features`; the panel's `hub` block is not hidden, so the full layout still needs this package): the one copy that polls (the copies share the board in module scope; the first live one leads); the tab bar button in `tabs-names/panels.js` (`label: "Hub"`, `icon: "mods/hub/hub.svg"`, width 60).
- `mods/hub/mod.json` `{"place":"none","focusable":true}`; `main.js` (the view), `board/model.js` (sections, rows, buttons, launch requests), `board/panel.js` (commands, answer parsing, where agents start), `board/ribbons.js` (a card's ribbon), `controls.js`, `sh.js`, `hub.svg`, `refresh.svg`, `sparkle.svg`, and the CLI (`bin/hub.mjs`, `lib/`) and skill (`skill/`).
- `herdr`: `exec` (`node <appHome()>/mods/hub/bin/hub.mjs …`, and `herdr-app do tab.new|space.new`, whose answer names the new tab and terminal), `hc` (`send`), `watchFolder`, `knownAgents` (the `claude` entry), `spaces`, `panes`, `agents`, `machines`, `focused`, `run` (`tab.new` and `space.new` where `herdr-app` isn't on the PATH, `agent.focus`, `tab.select`, `pane.split`, `pane.focus`), `openOverlay` (this mod as the merge dialog), `closeOverlay`, `nextCommand`, `setShared` (`file-editor.open`, `hub.agents`, `hub.mergeYes`, `hub.mergeClosed`), `shared`, `readTextFile`, `window`, `layout`, `theme`.
- Programs: `node`, `gh` (through the CLI), `open`/`xdg-open`.

## Watch out

- Run the mod's own CLI with `node`, not `hub` from PATH. Herdr's `exec` may not see a version manager's `node`: fall back to the interactive login shell's (`$SHELL -ilc "command -v node"`).
- Pass `--project` on every call: the board runs outside any checkout.
- Never start an agent from `render()`; only from a pull request check, and dedupe per session.
- The merge confirmation comes back through shared state (`hub.mergeYes`), which an agent cannot write, not as a mod command (`herdr-app do` can send those). Keep the token out of props (module scope carries it to the dialog); take and clear the answer after a `cx.sleep(0)`, never inside the draw.
- Use `if (checking()) return;` before timers and `exec` in `init`.

## Done when

- `herdr-app check ~/.config/herdr-app/mods/hub` passes and `herdr-app status` shows no errors.
- A flow waiting with "Approve the plan" shows under NEEDS YOU with Approve; after `hub approve … --from-board` it moves to RUNNING without a refresh.
- With no projects the panel shows "No tracked work. Type /hub in an agent to start."
- `node --test packages/hub/test/*.test.mjs` and `node --test packages/hide-names/mods/tabs-names/panels.test.mjs` pass.
