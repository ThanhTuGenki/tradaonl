// Hub: the board of the work tracked in ~/hub, a child of the right panel's stack (id "hub"; the tab
// bar's Hub button opens it). It lists the flows that need the user and the ones running, each with
// its progress as a todo, runs the buttons of a card, and starts agents for pull request events.
//
// Everything goes through the hub CLI of this mod (`node <app home>/mods/hub/bin/hub.mjs`, not `hub`
// from PATH, so it works before `hub setup` and never depends on an agent's PATH). Every call has
// `--json`; a call that fails shows the CLI's `error` text in red, under its row or the header.
// - `status --all --json`: when the panel starts, whenever something under ~/hub changes
//   (watchFolder), after each pull request check and after every button.
// - `pr-check --json --claim`: every 90 s while Herdr's window is visible, 180 s while it is hidden,
//   never two at once, and only while status lists a project (no tracked work, no check). The claim makes each event come back once, across boards; the trusted ones
//   of an active flow start an agent (`launchRequests()` in board/model.js), each flow and task
//   once a session. Only this check, Continue, Approve and a merge start agents, never render().
//   A flow whose agent tab is still open gets the work there (shared `hub.agents`, handOver()).
// What the rows say and which buttons they have is board/model.js; what a button runs is
// board/panel.js.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Popover, InputState } from "gpui-base";
import { theme, exec, hc, home, appHome, layout, spaces, panes, agents, machines, focused, run, checking, props, openOverlay, nextCommand,
  knownAgents, watchFolder, window, readTextFile, setShared, shared, closeOverlay } from "herdr";
import { sections, launchRequests, worktreeMap, hubCards } from "./board/model.js";
import { ACTION_LABELS, PRIMARY, commandFor, readAnswer, placeFor, launchCommand, projectNames, filterSections, rowKey, mergeDialog,
  MERGE_TTL_MS, newToken, confirmedMerge, pressedAgain, needsEvents, continueTask, afterMerge, requestFor, enterMerges, cardsValue,
  HEARTBEAT_MS, NO_FOLDER_MS, fallbackRead, summaryLine, age, agentOf, agentLabel, prLabel, resumeArgv, resumeLine, blockOf } from "./board/panel.js";
import { ribbonFor } from "./board/ribbons.js";
import { exists } from "fs/promises";
import * as C from "./controls.js";
import { sh } from "./sh.js";

const MOD = "hub";
const CLI = () => `${appHome()}/mods/${MOD}/bin/hub.mjs`;
const EDITOR = "file-editor";
// The pull request check: looked at every TICK, run when its interval has passed.
const TICK = 15000, VISIBLE_MS = 90000, HIDDEN_MS = 180000;
// How long a call may take. pr-check asks GitHub once per open pull request.
const TIMEOUT = { status: 30000, check: 300000, act: 120000 };
const EMPTY = "No tracked work. Type /hub in an agent to start.";
// The sparkle of the ribbons and of the gold line under the title (a copy of Commissions').
const SPARKLE = `mods/${MOD}/sparkle.svg`, PENCIL = `mods/${MOD}/pencil.svg`;
const CHECK = "mods/workspace-chrome/check.svg", CHEVRON = "mods/workspace-chrome/chevron-right.svg";
// The GitHub panel (the issues mod), where PR #n opens: its request in shared state (issues.open; issues.request is the menu's).
const ISSUES = "issues";
// The guide's serif chain is Iowan Old Style, Palatino, Georgia; font_family() takes one family, so
// the first one the system has (as Commissions does).
const serif = () => (!window() || window().platform === "macos" ? "Iowan Old Style" : "Georgia");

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

// The node to run the CLI with: `node` from Herdr's PATH, else the one the person's interactive
// login shell finds (a version manager such as nvm puts it on the PATH only there). Found once; a
// lookup that found nothing is tried again only after NODE_RETRY_MS, not on every call.
let NODE = null, NODE_MISSED = 0;
const NODE_RETRY_MS = 300000;
const LOGIN_NODE = 'exec "${SHELL:-/bin/sh}" -ilc "command -v node" </dev/null';
const nodePath = () => {
  if (NODE_MISSED && Date.now() - NODE_MISSED < NODE_RETRY_MS) return Promise.resolve("node");
  return (NODE ??= (async () => {
    try {
      if ((await exec("node", ["--version"], { timeout: 10000 })).code === 0) return "node";
    } catch {}
    try {
      const r = await sh(["-c", LOGIN_NODE], { timeout: 20000 });
      const found = String(r.stdout ?? "").trim().split("\n").map((l) => l.trim()).reverse().find((l) => /^\/.*node(\.exe)?$/.test(l));
      if (found) return found;
    } catch {}
    NODE = null; // look again after a while: it may be installed meanwhile
    NODE_MISSED = Date.now();
    return "node";
  })());
};

// The merge the confirmation dialog asks about: { id, token, title, detail }. Module scope is shared
// by the copies of this mod, so the token goes from the panel to its dialog without props, which
// Herdr can show to others. Only the dialog's Merge sends it back, in shared state (`hub.mergeYes`:
// { id, token, at }), which a mod can set and an agent cannot; the panel holding the merge takes it.
let ASKING = null;
const YES = `${MOD}.mergeYes`;
// Shared `hub.cards` (the NEEDS YOU rows as Commissions cards) and `hub.request` ({ id, action, at },
// a Commissions button: approve, approve-merge, open), taken by takeRequest().
const CARDS = `${MOD}.cards`, REQUEST = `${MOD}.request`;
// Shared `hub.agents`: { [row key]: { tab, terminal, at, queue } }, the tab the board opened for each
// flow (agentOf() in board/panel.js) and the tasks waiting for its agent (handOver()). In shared state,
// so it outlives a reload and a restart, as the tabs do.
const AGENTS = `${MOD}.agents`;
let BORN = Date.now(); // when this module loaded: agents report again some seconds after a start
const HANDING = new Map(); // row key -> when handOver() may act for it again
// SENDING_MS is past the 30 s after which Herdr stops hc(): a send whose copy closed is over by then.
const SENT_MS = 10000, RESEND_MS = 30000, SENDING_MS = 60000;

