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
  return {
    id: ask.id, terminal: ask.address, space: ask.space, kind, agentName: ask.agent, program: ask.program,
    title: ask.question ?? "",
    options: (ask.options ?? []).map((o, i) => ({ n: o.n, label: o.label, recommended: i === ask.recommended || /\(recommended\)/i.test(o.label) })),
    since: ask.detected_at,
    // For deliver(): what must still be on the terminal for an answer to go there.
    guard: { delivery: ask.delivery ?? "dialog", msg: ask.msg, turn: ask.turn, app: ask.app, message: ask.message_hash ?? null, wizard: Boolean(ask.wizard) },
  };
}

/**
 * One pass over the live agents. `agents`: terminals() records (address, state, status, report,
 * turn, program) with their agents() entry under `agent`. `readScreen(address, {lines})` gives the
 * terminal's text or null. Options: `now`, `classify` ("on" or anything else = off), `exec`
 * (for the classifier), `store` (tests). Returns the pending cards, newest first.
 */
export async function scan(agents, readScreen, { now = Date.now(), classify = "off", exec = null, store = defaultStore() } = {}) {
  const on = classify === "on";
  const classifier = makeClassifier({ setting: on ? "on" : "off", exec });
  const live = (agents ?? []).filter(isAgent);
  const byAddress = new Map(live.map((t) => [t.address, t]));
  const s = store;

  // Blocked agents: one card per (terminal, turn, report).
  for (const t of live) {
    if (statusOf(t) !== "blocked") continue;
    const id = `${t.address}:${t.turn ?? 0}:${hash(msgOf(t))}`;
    const known = s.asks.find((a) => a.id === id);
    if (known) {
      // Marked stale while the dialog is in fact still up (a slow report): bring it back.
      if (known.state === "stale") { known.state = "pending"; known.note = null; delete known.ended_at; }
      continue;
    }
    for (const a of s.asks) if (a.address === t.address && a.state === "pending") { a.state = "stale"; a.note = "Resolved in terminal"; a.ended_at = now; }
    const parsed = parseReport(reportOf(t));
    const ask = { ...baseAsk(t, id, now), kind: parsed?.kind ?? "UNCLEAR", question: parsed?.question ?? "", options: parsed?.options ?? [],
      recommended: parsed?.recommended ?? null, source: parsed?.source ?? "none", confidence: parsed ? 1 : 0 };
    if (ask.kind !== "STOPPED") {
      let text = "";
      try { text = (await readScreen(t.address)) ?? ""; } catch {}
      Object.assign(ask, await enrich(ask, text, classifier));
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
  return s.asks.filter((a) => a.state === "pending").map(toCard).filter(Boolean);
}

// Is the card's dialog still what the screen shows? Same numbered options, in place, and no
// several-question wizard over it. A prose question: the same last message on the same turn.
function stillShown(card, text) {
  if (card.guard.delivery === "send") {
    const { message } = parseLastMessage(text, card.guard.app);
    return Boolean(card.guard.message) && hash(message) === card.guard.message;
  }
  if (wizardOn(text) || !card.options.length) return false;
  const shown = parseScreen(text).options;
  return shown.length >= card.options.length && card.options.every((o) => {
    const s = shown.find((x) => x.n === o.n);
    return Boolean(s) && s.label.startsWith(o.label.slice(0, 12));
  });
}

/**
 * Answer a card. `choice`: an option number, or `{ text }` for a typed answer. `io`:
 * `readScreen(address)`, `sendKeys(address, key)`, optional `sendText(address, text)`,
 * optional `terminal(address)` (the live record, to check it is still that agent at that
 * dialog) and `sleep(ms)` (to press Enter after the number when the dialog stays up).
 * Re-reads the screen first: "stale" and nothing sent when the dialog is gone.
 */
export async function deliver(card, choice, io, store = defaultStore()) {
  const { readScreen, sendKeys, sendText, terminal, sleep } = io ?? {};
  const settle = (state) => {
    const a = store.asks.find((x) => x.id === card.id);
    if (a) Object.assign(a, state === "sent" ? { state: "delivered", answered_at: Date.now() } : { state: "stale", note: "Resolved in terminal", ended_at: Date.now() });
    return state;
  };
  if (!card || card.program?.agent === false) return settle("stale");
  const ask = { msg: card.guard.msg, turn: card.guard.turn };
  const prose = card.guard.delivery === "send";
  if (terminal) {
    const t = await terminal(card.terminal);
    if (!(prose ? stillIdle(ask, t) : stillAsking(ask, t))) return settle("stale");
  }
  let text = null;
  try { text = await readScreen(card.terminal); } catch {}
  if (text == null || !stillShown(card, text)) return settle("stale");

  const option = typeof choice === "number" ? card.options.find((o) => o.n === choice) : null;
  if (typeof choice === "number" && !option) throw new Error(`No option ${choice} on this card`);
  if (prose || typeof choice === "object") {
    const message = typeof choice === "object" ? String(choice?.text ?? "") : option.label.replace(/\s*\(recommended\)\s*$/i, "");
    if (!message) throw new Error("Nothing to send");
    if (typeof sendText !== "function") throw new Error("sendText is needed for a typed answer");
    await sendText(card.terminal, message, { force: !prose });
    return settle("sent");
  }
  await sendKeys(card.terminal, String(option.n));
  // Claude Code selects on the number alone; another dialog may want Enter. Press it only when
  // the same dialog is still up after a moment, and only with a terminal to ask.
  if (sleep && terminal) {
    let still = true;
    for (let waited = 0; waited < 1500 && still; waited += 400) {
      await sleep(400);
      still = stillAsking(ask, await terminal(card.terminal));
    }
    if (still) await sendKeys(card.terminal, "enter");
  }
  return settle("sent");
}
