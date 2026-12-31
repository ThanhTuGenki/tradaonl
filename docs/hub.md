# Hub

One place for the work you hand to agents, across every project. You decide what each piece of work is and approve its spec and plan; the agents build it part by part, review it and open a pull request for each part; you merge. Hub is three things: the `hub` command, which keeps all the state in `~/hub` (never in a repository), the `/hub` skill, which tells an agent which command to run when, and the **Hub** panel, which shows what needs you.

## Set it up

Run `node ~/.config/herdr-app/mods/hub/bin/hub.mjs setup` once. It links the `hub` command into `~/.local/bin`, installs the `/hub` skill for Claude Code, adds a short Hub block to `~/.claude/CLAUDE.md`, and adds deny rules to `~/.claude/settings.json` so that no agent runs `hub approve`, `hub merge`, `hub finish`, `hub project set auto_merge|require_checks|github|base_branch` (as `hub …` or `node …/hub.mjs …`), anything with `--from-board`, or `gh pr merge`, nor edits a `flow.json` or `project.md`. `tools/install.py` runs it for you unless you pass `--no-hub-setup`. Then, in each repository you want to track, run `hub project init`. A second repository whose folder has the same name joins that project only when it has the same GitHub repository; otherwise `hub project init --name <other>`. Pull requests and merging need [`gh`](https://cli.github.com), signed in.

## Work with it

- **Start:** type `/hub` in an agent, or `/hub new <what to do>`. The agent proposes a size: small work is done at once; medium work gets one short spec and plan to approve; large work gets a spec, then a plan in parts.
- **Approve:** the agent stops and the flow waits for you. Read the spec or plan, then press **Approve** on the panel, which also sets the flow's agent to work, or run `hub approve <flow>` in a terminal and type `yes` (no agent starts then).
- **Build:** after the plan is approved the agent builds each part on its own branch, in a git worktree of its own under `~/.herdr/worktrees/<repo>/hub-<flow>-<n>`, so your checkout is never switched; it has the part reviewed and opens a pull request. After each merge the next part starts by itself.
- **Clean up and Finish:** once every part is merged, the agent cleans up: it removes the flow's worktrees (`git worktree remove`) and its merged local `hub/<flow>-<n>` branches, and keeps anything with changes not committed, saying why. The flow's folder in `~/hub` stays. The flow then shows **Ready to finish**: press **Finish** to close the agent's tab and mark the flow done. Only you finish a flow.
- **Rename:** `hub rename <flow> "<title>"` gives a flow a clearer title; its id stays. The board's card renames it too.
- **Session:** `hub session <flow> --json` names the newest Claude Code session that worked on the flow, and its folder; the board's Resume uses it.
- **Merge:** merge on GitHub, or, where the project allows it (`auto_merge`, below), press **Approve & merge** on the panel. It merges only the commit the panel showed, only when the pull request is the part's own (from the part's `hub/<flow>-<n>` branch in this repository, into the project's base branch), every check passed and GitHub says it can merge. `hub pr`, which records a part's pull request, refuses one from another branch, base or repository when it can read it. When a part is still to do, or the clean-up comes next, the panel then starts an agent on it.
- **Pull request events:** Hub checks the open pull requests from the moment the window starts, whether or not you ever opened the Hub panel (a hidden copy of it runs at the end of the layout, shown once the Hub package is installed), every 90 seconds (180 while Herdr's window is hidden), and only while at least one project is tracked: with nothing in `~/hub` it checks nothing and only looks now and then whether the folder has appeared. A failed check, a review that asks for changes, a review comment or comment from someone you trust, a CodeRabbit review of the pull request's current commit, or a merge starts an agent for that flow, in a tab of a space that is in the project's repository, without taking the screen. When the tab the panel opened for that flow still has its agent, no new one opens: the work waits until that agent has finished its turn and is then typed into its terminal. CodeRabbit's reviews of an older commit are skipped (it reviews the new one), and its comments start nothing and hold nothing: a reply can quote anyone, and its actionable feedback comes as reviews. A comment or review from someone else puts the flow in NEEDS YOU ("Comment from … needs you") until you press Resume; its text is never handed to an agent, and no agent starts for that flow meanwhile: the other events wait and come back once you resume. While a flow needs you or is blocked, a merged part is recorded but the flow stays as it was. On a flow whose part waits on its pull request, **Continue** is there only while events were handed out but not yet handled (`hub show <flow> --json`, `unhandled`), and passes them on, so none is lost.

## Project settings

Each project's settings are in `~/hub/projects/<project>/project.md`. `hub project show` lists them.

| Setting | What it does | Default |
|---|---|---|
| `auto_merge` | Whether the panel offers **Approve & merge** for this project | `true` when the repository's owner is the account `gh` is signed in as, else `false` |
| `require_checks` | Whether **Approve & merge** needs at least one reported check. A repository without CI reports none; the row then says "No checks reported — if this repo has no CI, run …" | `true` |
| `github` | The GitHub repository the pull requests are in, `owner/repo` | from the `origin` remote |
| `base_branch` | The branch each part starts from and its pull request targets | the remote's default branch, else `main` |
| `merge_method` | `squash`, `merge` or `rebase` | `squash` |
| `repos` | The checkouts of the project (`hub project set repos <folder>` adds one) | the repository `hub project init` ran in |

`auto_merge`, `require_checks`, `github` and `base_branch` decide what Approve & merge merges and where, so only you change them: `hub project set <key> <value>` in a terminal, typing `yes`. The panel has no button for them, and the deny rules keep agents from running it.

## The panel

Open it with **Hub** in the tradaonl tab bar's **⋯** menu. Choosing it again closes it. The flows under NEEDS YOU are also cards in [Commissions](commissions.md), where **Approve & merge…** opens the same merge dialog.

- **Header:** the title in gold, the project dropdown (all projects, or one) and Refresh, which reads everything again. The icon spins while it reads. Under it, how many flows need you and how many are under RUNNING ("2 need you · 1 running"), in the projects shown.
- **NEEDS YOU:** flows waiting for an approval, a question, a blocked step, a pull request ready to merge, or a comment that needs you.
- **RUNNING:** flows the agents are working on, with what they wait for (CI, a mergeable state).
- **A flow** is a card, as in Commissions: a colored ribbon with its state (**Approve plan**, **Approve spec**, **Ready to merge**, **Needs you**, **Cleaning up**, **Ready to finish**, **Running**, or **Can't read** when its file is broken) and how long ago the flow last changed; the project in a gold chip, the title and its size (`medium`, `large`); then its to-do list:

  - **Spec** (large flows only) and **Plan**: approved, being written, or waiting for you;
  - **Code**, with one line per part ("Part 2 · Email") under it. A part that is done says so and names its pull request; the one at work shows its own steps, **Code › Review › PR › Merge** (Code and Review without GitHub), with the one it is at in gold;
  - **Clean up**: the agent removing the flow's worktrees and branches (it says when something was kept);
  - **Finish**: yours, once the clean-up is done.

  Each line has a mark: a check when done, a gold dot for now, a red ! when it waits for you, a ring for what is still to come. Under the list, what the flow waits for when the list cannot say it (a question, what was kept, a file that could not be read), then **Files**: the flow's own documents (the PRD, spec, plan and any other top `.md` file of its folder), which open in File Editor beside the terminals. Quick items (`hub item add`) are not on the board.

  Hover the title for a pencil, or double-click it, to rename the flow: Enter saves, Esc cancels. The agent's tab takes the new name too.

  It shows only the buttons that have something to do: a flow waiting for your approval has Approve, and one waiting for you to merge has no agent button. The buttons:

  | Button | What it does |
  |---|---|
  | Approve | Approves the spec or plan the flow waits for, and sets the flow's agent to work on it: the one in its open tab, else a new one |
  | Approve & merge… | Asks first, naming the pull request, its title, its head and base branches and its commit, then merges it. The question stays open for 2 minutes |
  | Start | Before the plan is approved: starts an agent on the flow (`/hub continue <flow>`) |
  | Go to agent | While the tab the panel opened for the flow still has its agent: shows that tab, and types nothing. While the tab is still opening it reads Starting… and is off. A tab you or another session opened is not known to the panel |
  | Resume | Once the plan is approved and no agent is there: opens the flow's last Claude Code session again (`claude --resume`, the newest session of the last 30 days that ran a `hub` command on this flow) in the folder it ran in, and gives it `/hub continue <flow>`. In the flow's old tab when only a shell is left there, else in a new tab. With no session found it starts a new agent |
  | Mark answered | Lets a flow that waits for you or is blocked go on, once you have answered (`hub resume`) |
  | Finish | Once the clean-up is done: closes the flow's agent tab and marks the flow done. It asks nothing more |
  | PR #n | Opens the pull request in the GitHub panel's Pull requests tab, its card unfolded, when the panel is in the layout and shows that repository; else (or once it is merged or closed) on GitHub |

  A button that fails says why in red at the bottom of its card.
- **Empty:** "No tracked work. Type /hub in an agent to start."

## What the guards do, and do not

Approving and merging are kept for you by three things: the CLI refuses `approve`, `merge`, `finish` and those four settings unless it runs in a terminal where you type `yes`, or the panel's own button runs it; Claude Code's deny rules keep an agent from running those commands, `--from-board` or `gh pr merge`; and the merge dialog answers the panel through Herdr's shared state, which an agent cannot write. Deny rules are pattern matching, though, and an agent determined to fake a terminal "yes" (or to spell a command some way no rule matches) can get past them. The guards stop an agent approving or merging by accident; they are not a defense against a hostile agent. Comment and review text from people you do not trust is held for you, never handed to an agent.

## Where things are

Everything lives in `~/hub/projects/<project>/`: `project.md` (its repositories, GitHub repository and merge settings), `items.md`, and a folder per flow with `flow.json`, `log.md` (every change, with who made it), the spec, the plan, the parts' handoffs and the reviews. The files are plain text: read them, or fix one by hand. Nothing is written inside your repositories.