// One runner. The panel and the headless watcher (props `{ headless: true }`, the 0 px `hub-watch`
// block, which starts with the window) share this module, so they share the board (BOARD, through
// the accessors init() puts on each copy). Only LEADER, the first live copy while Hub is on, polls:
// the watch of ~/hub, status reads on it, `pr-check --claim`, publishing `hub.worktrees` and
// `hub.cards`, and taking `hub.request`. The others draw what it read; a copy that closes hands the
// lead over (the others' follow() claims it within FOLLOW_MS), and a reload starts the module over.
const BOARD = {
  status: null, // the last good `status --all --json`
  prCheck: null, // the last good `pr-check --json --claim`
  statusError: null, checkError: null,
  statusRun: null, // the status read under way, and the copy running it
  statusOwner: null,
  again: false, // read status once more when it ends
  checkingPrs: false, checkOwner: null, lastCheck: 0,
  errors: new Map(), // row key -> the red line under it
  busy: new Map(), // row key -> the action whose command runs
  launched: new Set(), // project, flow and task of each agent started from a check
  pending: null, // the merge waiting for its confirmation: { id, token, key, args, pr, project, flow, at }
  recent: new Map(), // project, flow and task -> when Continue last started it
};
const FIELDS = Object.keys(BOARD);
let LEADER = null, VERSION = 0;
const FOLLOW_MS = 1000;
// Hub's switch in shared `tradaonl.features` (`hub`, on unless false): the key the status row's
// manageFeatures (hide-names/feature-blocks.js) reads to show or hide `hub-watch`, which is hidden in
// the layout file. tradaonl Settings has no switch for it today; with it off, no copy polls.
const hubOn = () => shared("tradaonl.features")?.hub !== false;

