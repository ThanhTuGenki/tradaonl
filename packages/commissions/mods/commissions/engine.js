// Ported from Agent Ask (sachin-philip/herdr-agent-ask@ec8fe1a9ab16, mods/tabs-asks/engine.js and
// the delivery path of mods/asks/main.js, MIT).
// Changes in tradaonl: the Engine class's tick, enrich, checkTurn and understand are one async
// scan(agents, readScreen) over records the caller hands in, so it has no `herdr` import and no
// timers; the panel's answer() is deliver(card, choice, io). OpenCode is gone (syncOpencode,
// setRequests, checkSession), and so are toasts, the error ("stopped") cards, the missing-CLI
// notice, the decisions log and asks.json. The classifier is off unless the setting says "on"
// (classify.js); while off, a finished turn's prose question becomes a card with no options
// unless it is only an offer (parse.js offerOnly). scan returns Card objects for the panel.
import { parseScreen, parseReport, parseLastMessage, parseGrill, normalize, lastQuestion, offerOnly } from "./parse.js";
import { defaultStore, trim, hash, statusOf, reportOf, msgOf, agentName, wizardOn, isAgent, stillAsking, stillIdle } from "./state.js";
import { makeClassifier } from "./classify.js";

const GONE_MS = 3000;
const OPTION = /^\s*([>❯]\s*)?(\d{1,2})\.\s+(.*?)\s*$/;
// The dialog's top edge, tested on the raw screen line: a bare solid rule from the first column,
// at least 20 wide, as Claude Code draws across the terminal above every dialog (a box's top
// corner is allowed). A dashed ╌ rule (the frame around a diff or a command), an indented rule
// and a ` │ ───` line inside a command are content, never the edge.
const BORDER = /^[╭┌]?─{20,}[╮┐]?\s*$/;
const MAX_DIALOG = 200;
export const squash = (s) => String(s ?? "").replace(/\s+/g, " ").trim();

// tradaonl: the dialog at the bottom of a screen as one string: every raw line from under its
// top edge down to the last option and the indented lines under it (a wrapped label),
// whitespace squashed and blank lines left out. Nothing in that range is filtered: the title,
// the command or diff with its ` │ ` and ╌ lines, the question and the options all count, so
// two dialogs that differ anywhere are two strings. Only the cursor's mark on the options is
// dropped. The key-hint line under the options is outside the range. The run of options is
// the one parseScreen() picks (the last one numbered from 1, after `│` borders come off).
// null, so nothing can be pressed, when no options are shown, no raw top edge is found or the
// dialog is taller than MAX_DIALOG lines.
export function dialogText(text) {
  const r = dialogRange(text);
  if (!r) return null;
  const out = [];
  for (let i = r.top + 1; i <= r.end; i++) {
    const m = r.best.at.get(i);
    const line = squash(m ? `${m[2]}. ${m[3]}` : r.raw[i]);
    if (line) out.push(line);
  }
  return out.join("\n");
}

// The dialog's lines and where its parts are: `raw` (the screen's lines), `top` (its top edge),
// `best` (the run of options: start, end, the matches by line) and `end` (the last line of the
// options, wrapped labels included). null as dialogText() says.
function dialogRange(text) {
  const raw = (text ?? "").replace(/\r/g, "").split("\n");
  const lines = raw.map((l) => l.replace(/^\s*│\s?/, "").replace(/\s*│\s*$/, ""));
  let run = null, best = null;
  for (let i = 0; i < lines.length; i++) {
    const m = OPTION.exec(lines[i]);
    if (!m) continue;
    const n = Number(m[2]);
    if (run && n === run.count + 1) { run.count = n; run.end = i; run.at.set(i, m); continue; }
    run = n === 1 ? { start: i, end: i, count: 1, at: new Map([[i, m]]) } : null;
    if (run) best = run;
  }
  if (!best) return null;
  let top = -1;
  for (let i = best.start - 1; i >= 0 && best.start - i <= MAX_DIALOG; i--) if (BORDER.test(raw[i])) { top = i; break; }
  if (top < 0) return null;
  let end = best.end;
  while (end + 1 < lines.length && /^\s{4,}\S/.test(raw[end + 1]) && !OPTION.test(lines[end + 1])) end++;
  if (end - top > MAX_DIALOG) return null;
  return { raw, lines, top, best, end };
}

