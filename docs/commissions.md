# Commissions

What your agents are waiting on, as cards in one panel: their questions, their decisions and the commands or edits they need you to approve, with the Hub flows that need you beside them. Answer a card with a click or a key, without going to the agent's terminal. Commissions reads Claude Code and Codex.

*No picture yet: the screenshots of this page are still to be taken.*

## Open it

Click **Commissions** (the sparkle), after Editor on the tradaonl tab bar, or press **Ctrl+Cmd+C** (**Alt+C** on Windows). The same button or key closes it. The button's badge counts the cards waiting in every space, also while the panel is closed. In a narrow window, or with Toolbar labels off, the button is an icon and keeps the count as a small badge on it. When the window is too narrow even for that, it moves into the tab bar's **⋯** menu with the other panels: the menu shows the count beside **Commissions**, and **⋯** carries it too, so the waiting count never leaves the bar. Point at a badge for its count in words.

The panel's header says how many cards wait and how many you answered today. **This space | All** chooses between the cards of the space you are in and every card. Hub's cards have no space, so they show under **All** only. **Done N** at the foot opens today's answers; the count starts again at midnight. With nothing waiting the panel says "Nothing waiting for you".

## The cards

The cards that have waited longest come first. Each says which agent asks, in which space, and for how long, then what kind of card it is:

- **Question** (gold): Claude Code's question dialog with its options, or a turn the agent ended on a question. An agent that only offers more ("Want me to add tests too? Let me know.") makes no card.
- **Decision** (blue): numbered options read off the screen.
- **Approval** (rose): a permission prompt, such as a Bash command or a file edit. The card shows every line of the dialog above its options in the terminal's font: the tool, the file's path, the command or the diff, and the question. A long dialog scrolls inside the card, and a line under the box says how many more lines there are.

Each option is a pill with its number; the agent's recommended option has a gold border and says "recommended". A long label wraps, so you read the whole option before you pick it. Under the options:

- **Other answer…** types your own answer, for a turn that ended on a question. A question dialog's "Type something." option is answered in the terminal for now: use **Open terminal** (its numbered options still work from the card).
- **Open terminal** goes to the agent's terminal.
- **×** dismisses the card. The agent keeps waiting.

A card shows only what Commissions can answer safely. When it can't be sure what Yes would approve (the dialog was not read whole, the card has no body to show, or there are words among the options that belong to none of them), the card offers only **Open terminal**, and says "Answer in the terminal" where it has options. Codex's dialogs are always answered in the terminal: Commissions can't read where they start, so it never presses a key in them.

## Answer with the keys

Click a card to pick it, or move to it with **Up** and **Down**; the picked card has a gold border. While the panel has the keyboard:

| Key | What it does |
|---|---|
| 1 to 9 | Picks that option of the card |
| Enter | Its main action: the recommended option (else the first), **Open terminal** on a card answered in the terminal, or the Hub card's gold button |
| Esc | Dismisses the card |
| Up, Down | Moves to the card above or below |

No card is picked until you pick one, and when the picked card goes (answered, dismissed, or answered in the terminal), none takes its place: a second Enter never answers the next card. Holding a key down does nothing more, and Enter and the numbers wait half a second after the pick moved.

## What an answer does

Just before it sends anything, Commissions reads the agent's screen again. The agent must still be at the same dialog, with the same options under the same numbers. If it isn't, nothing is sent, the card goes, and the panel says "Resolved in terminal". Otherwise it presses the option's number, and Enter only after the dialog has stayed the same for a moment and a fresh read shows it with your option selected. If that last read differs, Enter is held back and the panel says "Number sent; check the terminal", with **Open terminal**.

A card goes by itself a few seconds after its dialog is answered in the terminal. An agent has one card per dialog on screen: when the window's zoom or width changes and the terminal redraws the dialog, the card may be replaced by a new one (the pick clears), and a card picked before the redraw answers "Resolved in terminal" and sends nothing.

## Hub cards

When [Hub](hub.md) is installed, every flow under its NEEDS YOU becomes a card too, marked ❖ **Hub** with the flow, its part, and under the title its pull request and what the checks said:

| Card | Gold button | Also |
|---|---|---|
| **Approve plan** (Approve spec at a spec gate) | **Approve** | **Pause**, **Open in Hub** |
| **Ready to merge** | **Approve & merge…** | **Pause**, **Open in Hub** |
| **Needs you** | **Open in Hub** | **Pause** |

Each button asks Hub to do what its own button on the board does. **Approve & merge…** merges nothing itself: it opens Hub's merge dialog, which names the pull request and its commit and waits for you to press Merge there. **Open in Hub** shows the Hub board. Hub refuses a request for a flow that changed after the card was drawn. A button you pressed goes still and the card says "Sent to Hub" until Hub takes the card away, or for two minutes at most if Hub does not act. Hub's cards show only while Hub is running.

## The model classifier

Commissions finds questions and options by reading the screen itself, on this computer. It can also ask a model to read a screen it can't make sense of, but that is **off by default**, and while it is off no screen text leaves the computer.

There is no switch for it yet. To turn it on, set `"commissions.classify": "on"` in the Herdr home's `shared.json` while Herdr is closed; any other value, or none, is off. When it is on, and only for a blocked agent whose status report and screen give no options, or for a finished turn's message, it sends the last 45 lines of the screen (6,000 characters at most), or the last 6,000 characters of the message, with a fixed prompt to `claude -p --model haiku` on this computer, which passes them to the service Claude Code is signed in to. The command runs with no tools, no slash commands, no MCP servers and none of your own settings, so text on an agent's screen can't make it act. If that call fails to sign in (your login lives in your settings), it is tried once more with your settings but with every hook turned off (`--settings '{"disableAllHooks":true}'`), still with no tools, slash commands or MCP servers, and later calls go straight to that form. A screen holds whatever the agent printed: turn this on only if you are fine with that leaving the computer.

## Limits

- Only Claude Code and Codex are read. Shells and other programs never make a card.
- Codex dialogs are answered in the terminal (above).
- The cards are kept in memory: after Herdr restarts, a question an idle agent ended on before the restart is not shown again, and today's answers start from none.
- [Hide Names](hide-names.md) gives agents, spaces and Hub flows made-up names on the cards. The text of a dialog is the agent's screen and stays as it is.

---

[Back to the README](../README.md)
