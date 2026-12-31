// The Dispatch tab: a workflow that has `workflow_dispatch`, then a branch, then its inputs, then the
// question. A run can deploy, so nothing starts before the question's red button: `confirm()` is the
// one way to `Gh.dispatch()`, and it sends the frozen question it is given only while that is the one
// on screen, for the repository and machine the panel shows (`dispatch.test.mjs`).
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState } from "gpui-base";
import { parseWorkflowInputs } from "./workflow-inputs.js";
import { parseWorkflows, parseBranches, parseRuns, problem, question, sameRepo, LOCATE_TRIES, LIVE_MS } from "./data.js";
import { row, bar, ask, mono } from "./ui.js";
import { errorHint } from "./gh.js";
import * as C from "./controls.js";

// An error in words, with what to do about it when GitHub refused.
const said = (e) => [String(e?.message ?? e), errorHint(e)].filter(Boolean).join(" ");

const TEXT_TYPES = new Set(["string", "number", "environment"]);

export class Dispatch {
  constructor(panel) {
    this.panel = panel;
    this.fields = [];
    this.reset();
  }

  // Back to the list of workflows, with nothing read: another repository or machine, or a refresh.
  reset() {
    for (const f of this.fields ?? []) f.state?.release?.();
    this.step = "workflows";
    this.workflows = null; this.loading = false; this.error = null; this.ticket = null;
    this.workflow = null; this.refs = null; this.ref = ""; this.fields = []; this.warnings = [];
    this.bad = null; this.asking = null; this.sending = false; this.failure = "";
    this.locate = null; this.notice = "";
  }

  // Reads the workflows once the tab shows: each active one's file on the default branch, to keep
  // those that can be started by hand. Asks the panel before each request: out of sight it stops.
  load(cx) {
    const panel = this.panel, gh = panel.gh;
    if (!gh || this.loading || this.workflows) return;
    const ticket = this.ticket = {};
    this.loading = true; this.error = null;
    cx.spawn(async (cx) => {
      try {
        if (!panel.go()) return;
        const all = parseWorkflows(await gh.listWorkflows()).filter((w) => w.state === "active");
        const found = [];
        for (const w of all) {
          if (this.ticket !== ticket || !panel.go()) return;
          try {
            const parsed = parseWorkflowInputs(await gh.rawFile(w.path, panel.repo.defaultBranch));
            if (parsed.dispatchable) found.push({ ...w, inputs: parsed.inputs.length });
          } catch {
            // A file that can't be read or parsed is left out: it can't be started from here either.
          }
        }
        if (this.ticket !== ticket) return;
        this.workflows = found.sort((a, b) => a.name.localeCompare(b.name));
      } catch (e) {
        if (this.ticket === ticket) this.error = said(e);
      } finally {
        if (this.ticket === ticket) this.loading = false;
        cx.notify();
      }
    });
  }

  choose(w, cx) {
    const panel = this.panel, gh = panel.gh;
    this.workflow = w; this.step = "refs"; this.refs = null; this.error = null;
    const ticket = this.ticket = {};
    cx.spawn(async (cx) => {
      try {
        const list = await gh.listBranches();
        if (this.ticket !== ticket) return;
        this.refs = parseBranches(list, panel.repo.defaultBranch, panel.branch);
      } catch (e) {
        if (this.ticket === ticket) this.error = said(e);
      } finally {
        cx.notify();
      }
    });
  }

  // The inputs of the workflow as the chosen branch has it: that file is what will run.
  chooseRef(ref, cx) {
    const panel = this.panel, gh = panel.gh, w = this.workflow;
    this.ref = ref; this.step = "inputs"; this.loading = true; this.error = null; this.bad = null;
    for (const f of this.fields) f.state?.release?.();
    this.fields = [];
    const ticket = this.ticket = {};
    cx.spawn(async (cx) => {
      try {
        const parsed = parseWorkflowInputs(await gh.rawFile(w.path, ref));
        if (this.ticket !== ticket) return;
        if (!parsed.dispatchable) throw new Error(`${w.path} has no workflow_dispatch on ${ref}.`);
        this.fields = parsed.inputs.map((input) => this.field(input));
        this.warnings = parsed.warnings;
      } catch (e) {
        if (this.ticket === ticket) this.error = said(e);
      } finally {
        if (this.ticket === ticket) this.loading = false;
        cx.notify();
      }
    });
  }

  // An input of the form. A text, a number and an environment are fields; Enter in them does nothing.
  field(input) {
    const f = { ...input, value: input.default, state: null };
    if (TEXT_TYPES.has(input.type)) {
      f.state = InputState.new({ placeholder: input.type === "number" ? "A number" : "" });
      f.state.set_value(input.default);
      f.state.on("change", (_e, cx) => { f.value = f.state.value(); if (this.bad?.name === f.name) this.bad = null; cx.notify(); });
    }
    return f;
  }

