// Hub: the board of the work tracked in ~/hub, a child of the right panel's stack (id "hub"; the tab
// bar's Hub button opens it). It lists the flows that need the user, the ones running and the quick
// items, runs the buttons of a row, and starts agents for pull request events.
//
// Everything goes through the hub CLI of this mod (`node <app home>/mods/hub/bin/hub.mjs`, not `hub`
// from PATH, so it works before `hub setup` and never depends on an agent's PATH). Every call has
// `--json`; a call that fails shows the CLI's `error` text in red, under its row or the header.
// - `status --all --json`: when the panel starts, whenever something under ~/hub changes
//   (watchFolder), after each pull request check and after every button.
// - `pr-check --json --claim`: every 90 s while Herdr's window is visible, 180 s while it is hidden,
//   never two at once. The claim makes each event come back once, across boards; the trusted ones
//   of an active flow start an agent (`launchRequests()` in board/model.js), each flow and task
//   once a session. Only this check starts agents, never render().
// What the rows say and which buttons they have is board/model.js; what a button runs is
// board/panel.js.

import { View, div } from "gpui-kit";
import { v_flex, h_flex, Popover } from "gpui-base";
import { theme, exec, home, appHome, layout, spaces, panes, focused, run, checking, props, openOverlay, nextCommand,
  knownAgents, watchFolder, window, readTextFile, setShared } from "herdr";
import { sections, launchRequests, STEP_LABELS } from "./board/model.js";
import { ACTION_LABELS, PRIMARY, commandFor, readAnswer, placeFor, launchCommand, projectNames, filterSections, rowKey, shortHead } from "./board/panel.js";
import * as C from "./controls.js";
import { sh } from "./sh.js";

const MOD = "hub";
const CLI = () => `${appHome()}/mods/${MOD}/bin/hub.mjs`;
const EDITOR = "file-editor";
// The pull request check: looked at every TICK, run when its interval has passed.
const TICK = 15000, VISIBLE_MS = 90000, HIDDEN_MS = 180000;
// How long a call may take. pr-check asks GitHub once per open pull request.
const TIMEOUT = { status: 30000, check: 300000, act: 120000 };
// ~/hub missing (nothing tracked yet): look for it again after this long.
const NO_FOLDER_MS = 30000;
const EMPTY = "No tracked work. Type /hub in an agent to start.";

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
// login shell finds (a version manager such as nvm puts it on the PATH only there). Found once.
let NODE = null;
const LOGIN_NODE = 'exec "${SHELL:-/bin/sh}" -ilc "command -v node" </dev/null';
const nodePath = () => (NODE ??= (async () => {
  try {
    if ((await exec("node", ["--version"], { timeout: 10000 })).code === 0) return "node";
  } catch {}
  try {
    const r = await sh(["-c", LOGIN_NODE], { timeout: 20000 });
    const found = String(r.stdout ?? "").trim().split("\n").map((l) => l.trim()).reverse().find((l) => /^\/.*node(\.exe)?$/.test(l));
    if (found) return found;
  } catch {}
  NODE = null; // look again next time: it may be installed meanwhile
  return "node";
})());

