# tradaonl

A personal set of mods and a layout for the [Herdr](https://herdr.dev) desktop app (macOS first).
It keeps you close to the code while agents work: edit files, search, review Git changes, browse
databases, watch agent quotas, manage their skills and plugins,
and review an agent's plan as diagrams before it writes code.

## What's inside

| Package | What it does |
| --- | --- |
| `file-editor` | Edit files in a pane; Cmd-click `src/app.ts:42` in a terminal to open that line |
| `file-explorer` | Files panel with create, rename, move, trash, undo; drag a file into a terminal to paste its path |
| `project-search` | Search and replace across the repo as you type (needs ripgrep) |
| `go-to-file` | Cmd+O: open a file by a few letters of its name (needs ripgrep) |
| `go-to` | Cmd+P: jump to the agent waiting longest, or any agent, space, tab |
| `git-panel`, `git-diff` | Commit graph, stage hunks, AI commit messages, side-by-side diffs, branch review |
| `issues` | GitHub panel: GitHub (`gh`) or Forgejo issues, and GitHub pull requests by what waits for you; start an agent on one |
| `ci-dash` | GitHub Actions runs (`gh`), start a workflow after a review, download artifacts |
| `database-explorer` | SQLite, MySQL, MariaDB, PostgreSQL browser and SQL editor (helper built with Go) |
| `agent-usage` | Quotas and cost of Claude, Codex, Copilot and others, with a forecast |
| `spaces-sidebar`, `mark-agents-unread` | Spaces in folders with their Git and PR marks, agents grouped by state, mark unread |
| `machine-stats` | CPU, GPU, RAM, disk, power of each machine, for the status row (macmon for Mac power and temperature) |
| `hide-names` | Swap real names for made-up ones before you share your screen |
| `back-and-forward`, `quick-actions`, `pane-menu` | Go back to where you were, saved project commands, equalize panes |
| `tradaonl-settings` | One dialog to turn features on and off |
| `extensions` | Skills, plugins and MCP servers of Claude Code and Codex in one panel |
| `hub` | Track agent work across projects: approve specs and plans, merge PRs, and agents start on PR events |
| `commissions` | Answer agents' questions and approvals, and Hub's flows that need you, as cards in one panel |
| `architect` | Agents write a plan with D2 diagrams; review it in a Plan tab before they build |

The full feature guide is in [docs/feature-guide.md](docs/feature-guide.md); each mod has notes in
`docs/agents/`.

## Install

Needs the Herdr app 0.1.21+, Python 3, Node 20+, and for some parts ripgrep, `gh`, Go, macmon,
`d2` and `librsvg`:

```sh
brew install ripgrep gh go macmon d2 librsvg
git clone https://github.com/ThanhTuGenki/tradaonl.git
cd tradaonl
python3 tools/install.py
```

The installer copies the mods and the `tradaonl` layout into `~/.config/herdr-app`, adds the
shortcuts under a `layout:tradaonl` section of `keys.json` (other sections only get keys you have
free; a backup is kept as `keys.json.bak-before-tradaonl`), sets up the `architect` CLI and skill,
and checks each mod. It does not switch your layout: press Cmd+Shift+L and pick **tradaonl**.

Optional, once: build the Database Explorer helper (see `packages/database-explorer/RECIPE.md`).

## Develop

```sh
python3 docs/sync-mods.py --watch   # copy changes into Herdr as you edit
node --test packages/<name>/**/*.test.mjs
```

## License

tradaonl combines and modifies Herdr Power Tools (Apache-2.0), Over9k's Extensions
panel (MIT) and herdr-architect (MIT). See [NOTICE](NOTICE) and [LICENSES/](LICENSES/).
New files in this repository are released under the Apache License 2.0.