  values() {
    return this.fields.map((f) => ({ ...f, value: f.state ? f.state.value() : f.value }));
  }

  // Review…: the form is checked, then the question is frozen with what it will send.
  review(cx) {
    const fields = this.values();
    this.bad = problem(fields);
    if (!this.bad) {
      const { repo, on } = this.panel;
      this.asking = question({ repo, on, workflow: this.workflow, ref: this.ref, fields });
      this.step = "review"; this.failure = "";
    }
    cx.notify();
  }

  // The red button. Only the question on screen, for the repository and machine on screen, is sent.
  confirm(asked, cx) {
    const panel = this.panel, gh = panel.gh;
    if (!asked || asked !== this.asking || this.sending || this.step !== "review" || !gh) return false;
    if (!sameRepo(asked.repo, panel.repo) || asked.on !== (panel.on ?? null)) { this.asking = null; this.step = "workflows"; return false; }
    this.sending = true; this.failure = "";
    cx.spawn(async (cx) => {
      let baseline = 0, login = "";
      try {
        login = await gh.login().catch(() => "");
        const before = parseRuns(await gh.listDispatchRuns(asked.workflow.id, { ref: asked.ref, actor: login }).catch(() => []));
        baseline = before.reduce((most, r) => Math.max(most, Number(r.id) || 0), 0);
      } catch {}
      const at = Date.now();
      // The panel may have gone to another repository or machine meanwhile: the run was still sent
      // where the question said, but it is not opened with the other one's `gh`. A notification says.
      const away = () => !sameRepo(asked.repo, panel.repo) || asked.on !== (panel.on ?? null);
      const where = asked.repo.host === "github.com" ? asked.repo.slug : `${asked.repo.host}/${asked.repo.slug}`;
      try {
        const { runId } = await gh.dispatch(asked.workflow.id, asked.ref, asked.inputs);
        if (away()) {
          panel.tell({ title: `${asked.workflow.name} started`, body: `${where} · ${asked.ref}${runId ? ` · run ${runId}` : ""}`, level: "info" });
          return;
        }
        this.asking = null; this.step = "workflows"; this.workflow = null;
        if (runId) panel.showRun(runId, cx);
        else {
          this.locate = { asked, baseline, at, login, tries: 0, last: 0 };
          this.notice = `${asked.workflow.name} was started. Looking for its run…`;
        }
      } catch (e) {
        if (away()) panel.tell({ title: `Couldn't start ${asked.workflow.name}`, body: `${where}: ${said(e)}`, level: "error" });
        else this.failure = `Couldn't start the run: ${said(e)}`;
      } finally {
        this.sending = false;
        cx.notify();
      }
    });
    return true;
  }

  // The new run, when GitHub didn't say which it is: looked for on the panel's timer, while it shows.
  tick(cx) {
    const loc = this.locate, gh = this.panel.gh;
    if (!loc || loc.busy || !gh || Date.now() - loc.last < LIVE_MS) return;
    loc.busy = true; loc.tries += 1; loc.last = Date.now();
    cx.spawn(async (cx) => {
      try {
        const runs = parseRuns(await gh.listDispatchRuns(loc.asked.workflow.id, { ref: loc.asked.ref, actor: loc.login }));
        const found = runs.find((r) => Number(r.id) > loc.baseline && Date.parse(r.created || "") >= loc.at - 60000);
        if (found && this.locate === loc) { this.locate = null; this.notice = ""; this.panel.showRun(found.id, cx); }
        else if (loc.tries >= LOCATE_TRIES && this.locate === loc) {
          this.locate = null;
          this.notice = `${loc.asked.workflow.name} was started, but its run wasn't found. Look for it under Runs.`;
        }
      } catch {
        // tried again on the next tick
      } finally {
        loc.busy = false;
        cx.notify();
      }
    });
  }

  // Escape and the back button: one step back. The question goes first.
  back(cx) {
    this.bad = null; this.error = null;
    if (this.step === "review") { if (this.sending) return true; this.asking = null; this.step = "inputs"; }
    else if (this.step === "inputs") this.step = "refs";
    else if (this.step === "refs") { this.step = "workflows"; this.workflow = null; }
    else return false;
    this.ticket = null; this.loading = false;
    cx.notify();
    return true;
  }

  // ---- what it draws

  view(t) {
    if (this.step === "refs") return this.refsView(t);
    if (this.step === "inputs") return this.inputsView(t);
    if (this.step === "review") return this.reviewView(t);
    return this.workflowsView(t);
  }

