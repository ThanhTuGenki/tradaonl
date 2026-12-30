# Commissions

Notes for agents on the mod in `packages/commissions/mods/commissions/`. The index and what holds for every mod are in `AGENTS.md`.

Agents' pending questions, decisions and approvals as cards. This part is the engine, ported from Agent Ask (`sachin-philip/herdr-agent-ask`, mod `tabs-asks`, commit `ec8fe1a9ab165ce56761cae6c45698c088491958`, MIT: `LICENSES/herdr-agent-ask.txt`, `NOTICE`), with OpenCode removed. The panel that draws the cards is a later step; until then `main.js` draws an empty block and starts nothing. Only Claude Code and Codex are read.

## What is where

- `mod.json`: `place: none`, so Herdr docks no copy by itself.
- `main.js`: the empty view. It imports `terminals.js` so `herdr-app check` loads the engine.
- `parse.js`: upstream's pure parsers, unchanged: `parseScreen` (numbered options, cursor, question line), `parseReport` (Claude Code's status report), `parseLastMessage` / `parseClaudeMessage` / `parseCodexMessage` (a finished turn's words), `parseGrill`, `normalize`, `SCHEMA`. tradaonl adds `lastQuestion` and `offerOnly` at the end.
- `state.js`: upstream's helpers (`hash`, `statusOf`, `reportOf`, `msgOf`, `agentName`, `wizardOn`, `declinedOn`, `stillAsking`, `stillIdle`) and an in-memory store (`asks`, `checked`, `started`). No `herdr` import; nothing is written to shared state or files.
- `engine.js`: `scan(agents, readScreen, { now, classify, exec, store })` returns the pending cards, newest first; `deliver(card, choice, io)` answers one. Upstream's `tick`, `enrich`, `checkTurn` and `understand` are inside `scan`, upstream's panel `answer()` is `deliver`. No `herdr` import, so the tests run it with plain Node.
- `classify.js`: `makeClassifier({ setting, exec })`, upstream's prompts and its Claude CLI call. Codex and OpenCode backends, the missing-CLI notice and the debug log are gone; the CLI is found with `claude --version`, not `sh`.
- `terminals.js`: the Herdr side: `listAgents()`, `readScreen` (`hc read --json`, `--lines 100` for a finished turn), `sendKeys` (`hc keys`), `sendText` (`hc send --json`, `--force` into a dialog), `classifySetting()`, `scanLive()`, `deliverLive(card, choice, sleep)`. Upstream's `terminals.js` (a tab bar) is not ported.
- `fixtures/`: screens for the tests. `claude-dialog.txt` and `codex-question.txt` are upstream's; `claude-permission.txt` and `claude-offer.txt` are tradaonl's.
- Tests: `parse.test.mjs`, `engine.test.mjs` (`node --test packages/commissions/mods/commissions/*.test.mjs`).

The card: `{ id, terminal, space, kind: "question" | "decision" | "approval", agentName, program: { key, name, icon, tint, agent }, title, options: [{ n, label, recommended }], since, guard }`. Upstream's kinds map as: `APPROVAL` to approval; `QUESTION` to question; `DECISION` to question when it came from the status report, a grilling round or a wizard, else decision; `UNCLEAR` and `STOPPED` to no card.

State: the store in `state.js`, one per loaded module, lost on a reload. The setting: shared `commissions.classify`, `"on"` or off (absent, anything else).

## Behavior to preserve

- **Classify is off by default** (Global Constraints of the Fantasy Glass plan). While off, `exec` is never called and no screen text goes to a model; `engine.test.mjs` checks every path. Only `"on"` turns it on. With it on, the prompt and the last 45 screen lines (6000 characters at most), or a finished turn's last 6000 characters, go to the local `claude -p --model haiku` with the person's MCP servers and settings off (on again once after an auth error). Say so in RECIPE.md when that changes.
- **An answer never goes to the wrong terminal or a closed dialog** (Review Focus 1). `deliver` reads the screen again just before sending. The card's numbered options must still be shown, by number and label (the first 12 characters, as upstream matches report and screen), with no several-question wizard bar over them; a prose card needs the same last message (by hash). With a `terminal` lookup it also needs the same agent, blocked with the same status report (a prose card: idle or done on the same turn). Otherwise it returns `"stale"`, marks the card stale and sends nothing. `deliverLive` always passes the lookup.
- **Never type into a terminal whose program is not an agent.** `isAgent` in `state.js` takes a live terminal with an `agents()` entry or a program marked `agent`, and never one whose program says `agent: false`. `scan` and `deliver` both check it.
- **Card identity.** A blocked card's `id` is `<terminal>:<turn>:<hash of the status report>`, a finished turn's `<terminal>:p:<turn>`: the same across scans for the same dialog, so the panel can keep its selection on it. `since` is when it was first seen and does not move. A card whose dialog is gone stays 3 seconds before it goes stale (a slow report, a reload), and comes back if the dialog does.
- **Keys.** The option's number is pressed; Enter follows only when, with a `sleep` and a `terminal` lookup, the same dialog is still up after 1.5 seconds (Claude Code selects on the number alone). Upstream's order.
- **Offers are not questions.** With classify off, a finished turn becomes a card when it ends on a question, unless every question sentence is an offer (`offerOnly`: "let me know", "anything else", "want me to", "would you like me to", "shall I", "should I also", and none with " or "). Its title is the last question sentence (`lastQuestion`), and it has no options.
- **Hide names.** `agentName` is the agent's real name (upstream's `agentName`: a named tab, the terminal's title, else the program). The panel aliases it with `alias.js` when it draws it; the engine never does.
- The first scan skips turns already idle (upstream), so a reload does not turn old questions into cards; it does read turns that are `done`.

Tried: the Node tests and `herdr-app check`. Not tried in a running window: a scan of real agents, keys sent to a real dialog, classify on with the real CLI.
