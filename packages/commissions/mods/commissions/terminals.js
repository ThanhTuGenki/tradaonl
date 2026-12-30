// The engine's link to Herdr: which terminals are agents, how a screen is read and how keys
// and text are sent, all through herdr-core (`hc read`, `hc keys`, `hc send`), as Agent Ask
// (sachin-philip/herdr-agent-ask@ec8fe1a9ab16, MIT) does it in mods/tabs-asks/engine.js and
// mods/asks/main.js. Not a port of upstream's terminals.js, which is a tab bar.
import { terminals, agents, hc, exec, shared, home } from "herdr";
import { scan, deliver } from "./engine.js";
import { isAgent } from "./state.js";

// The setting that lets a model read agents' screens: shared `commissions.classify`, "on" or
// anything else (off, the default).
export const classifySetting = () => (shared("commissions.classify") === "on" ? "on" : "off");

// Live agent terminals with their agents() entry; shells and other programs are left out.
export function listAgents() {
  const byAddress = new Map(agents().map((a) => [a.address, a]));
  return terminals()
    .filter((t) => t.state === "live")
    .map((t) => ({ ...t, agent: byAddress.get(t.address) ?? null }))
    .filter(isAgent);
}

export function agentTerminal(address) {
  return listAgents().find((t) => t.address === address) ?? null;
}

// The screen's text (and history up to `lines`), or null when the terminal is gone.
export async function readScreen(address, { lines } = {}) {
  const r = await hc(["read", address, "--json", ...(lines ? ["--lines", String(lines)] : [])]);
  if (r.code !== 0) return null;
  try { return JSON.parse(r.stdout).text ?? ""; } catch { return null; }
}

export async function sendKeys(address, key) {
  const r = await hc(["keys", address, key]);
  if (r.code !== 0) throw new Error((r.stderr || "").trim() || "Couldn't press the key");
}

// `force`: into a dialog (Claude Code's question takes typed text as its own answer). `--` ends hc's
// options, so a typed answer that starts with `-` is text, not a flag (hc's parser takes it: without
// it, `hc send t1 -x` is refused with "to pass '-x' as a value, use '-- -x'").
export async function sendText(address, text, { force = false } = {}) {
  const r = await hc(["send", "--json", ...(force ? ["--force"] : []), "--", address, text]);
  if (r.code !== 0) throw new Error((r.stderr || "").trim() || "Couldn't send the answer");
}

export function scanLive(options = {}) {
  return scan(listAgents(), readScreen, { classify: classifySetting(), exec, cwd: home(), ...options });
}

// `sleep`: the caller's `(ms) => cx.sleep(ms)`, so a press of Enter can follow the number.
export function deliverLive(card, choice, sleep) {
  return deliver(card, choice, { readScreen, sendKeys, sendText, terminal: agentTerminal, sleep });
}