  workflowsView(t) {
    const list = v_flex().w_full().p(6).gap(2);
    if (this.notice) list.child(div().px(8).py(4).text_size(12).text_color(this.locate ? t.muted : t.foreground).child(this.notice));
    if (this.error) {
      return list.child(C.message(t, this.error, true))
        .child(h_flex().px(8).child(C.button(t, "dsp-again", "Try again", (cx) => { this.error = null; this.load(cx); }, { place: "panel" })));
    }
    if (!this.workflows) return list.child(C.message(t, "Reading workflows…"));
    if (!this.workflows.length) return list.child(C.message(t, "No workflow here can be started by hand"));
    return list.children(this.workflows.map((w) => row(t, `wf-${w.id}`, (cx) => this.choose(w, cx), {
      title: w.name, detail: `${w.path} · ${w.inputs === 1 ? "1 input" : `${w.inputs} inputs`}`,
      mark: svg("mods/ci-dash/ci.svg").size(12).flex_none().text_color(t.muted),
    })));
  }

  refsView(t) {
    const w = this.workflow, def = this.panel.repo?.defaultBranch, cur = this.panel.branch;
    const list = v_flex().w_full().p(6).gap(2)
      .child(C.heading(t, "dsp-refs", "Branch", this.refs?.length ?? null));
    if (this.error) list.child(C.message(t, this.error, true));
    else if (!this.refs) list.child(C.message(t, "Reading branches…"));
    else if (!this.refs.length) list.child(C.message(t, "No branches"));
    else list.children(this.refs.map((name) => row(t, `ref-${name}`, (cx) => this.chooseRef(name, cx), {
      dense: true, title: name, end: name === def ? "default" : name === cur ? "current" : "",
      mark: svg(C.chrome("git-branch")).size(12).flex_none().text_color(t.muted),
    })));
    return v_flex().w_full().child(bar(t, (cx) => this.back(cx), w.name)).child(list);
  }

  inputsView(t) {
    const w = this.workflow;
    const form = v_flex().w_full().px(12).pt(4).pb(10).gap(10);
    if (this.error) form.child(C.message(t, this.error, true));
    else if (this.loading) form.child(C.message(t, `Reading ${w.path}…`));
    else {
      for (const warning of this.warnings) form.child(div().text_size(11).text_color(t.blocked).child(warning));
      if (!this.fields.length) form.child(div().text_size(12).text_color(t.dim).child("No inputs. The run starts with the workflow's own defaults"));
      for (const f of this.fields) form.child(this.input(t, f));
      if (this.bad && !this.bad.name) form.child(div().text_size(12).text_color(t.ansi1).child(this.bad.error));
      form.child(h_flex().gap(6).child(div().flex_1())
        .child(C.button(t, "dsp-review", "Review…", (cx) => this.review(cx), { place: "panel", kind: "primary" })));
    }
    return v_flex().w_full().child(bar(t, (cx) => this.back(cx), `${w.name} on ${this.ref}`)).child(form);
  }

  input(t, f) {
    const wrong = this.bad?.name === f.name;
    let editor;
    if (f.state) editor = C.field(t, f.state, { place: "panel", error: wrong });
    else if (f.type === "boolean") {
      editor = h_flex().gap(8).items_center()
        .child(C.toggle(t, `in-${f.name}`, f.name, f.value === "true", (cx, on) => { f.value = on ? "true" : "false"; cx.notify(); }))
        .child(div().text_size(12).text_color(t.muted).child(f.value === "true" ? "true" : "false"));
    } else {
      editor = h_flex().flex_wrap().gap(4).children(f.options.map((o) =>
        C.tool(t, `in-${f.name}-${o}`, o, (cx) => { f.value = o; if (wrong) this.bad = null; cx.notify(); }, { on: f.value === o })));
    }
    return v_flex().w_full().gap(4)
      .child(h_flex().gap(6).items_center()
        .child(div().min_w(0).truncate().font_family(mono()).text_size(12).text_color(t.foreground).child(f.name))
        .child(div().flex_none().text_size(11).text_color(t.muted).child([f.type, f.required ? "required" : ""].filter(Boolean).join(" · "))))
      .when(Boolean(f.description), (el) => el.child(div().text_size(11).text_color(t.muted).child(f.description)))
      .child(editor)
      .when(wrong, (el) => el.child(div().text_size(11).text_color(t.ansi1).child(this.bad.error)));
  }

  reviewView(t) {
    const q = this.asking, w = this.workflow;
    const facts = [["Repository", q.repo.host === "github.com" ? q.repo.slug : `${q.repo.host}/${q.repo.slug}`]];
    if (q.on) facts.push(["Machine", q.on]);
    facts.push(["Workflow", `${q.workflow.name} (${q.workflow.path})`], ["Branch", q.ref, true]);
    for (const [name, value] of Object.entries(q.inputs)) facts.push([name, value, true]);
    return v_flex().w_full().child(bar(t, (cx) => this.back(cx), w?.name ?? q.workflow.name))
      .child(ask(t, "dsp-ask", {
        title: "Run this workflow?", warning: "GitHub Actions starts it at once. A workflow can deploy, publish or change data.",
        facts, yes: "Run workflow", tip: "Start the run on GitHub", busy: this.sending, error: this.failure,
        cancel: (cx) => this.back(cx), confirm: (cx) => this.confirm(q, cx),
      }));
  }
}
