# Commissions

Part of [tradaonl](../README.md). The questions, decisions and approvals your agents wait on, as cards in one panel, answered with a click or a key, with Hub's plans and merges beside them.

## What you see

The first panel of the right panel's stack, opened by the Commissions button of the tab row (its badge, in `t.blocked`, counts the cards waiting in every space) or Ctrl+Cmd+C (Alt+C on Windows). From the top:

- "Commissions" in the serif font (Iowan Old Style, Palatino, Georgia), 17 px, gold (`t.accent`), and at the right a segmented control: **This space** | **All**.
- "3 waiting · 12 done today", 11 px `t.dim`, then an ornament: two thin gold lines with a small sparkle between.
- The cards, the ones waiting longest first, 8 px apart: `rounded(13)`, `t.surface`, a `t.border` border, gold when it is the card the keys act on. Each has a header (the program's icon, the agent's name, "· space", how long it has waited), a ribbon (a sparkle and the kind's word, serif 11.5 px, in the kind's color; on an approval or a decision, then "· Bash · cat > plan.txt" or "· Edit · note.txt" in `t.muted`), the question in 13 px, on an approval or a decision the dialog's body (every line of it above the options, as the terminal shows it: the tool line, the file's path, Claude's line about the call, the command or the diff, the question; in the terminal's font at 11.5 px on `t.raised`, a long line broken onto more rows so no word is cut, 8 rows at most, then it scrolls with "N more lines: scroll the box" under it), the options as pills at least 30 px tall, a long label wrapping, with a number in a 17 px ring (the recommended one with a gold border and "recommended"), and a row with **Other answer…**, **Open terminal** and an X to dismiss. Kinds:
  - **Question** (gold): a dialog the agent's status report describes (Claude Code's AskUserQuestion) with its numbered options; a round of the grilling skill; or a question the agent ended its turn on, with no options (Other answer… or Open terminal).
  - **Decision** (sky, `t.done`): numbered options read only off the screen, or by the model when classify is on.
  - **Approval** (rose, `t.blocked`): a permission prompt or another Yes / No gate.
  - **Plan review** (violet, `t.ansi5`) and **Ready to merge** (green, `t.ansi2`): Hub's cards, from shared `hub.cards`, with **Approve** or **Approve & merge…**.
- "Done N" at the foot opens today's answers.
- With nothing waiting: a sparkle and "Nothing waiting for you".

## How it behaves

