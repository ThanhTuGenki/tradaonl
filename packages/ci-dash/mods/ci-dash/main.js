// The CI panel: the GitHub Actions runs of the repository the focused terminal is in, starting a
// workflow that has `workflow_dispatch`, and downloading artifacts. Ported from CI Dash
// (dougcunha/herdr-mods, MIT) and drawn with the panels' controls.
//
//   due()        on a timer and when the panel comes back: looks the folder up when it moved, and
//                reads the runs when they are due. Nothing runs out of sight (`plan()` in data.js).
//   place()      the folder's checkout and GitHub repository (git, then gh)
//   readRuns()   the latest 30 runs; readDetail() one run's jobs and artifacts
//   draw()       the header, the Runs, Dispatch and Artifacts tabs, and the list of the tab
//
// It writes to GitHub only after a question with a red button: a workflow run (dispatch.js), a rerun
// and a cancel (`ask` here). A download writes into the repository's `.ci-dash/artifacts` folder.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Scrollbar, ScrollHandle } from "gpui-base";
import { spaces, panes, focused, exec, theme, props, window, layout, layoutOptions, shared, nextCommand, openOverlay, checking, notify } from "herdr";
import { Gh, repoOf, errorHint } from "./gh.js";
import { stateOf, groupOf, GROUPS, parseRuns, parseRun, parseJobs, parseArtifacts, totalOf, ago, duration, bytes, facts, runTime, artifactDir, artifactParts, plan, TICK_MS, LIVE_MS, ARTIFACTS } from "./data.js";
import { prepareDir } from "./artifacts.js";
import { sh } from "./sh.js";
import { Dispatch } from "./dispatch.js";
import { row, bar, ask, stateIcon } from "./ui.js";
import * as C from "./controls.js";

const MOD = "ci-dash";
const RUNS = 30;
const TABS = [["runs", "Runs"], ["dispatch", "Dispatch"], ["artifacts", "Artifacts"]];

// The folder and machine of the focused terminal. A mod pane (the editor, a diff, this panel) is in
// no folder: the one the tab's terminal had last stays, else a terminal's of that tab or space.
const held = new Map();
function location() {
  const space = spaces().find((s) => s.active), f = focused(), all = panes();
  const pane = f?.pane ? all.find((p) => p.pane === f.pane) : null;
  if (pane?.mod && held.has(pane.tab)) return held.get(pane.tab);
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  const at = { cwd: pane?.cwd || f?.cwd || terminalFolder(all, space, pane?.tab ?? f?.tab) || space?.folder || null, on };
  if (pane && !pane.mod) held.set(pane.tab, at);
  return at;
}

function terminalFolder(all, space, tab) {
  const open = all.filter((p) => p.terminal && p.cwd), tabs = new Set((space?.tabs ?? []).map((t) => t.id));
  return (open.find((p) => p.tab === tab) ?? open.find((p) => tabs.has(p.tab)))?.cwd ?? null;
}

// The branch shown beside that folder, for "current" in the Dispatch tab's branches.
const branchAt = (cwd) => panes().find((p) => p.cwd === cwd && p.branch)?.branch ?? null;

// The switch in tradaonl Settings: on unless it is turned off. Off, the panel runs nothing.
const enabled = () => (shared("tradaonl.features") ?? layoutOptions())?.ci_dash !== false;

// Is a block showing this mod on screen: nothing hidden around it, and every stack around it on its
// child? Null when the layout has no block of this mod (it was opened as a pane or a window).
function shownInLayout(node, shown = true) {
  if (!node || typeof node !== "object") return null;
  const here = shown && !node.hidden;
  if (node.content?.mod === MOD) return here;
  let found = null;
  for (const c of node.children ?? []) {
    const r = shownInLayout(c, here && (node.type !== "stack" || node.active === c.id));
    if (r) return true;
    if (r === false) found = false;
  }
  return found;
}

// Whether the block is inside the `sheet`, where the panels are drawn bare. Not a prop: views with
// the same props share `localStorage`.
function inSheet(node, inside = false) {
  if (!node || typeof node !== "object") return null;
  const here = inside || node.id === "sheet";
  if (node.content?.mod === MOD) return here;
  for (const c of node.children ?? []) {
    const found = inSheet(c, here);
    if (found !== null) return found;
  }
  return null;
}

const message = (e) => String(e?.message ?? e);
const withHint = (e) => [message(e), errorHint(e)].filter(Boolean).join(" ");

