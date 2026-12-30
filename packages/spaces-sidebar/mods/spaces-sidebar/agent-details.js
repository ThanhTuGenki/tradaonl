// What a Claude Code agent's row says besides its time: model, effort and how full its context is.
// agent-info.py (adapted from Over9k, MIT: see NOTICE) reads them from Claude Code's own files for
// every live Claude terminal on this computer in ONE `python3` run, every 20 s, only while the
// window is visible; it also keeps ~/.cache/tradaonl/agents/<terminal>.json = {model, effort, context}.
// This file starts that run, keeps the answer in memory and offers it to the drawing code.
//
// - `readDetails(terminal)` -> { model, effort, context } | null: the details of the terminal the
//   mod's AgentDetails (see `use()`) read last; null when none were read (Codex has none on macOS,
//   remote agents none at all, nothing before the first run, no python3). Nothing here throws.
// - `detailLine(d)` -> "Opus 5.5 · high": the parts present, so a missing one never shows as
//   "undefined" or "null". `since` and `now` are accepted for the row's own time, which the row draws.
// - `contextTone(pct)` -> "ok" | "working" | "blocked": <50, 50-79, >=80, the theme's `ansi2`,
//   `working` and `blocked`.
// - Context % (computed by agent-info.py): round(100 * used / window) of the transcript's last
//   assistant reply, used = input + cache_read + cache_creation tokens; window = 1,000,000 for a
//   `[1m]` model id, the 5 family on, or when more than 200,000 is used, else 200,000; clamped 0-100.
//
// Privacy: agent-info.py takes only the terminal id out of a process's environment. What comes back
// here is parsed down to the three fields; no prompt, path or session id is kept. Those three, by
// terminal, are all that goes to shared "agent-details" (SHARED) for the agents list. No import, so
// `node --test` loads it: main.js hands it `exec`, the script's path and the platform.

export const INTERVAL = 20000;
const TIMEOUT = 15000;
const TERMINAL = /^[A-Za-z0-9_.-]+$/;

// `claude` terminals on this computer: Herdr's program key, or what the agent reported. A
// remote agent's address has a "/" in it.
export const isClaude = (a) => Boolean(a && TERMINAL.test(String(a.address ?? "")) && (a.program?.key === "claude" || a.app === "claude-code"));

export function contextTone(pct) {
  return pct >= 80 ? "blocked" : pct >= 50 ? "working" : "ok";
}

export function detailLine(d, _since, _now) {
  return [d?.model, d?.effort].filter((p) => typeof p === "string" && p).join(" · ");
}

const text = (v) => (typeof v === "string" && v ? v : null);

// The answer of agent-info.py (`{terminal: {model, effort, context}}`) as a Map, nothing else kept.
export function parseDetails(json) {
  const out = new Map();
  let all;
  try { all = JSON.parse(json); } catch { return out; }
  if (!all || typeof all !== "object" || Array.isArray(all)) return out;
  for (const [terminal, d] of Object.entries(all)) {
    if (!TERMINAL.test(terminal) || !d || typeof d !== "object") continue;
    const n = Number(d.context);
    out.set(terminal, {
      model: text(d.model),
      effort: text(d.effort),
      context: d.context == null || !Number.isFinite(n) ? null : Math.max(0, Math.min(100, Math.round(n))),
    });
  }
  return out;
}

// The shared key the answer is published under, for the agents list (mark-agents-unread), which
// draws the rows while the layout's Agents option is "list": { [terminal]: { model, effort, context } }.
export const SHARED = "agent-details";

export class AgentDetails {
  // `run(cmd, args, { timeout })` resolves with { code, stdout }: the mod's `exec`, this computer only.
  // `publish(value)`: called with the SHARED value each time it changes.
  constructor({ run, script, platform, publish = null }) {
    this.run = run;
    this.script = script;
    this.platform = platform;
    this.publish = publish;
    this.map = new Map(); // terminal -> { model, effort, context }
    this.busy = false;
    this.sent = null;
  }

  // The map as the SHARED value, the three fields only; handed to `publish` only when it changed.
  share() {
    if (!this.publish) return;
    const out = {};
    for (const [terminal, d] of this.map) out[terminal] = { model: d.model, effort: d.effort, context: d.context };
    const json = JSON.stringify(out);
    if (json === this.sent) return;
    this.sent = json;
    this.publish(out);
  }

  get(terminal) {
    return this.map.get(terminal) ?? null;
  }

  // One run for all the Claude terminals in `list` (herdr's `agents()`); `visible` is
  // `window()?.visible`. Call it from a task, not from a draw.
  async refresh(cx, list, visible) {
    if (!visible || this.busy || this.platform === "windows") return;
    const claude = [...new Set((list ?? []).filter(isClaude).map((a) => a.address))];
    if (!claude.length) {
      this.map = new Map();
      this.share();
      return;
    }
    this.busy = true;
    try {
      const r = await this.run("python3", [this.script, ...claude], { timeout: TIMEOUT });
      if (r?.code === 0) {
        const got = parseDetails(r.stdout);
        this.map = new Map([...got].filter(([t]) => claude.includes(t)));
        this.share();
      }
    } catch {
      // no python3, or a hung run: the last details stay
    } finally {
      this.busy = false;
    }
    cx?.notify?.();
  }
}

let current = null;

// From the sidebar's `init`, outside a check (UnderSpaces.start): the first run and then one every
// 20 s while the window shows, each in a task (never from a draw). `host()` gives herdr's `exec`,
// `appHome`, `window`, `agents`, `shared` and `setShared`, asked here so this file stays free of
// imports. The answer goes to shared SHARED too, written only when it differs from what is there
// (another copy may have written the same).
export function startDetails(cx, host) {
  const { exec, appHome, window, agents, shared, setShared } = host();
  const publish = shared && setShared
    ? (value) => { if (JSON.stringify(shared(SHARED) ?? {}) !== JSON.stringify(value)) setShared(SHARED, value); }
    : null;
  const details = new AgentDetails({ run: (cmd, args, opts) => exec(cmd, args, opts), script: `${appHome()}/mods/spaces-sidebar/agent-info.py`, platform: window()?.platform, publish });
  use(details);
  const read = (cx) => details.refresh(cx, agents(), Boolean(window()?.visible));
  cx.spawn(async (cx) => {
    await cx.sleep(0);
    await read(cx);
  });
  cx.timer.every(INTERVAL, (cx) => { read(cx); });
  return details;
}

// The collector `readDetails()` reads from.
export function use(details) {
  current = details;
}

export function readDetails(terminal) {
  return current?.get(terminal) ?? null;
}