// tradaonl: what the card shows of a dialog before anything is pressed (none of it is the guard,
// which stays dialogText()).
// `body`: every line the dialog shows above its options, verbatim: the tool line, the file, Claude's
// description, the command or the diff, the question. Only the command's `│` gutter, the dashed
// ╌ frame lines around it, blank lines at either end or two in a row, and the indent all lines share come off. It
// is what the person reads before approving, so nothing in it is left out because the brief or the
// title says it too: those are conveniences, and get cut where they don't fit.
// `brief`: the tool's name and the first line of the command (Bash), or of what it acts on (the
// file), as in "Bash · cat > plan.txt"; a leading mark ("☐") is skipped.
// `labels`: each option's whole text by number: its line and every line under it, joined, as an
// approval or a decision draws it (parseScreen keeps a line that starts with a capital apart, as
// AskUserQuestion's description; here nothing under an option is left out).
// `loose`: words in the options' part of the dialog that are under no option: a line flush to the
// left between options, or one right under the last option that the dialog's range left out. Such
// a card shows only Open terminal.
// All empty where dialogText() is null: nothing to show, so the card can't be answered either.
const DASHED = /^\s*╌{3,}\s*$/;
const RULE_LINE = /^[\s─╌═━]+$/;
const NOTHING = { body: null, brief: null, labels: null, loose: false };
export function dialogParts(text) {
  const r = dialogRange(text);
  if (!r) return NOTHING;
  // The options' whole text.
  const labels = {};
  let loose = false, n = null;
  for (let i = r.best.start; i <= r.end; i++) {
    const m = r.best.at.get(i);
    if (m) { n = Number(m[2]); labels[n] = m[3].trim(); continue; }
    const l = r.lines[i];
    if (!l.trim() || RULE_LINE.test(l)) continue;
    if (/^\s{2,}\S/.test(l)) labels[n] = `${labels[n]} ${l.trim()}`;
    else loose = true;
  }
  for (let i = r.end + 1; i < r.lines.length && r.lines[i].trim(); i++) loose = true;

  // Above the options.
  const rows = [];
  let inCode = false;
  for (let i = r.top + 1; i < r.best.start; i++) {
    const l = r.raw[i].replace(/\s+$/, "");
    // The dashed frame around a command or a diff is Claude's drawing, not the dialog's words (and
    // at a narrow width it would be rows of dashes); a ─ line inside the gutter is the command's.
    if (DASHED.test(l)) { inCode = !inCode; continue; }
    // The gutter comes off, the indent before it stays: the command lines up with the lines above.
    rows.push({ line: l.replace(/^(\s*)│ ?/, "$1"), code: inCode });
  }
  const filled = (e) => Boolean(e.line.trim());
  const words = rows.filter(filled).map((e) => e.line.trim());
  if (!words.length) return { ...NOTHING, labels, loose };
  const tool = words[0].split(/\s+/).find((w) => /\p{L}/u.test(w)) ?? "";
  const code = rows.filter((e) => e.code && filled(e));
  const header = rows.filter((e) => !e.code && filled(e)).map((e) => e.line.trim());
  const what = tool === "Bash" ? code[0]?.line.trim() : header[1] && !/\?$/.test(header[1]) ? header[1] : code[0]?.line.trim();
  // No command or diff (a decision read off the screen): its first line, less a leading mark.
  const brief = !code.length ? words[0].replace(/^[^\p{L}\p{N}]+/u, "") || null : tool ? (what ? `${tool} · ${what}` : tool) : null;
  return { body: shape(rows.map((e) => e.line)), brief, labels, loose };
}

