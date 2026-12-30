# Hub

One place for the work you hand to agents, across every project. You decide what each piece of work is and approve its spec and plan; the agents build it part by part, review it and open a pull request for each part; you merge. Hub is three things: the `hub` command, which keeps all the state in `~/hub` (never in a repository), the `/hub` skill, which tells an agent which command to run when, and the **Hub** panel, which shows what needs you.

## Set it up

Run `node ~/.config/herdr-app/mods/hub/bin/hub.mjs setup` once. It links the `hub` command into `~/.local/bin`, installs the `/hub` skill for Claude Code, and adds deny rules so that no agent can run `hub approve`, `hub merge` or `gh pr merge`. Then, in each repository you want to track, run `hub project init`. Pull requests and merging need [`gh`](https://cli.github.com), signed in.

## Work with it

- **Start:** type `/hub` in an agent, or `/hub new <what to do>`. The agent proposes a size: small work is done at once; medium work gets one short spec and plan to approve; large work gets a spec, then a plan in parts.
- **Approve:** the agent stops and the flow waits for you. Read the spec or plan, then press **Approve** on the panel, or run `hub approve <flow>` in a terminal and type `yes`.
- **Build:** after the plan is approved the agent builds each part on its own branch, has it reviewed, and opens a pull request.
- **Merge:** merge on GitHub, or, where the project allows it (`hub project set auto_merge true`), press **Approve & merge** on the panel. It merges only the commit the panel showed, only when every check passed and GitHub says the pull request can merge.
- **Pull request events:** the panel checks the open pull requests every 90 seconds (180 while Herdr's window is hidden). A failed check, a review that asks for changes, a comment from someone you trust, or a merge starts an agent for that flow, in a tab of a space that is in the project's repository, without taking the screen. A comment from someone else puts the flow in NEEDS YOU ("Comment from … needs you") until you press Resume, and no agent starts for it meanwhile.

## The panel

Open it with **Hub**, after Extensions on the tradaonl tab bar. The same button closes it.

- **Header:** the project dropdown (all projects, or one) and Refresh, which reads everything again. The icon spins while it reads.
- **NEEDS YOU:** flows waiting for an approval, a question, a blocked step, a pull request ready to merge, or a comment that needs you.
- **RUNNING:** flows the agents are working on, and the paused ones, with what they wait for (CI, a mergeable state).
- **QUICK ITEMS:** small things noted for later (`hub item add`).
- **A row:** the title and its size (`medium`, `large`), the project, the phase or part (`Part 2/3`), the steps (Spec, Plan, Code, Review, PR, Merge; hover them for which is done), and what it waits for. Its buttons:

  | Button | What it does |
  |---|---|
  | Approve | Approves the spec or plan the flow waits for |
  | Approve & merge… | Asks first, naming the pull request and its commit, then merges it. The question stays open for 2 minutes |
  | Continue | Starts an agent on the flow (`/hub continue <flow>`) |
  | Pause, Resume | Pauses the flow, or lets it go on |
  | Open PR | Opens the pull request on GitHub |
  | Open spec, Open plan | Opens the file in File Editor, beside the terminals |

  A button that fails says why in red under its row.
- **Empty:** "No tracked work. Type /hub in an agent to start."

## Where things are

Everything lives in `~/hub/projects/<project>/`: `project.md` (its repositories, GitHub repository and merge settings), `items.md`, and a folder per flow with `flow.json`, `log.md` (every change, with who made it), the spec, the plan, the parts' handoffs and the reviews. The files are plain text: read them, or fix one by hand. Nothing is written inside your repositories.