export default class Hub extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.menuFocus = cx.focus_handle();
    this.status = null; // the last good `status --all --json`
    this.prCheck = null; // the last good `pr-check --json --claim`
    this.statusError = null;
    this.checkError = null;
    this.statusRun = null; // the status read under way
    this.again = false; // read status once more when it ends
    this.checkingPrs = false;
    this.lastCheck = 0;
    this.errors = new Map(); // row key -> the red line under it
    this.busy = new Map(); // row key -> the action whose command runs
    this.launched = new Set(); // project, flow and task of each agent started from a check
    this.pending = new Map(); // merge confirmations: number -> { key, args }
    this.asked = 0;
    this.menu = null; // the project list: { at }
    try { this.project = localStorage.getItem("hub.project") || ""; } catch { this.project = ""; }
    if (checking()) return;
    this.readStatus(cx);
    this.watch(cx);
    cx.spawn(async (cx) => { await cx.sleep(0); this.checkPrs(cx); });
    cx.timer.every(TICK, (cx) => this.tick(cx));
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        this.command(c, cx);
        cx.notify();
      }
    });
  }

  async close() {
    this.closed = true;
    this.watcher?.cancel();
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
    this.statusRun = (async () => {
      do {
        this.again = false;
        const { json, error } = await this.hub(["status", "--all", "--json"], TIMEOUT.status);
        if (json && Array.isArray(json.projects)) {
          this.status = json;
          this.statusError = null;
        } else this.statusError = `Couldn't read the board: ${error ?? "hub status gave no projects"}`;
      } while (this.again && !this.closed);
    })();
    try { await this.statusRun; } finally { this.statusRun = null; }
  }

  readStatus(cx) {
    cx.spawn(async (cx) => {
      await this.refreshStatus();
      cx.notify();
    });
  }

  // Status again whenever something under ~/hub changes. Until the folder exists, a look now and then.
  watch(cx) {
    cx.spawn(async (cx) => {
      while (!this.closed) {
        let changed = null;
        try {
          this.watcher = watchFolder(`${home()}/hub`);
          changed = await this.watcher;
        } catch {}
        if (this.closed) return;
        if (changed === null) {
          await cx.sleep(NO_FOLDER_MS);
          if (!this.status?.projects?.length) await this.refreshStatus();
        } else {
          await cx.sleep(300); // one read for a burst of writes
          await this.refreshStatus();
        }
        cx.notify();
      }
    });
  }

  tick(cx) {
    const every = window()?.visible ? VISIBLE_MS : HIDDEN_MS;
    if (Date.now() - this.lastCheck >= every) this.checkPrs(cx);
  }

  // One pull request check (skipped while one runs), status again, then the agents it asks for.
  checkPrs(cx) {
    if (this.checkingPrs || this.closed) return;
    this.checkingPrs = true;
    this.lastCheck = Date.now();
    cx.spawn(async (cx) => {
      const { json, error } = await this.hub(["pr-check", "--json", "--claim"], TIMEOUT.check);
      if (json && Array.isArray(json.flows)) {
        this.prCheck = json;
        this.checkError = null;
      } else this.checkError = `Couldn't check pull requests: ${error ?? "hub pr-check gave no answer"}`;
      this.checkingPrs = false;
      await this.refreshStatus();
      if (json && Array.isArray(json.flows)) for (const req of launchRequests(json, this.status)) this.launch(req, req.task, cx, true);
      cx.notify();
    });
  }

  refresh(cx) {
    this.readStatus(cx);
    this.checkPrs(cx);
  }

  command(c, cx) {
    if (c === "focus") return this.handle.focus();
    if (c === "refresh") return this.refresh(cx);
    const m = /^merge (\d+)$/.exec(c ?? "");
    const merge = m && this.pending.get(m[1]);
    if (!merge) return;
    this.pending.delete(m[1]);
    this.runHub(merge.key, "approve-merge", merge.args, cx);
  }

  // ---- buttons

  act(row, action, cx) {
    const key = rowKey(row), c = commandFor(action, row);
    this.errors.delete(key);
    if (c.kind === "error") this.errors.set(key, c.error);
    else if (c.kind === "launch") this.launch(row, c.task, cx, false);
    else if (c.kind === "url") this.openUrl(c.url, key, cx);
    else if (c.kind === "file") this.openFile(c.path, key, cx);
    else if (action.type === "approve-merge") this.confirmMerge(row, action, c.args);
    else this.runHub(key, action.type, c.args, cx);
  }

  runHub(key, type, args, cx) {
    if (this.busy.has(key)) return;
    this.busy.set(key, type);
    cx.spawn(async (cx) => {
      const { error } = await this.hub(args, TIMEOUT.act);
      this.busy.delete(key);
      if (error) this.errors.set(key, error);
      await this.refreshStatus();
      cx.notify();
    });
  }

  // Herdr's confirm dialog names the pull request and the commit the board saw; its yes comes back
  // as the command "merge <n>" (command()). The CLI checks all four merge conditions again.
  confirmMerge(row, action, args) {
    const n = String(++this.asked);
    this.pending.set(n, { key: rowKey(row), args });
    openOverlay({
      mod: "confirm", kind: "dialog", width: 400, height: 190,
      props: {
        title: `Merge PR #${action.pr}?`,
        detail: `“${row.title}” in ${row.project}, at commit ${shortHead(action.head)}. Hub merges it only if GitHub still has this commit, every check passed and the PR can merge.`,
        command: { name: `${MOD}.merge ${n}` },
      },
    });
  }

  // An agent (Claude Code) with `task` as its first message: in a space on this computer with a
  // terminal in the project's repository, else in a new space there. From a check (`auto`): once a
  // session for each flow and task, and without taking the screen.
  launch(req, task, cx, auto) {
    const key = rowKey(req), once = `${req.project}\0${req.flow}\0${task}`;
    if (auto) {
      if (this.launched.has(once)) return;
      this.launched.add(once);
    }
    cx.spawn(async (cx) => {
      try {
        const project = this.status?.projects?.find((p) => p.name === req.project);
        const flow = project?.flows?.find((f) => f.id === req.flow);
        const claude = (await knownAgents()).find((a) => a.key === "claude");
        if (!claude?.installed) throw new Error("Claude Code isn't installed on this computer");
        const place = placeFor(project?.repos ?? [], spaces(), panes());
        if (!place.folder) throw new Error(`${req.project} has no repository folder`);
        const [name, args] = launchCommand(place, claude.run, task, flow?.title ?? req.flow, !auto);
        run(name, args);
        this.errors.delete(key);
      } catch (e) {
        this.errors.set(key, `Couldn't start the agent: ${e?.message ?? e}`);
      }
      cx.notify();
    });
  }

  openUrl(url, key, cx) {
    const platform = window()?.platform;
    const [cmd, args] = platform === "windows" ? ["explorer.exe", [url]] : platform === "linux" ? ["xdg-open", [url]] : ["open", [url]];
    cx.spawn(async (cx) => {
      const r = await exec(cmd, args).catch((e) => ({ code: -1, stderr: String(e?.message ?? e) }));
      // explorer.exe answers 1 when it opened the page.
      if (r.code !== 0 && platform !== "windows") {
        this.errors.set(key, `Couldn't open the PR: ${String(r.stderr ?? "").trim() || `exit ${r.code}`}`);
        cx.notify();
      }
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
      cx.notify();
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
    cx.notify();
  }

  menuKey(key, items, cx) {
    if (!this.menu) return false;
    const at = Math.max(0, items.findIndex(([v]) => v === this.menu.at)), n = items.length;
    if (key === "down") this.menu.at = items[(at + 1) % n][0];
    else if (key === "up") this.menu.at = items[(at + n - 1) % n][0];
    else if (key === "enter") this.setProject(items[at][0], cx);
    else return false;
    cx.notify();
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
        cx.notify();
      })
      .trigger(button).content(list);
  }

  // ---- drawing

  render(cx) {
    return C.tabbed(this, cx, this.handle, () => this.draw());
  }

  // Six steps (four without GitHub): done, the current one, still to come. The tooltip says which.
  stepBar(t, row) {
    const now = row.status === "needs-you" || row.status === "blocked" ? t.blocked : row.status === "paused" ? t.muted : t.working;
    const color = { past: t.muted, current: now, todo: t.border };
    const word = { past: "done", current: "now", todo: "to do" };
    const tip = row.steps.map((s, i) => `${STEP_LABELS[i]} ${word[s]}`).join(" · ");
    return h_flex().id(`steps-${rowKey(row)}`).flex_none().gap(2).py(4).tooltip(tip)
      .children(row.steps.map((s) => div().w(10).h(4).rounded(2).bg(color[s] ?? t.border)));
  }

  rowView(t, row) {
    const key = rowKey(row), error = this.errors.get(key), busy = this.busy.get(key);
    const failed = row.status == null && row.itemId == null; // a file hub couldn't read
    if (row.itemId != null) {
      return h_flex().id(`item-${key}`).h(26).flex_none().px(8).gap(7).items_center().rounded(7)
        .child(div().flex_1().min_w(0).truncate().child(row.title))
        .child(div().flex_none().max_w(120).truncate().text_size(11).text_color(t.muted).child(row.project));
    }
    const facts = [row.project, row.phaseLabel, row.partLabel].filter(Boolean).join(" · ");
    const buttons = (row.actions ?? []).filter((a) => ACTION_LABELS[a.type]).map((a) =>
      C.button(t, `${a.type}-${key}`, ACTION_LABELS[a.type], (cx) => this.act(row, a, cx),
        { place: "panel", kind: PRIMARY.has(a.type) ? "primary" : undefined, spin: busy === a.type, still: Boolean(busy) }));
    return v_flex().id(`row-${key}`).flex_none().px(8).py(6).gap(3).rounded(7)
      .child(h_flex().h(20).gap(7).items_center()
        .child(div().flex_1().min_w(0).truncate().child(row.title))
        .when(Boolean(row.level), (el) => el.child(div().flex_none().px(5).py(1).rounded(4).border_1().border_color(t.border)
          .text_size(10.5).text_color(t.muted).child(row.level))))
      .when(Boolean(facts) || row.steps.length > 0, (el) => el.child(h_flex().gap(7).items_center().text_size(11).text_color(t.muted)
        .child(div().flex_1().min_w(0).truncate().child(facts))
        .when(row.steps.length > 0, (el) => el.child(this.stepBar(t, row)))))
      .when(Boolean(row.message), (el) => el.child(div().text_size(12).line_height("17px").whitespace_normal()
        .text_color(failed ? t.ansi1 : t.muted).child(row.message)))
      .when(buttons.length > 0, (el) => el.child(h_flex().pt(3).gap(6).flex_wrap().children(buttons)))
      .when(Boolean(error), (el) => el.child(div().text_size(12).line_height("17px").whitespace_normal().text_color(t.ansi1).child(error)));
  }

  draw() {
    const t = theme(), bare = props()?.bare === true || inSheet(layout()) === true;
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
      for (const row of s.rows) items.push(this.rowView(t, row));
    }
    const any = (all ?? []).some((s) => s.rows.length);
    const empty = items.length ? null
      : !this.status ? (this.statusError ? null : "Loading the board…")
      : any ? `No tracked work in ${current}` : EMPTY;
    return v_flex().id("hub").track_focus(this.handle).size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(12.5)
      .when(!bare, (el) => el.rounded(10).bg(t.background).border_1().border_color(t.border))
      .child(h_flex().h(32).flex_none().pl(14).pr(8).gap(2).items_center()
        .child(div().flex_none().font_medium().child("Hub"))
        .child(div().flex_1())
        .when(Boolean(filter), (el) => el.child(filter))
        .child(refresh))
      .when(Boolean(this.statusError), (el) => el.child(C.message(t, this.statusError, true).flex_none().mx(6).whitespace_normal()))
      .when(Boolean(this.checkError), (el) => el.child(C.message(t, this.checkError, true).flex_none().mx(6).whitespace_normal()))
      .child(v_flex().id("hub-list").flex_1().min_h(0).overflow_y_scrollbar().p(6).gap(2)
        .children(items)
        .when(Boolean(empty), (el) => el.child(C.message(t, empty))));
  }
}