// Lines without blank ones at either end or two in a row, and without the indent they all share;
// null when nothing is left.
export function shape(lines) {
  const out = [...lines];
  while (out.length && !out[0].trim()) out.shift();
  while (out.length && !out.at(-1).trim()) out.pop();
  const squeezed = out.filter((l, i) => l.trim() || out[i - 1]?.trim());
  if (!squeezed.length) return null;
  const indent = Math.min(...squeezed.filter((l) => l.trim()).map((l) => /^ */.exec(l)[0].length));
  return squeezed.map((l) => l.slice(indent)).join("\n");
}
export const dialogKey = (text) => { const d = dialogText(text); return d == null ? null : hash(d); };

// The card's options are what the screen shows under the same numbers, label for label.
const optionsOnScreen = (options, text) => {
  const shown = parseScreen(text).options;
  return options.length > 0 && options.every((o) => shown.some((x) => x.n === o.n && squash(x.label) === squash(o.label)));
};
// What deliver() needs to find again before it presses anything: the whole dialog's text, and
// only when the card's options are the screen's (a report whose options do not line up with the
// screen, or a dialog not fully drawn yet, leaves it null: no keypress answers that card).
function keyFor(ask, text) {
  if (ask.wizard) return null;
  const d = dialogText(text);
  return d != null && optionsOnScreen(ask.options ?? [], text) ? d : null;
}

// The body a card shows: none for a several-question wizard (the card sends nobody to it).
const shownBody = (ask, text) => (ask.wizard ? { body: null, brief: null, labels: null, loose: false } : dialogParts(text));

const programOf = (t) => {
  const p = t.agent?.program ?? t.program;
  return p ? { key: p.key, name: p.name, icon: p.icon ?? null, tint: Boolean(p.tint), agent: p.agent !== false } : null;
};
const appOf = (t) => reportOf(t)?.app ?? t.agent?.app ?? t.app ?? null;

function baseAsk(t, id, now) {
  const agent = t.agent ?? null;
  return {
    id, address: t.address, pane: agent?.pane ?? null, space: agent?.space ?? t.labels?.["herdr.space"] ?? null,
    space_name: agent?.space_name ?? (t.labels?.where ?? "").split(" / ")[0] ?? "",
    agent: agentName(agent, t), program: programOf(t), app: appOf(t), turn: t.turn ?? 0, msg: msgOf(t),
    detected_at: now, state: "pending", options: [], recommended: null, context: "", source: "none", confidence: 0,
  };
}

// Agent Ask's enrich(): read the screen for numbering, the question line and context; ask a
// model only when the report said nothing usable.
async function enrich(ask, text, classify) {
  const parsed = parseScreen(text);
  const patch = { context: parsed.context };
  const tabs = wizardOn(text);
  if (tabs) {
    // Several questions in one dialog: the report only knows the first, so no option on the
    // card would be safe to press. The card says so and opens the terminal.
    return { ...patch, kind: "DECISION", wizard: true, options: [], recommended: null,
      question: `${tabs.length} questions in one dialog: ${tabs.join(" · ")}. Answer them in the terminal.` };
  }
  if (ask.source === "report") {
    // Keep the report's words; take the screen's numbering, question line and details when they line up.
    if (ask.options.length && parsed.options.length >= ask.options.length && ask.options.every((o, i) => parsed.options[i].label.startsWith(o.label.slice(0, 12)))) {
      patch.options = ask.options.map((o, i) => ({ ...o, n: parsed.options[i].n, detail: parsed.options[i].detail }));
    } else if (!ask.options.length && parsed.options.length) {
      patch.options = parsed.options;
    }
    if (parsed.question && ask.kind === "APPROVAL") patch.question = `${parsed.question} ${ask.question}`.trim();
  } else if (parsed.options.length) {
    patch.options = parsed.options; patch.source = "screen"; patch.confidence = 0.7;
    patch.kind = parsed.options.some((o) => /^yes\b/i.test(o.label)) && parsed.options.some((o) => /^no\b/i.test(o.label)) ? "APPROVAL" : "DECISION";
    if (parsed.question) patch.question = parsed.question;
  }
  if (ask.source !== "report" && !patch.options?.length) {
    const model = await classify(text, ask);
    if (model) {
      const seen = model.options.filter((o) => text.includes(o));
      if (seen.length === model.options.length && model.confidence >= 0.6) {
        patch.kind = model.kind; patch.question = model.question || patch.question || ask.question; patch.context = model.context || patch.context;
        if (!patch.options?.length && !ask.options.length) patch.options = model.options.map((label, i) => ({ n: parsed.options[i]?.n ?? i + 1, label, detail: "" }));
        patch.recommended = model.recommended; patch.source = patch.source === "screen" ? "screen+model" : "model"; patch.confidence = model.confidence;
      } else { patch.kind = "UNCLEAR"; }
    }
  }
  if (patch.kind !== "UNCLEAR" && !(patch.options?.length ?? ask.options.length) && (patch.kind ?? ask.kind) !== "QUESTION" && ask.source !== "report") patch.kind = "UNCLEAR";
  return patch;
}

