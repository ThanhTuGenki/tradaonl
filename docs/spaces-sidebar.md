# Spaces Sidebar

See each space’s branch, agents and containers, open local project tools, and group spaces into folders. A folder can hold folders of its own, drawn indented under it before its spaces. Spaces can also stay at the root.

![The Spaces sidebar with three folders, a space's branch, its containers and its agents, and the same folders folded](images/spaces-sidebar.webp)

*The sidebar: folders of spaces, with each space's branch, containers and agents, and the same folders folded to their counts. The names in the pictures are made up.*

Each machine has folders of its own, drawn under its header, and a folder holds only that machine's spaces. This computer has its header too, also when it is the only machine: a monitor icon, **This computer** and a green dot, and the model chip at the right; point at the row for **New folder**, **+** (a new space on that machine) and its arrow. It sits right under the All | Agents filter: there is no Spaces heading above the list any more, each machine row has its own New folder and +. Right-click a machine row for **Add machine…** and **Manage machines…**, also when **This computer** is your only machine (its tooltip says so). The arrows that fold a project, a space or an agent's helpers show only while you point at the row, and always on a folded one. The agent you're on is drawn as a card with a thin gold border (rose when it needs you). Click a header, **This computer** too, to fold that machine's list; click it again to open it. On the rail and in the Agents filter the heading stays, with its + button.

The sidebar opens with its title, **Herdr · Party**, a search button (Go To) and the sidebar button, then a thin gold ornament above the list, and ends, under a thin line, with **Settings** and how many agents there are and how many need you. A project's name is in a serif face, in its space's color. The machine the focused agent runs on shows its model in a small chip (Claude Code on this computer). A machine that is offline is dimmed and folded: click it to look inside.

With **Agents: Under their spaces** (Settings → Look), the sidebar is one list of spaces and their agents:

- **All | Agents** under the title: **Agents** lists every agent by status, Needs you first, then Working, Done and Idle, each with its space after its name. The count after it is the agents, and after the dot those that need you.
- Two or more idle agents in a space fold into one line, "☾ 3 idle · oldest 9d". Click it to show them, with their menus and pins as always; each space remembers it. An agent that needs you, a pinned one and the one you're on never fold.

With the separate Agents list, the list groups its agents itself, so neither of these is in the sidebar.

Machine Stats are no longer drawn in the sidebar: the status row under the window shows the CPU and memory of the shown space's machine.

- **Add a folder:** the folder button next to `+` in the Spaces header, or right-click the header or the empty area under the list: the folder goes on the machine of the space shown. Right-click a machine's header for a folder on that machine. For a folder inside another, right-click that folder: **New subfolder…**.
- **Move a space:** drag it onto a folder to put it in, onto a row to place it before or after that row, or under the list to take it out of every folder. Or right-click it and open **Move to** with a click, Enter or Right: it lists the other folders, **Out of folder** and **New folder…**. Left closes it.
- **Move a folder:** drag its header. Drop it on another folder's header to put it inside, or on that header's top edge to place it before. Or right-click it: **Move to** lists the folders it can go into, and **Top level** takes it out of every folder. A folder never goes into itself or a folder inside it.
- **New space in a folder:** the `+` on a folder's header, shown while the pointer is on it, makes a space in that machine's home folder and files it there. The folder menu’s **New space here** uses the same action. Both file the specific space they create.
- **Rename or remove a folder:** right-click it. Removing a folder hands its spaces and folders to the folder that held it, or leaves them at the root. Nothing is closed.
- **Fold:** click the header. A folded folder shows how many spaces it holds, its folders' included. It also shows `!` when an agent needs you, or a dot when one is done or has [unread work](unread-agents.md).

A space's row also says what runs in it:

- Each space gets a color automatically. [Choose a color or icon](#colors-and-icons) from its right-click menu.
- **Branch:** the repo and branch after the name, when they say something the name doesn't, with how far it is ahead (`↑2`, green) and behind (`↓1`, red). Hover them for all of it.
- **Marks after the branch:** `✎3`, the files not committed; `PR 2`, the repository's open pull requests (up to 100), red when one needs a review: GitHub says a review is required, or a reviewer is requested (from anyone, not only you) (on the project's row, read with [`gh`](https://cli.github.com) from GitHub every few minutes); and on a [Hub](hub.md) worktree ❖, its pull request `PR #41` and a check, a cross or `…` for its checks. Each shows only when there is something to count, and none when `gh` or Git can't answer.
- **Agents.** The number on the space's mark counts its agents, while they are not shown under it (folded, or in the Separate list): open, each agent shows its own status. Its color shows the most urgent status, with a ring for idle. Hover it to read both in words, such as "3 agents · Needs you". An idle agent [marked unread](unread-agents.md) counts as done. When a helper needs you, the warning shows on the space, the rail and any folded folder above it. A helper without a pane leaves the count unchanged.
- **Containers.** The DDEV projects and Docker Compose stacks of the space’s project show as buttons at the row’s end, with a site icon for DDEV and a whale for Docker. Green means running. A Compose stack can be green after its required setup services finish successfully. Amber marks a partly running or unhealthy stack. Click a button to start or stop its stacks, or use the space menu for one stack at a time. A Compose-based dev container has its own button. Existing containers start with `start`, a stack that has never been started uses `up -d`, and stopping uses `stop`. Discovery uses `sh`, `find` and Unix-style paths, which limits native Windows support.

Turn off **Git state in Spaces** in **[tradaonl Settings](tradaonl-settings.md) → Features** to stop running Git for the spaces and watching their repos. A read already running finishes, but its answer is dropped. Turn it back on and every space's repo is read again, without restarting Herdr. While it is off:

- Rows show no branch and no ahead and behind counts.
- Worktree spaces are no longer drawn under their repo's space, and spaces are grouped under a project row by folder only.
- A space is filed and remembered by its folder, not its repo. A new space in another folder of the same repo does not join that repo's folder by itself.
- The space menu has no **New worktree…**, **Open worktree…** or **Remove worktree…**. **New worktree…** and **Open worktree…** in the tab bar's **+** menu still work.
- Containers are looked for, and **Open in** opens, the space's current folder, not its repo's top folder. A terminal in a subfolder finds no Compose file at the repo's root.

Turn off **Docker and DDEV in Spaces** in **[tradaonl Settings](tradaonl-settings.md) → Features** to stop scanning project folders and checking containers on every machine. The buttons and menu items disappear. Running containers keep running. To also skip Docker when the usage dashboard opens, turn off [Collect devcontainer usage](usage.md#collection) or disable Agent Usage.

Right-click a running local DDEV project for **Open site** and **Open Mailpit**. **Open Adminer** appears when DDEV reports a running Adminer service with a web address. Each link opens in your default browser at the URL DDEV reports for that project, including custom ports. Mailpit uses the project’s DDEV router.

## Colors and icons

Right-click a space, folder or subfolder. Pick a color or icon directly in the menu to change it immediately. Each row has seven choices, with recent colors and built-in icons first. Use Up and Down to select a row, Left and Right to move across it, and Enter to apply.

For more choices, open **Color & icon…**. Click a color or icon to apply it immediately. With the keyboard, Tab goes to the colors and to the icons, the arrow keys move among them, and Enter applies. The picker stays open so you can try combinations. **Done** or **Esc** closes it and keeps your changes. Each item keeps its own choices when moved or renamed. Icons and names line up at each folder depth. Folder colors affect only the icon and never pass to children.

![The sidebar and the Color & icon dialog with a teal layers icon selected](images/space-appearance.webp)

- Pick one of 36 colors, drag the red, green and blue sliders to preview a color and release to apply it, or enter a six-digit color such as `#FF5733`.
- Browse 108 icons under **Symbols**, **Development** and **Tools**. Folder icons use the selected color. Space icons sit on a square filled with that color.
- Paste one emoji or a complete `<svg>…</svg>` into the same field. Line breaks in pasted SVG are preserved. **Choose file…** also accepts local SVG, PNG or JPEG files up to 2 MB. For both, use self-contained SVG without scripts, linked images or external resources. Herdr stores a copy on this computer and removes it when you replace the icon or remove its space or folder, once no other item uses it.
- Emoji and pictures keep their colors. For an SVG, click the tint option to match the folder color or contrast with the space’s tile.
- A chosen icon replaces the space’s dot or letter, including in the collapsed sidebar. **Default icon** restores the usual mark and keeps your color. **Reset** also restores automatic space coloring or the standard folder color.

## Agents under their spaces

In the tradaonl layout, **Settings → Look → Agents** chooses where agents are listed. **Under their spaces**, the default, shows each space's agents directly beneath it, each followed by its helpers. A helper agent whose pane is in another space is listed under that space instead, followed by its own helpers there, and its warning shows only there. **Separate list** keeps the [Agents Sidebar](unread-agents.md) below the spaces instead.

Waiting agents and helpers show **Needs you**, or `!` when space is tight. A folded folder shows `!` when someone inside needs you. Finished and unread agents have a solid dot and a heavier name. A spinner means working and a ring means idle.

A Claude Code agent on this computer has a row of two lines: its icon in a portrait whose ring says its status (red with `!` for Needs you, a dot for Done, a turning arc for Working, faded for Idle), its name, and under it its model and effort, a bar of how full its context is (green under 50%, amber to 79%, red from 80%) and the time. Codex and agents on other machines keep the one-line row. A helper that runs another agent than its parent shows that agent's name in a badge. The Agents list draws the same rows.

![The rate limits agent shows Needs you. The folded Lab folder shows an exclamation mark for a waiting helper.](images/agents-under-spaces.webp)

An agent's row works as it does in the Agents list. Click it to go to the agent, and click its ring or dot to mark it unread or read. Hover it to pin it or, for an idle agent, close it. Right-click it for the same actions, with the key that marks the agent you're looking at. A pinned agent goes first among its space's agents. Click the agent's icon or the chevron on its row to fold its helpers. The **Helpers** option sets how they start, and your own folds are kept in both modes.

Click the arrow at the end of a space’s row to hide or show its agents. The arrow stays visible whenever the space has agent rows. Docker and DDEV buttons line up whether or not a space has agents. The space's number still counts them, in the color of the most urgent one. The sidebar remembers which spaces are folded. `agent.next`, `agent.prev` and `agent.select:N` follow the order drawn: spaces from top to bottom, folded ones included, and pinned agents first within each space. On the rail, each space keeps its mark and its status glyph, with a portrait for each of its agents under it, its ring saying the status; click one to go to that agent. Two or more idle agents are one `+N` cell until you open them. A folded space shows only the agents that need you or are done. Click **»** at the bottom of the rail to open the sidebar again.

[Agent tasks](unread-agents.md#agent-tasks) show here as they do in the Agents list: an agent's count on its row, and its list between its row and its helpers. A helper with a pane of its own shows its tasks under it. Turn them off with **Agent tasks** in [tradaonl Settings → Features](tradaonl-settings.md).

In a layout of your own, add the same `agents` option with its `set`, and keep a block of `mark-agents-unread` in it: in **Under their spaces**, that block is 0 px tall and draws nothing, but it still takes the unread key, settles the marks and writes the pins.

## Git updates

Spaces in the same folder on the same machine share a Git check. Each worktree keeps its own branch and counts. A linked worktree appears under its main checkout when both are open, on a row of 22 px with a branch icon and its branch.

**One row per project.** Two or more spaces of the same repository (or, outside Git, of the same folder) on the same machine and in the same folder of the sidebar are drawn as one project row, the repository's name in the space's color, with a row under it for each space that says something the project row does not: one you named (its name), one on another branch (its branch), and the repository's worktrees, after the spaces, each with its own marks and agents. A space that would only repeat the project row (unnamed, in the same checkout on the same branch, or in the same folder outside Git) gets no row: its agents sit straight under the project row, space by space, and clicking one still goes to its own space; a space with no agent to show keeps its row, so you can still reach it. A named space outside Git has a folder icon, the others a branch icon. The project row shows the first space's uncommitted files, ahead and behind, and the repository's pull requests; folded, its number counts every space's agents in the color of the most urgent one, so a warning still shows. The idle line of the spaces without a row comes at the end of the project, after its live agents and child rows. Click it to go to its first space, click its arrow to fold the spaces under it, and drag it to move the whole project. Right-click it for the menu of the space you are in when that space has no row of its own (Rename, Move to and the rest: go to the space first by clicking one of its agents), else for the first space's menu. A space of a project moves on its own with **Move to** in its menu. Spaces at home are never grouped.

The sidebar checks new folders and checks again when a machine reconnects. It watches local repositories for changes. On any machine, it refreshes when it sees a command or agent finish. A short command can start and finish between checks. On a remote machine, there’s no file watch to catch that change.

While Herdr is in front, the sidebar checks known repositories and retries folders where Git couldn’t answer. It waits about a minute after each check finishes and skips folded machines and folders Git confirmed were outside a repository.

## Placement and order

Placement survives restarts. It is also remembered by project (the repo, else the folder), so the next space opened on a filed project lands in the same folder.

If Git is slow or the first check fails, a new space can appear at the end of the list. Once Git answers, the sidebar puts it in the project's saved folder. If you move the space yourself while waiting, it stays where you put it.

The real order of spaces follows the sidebar, so `space.next`, `space.prev` and `space.select:N` match what is drawn. With Herdr open on two computers, each screen keeps its own sidebar order and moves only the spaces whose place changed in it: on the other screen, the keys can then follow an order it does not draw.

A local space’s menu can open its project folder in an [external app](external-apps.md). It uses the repository’s top folder when the space is in a repository, and the space’s folder otherwise.

Three commands can be bound in `keys.json`: `spaces-sidebar.new-folder`, `spaces-sidebar.fold-all` and `spaces-sidebar.unfold-all`. They are also in the command palette (Cmd+Shift+P).

## Upgrading from Space Folders

Install the `spaces-sidebar` package. The current tradaonl layout already uses its new name. In a custom layout, change the Spaces block’s mod from `space-folders` to `spaces-sidebar`. Update the same prefix in any personal keyboard shortcuts. Your folders, project assignments and space order carry over automatically.

If you want to keep folded machine headers, move `data/space-folders` to `data/spaces-sidebar` in your Herdr home before first opening the new sidebar. Once your layouts and keys use the new name, you can remove the old mod.

---

[Back to the README](../README.md)
