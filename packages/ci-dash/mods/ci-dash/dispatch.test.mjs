// The question before a run: no workflow_dispatch without its red button. Dispatch is evaluated with
// stand-ins for the app (docs/tests/mod-view.mjs), and its GitHub is a recorder.
import test from "node:test";
import assert from "node:assert/strict";
import { functionsFrom, events } from "../../../../docs/tests/mod-view.mjs";
import { parseWorkflowInputs } from "./workflow-inputs.js";
import * as data from "./data.js";
import { errorHint } from "./gh.js";

const repo = { host: "github.com", owner: "o", name: "r", slug: "o/r", defaultBranch: "main" };
const YAML = `on:
  workflow_dispatch:
    inputs:
      env:
        type: choice
        options: [staging, production]
        required: true
      note:
        type: string
`;

class InputState {
  static new() { return new InputState(); }
  constructor() { this.text = ""; this.handlers = {}; }
  set_value(v) { this.text = v; }
  value() { return this.text; }
  on(name, fn) { this.handlers[name] = fn; }
  release() {}
}

function setup() {
  const sent = [];
  const gh = {
    listWorkflows: async () => [{ id: 8, name: "Deploy", path: ".github/workflows/deploy.yml", state: "active" },
      { id: 9, name: "CI", path: ".github/workflows/ci.yml", state: "active" }],
    rawFile: async (path) => (path.endsWith("deploy.yml") ? YAML : "on: push"),
    listBranches: async () => [{ name: "dev" }, { name: "main" }],
    login: async () => "octo",
    listDispatchRuns: async () => ({ workflow_runs: [] }),
    dispatch: async (...args) => { sent.push(args); return { runId: 77 }; },
  };
  const shown = [], told = [];
  const panel = { gh, repo, on: null, branch: "dev", go: () => true, showRun: (id) => shown.push(id), tell: (what) => told.push(what) };
  const { Dispatch } = functionsFrom(new URL("./dispatch.js", import.meta.url), {
    InputState, parseWorkflowInputs, errorHint, ...data, Map, Set, Date, Number, String, Object, Promise, JSON,
  }, ["Dispatch"]);
  return { dsp: new Dispatch(panel), panel, sent, shown, told, ...events() };
}

async function toReview(s) {
  s.dsp.load(s.cx); await s.settle();
  assert.deepEqual(Array.from(s.dsp.workflows, (w) => w.name), ["Deploy"], "only the workflow with workflow_dispatch");
  s.dsp.choose(s.dsp.workflows[0], s.cx); await s.settle();
  assert.deepEqual(Array.from(s.dsp.refs), ["main", "dev"]);
  s.dsp.chooseRef("main", s.cx); await s.settle();
  const note = s.dsp.fields.find((f) => f.name === "note");
  note.state.set_value("hello");
  s.dsp.fields.find((f) => f.name === "env").value = "production";
  s.dsp.review(s.cx);
}

test("Review… asks, and sends nothing", async () => {
  const s = setup();
  await toReview(s);
  assert.equal(s.dsp.step, "review");
  assert.deepEqual({ ...s.dsp.asking.inputs }, { env: "production", note: "hello" });
  assert.equal(s.dsp.asking.ref, "main");
  assert.deepEqual(s.sent, [], "no dispatch before the red button");
  s.dsp.review(s.cx); await s.settle();
  assert.deepEqual(s.sent, [], "Review… again is no yes");
});

test("a field has no submit: Enter in it confirms nothing", async () => {
  const s = setup();
  await toReview(s);
  for (const f of s.dsp.fields) if (f.state) assert.equal(f.state.handlers.submit, undefined, f.name);
  assert.deepEqual(s.sent, []);
});

test("the red button sends exactly the question on screen, once", async () => {
  const s = setup();
  await toReview(s);
  const q = s.dsp.asking;
  s.dsp.fields.find((f) => f.name === "note").state.set_value("typed later");
  assert.equal(s.dsp.confirm(q, s.cx), true);
  assert.equal(s.dsp.confirm(q, s.cx), false, "a second press while it runs sends nothing");
  await s.settle();
  assert.deepEqual(s.sent, [[8, "main", q.inputs]]);
  assert.equal(s.sent[0][2].note, "hello", "what the question showed, not what was typed after");
  assert.deepEqual(s.shown, [77], "the new run opens under Runs");
  assert.equal(s.dsp.confirm(q, s.cx), false, "an answered question can't be sent again");
  await s.settle();
  assert.equal(s.sent.length, 1);
});

test("no yes for a question that is not the one on screen, or not this repository's", async () => {
  const s = setup();
  await toReview(s);
  const q = s.dsp.asking;
  const forged = data.question({ repo, on: null, workflow: q.workflow, ref: "main", fields: [] });
  assert.equal(s.dsp.confirm(forged, s.cx), false);
  assert.equal(s.dsp.confirm(null, s.cx), false);
  s.dsp.back(s.cx);
  assert.equal(s.dsp.asking, null, "Cancel or Escape drops the question");
  assert.equal(s.dsp.confirm(q, s.cx), false);
  s.dsp.review(s.cx);
  s.panel.repo = { ...repo, slug: "o/other" };
  assert.equal(s.dsp.confirm(s.dsp.asking, s.cx), false, "the panel went to another repository");
  s.panel.repo = repo; s.panel.on = "vps";
  s.dsp.review(s.cx);
  const asked = s.dsp.asking;
  s.panel.on = null;
  assert.equal(s.dsp.confirm(asked, s.cx), false, "or to another machine, whose gh login would send it");
  await s.settle();
  assert.deepEqual(s.sent, []);
});

test("a form that is wrong opens no question", async () => {
  const s = setup();
  await toReview(s);
  s.dsp.back(s.cx);
  s.dsp.fields.find((f) => f.name === "env").value = "";
  s.dsp.review(s.cx);
  assert.equal(s.dsp.step, "inputs");
  assert.equal(s.dsp.asking, null);
  assert.equal(s.dsp.bad.name, "env");
});

test("out of sight the workflows are not read", async () => {
  const s = setup();
  let reads = 0;
  s.panel.gh.listWorkflows = async () => { reads += 1; return []; };
  s.panel.go = () => false;
  s.dsp.load(s.cx); await s.settle();
  assert.equal(reads, 0);
});

test("a run started after the panel went to another repository is not opened there (review I-3)", async () => {
  const s = setup();
  await toReview(s);
  const q = s.dsp.asking;
  let release;
  s.panel.gh.dispatch = (...args) => { s.sent.push(args); return new Promise((r) => { release = () => r({ runId: 77 }); }); };
  assert.equal(s.dsp.confirm(q, s.cx), true);
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
  // Focus goes to a terminal in another repository while the POST is on its way.
  s.panel.repo = { ...repo, slug: "o/other", name: "other" };
  release(); await s.settle();
  assert.deepEqual(s.sent, [[8, "main", q.inputs]], "sent where the question said");
  assert.deepEqual(s.shown, [], "not opened with the other repository's gh");
  assert.equal(s.told.length, 1);
  assert.match(s.told[0].title, /Deploy started/);
  assert.match(s.told[0].body, /o\/r · main · run 77/);
});

test("errors say what to do about them", async () => {
  const s = setup();
  s.panel.gh.listBranches = async () => { const e = new Error("HTTP 403: Forbidden"); e.status = 403; throw e; };
  s.dsp.load(s.cx); await s.settle();
  s.dsp.choose(s.dsp.workflows[0], s.cx); await s.settle();
  assert.equal(s.dsp.error, ["HTTP 403: Forbidden", errorHint({ status: 403 })].filter(Boolean).join(" "));
});