// Agent Ask's understand(): the card fields for a message that asks the person something, or null.
async function understand(message, ask, classify, on) {
  const numbered = (labels) => labels.map((label, i) => ({ n: i + 1, label, detail: "" }));
  const round = parseGrill(message).map((q) => ({ ...q, options: numbered(q.options) }));
  if (round.length) {
    const [q] = round, single = round.length === 1;
    return { kind: "QUESTION", question: single ? [q.text, q.detail].filter(Boolean).join("\n") : `${round.length} questions: ${round.map((x) => x.text).join(" · ")}`,
      options: single ? q.options : [], recommended: single ? q.recommended : null, context: "", source: "grill", confidence: 1 };
  }
  if (!on) {
    // tradaonl: no model. A real question is a card with no options (the panel offers Open
    // terminal); an offer to do more is none.
    if (offerOnly(message)) return null;
    const question = lastQuestion(message);
    return question ? { kind: "QUESTION", question, options: [], recommended: null, context: "", source: "screen", confidence: 0.5 } : null;
  }
  const model = normalize(await classify(message, { ...ask, msg: "" }, "message"));
  if (!model || !model.asks || model.confidence < 0.6) return null;
  return { kind: "QUESTION", question: model.question, options: numbered(model.options), recommended: model.recommended,
    context: model.context, source: "model", confidence: model.confidence };
}

// The three card kinds of the panel. A dialog the status report describes (AskUserQuestion) and
// a grilling round are the agent's questions; numbered choices read only off the screen or by
// the model are decisions; a permission or yes/no gate is an approval. UNCLEAR makes no card.
function kindOf(ask) {
  if (ask.kind === "APPROVAL") return "approval";
  if (ask.kind === "QUESTION") return "question";
  if (ask.kind === "DECISION") return ask.source === "report" || ask.source === "grill" || ask.wizard ? "question" : "decision";
  return null;
}

export function toCard(ask) {
  const kind = kindOf(ask);
  if (!kind) return null;
  // Codex draws "? Allow command?": the mark is not part of the question.
  const title = String(ask.question ?? "").replace(/^\?\s+/, "");
  const plainSpoken = kind === "approval" || kind === "decision";
  return {
    id: ask.id, terminal: ask.address, space: ask.space, kind, agentName: ask.agent, program: ask.program,
    title, body: ask.body ?? null, brief: ask.brief ?? null, loose: Boolean(ask.loose),
    // `full`: an approval's or a decision's option as the screen shows it, every line under it
    // joined (what the pill says); `label` stays what the guard compares.
    options: (ask.options ?? []).map((o, i) => ({ n: o.n, label: o.label, recommended: i === ask.recommended || /\(recommended\)/i.test(o.label),
      ...(plainSpoken && ask.labels?.[o.n] ? { full: ask.labels[o.n] } : {}) })),
    since: ask.detected_at,
    // For deliver(): what must still be on the terminal for an answer to go there.
    guard: { delivery: ask.delivery ?? "dialog", msg: ask.msg, turn: ask.turn, app: ask.app, message: ask.message_hash ?? null, screen: ask.screen ?? null, wizard: Boolean(ask.wizard) },
  };
}


