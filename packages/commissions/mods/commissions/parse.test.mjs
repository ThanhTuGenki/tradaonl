// The screen and report parsers (ported from Agent Ask) against real screens in fixtures/.
// Plain Node: node --test packages/commissions/mods/commissions/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { parseScreen, parseReport, parseLastMessage, normalize, offerOnly, lastQuestion } from "./parse.js";

const fixture = (name) => fs.readFileSync(new URL(`./fixtures/${name}.txt`, import.meta.url), "utf8");

test("Claude Code: an AskUserQuestion dialog on screen", () => {
  const d = parseScreen(fixture("claude-dialog"));
  assert.equal(d.question, "Which colour should the heading be?");
  assert.deepEqual(d.options.slice(0, 3).map((o) => [o.n, o.label, o.detail]), [
    [1, "Green (Recommended)", "Recommended colour for the heading."],
    [2, "Red", "Use red for the heading."],
    [3, "Blue", "Use blue for the heading."],
  ]);
  assert.equal(d.cursor, 1);
});

test("Claude Code: permission prompts on screen (real captures)", () => {
  const e = parseScreen(fixture("claude-edit"));
  assert.equal(e.question, "Do you want to make this edit to note.txt?");
  assert.deepEqual(e.options.map((o) => o.n), [1, 2, 3]);
  assert.equal(e.options[0].label, "Yes");
  assert.equal(e.options[2].label, "No");
  assert.equal(e.cursor, 1);
  // The command's own "1. Yes / 2. No" lines are not the dialog's options.
  const b = parseScreen(fixture("claude-bash"));
  assert.deepEqual(b.options.map((o) => o.n), [1, 2, 3, 4]);
  assert.match(b.options[1].label, /^Yes, and always allow access/);
  assert.equal(b.options[3].label, "No");
});

test("a wrapped option label is joined; a description under an option is not", () => {
  const e = parseScreen(fixture("claude-edit"));
  assert.equal(e.options[1].label, "Yes, and switch to accept edits (auto-approve file edits and common file commands) for this session (shift+tab)");
  assert.equal(e.options[1].detail, "");
  const b = parseScreen(fixture("claude-bash"));
  assert.equal(b.options[1].label, "Yes, and always allow access to /home/you/project from this project");
  const d = parseScreen(fixture("claude-dialog"));
  assert.equal(d.options[1].label, "Red");
  assert.equal(d.options[1].detail, "Use red for the heading.");
});

test("Claude Code: the status report carries the dialog", () => {
  const q = parseReport({ kind: "question", msg: "answer: Which colour should the heading be? (Green (Recommended) · Red · Blue)" });
  assert.equal(q.kind, "DECISION");
  assert.deepEqual(q.options.map((o) => o.label), ["Green (Recommended)", "Red", "Blue"]);
  assert.equal(q.recommended, 0);
  const p = parseReport({ kind: "permission", msg: "approve Bash: rm -rf build" });
  assert.equal(p.kind, "APPROVAL");
  assert.equal(p.question, "Allow Bash: rm -rf build");
  assert.equal(parseReport({}), null);
});

test("Codex: a finished turn that asks a question", () => {
  const r = parseLastMessage(fixture("codex-question"), "codex");
  assert.equal(r.hasQuestion, true);
  assert.match(r.message, /^Question: What would you like Herdr to help you do\?/);
  assert.equal(lastQuestion(r.message), "What would you like Herdr to help you do?");
});

test("an offer to do more is not a question for the person", () => {
  const r = parseLastMessage(fixture("claude-offer"), "claude-code");
  assert.equal(r.hasQuestion, true, "the cheap filter still sees a question mark");
  assert.equal(offerOnly(r.message), true);
  assert.equal(offerOnly("Should the app store tasks in SQLite or in a JSON file?"), false);
  assert.equal(offerOnly("Want me to use SQLite or a JSON file?"), false, "an offer with alternatives is a real choice");
});

test("normalize: a list of questions never becomes clickable options", () => {
  const n = normalize({ asks: true, options: ["What A?", "What B?", "Also C?"], questions: [], recommended: 0 });
  assert.deepEqual(n.options, []);
  assert.equal(n.recommended, null);
});
