// Ported from Agent Ask (sachin-philip/herdr-agent-ask@ec8fe1a9ab16, mods/tabs-asks/engine.js:
// classify, backend and askClaude, MIT).
// Changes in tradaonl: off unless shared `commissions.classify` is "on" (Agent Ask: on by
// default); while off it returns null and never calls exec. Only the local Claude Code CLI
// classifies: Codex and OpenCode backends, the missing-CLI notice card and the debug log are
// gone. The CLI is found with `claude --version` (no `sh`, so it works on Windows). `exec` is
// injected, so the module has no `herdr` import and tests run it with plain Node.
//
// What leaves the machine when on: the prompt below, with the last 45 lines (at most 6000
// characters) of a blocked agent's screen, or the last 6000 characters of a finished turn's
// message, goes to `claude -p` on this computer, which sends it to the model service the
// person's Claude Code is logged in to. Nothing else, and nothing while off.
import { SCHEMA } from "./parse.js";

export const classifyOn = (setting) => setting === "on";

export function makeClassifier({ setting, exec, model = "haiku", cwd } = {}) {
  const on = classifyOn(setting) && typeof exec === "function";
  let backend; // undefined: not looked up yet; null: no claude CLI
  let needsSettings = false;

  async function findBackend() {
    if (backend !== undefined) return backend;
    try {
      const r = await exec("claude", ["--version"], { cwd });
      backend = r.code === 0 ? "claude" : null;
    } catch { backend = null; }
    return backend;
  }

  async function askClaude(prompt) {
    // Skipping the person's MCP servers and settings cuts the CLI's start from ~4 s to ~1 s;
    // the classifier needs neither (it runs no tools). A login that lives in settings
    // (apiKeyHelper, env) needs them though: on an auth error the call is made once more with
    // settings on, and that is remembered. tradaonl: as git-panel's writer-claude.js, no tools,
    // no slash commands, no hooks (on the retry, whose settings would start them) and the home
    // folder as cwd, so screen text in the prompt can't make the CLI act on anything.
    const base = ["-p", "--no-session-persistence", "--model", model, "--output-format", "json", "--json-schema", SCHEMA, "--tools", "", "--disable-slash-commands", "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}'];
    const lean = !needsSettings;
    const opts = { timeout: 60000, cwd };
    let r = await exec("claude", [...base, ...(lean ? ["--setting-sources", ""] : ["--settings", '{"disableAllHooks":true}']), prompt], opts);
    const text = `${r.stderr} ${r.stdout}`;
    if (lean && (r.code !== 0 || /"is_error":\s*true/.test(r.stdout)) && /log ?in|auth|api key|credential|unauthori[sz]ed|401/i.test(text)) {
      needsSettings = true;
      r = await exec("claude", [...base, "--settings", '{"disableAllHooks":true}', prompt], opts);
    }
    if (r.code !== 0) return null;
    const out = JSON.parse(r.stdout);
    if (out.is_error) return null;
    return out.structured_output ?? (typeof out.result === "string" ? JSON.parse(out.result) : null);
  }

  // (text, ask, mode) -> the model's answer in SCHEMA's shape, or null.
  return async function classify(text, ask, mode = "dialog") {
    if (!on) return null;
    const prompt = mode === "message" ? [
      "A coding agent just finished a turn and printed this message to the person. Decide whether it is waiting on an answer. Return JSON only.",
      "asks: true only if the agent needs the person to decide, confirm or tell it something before it can usefully continue (a real question, a choice, a go-ahead). false for rhetorical questions, offers like 'let me know if you want X', summaries, or finished work.",
      "A line under a question that starts with ➡️ (or 'Recommended:') is the agent's own recommended answer, not the person's reply: those questions are still open, so asks is true. Put the recommended answer first among that question's options (or as its only option) and set recommended to it.",
      "kind: QUESTION when asks is true, else UNCLEAR.",
      "question: the thing being asked, under 160 characters, in the person's language, no preamble. If the message asks several separate questions, summarise what they are about, e.g. '9 questions before scaffolding: backend, first user, stack…'.",
      "questions: when the message asks several separate questions, one entry per question, in order: text = the question in its own words (no numbering); options = the alternatives the message lists under THAT question, as short labels in its own words, in order, empty if it gives none; recommended = 0-based index of the one the agent says it prefers, else null. Empty array for a single question.",
      "options: alternatives the message offers as answers to ONE question (A or B, yes or no, a list of candidates), as short labels in its own words, in order. A list of questions is never options. Empty if it asks open-endedly or asks several questions. Never invent.",
      "recommended: 0-based index of the option the agent said it prefers, else null.",
      "context: under 120 characters, past tense, what the agent did this turn.",
      "confidence: 0 to 1.",
      `Agent program: ${ask?.app ?? ask?.program?.name ?? "unknown"}.`,
      "Message:", "```", String(text).slice(-6000), "```",
    ].join("\n") : [
      "You classify a dialog a coding agent shows a person in its terminal. Return JSON only.",
      "kind: APPROVAL = a permission or confirmation gate; DECISION = enumerated options to choose from; QUESTION = open-ended; UNCLEAR = anything else or no dialog.",
      "question: what is being asked, under 160 characters, in the person's language, no preamble.",
      "options: copied verbatim from the screen, in order, without their numbers. Never invent, merge or reorder. Empty if none.",
      "questions: always empty here.",
      "recommended: 0-based index of an option the agent itself marked recommended, else null.",
      "context: under 120 characters, past tense, what the agent was doing when it stopped.",
      "confidence: 0 to 1.",
      `Agent program: ${ask?.app ?? ask?.program?.name ?? "unknown"}. Status report: ${JSON.stringify(ask?.msg ?? "")}.`,
      "Screen (last lines):", "```", String(text).split("\n").slice(-45).join("\n").slice(-6000), "```",
    ].join("\n");
    if (!(await findBackend())) return null;
    try {
      const o = await askClaude(prompt);
      return o && Array.isArray(o.options) ? o : null;
    } catch { return null; }
  };
}