// One classifier per module, built again only when the setting (or the exec or cwd it runs with)
// changes, so what it learns persists across scans: `backend` (`claude --version`, asked once) and
// `needsSettings` (after an auth error, every later call goes straight to the retry's flags).
const CLASSIFIER = { key: null, exec: null, value: null };
export function classifierFor(setting, exec, cwd) {
  const key = `${setting}\n${cwd ?? ""}`;
  if (CLASSIFIER.value && CLASSIFIER.key === key && CLASSIFIER.exec === exec) return CLASSIFIER.value;
  Object.assign(CLASSIFIER, { key, exec, value: makeClassifier({ setting, exec, cwd }) });
  return CLASSIFIER.value;
}

/**
 * One pass over the live agents. `agents`: terminals() records (address, state, status, report,
 * turn, program) with their agents() entry under `agent`. `readScreen(address, {lines})` gives the
 * terminal's text or null. Options: `now`, `classify` ("on" or anything else = off), `exec`
 * (for the classifier), `store` (tests). Returns the pending cards, newest first.
 */
export async function scan(agents, readScreen, { now = Date.now(), classify = "off", exec = null, cwd, store = defaultStore() } = {}) {
  const on = classify === "on";
  const classifier = classifierFor(on ? "on" : "off", exec, cwd);
  const live = (agents ?? []).filter(isAgent);
  const byAddress = new Map(live.map((t) => [t.address, t]));
  const s = store;

  // Blocked agents: one card per (terminal, turn, report). tradaonl: with no report text
  // (Codex, an agent without a hook), the dialog on screen tells two dialogs of a turn apart.
  // A terminal shows one dialog at a time, so it has at most one pending dialog card: the one this
  // scan found. Its other pending dialog cards go stale (never delivered). A redraw at another zoom
  // or width rewraps the dialog and gives it a new id; going back revives the first card (below),
  // and before Task 15 the second one stayed pending beside it, so the waiting count grew.
  const staleOthers = (address, id) => {
    for (const a of s.asks) {
      if (a.address !== address || a.id === id || a.state !== "pending" || a.delivery === "send") continue;
      a.state = "stale"; a.note = "Resolved in terminal"; a.ended_at = now; delete a.gone_since;
    }
  };
  for (const t of live) {
    if (statusOf(t) !== "blocked") continue;
    let text = null;
    const read = async () => { if (text === null) { try { text = (await readScreen(t.address)) ?? ""; } catch { text = ""; } } return text; };
    const msg = msgOf(t);
    const id = msg ? `${t.address}:${t.turn ?? 0}:${hash(msg)}` : `${t.address}:${t.turn ?? 0}:s${dialogKey(await read()) ?? "none"}`;
    const known = s.asks.find((a) => a.id === id);
    if (known) {
      // Marked stale while the dialog is in fact still up (a slow report): bring it back.
      if (known.state === "stale") { known.state = "pending"; known.note = null; delete known.ended_at; }
      if (known.state === "pending") { known.seen_at = now; staleOthers(t.address, id); }
      // tradaonl: words that turn up among the options under none of them make the card blind at
      // once, before anyone presses it.
      if (known.state === "pending" && known.delivery !== "send" && !known.wizard) known.loose = dialogParts(await read()).loose;
      // tradaonl: the dialog was not fully drawn when the card was made: read it again (no
      // model this time) until the card can be answered.
      if (known.state === "pending" && known.screen == null && known.base) {
        const screen = await read();
        Object.assign(known, known.base, await enrich({ ...known, ...known.base }, screen, async () => null));
        known.screen = keyFor(known, screen);
        Object.assign(known, shownBody(known, screen));
      }
      continue;
    }
    for (const a of s.asks) if (a.address === t.address && a.state === "pending") { a.state = "stale"; a.note = "Resolved in terminal"; a.ended_at = now; delete a.gone_since; }
    const parsed = parseReport(reportOf(t));
    const base = { kind: parsed?.kind ?? "UNCLEAR", question: parsed?.question ?? "", options: parsed?.options ?? [],
      recommended: parsed?.recommended ?? null, source: parsed?.source ?? "none", confidence: parsed ? 1 : 0 };
    const ask = { ...baseAsk(t, id, now), ...base, screen: null, seen_at: now };
    if (ask.kind !== "STOPPED") {
      const screen = await read();
      Object.assign(ask, await enrich(ask, screen, classifier));
      ask.base = base;
      ask.screen = keyFor(ask, screen);
      Object.assign(ask, shownBody(ask, screen));
    }
    s.asks.unshift(ask);
  }

  // A card goes stale only when its dialog has been gone for 3 s, and never while nothing is listed.
  if (live.length) for (const a of s.asks) {
    if (a.state !== "pending") continue;
    const t = byAddress.get(a.address);
    const gone = !t ? "Agent closed"
      : a.delivery === "send" ? (stillIdle(a, t) ? null : "Answered in terminal")
      : stillAsking(a, t) ? null : "Resolved in terminal";
    if (!gone) { delete a.gone_since; continue; }
    a.gone_since ??= now;
    if (now - a.gone_since >= GONE_MS) { a.state = "stale"; a.note = gone; a.ended_at = now; delete a.gone_since; }
  }

  // Finished turns: a turn the agent ended in prose may still be a question for the person.
  // Each (address, turn) is read once; the first pass skips turns already idle when we started.
  const checked = new Set(s.checked);
  for (const t of live) {
    const st = statusOf(t);
    if (st !== "done" && st !== "idle") continue;
    const key = `${t.address}:p:${t.turn ?? 0}`;
    if (checked.has(key) || s.asks.some((a) => a.id === key)) continue;
    checked.add(key); s.checked.push(key);
    if (!s.started && st === "idle") continue;
    let text = "";
    try { text = (await readScreen(t.address, { lines: 100 })) ?? ""; } catch { continue; }
    const { message, hasQuestion } = parseLastMessage(text, appOf(t));
    if (!hasQuestion || message.length < 8) continue;
    // Not questions for the person: a login prompt or an API error the agent printed.
    if (/API Error|Please run \/login|rate limit/i.test(message)) continue;
    const fields = await understand(message, { app: appOf(t), program: programOf(t) }, classifier, on);
    if (!fields) continue;
    if (s.asks.some((a) => a.id === key)) continue;
    s.asks.unshift({ ...baseAsk(t, key, now), msg: "", delivery: "send", message_hash: hash(message), ...fields });
  }
  s.started = true;
  trim(s, now);
  return onePerTerminal(s.asks.filter((a) => a.state === "pending")).map(toCard).filter(Boolean);
}