- A **blocked** agent makes one card per terminal, turn and status report. The card's `id` stays the same across scans while that dialog is up, and `since` is when it was first seen. The card goes stale once its dialog has been gone for 3 seconds.
- A **done** or **idle** agent's finished turn is read once. A turn that ends on a question becomes a question card. An offer to do more ("Want me to add tests too? Let me know.") makes none. Turns already idle at the first scan are skipped.
- **Working** agents and terminals whose program is not an agent never make a card.
- A blocked agent with no report text (Codex, or an agent without a status hook) gets its card id from the dialog on screen, so a second dialog in the same turn is a new card.
- An answer checks the terminal first: still that agent, at the same report, on the same turn. Then it reads the screen again: the exact dialog of the card must still be shown, compared as text from under its top edge (a bare solid `─` rule from the first column of the raw screen line, as Claude Code draws it) to its last option and its wrapped label lines, so the title, the whole diff or command (with its ` │ ` and `╌` lines), the question and every option label count. No line in that range is left out; only the cursor's mark is. The key hints under the options are outside it. The card's options must be the screen's, label for label, and no several-question wizard may be over them. Otherwise nothing is sent and the answer is "stale". A dialog with no top edge, or whose report lists the options in another order than the screen, is never answered by a key. That includes every Codex dialog, which has no top rule and a `›` cursor: Codex cards are answered in the terminal (Open terminal). A wrapped option label is read as one label; on an approval or a decision the pill shows every line under the option. A dialog not fully drawn becomes answerable on a later scan. Then the option's number is pressed. Enter follows only when the dialog is still up 1.5 seconds later and a fresh read shows the same dialog, the cursor on the chosen option and the same turn; when that read differs, Enter is held back and the answer is "partial" (the number went). A failure after the number key started is "partial" too, so the card can't be pressed twice.
- **The panel offers only what the engine would send.** Option pills only on a card whose dialog was read whole (its guard); a Codex card, or a dialog not fully drawn, has only Open terminal. So does an approval or a decision with no body to show, or with words among its options that belong to none (checked again on every scan and right before a key): no Yes on a title alone. "Sent" puts the card in today's history; "partial" too, with "Number sent; check the terminal"; "stale" sends nothing and says "Resolved in terminal", with Open terminal.
- **Keys**, while the panel has the keyboard: 1 to 9 picks that option of the gold card, Enter its main action (the recommended option, else the first; Open terminal; Approve; Approve & merge…, which only opens Hub's own confirmation), Escape dismisses it, Up and Down move. Only a card the person picked (a click, Up or Down) takes keys: none is gold at first, and when the gold card goes, none is gold until the next pick. A held key does nothing more, and Enter and 1 to 9 wait 500 ms after the focus moves. A Hub button sends once: the card says "Sent to Hub" until Hub takes it away.
- **The scan** (`hc read` of each blocked agent) runs every 2 seconds, only while an agent is blocked or the panel shows, and 5 seconds after; never from drawing. The waiting count and today's count go to shared `commissions` (`{ waiting, doneToday }`) when they change; today's count starts again at midnight.
- **Hide names**: the agent's and the space's names are made up, as everywhere else.

## Built from

- `mod.json` (`place: none`, `focusable: true`). The layout: `commissions` first in `panel-body`, and `commissions-watch`, a 0 px block in the work column with props `{ headless: true }`, which keeps the count before the panel is opened.
- `main.js` (the panel and the watcher), `cards.js` (its rules, pure: order, keys, what a card offers, names, today's history), `controls.js` and `alias.js` (tradaonl's shared copies), `sparkle.svg` and `pencil.svg` (Lucide, ISC).
- `parse.js`, `state.js`, `engine.js`, `classify.js`: Agent Ask's `mods/tabs-asks` at commit `ec8fe1a9ab16` (MIT, see `NOTICE`), with OpenCode removed. `terminals.js` links them to Herdr.
- `engine.js`: `scan(agents, readScreen, options) -> Card[]` and `deliver(card, choice, io) -> "sent" | "stale"`, or `"partial"` when the number went but Enter was held back (`io`: `readScreen`, `sendKeys`, `terminal` required; `sendText`, `sleep` optional). `Card = { id, terminal, space, kind, agentName, program, title, options: [{ n, label, recommended }], since, guard }`; `guard` is what `deliver` checks.
- `terminals.js`: `listAgents()` (live `terminals()` with their `agents()` entry, agents only), `readScreen` (`hc read <t> --json`), `sendKeys` (`hc keys <t> <key>`), `sendText` (`hc send --json [--force] <t> <text>`), `scanLive()` and `deliverLive()`.
- `classify.js`: the model classifier, off unless shared `commissions.classify` is `"on"`.

## Watch out

- **Privacy.** A screen holds whatever the agent printed. With classify off (the default) nothing leaves the machine and `exec` is never called. With classify on, `classify.js` sends the last 45 lines (at most 6000 characters) of a blocked agent's screen, or the last 6000 characters of a finished turn's message, with a fixed prompt to `claude -p --model haiku` on this computer, which passes it to the model service that Claude Code is logged in to. The CLI runs from the home folder with no tools (`--tools ""`), no slash commands, no MCP servers and no session kept, first without the person's settings; after a login error once more with them but with their hooks off (`--settings '{"disableAllHooks":true}'`). So text on an agent's screen can't make it act. It runs only when the report and the screen gave no options, or for a finished turn's message.
- **Names.** A card's `agentName` is the agent's real name (a named tab, its title or its program). The panel draws it through `alias.js` while hide names is on.
- The state is in memory: a reload of the mod starts with no cards and reads every turn that is done again.
- `deliver` throws for an option number the card does not have, and for a typed answer without `sendText`.

## Done when

- `node --test packages/commissions/mods/commissions/*.test.mjs` passes: the Claude dialog, permission prompt, Codex question and offer fixtures give the cards above, `deliver` sends nothing to a screen without the dialog, and `cards.test.mjs` covers the order, the scope, the keys, cards without a guard, the three answers of deliver, hide names and the counts.
- `herdr-app check` on the mod passes, and a blocked Claude Code dialog shows as a card with its options, a Codex one with only Open terminal.
