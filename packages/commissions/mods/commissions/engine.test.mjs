// The engine (ported from Agent Ask) against fixture screens: scan() makes the cards,
// deliver() re-reads the screen before it presses anything. No Herdr, no agent, no model.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { scan, deliver } from "./engine.js";
import { resetState } from "./state.js";
import { makeClassifier } from "./classify.js";

const fixture = (name) => fs.readFileSync(new URL(`./fixtures/${name}.txt`, import.meta.url), "utf8");
const CLAUDE = { key: "claude", name: "Claude Code", icon: null, tint: true, agent: true };
const CODEX = { key: "codex", name: "Codex", icon: null, tint: true, agent: true };

// A live agent terminal as terminals.js hands it to scan(): terminals() fields, its report and
// its agents() entry under `agent`.
function term(address, { status, report = null, turn = 3, program = CLAUDE, app = "claude-code" } = {}) {
  return {
    address, state: "live", status, report: report ? { app, state: status, ...report } : { app, state: status }, turn, program,
    agent: { address, pane: `p-${address}`, space: "s1", space_name: "Demo", tab_name: "1", title: "", program, app },
  };
}
const screens = (map) => async (address) => map[address] ?? null;
// An exec that records every call: classify off must never reach it.
const spyExec = () => { const calls = []; const exec = async (...args) => { calls.push(args); return { code: 1, stdout: "", stderr: "" }; }; return { calls, exec }; };

const DIALOG_REPORT = { kind: "question", msg: "answer: Which colour should the heading be? (Green (Recommended) · Red · Blue)" };
const PERMISSION_REPORT = { kind: "permission", msg: "approve Bash: rm -rf build" };

beforeEach(() => resetState());

test("numbered Claude dialog becomes a question card with recommended option", async () => {
  const [card, ...rest] = await scan([term("t1", { status: "blocked", report: DIALOG_REPORT })], screens({ t1: fixture("claude-dialog") }), { now: 1000 });
  assert.equal(rest.length, 0);
  assert.equal(card.kind, "question");
  assert.equal(card.terminal, "t1");
  assert.equal(card.space, "s1");
  assert.equal(card.program.key, "claude");
  assert.equal(card.title, "Which colour should the heading be?");
  assert.deepEqual(card.options.map((o) => [o.n, o.label, o.recommended]), [
    [1, "Green (Recommended)", true], [2, "Red", false], [3, "Blue", false],
  ]);
  assert.equal(card.since, 1000);
});

test("the card keeps its id and first-seen time across scans", async () => {
  const agents = [term("t1", { status: "blocked", report: DIALOG_REPORT })];
  const read = screens({ t1: fixture("claude-dialog") });
  const [a] = await scan(agents, read, { now: 1000 });
  const [b] = await scan(agents, read, { now: 9000 });
  assert.equal(b.id, a.id);
  assert.equal(b.since, 1000);
});

test("permission prompt becomes approval with Yes/No", async () => {
  const [card] = await scan([term("t2", { status: "blocked", report: PERMISSION_REPORT })], screens({ t2: fixture("claude-permission") }));
  assert.equal(card.kind, "approval");
  assert.match(card.title, /Allow Bash: rm -rf build/);
  assert.equal(card.options[0].label, "Yes");
  assert.match(card.options.at(-1).label, /^No\b/);
  assert.ok(card.options.every((o) => Number.isInteger(o.n)));
});

test("Codex end-of-turn question without classifier becomes a question card with no options", async () => {
  const { calls, exec } = spyExec();
  const cards = await scan([term("t3", { status: "done", program: CODEX, app: "codex" })], screens({ t3: fixture("codex-question") }), { classify: "off", exec });
  assert.equal(cards.length, 1);
  assert.equal(cards[0].kind, "question");
  assert.equal(cards[0].title, "What would you like Herdr to help you do?");
  assert.deepEqual(cards[0].options, []);
  assert.equal(cards[0].program.key, "codex");
  assert.equal(calls.length, 0);
});

test("rhetorical offer makes no card when classify is off", async () => {
  const { calls, exec } = spyExec();
  const cards = await scan([term("t4", { status: "done" })], screens({ t4: fixture("claude-offer") }), { classify: "off", exec });
  assert.deepEqual(cards, []);
  assert.equal(calls.length, 0);
});