// The pending list with at most one dialog card per terminal: the one seen last (a prose card,
// delivery "send", is kept as it is). The loop above already keeps it so; this holds the waiting
// count to it whatever the store holds.
function onePerTerminal(asks) {
  const last = new Map();
  for (const a of asks) {
    if (a.delivery === "send") continue;
    const b = last.get(a.address);
    if (!b || (a.seen_at ?? a.detected_at ?? 0) > (b.seen_at ?? b.detected_at ?? 0)) last.set(a.address, a);
  }
  return asks.filter((a) => a.delivery === "send" || last.get(a.address) === a);
}

// Is the card's dialog still what the screen shows? The exact same dialog (dialogText, compared
// as the whole string, not a hash), each of the card's options under its number with the same
// label, and no several-question wizard over it. A prose question: the same last message.
function stillShown(card, text) {
  if (card.guard.delivery === "send") {
    const { message } = parseLastMessage(text, card.guard.app);
    return Boolean(card.guard.message) && hash(message) === card.guard.message;
  }
  if (wizardOn(text) || !card.options.length || typeof card.guard.screen !== "string") return false;
  // tradaonl: and no words among the options that belong to none of them (the card could not have
  // shown them).
  return dialogText(text) === card.guard.screen && optionsOnScreen(card.options, text) && !dialogParts(text).loose;
}
// The terminal is still that agent at that dialog (or, a prose question, idle on that turn),
// and its turn has not moved on.
function sameTerminal(card, t) {
  const ask = { msg: card.guard.msg, turn: card.guard.turn };
  const here = card.guard.delivery === "send" ? stillIdle(ask, t) : stillAsking(ask, t);
  return here && (t.turn ?? 0) <= (card.guard.turn ?? 0);
}