export default class CiDash extends View {
  init(_props, cx) {
    this.tab = "runs";
    // `key`: the folder and machine last looked up. `places`: folder → { root, repo } or { none }.
    this.key = null; this.places = new Map();
    this.repo = null; this.root = null; this.on = null; this.gh = null; this.branch = null;
    this.none = null; this.error = null; this.looking = false;
    this.runs = []; this.runsAt = 0; this.reading = false; this.runsError = null; this.runsTicket = null;
    // The run that is open ({ id, run, jobs, artifacts, error, at, busy }), and the question for its
    // rerun or cancel ({ what, id, busy, error }).
    this.detail = null; this.asking = null;
    this.art = { list: null, total: 0, busy: false, error: null };
    this.dl = new Map();
    this.dsp = new Dispatch(this);
    this.handle = cx.focus_handle();
    this.scroll = ScrollHandle.new(); this.drawn = false;
    if (checking()) return;
    cx.timer.every(TICK_MS, (cx) => this.due(cx));
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "refresh") this.refresh(cx);
        if (command === "focus") { this.handle.focus(); cx.notify(); }
      }
    });
  }

  // Turned on, on screen, and Herdr the active app.
  shown() {
    return enabled() && window()?.visible !== false && window()?.active !== false && shownInLayout(layout()) !== false;
  }

  // Asked before every program: out of sight a read goes no further. One the person asked for
  // (`forced`, ↻) is finished, but nothing runs with the feature off.
  go() { return enabled() && (this.forced || this.shown()); }

  live() { return this.runs.some((r) => !stateOf(r).done) || Boolean(this.detail && this.detail.run && !stateOf(this.detail.run).done); }

  due(cx, force = false) {
    this.wasShown = this.shown();
    const here = JSON.stringify(location());
    const what = plan({ enabled: enabled(), shown: this.wasShown, force, moved: here !== this.key, age: Date.now() - this.runsAt, live: this.live() });
    if (force) this.forced = true;
    if (what === "place") return this.place(cx, force);
    if (what === "none" && !this.wasShown) return;
    if (!enabled() || !this.gh) return;
    if (what === "runs") this.readRuns(cx);
    const d = this.detail;
    if (d && (!d.run || !stateOf(d.run).done || !d.done) && Date.now() - d.at >= LIVE_MS) this.readDetail(cx);
    // A workflow list that failed is read again only on Try again or ↻, not on every tick.
    if (this.tab === "dispatch") { if (!this.dsp.error) this.dsp.load(cx); this.dsp.tick(cx); }
    if (this.tab === "artifacts" && !this.art.list && !this.art.busy && !this.art.error) this.readArtifacts(cx);
  }

  // The folder's repository: known, or found with git and gh. Then its runs.
  place(cx, force) {
    const at = location(), key = JSON.stringify(at);
    this.key = key; this.branch = branchAt(at.cwd);
    // Every call takes the ticket, a known folder's too: a slower lookup begun before can't land after.
    const ticket = this.placing = {};
    this.looking = false;
    if (!at.cwd) { this.show(null, null, at.on); this.none = "No folder"; this.forced = false; cx.notify(); return; }
    const known = force ? null : this.places.get(key);
    if (known) { this.show(known.repo, known.root, at.on); this.readRuns(cx); return; }
    this.looking = true; cx.notify();
    let done = false;
    cx.spawn(async (cx) => {
      try {
        if (!this.go()) return;
        const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd: at.cwd, on: at.on });
        if (this.placing !== ticket) return;
        // Not kept: after `git init` or `git remote add`, the next look finds it (as in Issues).
        if (top.code !== 0) { done = true; this.show(null, null, at.on, "Not a Git repository"); return; }
        const root = top.stdout.trim();
        if (!this.go()) return;
        const found = await repoOf(exec, root, at.on);
        if (this.placing !== ticket) return;
        done = true;
        if (found.repo) this.keepPlace(key, { root, repo: found.repo });
        this.show(found.repo ?? null, root, at.on, found.none);
        if (found.repo) this.readRuns(cx);
      } catch (e) {
        if (this.placing === ticket) { done = true; this.show(null, null, at.on); this.error = withHint(e); }
      } finally {
        if (this.placing === ticket) {
          this.looking = false; this.forced = false;
          // Given up out of sight: the folder is looked up again once the panel shows.
          if (!done) this.key = null;
        }
        cx.notify();
      }
    });
  }

  keepPlace(key, entry) {
    this.places.delete(key);
    this.places.set(key, entry);
    if (this.places.size > 60) this.places.delete(this.places.keys().next().value);
  }

  // Switch to a repository, or to none. Another repository, or the same on another machine (its own
  // `gh` login), drops what was shown: the runs, an open run, the questions and the Dispatch form.
  show(repo, root, on, none = null) {
    const same = repo && this.repo && repo.host === this.repo.host && repo.slug === this.repo.slug && (on ?? null) === this.on;
    if (!same) {
      // A read of the old repository may still be on its way: its ticket goes, and with it its hold on `reading`.
      this.runs = []; this.runsAt = 0; this.runsError = null; this.runsTicket = null; this.reading = false;
      this.detail = null; this.asking = null; this.art = { list: null, total: 0, busy: false, error: null };
      this.dl = new Map(); this.dsp.reset();
    }
    this.repo = repo; this.root = root; this.on = on ?? null; this.none = none; this.error = null;
    this.gh = repo ? (same && this.gh ? Object.assign(this.gh, { root }) : new Gh({ repo, root, on: this.on, exec })) : null;
  }

  readRuns(cx) {
    const gh = this.gh;
    if (!gh || (this.reading && !this.forced)) return;
    const ticket = this.runsTicket = {};
    this.reading = true; cx.notify();
    cx.spawn(async (cx) => {
      try {
        if (!this.go()) return;
        const runs = parseRuns(await gh.listRuns(RUNS));
        if (this.runsTicket !== ticket) return;
        this.announce(runs);
        this.runs = runs; this.runsError = null;
      } catch (e) {
        if (this.runsTicket === ticket) this.runsError = withHint(e);
      } finally {
        if (this.runsTicket === ticket) { this.reading = false; this.runsAt = Date.now(); this.forced = false; }
        cx.notify();
      }
    });
  }

  // A run seen running that has ended since: a notification, as Herdr gives one for an agent.
  announce(runs) {
    if (!this.runsAt) return;
    const was = new Map(this.runs.map((r) => [r.id, stateOf(r).done]));
    for (const r of runs) {
      const st = stateOf(r);
      if (was.get(r.id) !== false || !st.done) continue;
      notify({ title: `${r.workflow || "Workflow"} ${st.word}`, body: `#${r.number ?? "?"} · ${r.branch} · ${runTime(r)}`,
        level: st.kind === "success" ? "success" : st.kind === "failure" ? "error" : "info" });
    }
  }

  openRun(id, cx) {
    this.detail = { id, run: this.runs.find((r) => r.id === id) ?? null, jobs: [], artifacts: null, error: null, at: 0, busy: false, done: false };
    this.asking = null; this.tab = "runs";
    this.readDetail(cx);
    cx.notify();
  }

  // A notification, for what ended after the panel went to another repository.
  tell(what) { notify(what); }

  // A run that was just started (Dispatch): the Runs tab, that run open, and the list read again.
  showRun(id, cx) {
    this.tab = "runs";
    this.openRun(id, cx);
    this.readRuns(cx);
  }

  readDetail(cx) {
    const d = this.detail, gh = this.gh;
    if (!d || !gh || d.busy) return;
    d.busy = true; d.at = Date.now();
    cx.spawn(async (cx) => {
      try {
        if (!this.go()) return;
        const run = parseRun(await gh.getRun(d.id));
        if (!this.go()) return;
        const jobs = parseJobs(await gh.listJobs(d.id));
        if (this.detail !== d) return;
        d.run = run; d.jobs = jobs; d.error = null;
        if (stateOf(run).done) {
          if (!this.go()) return;
          d.artifacts = parseArtifacts(await gh.runArtifacts(d.id));
          d.done = true;
        }
      } catch (e) {
        if (this.detail === d) d.error = withHint(e);
      } finally {
        d.busy = false; d.at = Date.now();
        cx.notify();
      }
    });
  }

  // The red button of a rerun or a cancel: only for the question on screen, of the run on screen.
  act(q, cx) {
    const d = this.detail, gh = this.gh;
    if (!q || q !== this.asking || q.busy || !d || d.id !== q.id || !gh) return;
    q.busy = true; q.error = "";
    cx.spawn(async (cx) => {
      try {
        if (q.what === "rerun") await gh.rerunRun(q.id); else await gh.cancelRun(q.id);
        if (this.asking === q) this.asking = null;
        if (this.detail === d) { d.done = false; d.artifacts = null; d.at = 0; }
        this.runsAt = 0;
      } catch (e) {
        q.error = `Couldn't ${q.what === "rerun" ? "rerun" : "cancel"} the run: ${withHint(e)}`;
      } finally {
        q.busy = false;
        cx.notify();
      }
    });
  }

  readArtifacts(cx) {
    const gh = this.gh, art = this.art;
    if (!gh || art.busy) return;
    art.busy = true; art.error = null; cx.notify();
    cx.spawn(async (cx) => {
      try {
        if (!this.go()) return;
        const answer = await gh.listArtifacts();
        if (this.art !== art) return;
        art.list = parseArtifacts(answer); art.total = totalOf(answer) ?? art.list.length;
      } catch (e) {
        if (this.art === art) art.error = withHint(e);
      } finally {
        art.busy = false; this.forced = false;
        cx.notify();
      }
    });
  }

  // Downloads an artifact into `<repository>/.ci-dash/artifacts/<run id>/<name>`, on its machine. Only
  // on a click or a key, so it is finished out of sight too.
  download(a, cx) {
    const gh = this.gh, key = `${a.runId}:${a.id}`;
    if (!gh || !this.root || a.expired || this.dl.get(key)?.state === "busy") return;
    const root = this.root, dir = artifactDir(root, a.runId, a.name), dl = this.dl;
    dl.set(key, { state: "busy", dir });
    cx.spawn(async (cx) => {
      try {
        // A link the repository commits on the way would take the download outside it (artifacts.js).
        await prepareDir(sh, root, artifactParts(a.runId, a.name), gh.on);
        await gh.downloadArtifact(a.runId, a.name, dir);
        dl.set(key, { state: "done", dir });
      } catch (e) {
        dl.set(key, { state: "error", dir, error: `Couldn't download it: ${withHint(e)}` });
      }
      cx.notify();
    });
  }

  refresh(cx) {
    this.forced = true;
    if (!this.gh) return this.due(cx, true);
    if (this.tab === "dispatch") { this.dsp.reset(); this.dsp.load(cx); }
    else if (this.tab === "artifacts") { this.art = { list: null, total: 0, busy: false, error: null }; this.readArtifacts(cx); }
    else if (this.detail) { this.detail.done = false; this.readDetail(cx); }
    this.readRuns(cx);
  }

  pick(tab, cx) {
    this.tab = tab;
    if (tab === "dispatch") this.dsp.load(cx);
    if (tab === "artifacts" && !this.art.list && !this.art.busy) this.readArtifacts(cx);
  }

  // Escape: one step back. The question, then the open run, then a step of Dispatch.
  escape(cx) {
    if (this.asking && !this.asking.busy) { this.asking = null; return true; }
    if (this.tab === "runs" && this.detail) { this.detail = null; return true; }
    if (this.tab === "dispatch") return this.dsp.back(cx);
    return false;
  }

  // ---- what it draws

  runsView(t) {
    if (this.detail) return this.detailView(t);
    const list = v_flex().w_full().p(6).gap(2);
    if (this.runsError) list.child(C.message(t, this.runsError, true));
    if (!this.runs.length) return list.when(!this.runsError, (el) => el.child(C.message(t, this.reading || !this.runsAt ? "Loading runs…" : "No workflow runs yet")));
    const now = Date.now();
    for (const g of GROUPS) {
      const runs = this.runs.filter((r) => groupOf(r) === g.id);
      if (!runs.length) continue;
      list.child(C.heading(t, `group-${g.id}`, g.title, runs.length));
      for (const r of runs) {
        list.child(row(t, `run-${r.id}`, (cx) => this.openRun(r.id, cx), {
          title: r.title, end: ago(r.created, now), detail: facts(r, now), mark: stateIcon(t, r), name: `${r.title}, ${stateOf(r).word}`,
        }));
      }
    }
    return list;
  }

  detailView(t) {
    const d = this.detail, r = d.run, now = Date.now();
    const done = r && stateOf(r).done, q = this.asking;
    const open = r?.url ? C.icon(t, "run-open", `mods/${MOD}/open.svg`, "Open on GitHub", (cx) => cx.open_url(r.url)) : null;
    const act = r ? C.button(t, done ? "run-rerun" : "run-cancel", done ? "Rerun…" : "Cancel run…",
      () => { this.asking = { what: done ? "rerun" : "cancel", id: d.id, busy: false, error: "" }; }, { place: "panel", off: Boolean(q) }) : null;
    const el = v_flex().w_full().child(bar(t, () => { this.detail = null; this.asking = null; }, r ? r.title : `Run ${d.id}`, open, act));
    if (!r) return el.child(C.message(t, d.error ?? "Loading the run…", Boolean(d.error)));
    el.child(v_flex().px(14).pb(6).gap(2).text_size(11).text_color(t.muted)
      .child(h_flex().gap(6).items_center().child(stateIcon(t, r)).child(div().text_size(12.5).text_color(t.foreground).child(stateOf(r).word))
        .child(div().child(runTime(r, now))))
      .child(div().truncate().child([r.workflow, r.branch, r.number != null && `#${r.number}`, r.event.replace(/_/g, " "), r.actor, ago(r.created, now)].filter(Boolean).join(" · "))));
    if (q) {
      const facts = [["Repository", this.repo.host === "github.com" ? this.repo.slug : `${this.repo.host}/${this.repo.slug}`]];
      if (this.on) facts.push(["Machine", this.on]);
      facts.push(["Workflow", r.workflow], ["Run", `#${r.number ?? r.id}: ${r.title}`], ["Branch", r.branch, true]);
      const words = q.what === "rerun"
        ? { title: "Rerun this workflow?", warning: "GitHub Actions runs all its jobs again. A workflow can deploy, publish or change data.", yes: "Rerun", tip: "Run all its jobs again" }
        : { title: "Cancel this run?", warning: "GitHub Actions stops its jobs. A deploy stopped halfway may need work by hand.", yes: "Cancel run", tip: "Stop the run" };
      el.child(ask(t, "run-ask", { ...words, facts, busy: q.busy, error: q.error, cancel: () => { if (!q.busy) this.asking = null; }, confirm: (cx) => this.act(q, cx) }));
    }
    if (d.error) el.child(C.message(t, d.error, true));
    const list = v_flex().w_full().p(6).gap(2).child(C.heading(t, "jobs", "Jobs", d.jobs.length));
    if (!d.jobs.length) list.child(C.message(t, done ? "No jobs" : "Waiting for jobs…"));
    for (const j of d.jobs) {
      list.child(row(t, `job-${j.id}`, (cx) => j.url && cx.open_url(j.url), {
        dense: true, title: j.name, end: j.started ? duration(j.started, j.completed || now) : "", mark: stateIcon(t, j), name: `${j.name}, ${stateOf(j).word}`,
      }));
      for (const s of j.steps) {
        list.child(h_flex().id(`step-${j.id}-${s.number}`).w_full().h(24).pl(26).pr(8).gap(7).items_center().text_size(12).text_color(t.muted)
          .child(stateIcon(t, s)).child(div().flex_1().min_w(0).truncate().child(s.name))
          .child(div().flex_none().text_size(11).child(s.started && s.completed ? duration(s.started, s.completed) : stateOf(s).done ? "" : stateOf(s).word)));
      }
    }
    if (done) {
      list.child(C.heading(t, "run-artifacts", "Artifacts", d.artifacts?.length ?? null));
      if (!d.artifacts) list.child(C.message(t, "Loading artifacts…"));
      else if (!d.artifacts.length) list.child(C.message(t, "No artifacts"));
      else for (const a of d.artifacts) list.child(this.artifactRow(t, { ...a, runId: d.id }));
    }
    return el.child(list);
  }

  artifactRow(t, a) {
    const dl = this.dl.get(`${a.runId}:${a.id}`);
    const end = a.expired ? "expired" : dl?.state === "busy" ? "downloading" : dl?.state === "done" ? "downloaded" : bytes(a.size);
    const detail = dl?.state === "error" ? null : dl?.dir ? dl.dir : null;
    const el = row(t, `art-${a.runId}-${a.id}`, a.expired ? null : (cx) => this.download(a, cx), {
      dense: !detail, title: a.name, end, detail, dim: a.expired,
      name: a.expired ? `${a.name}, expired` : `Download ${a.name}`,
      mark: dl?.state === "busy" ? svg(C.chrome("spinner")).size(12).flex_none().spin(900).text_color(t.working)
        : svg(dl?.state === "done" ? C.chrome("check") : `mods/${MOD}/package.svg`).size(12).flex_none().text_color(dl?.state === "done" ? t.ansi2 : t.muted),
    });
    if (dl?.state !== "error") return el;
    return v_flex().w_full().child(el).child(div().pl(27).pr(8).text_size(11).text_color(t.ansi1).child(dl.error));
  }

  artifactsView(t) {
    const art = this.art;
    const list = v_flex().w_full().p(6).gap(2)
      .child(div().px(8).pb(4).text_size(11).text_color(t.dim).child(`A download goes to ${ARTIFACTS}/<run>/<name> in the repository.`));
    if (art.error) return list.child(C.message(t, art.error, true));
    if (!art.list) return list.child(C.message(t, "Loading artifacts…"));
    if (!art.list.length) return list.child(C.message(t, "No artifacts"));
    const byRun = new Map();
    for (const a of art.list) byRun.set(a.runId, [...(byRun.get(a.runId) ?? []), a]);
    for (const [runId, artifacts] of byRun) {
      const r = this.runs.find((x) => x.id === runId);
      list.child(C.heading(t, `art-run-${runId}`, r?.number != null ? `Run #${r.number}` : `Run ${runId}`, artifacts.length,
        { title: [r?.workflow, artifacts[0].branch].filter(Boolean).join(" · ") }));
      for (const a of artifacts) list.child(this.artifactRow(t, a));
    }
    if (art.total > art.list.length) list.child(div().px(8).pt(4).text_size(11).text_color(t.dim).child(`Artifacts limited to the ${art.list.length} newest of ${art.total}`));
    return list;
  }

  render(cx) { return C.tabbed(this, cx, this.handle, () => this.draw(cx)); }

  draw(cx) {
    // Shown again, or a new folder while shown: look after this render. `cx.notify()` is refused in
    // a render, so the task waits a tick first.
    const here = JSON.stringify(location()), shown = !checking() && this.shown();
    if (shown && (!this.wasShown || here !== this.key) && here !== this.queued) {
      this.queued = here;
      cx.spawn(async (cx) => { await cx.sleep(0); this.queued = null; this.due(cx); });
    }
    this.wasShown = shown;
    // The scrollbar comes with the second draw: after a reload the scroll handle is new and has no size.
    const scrollbar = this.drawn;
    if (!scrollbar && !checking()) { this.drawn = true; cx.spawn(async (cx) => { await cx.sleep(0); cx.notify(); }); }
    const t = theme(), bare = props()?.bare === true || inSheet(layout()) === true;
    const root = v_flex().id("ci-dash").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(12.5)
      .when(!bare, (el) => el.rounded(10).bg(t.background).border_1().border_color(t.border));
    if (!enabled()) {
      return root.track_focus(this.handle).p(14).gap(8).child(C.message(t, "CI Dash is turned off."))
        .child(h_flex().child(C.button(t, "ci-settings", "Open Features…",
          () => openOverlay({ mod: "tradaonl-settings", kind: "dialog", width: 880, props: { section: "features" } }), { place: "panel" })));
    }
    const busy = this.looking || this.reading || this.art.busy || this.dsp.loading || Boolean(this.detail?.busy);
    const refresh = C.icon(t, "ci-refresh", `mods/${MOD}/refresh.svg`, this.runsAt ? `Refresh (last: ${ago(new Date(this.runsAt).toISOString())})` : "Refresh",
      (cx) => this.refresh(cx), { name: "Refresh", spin: busy });
    const name = this.repo ? (this.repo.host === "github.com" ? this.repo.slug : `${this.repo.host}/${this.repo.slug}`) : "";
    let body;
    if (!this.repo) body = v_flex().w_full().p(6).child(C.message(t, this.error ?? this.none ?? (this.looking || !this.key ? "Looking for the repository…" : "No GitHub repository"), Boolean(this.error)));
    else if (this.tab === "dispatch") body = this.dsp.view(t);
    else if (this.tab === "artifacts") body = this.artifactsView(t);
    else body = this.runsView(t);
    return root.track_focus(this.handle)
      .on_key_down((e, cx) => { if (e.key === "escape" && this.escape(cx)) { cx.stop_propagation(); cx.notify(); } })
      .child(h_flex().h(32).flex_none().pl(14).pr(8).gap(2).items_center()
        .child(div().flex_none().font_medium().child("CI"))
        .child(div().flex_1().min_w(0).truncate().text_right().px(6).text_color(t.dim).child(this.on ? `${name} · ${this.on}` : name))
        .child(refresh))
      .when(Boolean(this.repo), (el) => el.child(h_flex().flex_none().px(12).pb(6)
        .child(C.segmented(t, "ci-tabs", TABS, this.tab, (value, cx) => this.pick(value, cx), { place: "panel" }))))
      .child(div().flex_1().min_h(0).relative().border_t(1).border_color(t.border)
        .child(v_flex().id("ci-list").absolute().inset_0().overflow_y_scroll().track_scroll(this.scroll).child(body))
        .when(scrollbar, (el) => el.child(Scrollbar.vertical("ci-list").absolute().inset_0())));
  }
}