export default class Hub extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.menuFocus = cx.focus_handle();
    this.menu = null; // the project list: { at }
    this.renaming = null; // the title being renamed: { key, row, state }
    this.hovered = null; // the card under the pointer (its pencil shows)
    // Opened as the merge confirmation dialog (confirmMerge()): only that, nothing of the panel.
    this.dialog = props()?.confirm ? ASKING : null;
    if (props()?.confirm && !this.dialog) this.dialog = { id: 0, token: "", gone: true };
    if (this.dialog) {
      this.openedAt = Date.now(); // Enter merges only after ENTER_QUIET_MS or a key-up (enterMerges())
      this.enterUp = false;
      this.handle.focus();
      return;
    }
    for (const k of FIELDS) Object.defineProperty(this, k, { get: () => BOARD[k], set: (v) => { BOARD[k] = v; }, configurable: true });
    this.headless = props()?.headless === true;
    this.mine = new Set(); // the busy keys this copy set, dropped if it closes before they end
    this.seen = -1;
    try { this.project = localStorage.getItem("hub.project") || ""; } catch { this.project = ""; }
    if (checking()) return;
    this.follow(cx);
    cx.timer.every(FOLLOW_MS, (cx) => this.follow(cx));
    if (this.headless) return;
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        this.command(c, cx);
        this.changed(cx);
      }
    });
  }

  leading() {
    return LEADER === this && !this.closed;
  }

  // Every FOLLOW_MS: claim the lead when no copy has it (and Hub is on), give it up when Hub is
  // turned off, take a request or a confirmation the draw did not, and redraw a panel when the
  // board changed under another copy.
  follow(cx) {
    if (this.closed) return;
    const on = hubOn();
    if (LEADER === this && !on) {
      LEADER = null;
      this.watcher?.cancel();
    }
    if (!LEADER && on) this.lead(cx);
    if (this.leading()) {
      this.takeConfirmation(cx);
      this.takeRequest(cx);
      this.handOver(cx);
    }
    if (!this.headless && this.seen !== VERSION) {
      this.seen = VERSION;
      cx.notify();
    }
  }

  lead(cx) {
    LEADER = this;
    this.readStatus(cx);
    this.watch(cx);
    // The first check waits for the first status read, and runs only when it lists a project.
    cx.spawn(async (cx) => {
      await cx.sleep(0);
      if (this.statusRun) await this.statusRun;
      if (this.leading() && this.hasProjects()) this.checkPrs(cx);
    });
    if (this.timers) return;
    this.timers = true;
    cx.timer.every(TICK, (cx) => { if (this.leading()) this.tick(cx); });
    cx.timer.every(HEARTBEAT_MS, () => { if (this.leading()) this.publishCards(); });
  }

  // The board changed: this copy redraws now, the others at their next follow().
  changed(cx) {
    VERSION++;
    this.seen = VERSION; // drawn now: follow() need not draw again
    cx.notify();
  }

  async close() {
    this.closed = true;
    this.watcher?.cancel();
    if (!this.dialog) {
      // Hand the lead over, and do not leave a read or a button this copy ran stuck as under way.
      if (LEADER === this) LEADER = null;
      if (BOARD.statusOwner === this) { BOARD.statusRun = null; BOARD.statusOwner = null; }
      if (BOARD.checkOwner === this) { BOARD.checkingPrs = false; BOARD.checkOwner = null; }
      for (const k of this.mine ?? []) BOARD.busy.delete(k);
    }
    // The dialog closed without Merge (Cancel, Esc, a click beside it): the panel forgets the merge.
    if (this.dialog && !this.answered) setShared(`${MOD}.mergeClosed`, { id: this.dialog.id, at: Date.now() });
  }

  // ---- reading

  async hub(args, timeout) {
    const node = await nodePath();
    const r = await exec(node, [CLI(), ...args], { timeout }).catch((e) => ({ failed: String(e?.message ?? e) }));
    return readAnswer(r);
  }

  // Reads status, or once more after the read under way. Resolves when the board has it.
  async refreshStatus() {
    if (this.statusRun) {
      this.again = true;
      return this.statusRun;
    }
    this.statusOwner = this;
    this.statusRun = (async () => {
      do {
        this.again = false;
        const { json, error } = await this.hub(["status", "--all", "--json"], TIMEOUT.status);
        if (json && Array.isArray(json.projects)) {
          this.status = json;
          this.statusError = null;
          // Published by the runner only, whichever copy read.
          LEADER?.publishWorktrees();
          LEADER?.publishCards();
        } else this.statusError = `Couldn't read the board: ${error ?? "hub status gave no projects"}`;
      } while (this.again && !this.closed);
    })();
    try { await this.statusRun; } finally { if (this.statusOwner === this) { this.statusRun = null; this.statusOwner = null; } }
  }

  // Shared `hub.worktrees`, for the spaces sidebar: written with each status read (after a check too,
  // which reads status), and only when it changed, so several boards do not wake each other.
  publishWorktrees() {
    if (this.dialog || this.closed || checking()) return;
    const next = worktreeMap(this.status, this.prCheck, home());
    if (JSON.stringify(next) !== JSON.stringify(shared(`${MOD}.worktrees`) ?? {})) setShared(`${MOD}.worktrees`, next);
  }

  // Shared `hub.cards`, for the Commissions panel: `{ at, cards }`, the NEEDS YOU rows of every
  // project (whatever the board's project filter) stamped with the time. Written with each status
  // read when the cards changed, and every HEARTBEAT_MS anyway, so a stamp older than three of
  // those says no Hub runs (after a restart, shared.json still holds the last session's cards).
  publishCards() {
    if (this.dialog || this.closed || checking() || !this.status) return;
    const next = cardsValue(hubCards(sections(this.status, this.prCheck)), shared(CARDS), Date.now());
    if (next) setShared(CARDS, next);
  }

  readStatus(cx) {
    cx.spawn(async (cx) => {
      await this.refreshStatus();
      this.changed(cx);
    });
  }

  hasProjects() {
    return Boolean(this.status?.projects?.length);
  }

  // Status again whenever something under ~/hub changes. While the watch fails (no ~/hub yet, or
  // Herdr refused it), a cheap look every NO_FOLDER_MS whether the folder is there (`exists`, no
  // program run), and a status read only when it has just appeared, else at most every NO_WATCH_MS
  // (fallbackRead() in board/panel.js): never `node` every 30 s for a folder that is not there.
  watch(cx) {
    cx.spawn(async (cx) => {
      const dir = `${home()}/hub`;
      // The next watch starts before status is read, so a write during the read is not missed.
      const start = () => {
        try {
          const w = watchFolder(dir);
          w.catch(() => {}); // a rejection is seen where it is awaited
          return w;
        } catch {
          return null;
        }
      };
      let next = null;
      const seen = { there: null, last: 0 }; // the folder at the last look, the last fallback read
      const gen = this.watchGen = (this.watchGen ?? 0) + 1; // one watch loop per copy
      const mine = () => this.leading() && gen === this.watchGen;
      while (mine()) {
        let changed = null;
        try {
          this.watcher = next ?? start();
          next = null;
          if (this.watcher) changed = await this.watcher;
        } catch {}
        if (!mine()) return;
        if (changed === null) {
          await cx.sleep(NO_FOLDER_MS);
          if (!mine()) return;
          const there = await exists(dir).catch(() => false);
          if (!mine()) return;
          const now = Date.now(), read = fallbackRead(there, seen.there, seen.last, now);
          seen.there = there;
          if (!read) continue;
          seen.last = now;
          await this.refreshStatus();
        } else {
          await cx.sleep(300); // one read for a burst of writes
          next = start();
          this.watcher = next;
          await this.refreshStatus();
        }
        this.changed(cx);
      }
    });
  }

  // No tracked project (status lists none, or was not read yet): no pull request to check.
  tick(cx) {
    if (!this.hasProjects()) return;
    const every = window()?.visible ? VISIBLE_MS : HIDDEN_MS;
    if (Date.now() - this.lastCheck >= every) this.checkPrs(cx);
  }

  // One pull request check (skipped while one runs), status again, then the agents it asks for.
  checkPrs(cx) {
    if (this.checkingPrs || this.closed) return;
    this.checkingPrs = true;
    this.checkOwner = this;
    this.lastCheck = Date.now();
    cx.spawn(async (cx) => {
      const { json, error } = await this.hub(["pr-check", "--json", "--claim"], TIMEOUT.check);
      if (json && Array.isArray(json.flows)) {
        this.prCheck = json;
        this.checkError = null;
      } else this.checkError = `Couldn't check pull requests: ${error ?? "hub pr-check gave no answer"}`;
      if (this.checkOwner === this) { this.checkingPrs = false; this.checkOwner = null; }
      await this.refreshStatus();
      if (json && Array.isArray(json.flows)) for (const req of launchRequests(json, this.status)) this.launch(req, req.task, cx, true);
      this.changed(cx);
    });
  }

  refresh(cx) {
    this.readStatus(cx);
    this.checkPrs(cx);
  }

  command(c, cx) {
    if (c === "focus") return this.handle.focus();
    if (c === "refresh") return this.refresh(cx);
  }

  // The dialog's Merge, from shared state: the copy holding that merge (id and token, within 2
  // minutes) takes it, clears the key and runs the merge. An answer gone stale is cleared by any copy.
  takeConfirmation(cx) {
    const yes = shared(YES);
    if (!yes || typeof yes !== "object") return;
    const merge = confirmedMerge(this.pending, yes);
    const ours = Boolean(this.pending) && yes.id === this.pending.id;
    const stale = !(Number(yes.at) > Date.now() - MERGE_TTL_MS);
    if (!merge && !ours && !stale) return; // another board's merge
    if (ours) this.dropMerge(this.pending.token);
    cx.spawn(async (cx) => {
      await cx.sleep(0); // not inside the draw
      if (shared(YES)?.token === yes.token) setShared(YES, null);
      if (merge) this.runHub(merge.key, "approve-merge", merge.args, cx, (json, cx) => this.nextPart(merge, json, cx));
      this.changed(cx);
    });
  }

  // A Commissions button, from shared `hub.request` ({ id, action, at }). Taken after a cx.sleep(0)
  // (not inside the draw) by the first copy that still finds it, which clears it; a later request
  // overwrites an earlier one not yet taken (one slot, last write wins). It waits while this copy has
  // no status yet. Acted on only for a current card, an action that card's row offers, and within
  // MERGE_TTL_MS (requestFor()); anything else is cleared and ignored. Every action is the board's
  // own button: approve-merge opens the merge dialog (confirmMerge()) and nothing more, so a merge
  // still needs the dialog's Merge (hub.mergeYes with the token only the dialog holds).
  takeRequest(cx) {
    const req = shared(REQUEST);
    if (!req || !this.status || !this.leading()) return;
    cx.spawn(async (cx) => {
      await cx.sleep(0); // not inside the draw
      const now = shared(REQUEST);
      if (!now || now.id !== req.id || now.action !== req.action || now.at !== req.at) return; // taken, or replaced
      setShared(REQUEST, null);
      const all = sections(this.status, this.prCheck);
      const ok = requestFor(req, hubCards(all), Date.now());
      const row = ok && all.find((s) => s.key === "needs")?.rows.find((r) => rowKey(r) === ok.id);
      if (row) this.answerRequest(row, ok, cx);
      this.changed(cx);
    });
  }

  answerRequest(row, req, cx) {
    const type = req.action;
    if (type === "open") {
      run("layout.select", { stack: "panel-body", child: MOD });
      run("layout.show", { id: "panel" });
      return;
    }
    const action = (row.actions ?? []).find((a) => a.type === type);
    if (!action) return; // the row has no such button
    if (type === "approve" && action.gate !== req.gate) return; // another gate than the card showed
    if (type !== "approve-merge") return this.act(row, action, cx);
    // As the row's button: disabled while its merge waits for the dialog.
    if (this.pending?.key === rowKey(row)) return;
    const c = commandFor(action, row);
    if (c.kind === "hub") this.confirmMerge(row, action, c.args, cx);
  }

  // After a merge from the board: the next part's agent, while the flow is active with a part to do.
  nextPart(merge, json, cx) {
    const task = afterMerge(json?.flow, merge.pr);
    if (task) this.launch({ project: merge.project, flow: merge.flow }, task, cx, true);
  }

  // Forgets the pending merge (all of it when no token is given).
  dropMerge(token) {
    if (this.pending && (token == null || this.pending.token === token)) this.pending = null;
    if (ASKING && (token == null || ASKING.token === token)) ASKING = null;
  }

  // ---- buttons

  act(row, action, cx) {
    const key = rowKey(row), c = commandFor(action, row);
    this.errors.delete(key);
    if (c.kind === "error") this.errors.set(key, c.error);
    else if (c.kind === "launch") this.agentButton(row, cx);
    else if (c.kind === "pr") this.openPr(c, key, cx);
    else if (action.type === "approve-merge") this.confirmMerge(row, action, c.args, cx);
    else this.runHub(key, action.type, c.args, cx, action.type === "approve" ? (json, cx) => this.afterApprove(row, json, cx)
      : action.type === "finish" ? (_json, cx) => this.afterFinish(row, cx) : undefined);
  }

  // After Finish: the flow is done, so its agent's tab closes (the agent has nothing left to do).
  afterFinish(row, cx) {
    const key = rowKey(row), tab = this.record(key)?.tab;
    if (tab && spaces().some((s) => !s.machine && (s.tabs ?? []).some((t) => t.id === tab))) run("tab.close", { id: tab, confirmed: true });
    this.setRecord(key, null);
    this.changed(cx);
  }

  // After Approve: the flow's agent goes on, once for each approval.
  afterApprove(row, json, cx) {
    const flow = json?.flow, gate = json?.gate;
    if (flow?.status !== "active") return;
    this.launch(row, continueTask(row.flow), cx, true, `approve ${gate} ${flow.approvals?.[gate] ?? ""}`);
  }

  runHub(key, type, args, cx, after) {
    if (this.busy.has(key)) return;
    this.busy.set(key, type);
    this.mine?.add(key);
    cx.spawn(async (cx) => {
      const { json, error } = await this.hub(args, TIMEOUT.act);
      this.busy.delete(key);
      this.mine?.delete(key);
      if (error) this.errors.set(key, error);
      await this.refreshStatus();
      if (json && after) after(json, cx);
      this.changed(cx);
    });
  }

  // The flow agent's button (agentLabel()): Go to agent shows the tab the board opened for it, and
  // types nothing. Start, before the plan is approved, opens a new agent. Resume opens the session that
  // last worked on the flow again (resumeFlow()). Both give it `/hub continue <flow>`, with `--events`
  // for the events handed out and not handled yet when the flow's current part waits on its PR.
  agentButton(row, cx) {
    const key = rowKey(row), live = this.agentFor(key);
    if (live) {
      this.errors.delete(key);
      return this.goTo(live);
    }
    if (!this.tabsRead()) {
      this.errors.set(key, "Herdr is still reading this computer's tabs. Try again in a moment.");
      return this.changed(cx);
    }
    if (this.busy.has(key)) return;
    const resume = agentLabel(null, row.phase) === "Resume";
    const flow = this.status?.projects?.find((p) => p.name === row.project)?.flows?.find((f) => f.id === row.flow);
    if (!resume && !needsEvents(flow)) return this.launch(row, continueTask(row.flow), cx, false);
    this.busy.set(key, "agent");
    this.mine?.add(key);
    cx.spawn(async (cx) => {
      let task = continueTask(row.flow), session = null, error = null;
      if (needsEvents(flow)) {
        const shown = await this.hub(["show", row.flow, "--project", row.project, "--json"], TIMEOUT.act);
        if (shown.error) error = `Couldn't read the flow: ${shown.error}`;
        else task = continueTask(row.flow, Array.isArray(shown.json.unhandled) ? shown.json.unhandled : []);
      }
      if (!error && resume) session = (await this.hub(["session", row.flow, "--project", row.project, "--json"], TIMEOUT.act)).json ?? null;
      this.busy.delete(key);
      this.mine?.delete(key);
      const started = this.agentFor(key); // by a check, meanwhile
      if (started) this.goTo(started);
      else if (error) this.errors.set(key, error);
      else if (session?.session) await this.resumeFlow(row, task, session, cx);
      else this.launch(row, task, cx, false);
      this.changed(cx);
    });
  }

  // Resume: Claude Code opens the session again (`--resume <id>`) where it ran, with its whole context.
  // In the old tab when the board's tab for the flow is still there with only a shell in its terminal
  // (typed there, as a person would), else in a new tab; then it is given `task` (handOver()).
  async resumeFlow(row, task, found, cx) {
    const key = rowKey(row);
    try {
      const claude = (await knownAgents()).find((a) => a.key === "claude");
      if (!claude?.installed) throw new Error("Claude Code isn't installed on this computer");
      const rec = this.record(key), queue = rec?.queue ?? [];
      const shell = rec?.tab && rec.terminal && window()?.platform !== "windows"
        && panes().some((p) => p.tab === rec.tab && p.terminal === rec.terminal && p.program?.key === "shell");
      if (shell) {
        const r = await hc(["send", "--json", "--", rec.terminal, resumeLine(claude.run, found.session, found.cwd)]).catch(() => null);
        if (r?.code === 0) {
          this.setRecord(key, { ...rec, at: Date.now(), queue: queue.includes(task) ? queue : [...queue, task] });
          this.goTo({ tab: rec.tab, agent: null });
          return;
        }
      }
      const project = this.status?.projects?.find((p) => p.name === row.project);
      const place = placeFor(project?.repos ?? [], spaces(), panes());
      if (found.cwd) place.folder = found.cwd;
      if (!place.folder) throw new Error(`${row.project} has no repository folder`);
      this.setRecord(key, { tab: null, terminal: null, at: Date.now(), queue });
      const [name, args] = launchCommand(place, resumeArgv(claude.run, found.session), task, row.title ?? row.flow, true);
      const made = await this.openTab(name, args);
      this.setRecord(key, made ? { tab: made.tab, terminal: made.terminal, at: Date.now(), queue } : null);
      this.errors.delete(key);
    } catch (e) {
      this.errors.set(key, `Couldn't resume the agent: ${e?.message ?? e}`);
    }
    this.changed(cx);
  }

  // The confirmation dialog (this mod, opened with `{ confirm: true }`) names the pull request and
  // the commit the board saw. One merge waits at a time, under a random token, for 2 minutes; its
  // Merge comes back in shared `hub.mergeYes` (takeConfirmation()), and closing it otherwise forgets
  // it. The CLI checks all four merge conditions again.
  confirmMerge(row, action, args, cx) {
    // `id` names it in shared state (kept across restarts), so it is random too, not a count.
    const token = newToken(), id = newToken().slice(0, 8);
    this.pending = { id, token, key: rowKey(row), args, pr: action.pr, project: row.project, flow: row.flow, at: Date.now() };
    ASKING = {
      id, token,
      ...mergeDialog(row, action),
    };
    cx.timer.after(MERGE_TTL_MS, (cx) => {
      if (this.pending?.token !== token) return;
      this.dropMerge(token);
      this.changed(cx);
    });
    openOverlay({ mod: MOD, kind: "dialog", width: 420, height: 230, props: { confirm: true } });
  }

  // ---- the flow's agent

  record(key) {
    const all = shared(AGENTS);
    return (all && typeof all === "object" && all[key]) || null;
  }

  setRecord(key, rec) {
    const all = { ...(shared(AGENTS) ?? {}) };
    if (rec) all[key] = rec;
    else delete all[key];
    setShared(AGENTS, all);
  }

  agentFor(key) {
    const rec = this.record(key);
    return rec ? agentOf(rec, spaces(), agents(), Date.now(), BORN) : null;
  }

  // Until this computer's tabs are read, every tab would look closed.
  tabsRead() { return machines().find((m) => m.name === null)?.layout === "ready"; }

  goTo(live) {
    if (live.agent) run("agent.focus", { terminal: live.agent.address });
    else if (live.tab) run("tab.select", { id: live.tab });
  }

  // The tasks waiting for an open agent (the runner, every FOLLOW_MS): each is typed into its
  // terminal once it is idle, never while it works or asks something, one per turn. `hc send` itself
  // waits for a draft the person is typing and refuses (`--if idle`) an agent that is not idle; then
  // it is tried again after RESEND_MS. So is one that Herdr stopped at 30 s: hc was still waiting for the
  // draft and typed nothing. A task leaves the queue only once hc says it was sent.
  // When the tab was closed meanwhile, a new one is opened. Held while the flow is not active.
  handOver(cx) {
    const all = shared(AGENTS);
    if (!all || typeof all !== "object" || !this.status) return;
    const now = Date.now();
    for (const [key, rec] of Object.entries(all)) {
      if (HANDING.get(key) > now) continue;
      if (!this.tabsRead()) return;
      const project = this.status.projects.find((p) => (p.flows ?? []).some((f) => rowKey({ project: p.name, flow: f.id }) === key));
      const flow = project?.flows.find((f) => rowKey({ project: project.name, flow: f.id }) === key);
      if (flow?.error || (!flow && this.status.projects.some((p) => p.error))) continue; // not readable now
      if (!flow || flow.status === "done") { this.setRecord(key, null); continue; }
      const live = this.agentFor(key), task = rec.queue?.[0];
      if (!task) {
        if (!live) this.setRecord(key, null);
        continue;
      }
      if (flow.status !== "active") continue;
      const drop = () => { const r = this.record(key); if (r) this.setRecord(key, { ...r, queue: (r.queue ?? []).filter((q) => q !== task) }); };
      if (!live) {
        drop();
        this.open({ project: project.name, flow: flow.id }, task, cx, true);
        continue;
      }
      if (!live.agent || (live.agent.status !== "idle" && live.agent.status !== "done")) continue;
      HANDING.set(key, now + SENDING_MS);
      cx.spawn(async (cx) => {
        await cx.sleep(0);
        const r = await hc(["send", "--json", "--if", "idle", "--", live.agent.address, task]).catch(() => null);
        if (r?.code === 0) drop();
        // Sent: its status says working only a moment later.
        HANDING.set(key, Date.now() + (r?.code === 0 ? SENT_MS : RESEND_MS));
        this.changed(cx);
      });
    }
  }

  // `task` for the flow's agent. By the board itself (`auto`: a check, Approve, a merge): once a
  // session for each flow and `once`, and without taking the screen; an agent whose tab is open gets
  // it there (handOver()). Else, and for Continue, a new agent (open()).
  launch(req, task, cx, auto, what = task) {
    const key = rowKey(req), once = `${req.project}\0${req.flow}\0${what}`;
    if (auto) {
      if (this.launched.has(once)) return;
      this.launched.add(once);
      if (this.agentFor(key) || !this.tabsRead()) {
        const rec = this.record(key) ?? { tab: null, terminal: null, at: 0 }, queue = rec.queue ?? [];
        if (!queue.includes(task)) this.setRecord(key, { ...rec, queue: [...queue, task] });
        return;
      }
    } else {
      // Continue: busy until the agent is asked for, and a second press within 10 s does nothing.
      if (this.busy.has(key) || pressedAgain(this.recent, once)) return;
      this.busy.set(key, "continue");
      this.mine?.add(key);
    }
    this.open(req, task, cx, auto);
  }

  // A new agent (Claude Code) with `task` as its first message: in a space on this computer with a
  // terminal in the project's repository, else in a new space there.
  open(req, task, cx, auto) {
    const key = rowKey(req);
    // Recorded before the tab is there, so work that comes meanwhile waits for this agent.
    this.setRecord(key, { tab: null, terminal: null, at: Date.now(), queue: this.record(key)?.queue ?? [] });
    cx.spawn(async (cx) => {
      try { await this.start(req, task, auto); } finally { if (!auto) { this.busy.delete(key); this.mine?.delete(key); } }
      this.changed(cx);
    });
  }

  async start(req, task, auto) {
    const key = rowKey(req);
    // No tab known: the work that waits (handOver()) gets one of its own.
    const forget = () => { const queue = this.record(key)?.queue ?? []; this.setRecord(key, queue.length ? { tab: null, terminal: null, at: 0, queue } : null); };
    try {
      const project = this.status?.projects?.find((p) => p.name === req.project);
      const flow = project?.flows?.find((f) => f.id === req.flow);
      const claude = (await knownAgents()).find((a) => a.key === "claude");
      if (!claude?.installed) throw new Error("Claude Code isn't installed on this computer");
      const place = placeFor(project?.repos ?? [], spaces(), panes());
      if (!place.folder) throw new Error(`${req.project} has no repository folder`);
      const [name, args] = launchCommand(place, claude.run, task, flow?.title ?? req.flow, !auto);
      const made = await this.openTab(name, args);
      if (!made) forget();
      else this.setRecord(key, { tab: made.tab, terminal: made.terminal, at: Date.now(), queue: this.record(key)?.queue ?? [] });
      if (!auto) this.errors.delete(key); // else it may say why an earlier task has no agent
    } catch (e) {
      forget();
      this.errors.set(key, `Couldn't start the agent: ${e?.message ?? e}`);
    }
  }

  // Opens the agent's tab through `herdr-app do`, which answers with its tab and terminal (run() gives
  // nothing back). Where there is no `herdr-app` on the PATH, run() opens it, and null: it is not known.
  async openTab(name, args) {
    let r;
    try {
      r = await exec("herdr-app", ["do", name, JSON.stringify(args)]);
    } catch (e) {
      if (!/cannot run|not found|no such file|ENOENT/i.test(String(e?.message ?? e))) throw e;
      run(name, args);
      return null;
    }
    let made = null; // its JSON spans several lines, unlike hub's (readAnswer())
    try { made = JSON.parse(r.stdout); } catch {}
    if (r.code !== 0 || !made?.tab || !made.terminal) throw new Error(made?.error || String(r.stderr ?? "").trim() || "Herdr opened no tab");
    return made;
  }

  openUrl(url, key, cx) {
    const platform = window()?.platform;
    const [cmd, args] = platform === "windows" ? ["explorer.exe", [url]] : platform === "linux" ? ["xdg-open", [url]] : ["open", [url]];
    cx.spawn(async (cx) => {
      const r = await exec(cmd, args).catch((e) => ({ code: -1, stderr: String(e?.message ?? e) }));
      // explorer.exe answers 1 when it opened the page.
      if (r.code !== 0 && platform !== "windows") {
        this.errors.set(key, `Couldn't open the PR: ${String(r.stderr ?? "").trim() || `exit ${r.code}`}`);
        this.changed(cx);
      }
    });
  }

  // PR #n: in the GitHub panel (the issues mod), on its Pull requests tab with that PR's card unfolded,
  // when the layout has that panel and it is on. The panel opens the PR on GitHub itself when it shows
  // another repository or the PR is no longer open. Without the panel, on GitHub.
  openPr(c, key, cx) {
    const id = blockOf(layout(), ISSUES);
    if (!id || shared("tradaonl.features")?.issues === false || !c.repo) return this.openUrl(c.url, key, cx);
    setShared(`${ISSUES}.open`, { repo: c.repo, pull: c.pr, url: c.url, at: Date.now() });
    run("layout.select", { stack: "panel-body", child: id });
    run("layout.show", { id: "panel" });
  }

  // ---- renaming a flow

  startRename(row, cx) {
    this.stopRename();
    const state = InputState.new({ value: row.title ?? "", placeholder: "Flow title" });
    state.on("submit", (_e, cx) => this.saveRename(cx));
    this.renaming = { key: rowKey(row), row, state };
    cx.timer.after(40, () => state.focus());
    this.changed(cx);
  }

  stopRename() {
    this.renaming?.state.release();
    this.renaming = null;
  }

  // Enter: `hub rename`, then the agent's tab takes the new title too. An empty or unchanged title
  // changes nothing; the CLI refuses one over 120 characters, and the card says so.
  saveRename(cx) {
    const r = this.renaming;
    if (!r) return;
    const title = r.state.value().replace(/\s+/g, " ").trim();
    this.stopRename();
    this.handle.focus();
    if (!title || title === r.row.title) return this.changed(cx);
    const tab = this.record(r.key)?.tab;
    this.runHub(r.key, "rename", ["rename", r.row.flow, title, "--project", r.row.project, "--json"], cx, () => {
      if (tab && spaces().some((s) => !s.machine && (s.tabs ?? []).some((x) => x.id === tab))) run("tab.rename", { id: tab, name: title.slice(0, 40) });
    });
  }

  // In the shown tab's File Editor, beside the focused pane, as editor-links opens a path.
  openFile(path, key, cx) {
    cx.spawn(async (cx) => {
      const text = await readTextFile(path).catch(() => null);
      const f = focused(), tab = f?.tab, here = panes().filter((p) => p.tab === tab);
      const editor = here.find((p) => p.mod === EDITOR);
      const beside = here.find((p) => p.pane === f?.pane) ?? here.find((p) => p.focused) ?? here[0];
      if (text == null) this.errors.set(key, `There is no ${path.split("/").pop()} yet`);
      else if (!tab || (!editor && !beside)) this.errors.set(key, "Open a tab first, then open the file again");
      else {
        setShared(`${EDITOR}.open`, { tab, path, on: null, at: Date.now(), select: null });
        if (editor) run("pane.focus", { pane: editor.pane });
        else run("pane.split", { pane: beside.pane, direction: "right", mod: EDITOR, props: { tab } });
      }
      this.changed(cx);
    });
  }

  // ---- the project list

  setProject(name, cx) {
    this.project = name;
    try { localStorage.setItem("hub.project", name); } catch {}
    this.closeMenu(cx);
  }

  closeMenu(cx) {
    this.menu = null;
    cx.timer.after(40, () => { if (!this.menu) this.handle.focus(); });
    this.changed(cx);
  }

  menuKey(key, items, cx) {
    if (!this.menu) return false;
    const at = Math.max(0, items.findIndex(([v]) => v === this.menu.at)), n = items.length;
    if (key === "down") this.menu.at = items[(at + 1) % n][0];
    else if (key === "up") this.menu.at = items[(at + n - 1) % n][0];
    else if (key === "enter") this.setProject(items[at][0], cx);
    else return false;
    this.changed(cx);
    return true;
  }

  // "All projects", or one: a dropdown button in the place of a panel's project name.
  projectMenu(t, names, current) {
    const items = [["", "All projects"], ...names.map((n) => [n, n])];
    const label = current || "All projects";
    const button = C.dropdown(t, "hub-project", label, null, { open: Boolean(this.menu), name: `Project: ${label}` });
    const list = C.choices(t, "hub-project-menu", items, current, (v, cx) => this.setProject(v, cx), { at: this.menu?.at })
      .track_focus(this.menuFocus).min_w(160).mt(4)
      .on_key_down((e, cx) => { if (this.menuKey(e.key, items, cx)) cx.stop_propagation(); });
    return Popover.new("hub-project-popover").anchor("top_right").open(Boolean(this.menu)).track_focus(this.menuFocus)
      .on_open_change((open, cx) => {
        if (!open) return this.closeMenu(cx);
        this.menu = { at: current };
        this.changed(cx);
      })
      .trigger(button).content(list);
  }

  // ---- drawing

  render(cx) {
    if (this.dialog) return this.drawDialog();
    this.takeConfirmation(cx);
    this.takeRequest(cx);
    if (this.headless) return div().id("hub-watch").size(0);
    return C.tabbed(this, cx, this.handle, () => this.draw());
  }

  // The flow's progress as a todo (todo() in board/model.js): a mark and the step, then what it says
  // or, for a part, its own steps with the one it is at in color. A part's line is set in.
  todoView(t, row) {
    // Drawn marks (the design guide's): a check, a gold dot, a red "!", a ring.
    const mark = (state) => {
      const box = div().w(14).h(14).flex_none().flex().items_center().justify_center();
      if (state === "done") return box.child(svg(CHECK).size(11).text_color(t.muted));
      if (state === "now") return box.child(div().size(6).rounded(3).bg(t.accent));
      if (state === "wait") return box.text_size(11).font_semibold().text_color(t.blocked).child("!");
      return box.child(div().size(7).rounded(4).border_1().border_color(t.dim));
    };
    const words = { done: t.muted, now: t.foreground, wait: t.foreground, todo: t.dim };
    const step = { done: t.muted, now: t.accent, wait: t.blocked, todo: t.dim };
    const line = (it, i) => {
      const el = h_flex().id(`todo-${rowKey(row)}-${i}`).min_h(20).gap(8).items_center().text_size(it.sub ? 11.5 : 12).text_color(words[it.state] ?? t.muted)
        .when(it.sub, (el) => el.pl(22))
        .child(mark(it.state))
        .child(div().flex_1().min_w(0).truncate().child(it.label));
      if (it.steps) {
        const kids = [];
        it.steps.forEach((s, k) => {
          if (k) kids.push(svg(CHEVRON).size(8).text_color(t.dim));
          kids.push(div().text_color(step[s.state] ?? t.dim).when(s.state === "now" || s.state === "wait", (d) => d.font_semibold()).child(s.label));
        });
        return el.child(h_flex().flex_none().gap(3).items_center().text_size(10.5).children(kids));
      }
      return el.when(Boolean(it.note), (el) => el.child(div().flex_none().max_w(170).truncate().text_size(11).text_color(t.dim).child(it.note)));
    };
    return v_flex().gap(1).px(8).py(6).rounded(9).bg(t.hover).children((row.todo ?? []).map(line));
  }

  // The title, or while it is renamed the field (Enter saves, Esc puts it back). A double-click on the
  // title, or its pencil (shown while the pointer is on the card), starts renaming it.
  titleView(t, row, key) {
    const r = this.renaming?.key === key ? this.renaming : null;
    const chip = div().flex_none().px(6).py(1).rounded(5).bg(t.accent + "1f").text_size(11).font_semibold().text_color(t.accent).child(row.project);
    const level = Boolean(row.level) && div().flex_none().px(5).py(1).rounded(4).border_1().border_color(t.border).text_size(10.5).text_color(t.muted).child(row.level);
    if (r) {
      return v_flex().gap(4)
        .on_key_down((e, cx) => {
          if (e.key !== "escape") return;
          cx.stop_propagation();
          this.stopRename();
          this.handle.focus();
          this.changed(cx);
        })
        .child(h_flex().gap(7).items_center().child(chip).child(div().flex_1().min_w(0).child(C.field(t, r.state, { place: "panel" }))))
        .child(div().text_size(11).text_color(t.dim).child("Enter to save · Esc to cancel"));
    }
    const canRename = Boolean(row.status) && !this.busy.has(key);
    return h_flex().gap(7).items_start()
      .child(chip)
      .child(div().id(`title-${key}`).flex_1().min_w(0).text_size(13).line_height("18px").whitespace_normal().text_color(t.foreground).child(row.title)
        .on_click((e, cx) => { if (canRename && e.click_count === 2) this.startRename(row, cx); }))
      .when(canRename && this.hovered === key, (el) => el.child(C.icon(t, `rename-${key}`, PENCIL, "Rename", (cx) => this.startRename(row, cx), { place: "row" })))
      .when(Boolean(level), (el) => el.child(level));
  }

  // A card's ribbon: the sparkle, then its word in the serif (as ribbon() in commissions/main.js).
  ribbon(t, row, section) {
    const [word, color] = ribbonFor(row, section);
    return h_flex().gap(5).items_center().text_color(t[color])
      .child(svg(SPARKLE).size(11).flex_none())
      .child(div().flex_none().font_family(serif()).text_size(11.5).child(word));
  }

  // A flow is a glass card, as a Hub card in Commissions: the ribbon with the flow's age, the project's
  // chip, the title and its level, the todo, the message (red for a file Hub couldn't read), the flow's
  // own documents (Files, opened in File Editor), the buttons, and a failed button's error.
  rowView(t, row, section) {
    const key = rowKey(row), error = this.errors.get(key), busy = this.busy.get(key);
    const failed = row.status == null; // a file hub couldn't read
    const since = Date.parse(row.updated ?? "");
    // While its merge waits for the dialog, a row's Approve & merge is disabled.
    const asking = this.pending?.key === key;
    const live = (row.actions ?? []).some((a) => a.type === "agent") ? this.agentFor(key) : null;
    const label = (a) => (a.type === "agent" ? agentLabel(live, row.phase) : a.type === "open-pr" ? prLabel(a) : ACTION_LABELS[a.type]);
    const buttons = (row.actions ?? []).filter((a) => ACTION_LABELS[a.type]).map((a) =>
      C.button(t, `${a.type}-${key}`, label(a), (cx) => this.act(row, a, cx),
        { place: "panel", kind: PRIMARY.has(a.type) ? "primary" : undefined, spin: busy === a.type, still: Boolean(busy),
          off: (a.type === "agent" && Boolean(live) && !live.tab) || (asking && a.type === "approve-merge"),
          tip: asking && a.type === "approve-merge" ? "Waiting for the merge dialog" : undefined }));
    // A flow with no agent while it should have one says so, under its todo.
    const idle = row.status === "active" && row.phase !== "spec" && row.phase !== "plan" && (row.actions ?? []).some((a) => a.type === "agent") && !live;
    const message = row.message || (idle ? "No agent is running for this flow" : "");
    const files = (row.files ?? []).map((f, i) => C.link(t, `file-${key}-${i}`, f.name, (cx) => this.openFile(f.path, key, cx), { name: `Open ${f.name}` }).text_size(11.5));
    return v_flex().id(`row-${key}`).flex_none().p(10).gap(7).rounded(13).bg(t.surface).border_1().border_color(t.border)
      .on_hover((on, cx) => {
        if (on ? this.hovered === key : this.hovered !== key) return;
        this.hovered = on ? key : null;
        cx.notify();
      })
      .child(h_flex().gap(8).items_center()
        .child(div().flex_1().min_w(0).child(this.ribbon(t, row, section)))
        .when(Number.isFinite(since), (el) => el.child(div().flex_none().text_size(11).text_color(t.muted).child(age(Date.now() - since)))))
      .child(this.titleView(t, row, key))
      .when((row.todo ?? []).length > 0, (el) => el.child(this.todoView(t, row)))
      .when(Boolean(message), (el) => el.child(div().text_size(12).line_height("17px").whitespace_normal()
        .text_color(failed ? t.ansi1 : t.muted).child(message)))
      .when(files.length > 0, (el) => el.child(h_flex().flex_wrap().gap(10).items_center().text_size(11.5).text_color(t.muted)
        .child(div().child("Files")).children(files)))
      .when(buttons.length > 0, (el) => el.child(h_flex().gap(6).flex_wrap().children(buttons)))
      .when(Boolean(error), (el) => el.child(div().text_size(12).line_height("17px").whitespace_normal().text_color(t.ansi1).child(error)));
  }

  // The merge confirmation, a small dialog: Enter merges, Esc (or Cancel) closes it.
  drawDialog() {
    const t = theme(), d = this.dialog, overlay = props()?.overlay;
    const merge = () => {
      if (d.gone) return closeOverlay(overlay);
      this.answered = true;
      setShared(YES, { id: d.id, token: d.token, at: Date.now() });
      closeOverlay(overlay);
    };
    const cancel = () => closeOverlay(overlay);
    return v_flex().id("hub-confirm").track_focus(this.handle).size_full().min_h(0).p(18).gap(12).bg(t.popover).text_color(t.foreground)
      // Enter merges only on purpose: never a held key's repeat (an Enter held down in Commissions
      // that opened this dialog), and only after a key-up here or ENTER_QUIET_MS (enterMerges()).
      .on_key_down((e, cx) => {
        if (e.key !== "enter") return;
        cx.stop_propagation();
        if (enterMerges(e, this.enterUp, this.openedAt, Date.now())) merge();
      })
      .on_key_up((e) => { if (e.key === "enter") this.enterUp = true; })
      .child(h_flex().items_center().gap(8)
        .child(div().flex_1().min_w(0).text_size(15).font_semibold().child(d.gone ? "This merge is no longer waiting" : d.title))
        .child(C.esc(t, cancel)))
      .child(div().flex_1().min_h(0).overflow_y_scrollbar().text_size(13).text_color(t.muted)
        .child(d.gone ? "Press Approve & merge on the board again." : d.detail))
      .child(h_flex().justify_end().gap(8)
        .child(C.button(t, "merge-cancel", "Cancel", cancel))
        .when(!d.gone, (el) => el.child(C.button(t, "merge-yes", "Merge", merge, { kind: "primary" }))));
  }

  draw() {
    const t = theme(), bare = props()?.bare === true || inSheet(layout()) === true;
    // The dialog closed without Merge: forget the merge it asked about.
    const closedId = shared(`${MOD}.mergeClosed`)?.id;
    if (this.pending && closedId === this.pending.id) this.dropMerge(this.pending.token);
    const names = projectNames(this.status), current = names.includes(this.project) ? this.project : "";
    const all = this.status ? sections(this.status, this.prCheck) : null;
    const shown = all ? filterSections(all, current, names) : null;
    const working = Boolean(this.statusRun) || this.checkingPrs;
    // Built in the order Tab takes them: the project list, Refresh, then the rows' buttons.
    const filter = names.length ? h_flex().min_w(0).flex_shrink(1).px(6).child(this.projectMenu(t, names, current)) : null;
    const refresh = C.icon(t, "hub-refresh", `mods/${MOD}/refresh.svg`, working ? "Reading…" : "Refresh", (cx) => this.refresh(cx), { name: "Refresh", spin: working });
    const items = [];
    for (const s of shown ?? []) {
      if (!s.rows.length) continue;
      items.push(C.heading(t, `section-${s.key}`, s.title, s.rows.length).mt(items.length ? 6 : 0));
      for (const row of s.rows) items.push(this.rowView(t, row, s.key));
    }
    const any = (all ?? []).some((s) => s.rows.length);
    const empty = items.length ? null
      : !this.status ? (this.statusError ? null : "Loading the board…")
      : any ? `No tracked work in ${current}` : EMPTY;
    return v_flex().id("hub").track_focus(this.handle).size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(12.5)
      .when(!bare, (el) => el.rounded(10).bg(t.background).border_1().border_color(t.border))
      // The header as Commissions': the title in the serif, gold; under it the summary and the gold line.
      .child(h_flex().h(40).flex_none().pl(14).pr(8).gap(2).items_center()
        .child(div().flex_none().font_family(serif()).text_size(17).text_color(t.accent).child("Hub"))
        .child(div().flex_1())
        .when(Boolean(filter), (el) => el.child(filter))
        .child(refresh))
      .when(Boolean(shown), (el) => el.child(div().flex_none().px(14).text_size(11).text_color(t.dim).child(summaryLine(shown))))
      .child(h_flex().flex_none().px(14).py(8).gap(6).items_center()
        .child(div().flex_1().h(1).bg(t.accent + "55"))
        .child(svg(SPARKLE).size(9).flex_none().text_color(t.accent))
        .child(div().flex_1().h(1).bg(t.accent + "55")))
      .when(Boolean(this.statusError), (el) => el.child(C.message(t, this.statusError, true).flex_none().mx(6).whitespace_normal()))
      .when(Boolean(this.checkError), (el) => el.child(C.message(t, this.checkError, true).flex_none().mx(6).whitespace_normal()))
      .child(v_flex().id("hub-list").flex_1().min_h(0).overflow_y_scrollbar().px(10).pb(10).gap(6)
        .children(items)
        .when(Boolean(empty), (el) => el.child(C.message(t, empty))));
  }
}