/**
 * Answer a card. `choice`: an option number, or `{ text }` for a typed answer. `io`:
 * `readScreen(address)`, `sendKeys(address, key)`, `terminal(address)` (the live record:
 * required, with none nothing is sent), optional `sendText(address, text)` and `sleep(ms)`
 * (to press Enter after the number when the dialog stays up).
 * "sent": the answer went. "stale": the card's dialog is gone or changed; nothing was sent and
 * the card is closed. "partial": sending the number failed part way (the card is closed, since the
 * key may have gone), or (with `sleep`) the number went, then the dialog was still
 * up but no longer the card's dialog with the cursor on that option, so Enter was held back;
 * the card counts as answered ("Number sent; Enter held back"), look at the terminal.
 */
export async function deliver(card, choice, io, store = defaultStore()) {
  const { readScreen, sendKeys, sendText, terminal, sleep } = io ?? {};
  const settle = (state) => {
    const a = store.asks.find((x) => x.id === card?.id);
    const at = Date.now();
    if (a) Object.assign(a, state === "sent" ? { state: "delivered", answered_at: at }
      : state === "partial" ? { state: "delivered", answered_at: at, note: "Number sent; Enter held back" }
      : { state: "stale", note: "Resolved in terminal", ended_at: at });
    return state;
  };
  const look = async () => { try { return await terminal(card.terminal); } catch { return null; } };
  const screen = async () => { try { return await readScreen(card.terminal); } catch { return null; } };
  if (!card?.guard || card.program?.agent === false || typeof terminal !== "function") return settle("stale");
  if (!sameTerminal(card, await look())) return settle("stale");
  const text = await screen();
  if (text == null || !stillShown(card, text)) return settle("stale");

  const prose = card.guard.delivery === "send";
  const option = typeof choice === "number" ? card.options.find((o) => o.n === choice) : null;
  if (typeof choice === "number" && !option) throw new Error(`No option ${choice} on this card`);
  // Typed text only on a prose card (delivery "send"): a numbered dialog takes keys, never text.
  if (typeof choice === "object" && !prose) throw new Error("Typed answers go only to a prose card");
  if (prose || typeof choice === "object") {
    const message = typeof choice === "object" ? String(choice?.text ?? "") : option.label.replace(/\s*\(recommended\)\s*$/i, "");
    if (!message) throw new Error("Nothing to send");
    if (typeof sendText !== "function") throw new Error("sendText is needed for a typed answer");
    await sendText(card.terminal, message, { force: !prose });
    return settle("sent");
  }
  // tradaonl: from here on the number may have gone, so a failure (the key itself, a sleep, a
  // read, Enter) closes the card as "partial", never leaves it to be pressed again.
  try {
    await sendKeys(card.terminal, String(option.n));
    // Claude Code selects on the number alone; another dialog may want Enter. Upstream pressed it
    // when the status report was unchanged after a moment. tradaonl also reads the screen again
    // and presses Enter only on the same dialog, with the cursor on the chosen option and the
    // turn not moved on; otherwise Enter could confirm a different dialog.
    if (sleep) {
      let t = null, still = true;
      for (let waited = 0; waited < 1500 && still; waited += 400) {
        await sleep(400);
        t = await look();
        still = stillAsking({ msg: card.guard.msg }, t);
      }
      if (still) {
        const now = await screen();
        const ok = now != null && !wizardOn(now) && stillShown(card, now) && parseScreen(now).cursor === option.n && (t.turn ?? 0) <= (card.guard.turn ?? 0);
        if (!ok) return settle("partial");
        await sendKeys(card.terminal, "enter");
      }
    }
  } catch {
    return settle("partial");
  }
  return settle("sent");
}
