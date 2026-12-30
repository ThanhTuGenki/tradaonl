# Commissions

Part of [tradaonl](../README.md). The questions, decisions and approvals your agents wait on, as cards in one panel, answered with a click. This first part is the engine that finds them and sends the answers. The panel that draws the cards comes next; until then the mod draws nothing.

## What you see

Nothing yet: the view is an empty block and starts no scan. The engine's cards are for the panel:

- **question**: a dialog the agent's status report describes (Claude Code's AskUserQuestion) with its numbered options, one marked recommended when the agent said so; a round of the grilling skill; or a question the agent ended its turn on, with no options (open the terminal to answer).
- **decision**: numbered options read only off the screen, or by the model when classify is on.
- **approval**: a permission prompt or another Yes / No gate.

## How it behaves

- A **blocked** agent makes one card per terminal, turn and status report. The card's `id` stays the same across scans while that dialog is up, and `since` is when it was first seen. The card goes stale once its dialog has been gone for 3 seconds.
- A **done** or **idle** agent's finished turn is read once. A turn that ends on a question becomes a question card. An offer to do more ("Want me to add tests too? Let me know.") makes none. Turns already idle at the first scan are skipped.
- **Working** agents and terminals whose program is not an agent never make a card.
- A blocked agent with no report text (Codex, or an agent without a status hook) gets its card id from the dialog on screen, so a second dialog in the same turn is a new card.
- An answer checks the terminal first: still that agent, at the same report, on the same turn. Then it reads the screen again: the exact dialog of the card must still be shown, compared as text from under its top edge (a bare solid `─` rule from the first column of the raw screen line, as Claude Code draws it) to its last option and its wrapped label lines, so the title, the whole diff or command (with its ` │ ` and `╌` lines), the question and every option label count. No line in that range is left out; only the cursor's mark is. The key hints under the options are outside it. The card's options must be the screen's, label for label, and no several-question wizard may be over them. Otherwise nothing is sent and the answer is "stale". A dialog with no top edge, or whose report lists the options in another order than the screen, is never answered by a key. That includes every Codex dialog, which has no top rule and a `›` cursor: Codex cards are answered in the terminal (Open terminal). A dialog not fully drawn becomes answerable on a later scan. Then the option's number is pressed. Enter follows only when the dialog is still up 1.5 seconds later and a fresh read shows the same dialog, the cursor on the chosen option and the same turn; when that read differs, Enter is held back and the answer is "partial" (the number went).

## Built from

- `mod.json` (`place: none`), `main.js` (the empty view).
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

- `node --test packages/commissions/mods/commissions/*.test.mjs` passes: the Claude dialog, permission prompt, Codex question and offer fixtures give the cards above, and `deliver` sends nothing to a screen without the dialog.
- `herdr-app check` on the mod passes.