test("classify off never calls exec", async () => {
  const { calls, exec } = spyExec();
  // Every path that could ask a model: a blocked agent with no report and no numbered options,
  // an offer, a Codex question, and the classifier called directly.
  const agents = [
    term("a", { status: "blocked" }),
    term("b", { status: "done" }),
    term("c", { status: "done", program: CODEX, app: "codex" }),
  ];
  await scan(agents, screens({ a: "⏺ Thinking about it\n", b: fixture("claude-offer"), c: fixture("codex-question") }), { classify: "off", exec });
  await scan(agents, screens({}), { exec });
  const classifier = makeClassifier({ setting: "off", exec });
  assert.equal(await classifier("Should we use tabs or spaces?", { app: "claude-code" }, "message"), null);
  assert.equal(calls.length, 0);
});

test("classify on asks the Claude CLI about a finished turn", async () => {
  const calls = [];
  const exec = async (cmd, args) => {
    calls.push([cmd, ...args]);
    if (cmd === "claude" && args[0] === "--version") return { code: 0, stdout: "2.1.0", stderr: "" };
    return { code: 0, stdout: JSON.stringify({ structured_output: { asks: false, kind: "UNCLEAR", question: "", options: [], questions: [], recommended: null, context: "", confidence: 0.9 } }), stderr: "" };
  };
  const cards = await scan([term("t5", { status: "done" })], screens({ t5: fixture("claude-offer") }), { classify: "on", exec });
  assert.deepEqual(cards, []);
  assert.ok(calls.some((c) => c[0] === "claude" && c.includes("-p")), "the prompt went to the local claude CLI");
});

test("deliver returns stale and sends nothing when the screen no longer shows the dialog", async () => {
  const [card] = await scan([term("t1", { status: "blocked", report: DIALOG_REPORT })], screens({ t1: fixture("claude-dialog") }));
  const keys = [];
  const sendKeys = async (address, key) => { keys.push([address, key]); };
  const gone = fixture("claude-offer");
  assert.equal(await deliver(card, 1, { readScreen: screens({ t1: gone }), sendKeys }), "stale");
  // Another dialog on the same terminal is not the card's dialog either.
  assert.equal(await deliver(card, 1, { readScreen: screens({ t1: fixture("claude-permission") }), sendKeys }), "stale");
  // No screen at all (the terminal closed).
  assert.equal(await deliver(card, 1, { readScreen: screens({}), sendKeys }), "stale");
  assert.deepEqual(keys, []);
});

test("deliver presses the option's number while the dialog is still shown", async () => {
  const [card] = await scan([term("t1", { status: "blocked", report: DIALOG_REPORT })], screens({ t1: fixture("claude-dialog") }));
  const keys = [];
  const out = await deliver(card, 2, { readScreen: screens({ t1: fixture("claude-dialog") }), sendKeys: async (a, k) => { keys.push([a, k]); } });
  assert.equal(out, "sent");
  assert.deepEqual(keys, [["t1", "2"]]);
});

test("deliver never types into a terminal whose program is not an agent", async () => {
  const [card] = await scan([term("t1", { status: "blocked", report: DIALOG_REPORT })], screens({ t1: fixture("claude-dialog") }));
  const keys = [];
  const sendKeys = async (a, k) => { keys.push([a, k]); };
  const shell = { address: "t1", state: "live", status: null, program: { key: "shell", name: "zsh", agent: false } };
  assert.equal(await deliver(card, 1, { readScreen: screens({ t1: fixture("claude-dialog") }), sendKeys, terminal: () => shell }), "stale");
  assert.equal(await deliver({ ...card, program: { ...card.program, agent: false } }, 1, { readScreen: screens({ t1: fixture("claude-dialog") }), sendKeys }), "stale");
  assert.deepEqual(keys, []);
});

test("a non-agent terminal never makes a card", async () => {
  const shell = { ...term("t9", { status: "blocked", report: DIALOG_REPORT }), program: { key: "shell", name: "zsh", agent: false }, agent: null };
  assert.deepEqual(await scan([shell], screens({ t9: fixture("claude-dialog") })), []);
});
