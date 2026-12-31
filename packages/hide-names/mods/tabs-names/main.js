// Modified from Herdr's `sheet-tabs` mod (version 0.1.21, Apache-2.0): see NOTICE at the repository root.
// Changes marked "names:" include tab aliases, the tradaonl toolbar controls and the tab drag's feedback.

import { View, div, svg, image, PathBuilder, Background } from "gpui-kit";
import { Button, h_flex, v_flex, ScrollHandle } from "gpui-base";
// names: appHome, readTextFile, focused, nextCommand and notify serve the Editor button and the key commands.
import { appHome, readTextFile, focused, nextCommand, notify, exec, agents, spaces, panes, checking, run, openOverlay, closeOverlay, props, theme, window, shared, setShared, layout, settings, keys } from "herdr";
import { SIDEBAR, DEFAULT_SIDEBAR_WIDTH, expanded, findNode, railWidth, sidebarMode, sidebarWidthKey, resizeSidebar, rememberWidth, toggleSidebar, hideSidebar, showSidebar } from "./sidebar.js";
// names: made-up tab names while shared `names.hidden` is on.
import * as alias from "./alias.js";
// names: seasonal pictures in place of the icons.
import { goodie } from "./goodie.js";
// names: panel buttons in toolbar order.
import { panelTools, toolbarLabels, countPorcelain, statusArgs, filterArgs, filtersOk, setCount, getCount, waitingOf, fitPanels, countWords, badgeText, moreBadge, TOOL_ICON_WIDTH, PINNABLE, pinnedList, withPin, withoutPin } from "./panels.js";
// names: the key in a toolbar button's tooltip.
import { formatShortcut } from "./shortcut.js";


// Same as the agents mod: drops a status glyph, keeps a leading bracket or quote.
const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();
const TAB_HEIGHT = 35;
const PILL_HEIGHT = 28;

// A tab Herdr named (unnamed, or after its program) follows its agent's live
// title, as the agents list does; a name the person gave stays.
function label(tab, lead) {
  const prog = lead?.program?.name;
  const base = tab.named ? tab.name : prog ?? "Terminal";
  if (!lead?.program?.agent) return base;
  const live = clean(lead.title);
  // clean() would strip a path's leading ~ or /: test the title with only its status glyph gone.
  const path = /^[~/]|^[A-Za-z]:\\/.test((lead.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== lead.terminal && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== lead.program.key;
  return (tab.name === prog || !tab.named) && telling ? live : base;
}

function shownPanel(panel, body) {
  return panel && !panel.hidden ? body?.active ?? null : null;
}

function savedPanels() {
  try {
    const panels = JSON.parse(localStorage.getItem("panels") ?? "{}");
    if (panels && typeof panels === "object" && !Array.isArray(panels)) return panels;
  } catch {}
  return {};
}

// names: Editor toggles a pane and sits apart from the panel buttons.
const TOOLBAR_LABELS = "tabs-names.toolbarLabels";
// names: the ⋯ button of the more menu, and how often the Changes count is read.
const CHANGES_EVERY = 5000;
const EDITOR_GAP = 4; // same as panels.js
// names: a toolbar button's tooltip, with the key bound to the command of this mod that does the same.
function tipOf(text, command, bindings) {
  const bound = command && bindings.find(b => b.section === "global" && b.action === `tabs-names.${command}`)?.keys;
  return bound ? `${text} (${formatShortcut(bound, window()?.platform === "macos")})` : text;
}
// names: how far (px at zoom 1) the pointer moves with a tab held before it is a drag, so a plain
// click draws nothing new; and how a dragged tab and the place it would land look.
const DRAG_FROM = 4;
const DRAG_DIM = 0.4;

export default class Tabs extends View {
  init(_props, cx) {
    // Opened as the popup listing tabs scrolled out of view.
    // names: or every tab of the space (the tab-list button), from the selected one (`at`).
    if (props()?.hidden) {
      this.menu = { ids: props().hidden, at: props().at ?? 0, focus: cx.focus_handle(), scroll: ScrollHandle.new() };
      this.menu.scroll.scroll_to_item(this.menu.at);
      this.menu.focus.focus();
      return;
    }
    this.pressed = null;
    // names: the panels a pick in the ⋯ popup put on the bar (panels.js, Pin), in the order picked.
    this.pinned = pinnedList(localStorage.getItem("pinned"));
    // names: the tab held, for the drag's feedback: { id, x, y } where it was pressed (window px);
    // `moving` once the pointer left that spot; `gap`, where it would land (0: before the first
    // tab, the tab count: after the last; null: nowhere, a release there moves nothing); `pane`,
    // the pane that had the keyboard, given it back at the end. `keys` holds the keyboard while it
    // moves, for Escape: the row itself never does, or a click on it would take it from the pane.
    this.drag = null;
    this.keys = cx.focus_handle();
    this.scroll = ScrollHandle.new();
    this.swipe = { acc: 0, steps: 0, at: 0, last: 0 };
    this.shown = [];
    this.widths = new Map();
    this.edges = { left: [], right: [] };
    // names: the Changes count, a step after the start, then every 5 s while the window shows.
    if (!checking()) cx.spawn(async cx => {
      await cx.sleep(0);
      for (;;) {
        if (window()?.visible && await this.readChanges()) cx.notify();
        await cx.sleep(CHANGES_EVERY);
      }
    });
    // names: Hide Names can also be installed without File Editor.
    if (!checking()) cx.spawn(async cx => {
      this.hasEditor = await readTextFile(`${appHome()}/mods/file-editor/mod.json`).then(text => text != null, () => false);
      if (this.hasEditor) cx.notify();
      for (;;) {
        const command = await nextCommand();
        if (command === "toggle-git") this.togglePanel("changes", cx, "git-panel");
        // names: Databases, as Git: nothing while Database Explorer is switched off or not installed (its block is hidden then).
        else if (command === "toggle-database") { if (shared("tradaonl.features")?.database_explorer !== false) this.togglePanel("database", cx, "database-explorer"); }
        // names: CI, the same: nothing while CI Dash is switched off or not installed.
        else if (command === "toggle-ci") { if (shared("tradaonl.features")?.ci_dash !== false) this.togglePanel("ci", cx, "ci-dash"); }
        // names: the more menu (tabs-more) asks for a panel by its id.
        else if (command.startsWith("panel-")) this.togglePanel(command.slice(6), cx);
        // names: a pick in the more menu pins what it picked to the bar, then opens it as a click would.
        else if (command.startsWith("pick-")) this.pick(command.slice(5), cx);
        // names: Unpin, from the right-click menu of a pinned pill: back into the ⋯ popup.
        else if (command.startsWith("unpin-")) this.setPinned(withoutPin(this.pinned, command.slice(6)), cx);
        else if (this.hasEditor && (command === "toggle-editor" || command === "open-editor")) this.editorAction(focused()?.tab, command);
      }
    });
  }

  // names: the folder and machine the Changes count is for: the focused pane's, else the space's.
  changesTarget() {
    const space = spaces().find(p => p.active);
    const cwd = focused()?.cwd ?? space?.folder;
    return space && cwd ? { cwd, on: space.machine ?? null, key: `${space.machine ?? ""}|${cwd}` } : null;
  }

  // names: the Changes count: uncommitted files of the focused pane's repository (its folder when a
  // mod pane has the keyboard). A failed read (no repository, a machine away) hides the badge.
  // Resolves true when the count changed.
  async readChanges() {
    const target = this.changesTarget();
    let next = null;
    if (target) {
      try {
        const where = { cwd: target.cwd, on: target.on, timeout: 10000 };
        // A repo with its own filter program is not read in the background: no count.
        if (filtersOk(await exec("git", filterArgs(), where))) {
          const r = await exec("git", statusArgs(), where);
          next = r.code === 0 ? countPorcelain(r.stdout) : null;
        }
      } catch {}
      // The focus moved while git ran: this answer is for another folder.
      if (this.changesTarget()?.key !== target.key) return false;
    }
    const changed = next !== getCount("changes");
    setCount("changes", next);
    return changed;
  }

  // The scroll position only settles after layout: look once things have moved.
  measure(cx) {
    if (!this.shown.length || this.measuring) return;
    this.measuring = cx.timer.after(30, cx => {
      this.measuring = null;
      // Size observers schedule a fresh measurement when the strip gets space.
      const next = this.hidden(), key = e => `${e.left}|${e.right}`;
      if (key(next) !== key(this.edges)) { this.edges = next; cx.notify(); }
    });
  }

  // Tabs at least partly scrolled out of view on each side, nearest first.
  hidden() {
    const off = this.scroll.offset().x, view = this.scroll.viewport_size().width;
    const left = [], right = [];
    if (view <= 0) return { left, right };
    let x = 0;
    for (const { id } of this.shown) {
      const w = this.widths.get(id);
      if (w === undefined) return this.edges;
      if (x < off - 1) left.unshift(id);
      else if (x + w > off + view + 1) right.push(id);
      x += w;
    }
    return { left, right };
  }

  // names: the editor restores its files from localStorage keyed by { tab }.
  editorAction(tab, command) {
    const here = panes().filter(p => p.tab === tab);
    const editor = here.find(p => p.mod === "file-editor");
    if (editor) {
      if (command === "open-editor") return run("pane.focus", { pane: editor.pane });
      // Herdr closes the tab when its last pane closes. Keep its editor session reachable.
      if (here.length === 1) return notify({ title: "File Editor is the only pane", body: "Split the tab to keep it open when closing the editor." });
      return run("pane.close", { pane: editor.pane });
    }
    const beside = here.find(p => p.focused) ?? here[0];
    if (beside) run("pane.split", { pane: beside.pane, direction: "right", mod: "file-editor", props: { tab } });
  }

  setPinned(list, cx) {
    if (list.length === this.pinned.length && list.every((id, i) => id === this.pinned[i])) return;
    this.pinned = list;
    if (!checking()) localStorage.setItem("pinned", JSON.stringify(list));
    cx.notify();
  }

  // names: a pick in the ⋯ popup: what can be pinned goes on the bar and stays there; then it opens.
  pick(id, cx) {
    if (PINNABLE.has(id)) this.setPinned(withPin(this.pinned, id), cx);
    if (id === "editor") { if (this.hasEditor) this.editorAction(focused()?.tab, "toggle-editor"); }
    else this.togglePanel(id, cx);
  }

  // names: the toolbar and the Git shortcut use the same panel switch. Search opens
  // through `project-search`, which takes the keyboard; Git is the Changes slot's `git-panel`.
  togglePanel(id, cx, requiredMod) {
    const root = layout(), panel = findNode(root, "panel"), body = findNode(panel, "panel-body");
    const tools = panelTools(body, shared("workspace.panels"), this.pinned), button = [...tools.main, ...tools.more].find(b => b.id === id);
    if (!button || (requiredMod && button.mod !== requiredMod)) return;
    const space = spaces().find(p => p.active);
    if (shownPanel(panel, body) === id) this.choosePanel(space, null, cx);
    else if (button.open) run(button.open);
    else this.choosePanel(space, id, cx);
  }

  savePanel(space, value) {
    const panels = savedPanels();
    if (checking() || panels[space] === value) return;
    localStorage.setItem("panels", JSON.stringify({ ...panels, [space]: value }));
  }

  // names: back-and-forward puts a step's panel back 300 ms after its space switch; the 1 s
  // `pending` window below keeps this restore from recording the state it is replacing.
  showPanel(value, cx) {
    const pending = { want: value };
    this.pending = pending;
    // The commands and a reset can both land before the next paint.
    cx.timer.after(1000, cx => {
      if (this.pending !== pending) return;
      this.pending = null;
      cx.notify();
    });
    if (value) {
      run("layout.select", { stack: "panel-body", child: value });
      run("layout.show", { id: "panel" });
    } else {
      run("layout.hide", { id: "panel" });
    }
  }

  choosePanel(space, value, cx) {
    if (space) this.savePanel(space.id, value);
    this.showPanel(value, cx);
  }

  syncSidebar(sidebar) {
    const previous = this.sidebarMode;
    const mode = this.sidebarMode = sidebarMode();
    if (!sidebar) return;

    const width = sidebar.size?.px ?? DEFAULT_SIDEBAR_WIDTH;
    // Only on a switch from rail, or while hidden: a visible sidebar being dragged narrow is the user's.
    if (mode === "hide" && !expanded(width) && (previous === "rail" || sidebar.hidden)) {
      if (previous === "rail" && !sidebar.hidden) hideSidebar();
      const remembered = shared(sidebarWidthKey());
      resizeSidebar(expanded(remembered) ? remembered : DEFAULT_SIDEBAR_WIDTH);
    } else if (mode === "rail" && previous === "hide" && sidebar.hidden) {
      if (expanded(width)) setShared(sidebarWidthKey(), width);
      resizeSidebar(railWidth());
      showSidebar();
    }
  }

  // names: the drag's feedback, from here to release(). A press on a tab only arms a drag; it
  // starts once the pointer has moved DRAG_FROM px with the button held (stir()), and only then
  // is anything drawn differently. It ends with a release over a tab (release()), and with no
  // move on a release anywhere else (ended()), Escape, a press elsewhere, or a move with the
  // button no longer held (a release outside the window, never seen).
  stir(e, cx) {
    const d = this.drag;
    if (!d || d.moving) return;
    const zoom = Number(settings()?.zoom) || 1;
    if (Math.hypot(e.position.x - d.x, e.position.y - d.y) <= DRAG_FROM * zoom) return;
    d.moving = true;
    d.pane = focused()?.pane ?? null;
    this.keys.focus();
    cx.notify();
  }

  aim(gap, cx) {
    const d = this.drag;
    if (!d?.moving || d.gap === gap) return;
    d.gap = gap;
    cx.notify();
  }

  // The pointer is over the tab at `i`: the gap on the side of its middle it is on, unless the
  // dragged tab would stay where it is.
  over(e, i, shown, cx) {
    const d = this.drag;
    if (!d?.moving) return;
    d.hit = true;
    const from = shown.findIndex(tab => tab.id === d.id);
    let gap = i + (e.local_position.x >= e.bounds.width / 2 ? 1 : 0);
    if (from < 0 || gap === from || gap === from + 1) gap = null;
    this.aim(gap, cx);
  }

  // Ends the drag with no move, and gives the keyboard back to the pane that had it.
  still(cx) {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    if (!d.moving) return;
    if (this.keys.is_focused() && d.pane) {
      run("pane.focus", { pane: d.pane });
      if (panes().some(p => p.pane === d.pane && p.mod === "file-editor")) run("file-editor.focus");
    }
    cx.notify();
  }

  // A release over a tab: a drag lands at its gap ("1 = first" for tab.move: the gap counts the
  // tab itself while it is still before it). Without a drag it is a click, which selects the tab
  // pressed (or this one, when no tab was), as before.
  release(c, shown, cx) {
    const from = this.pressed; this.pressed = null;
    const d = this.drag;
    if (d?.moving) {
      const at = shown.findIndex(tab => tab.id === d.id);
      this.still(cx);
      if (at >= 0 && d.gap !== null) run("tab.move", { id: d.id, index: d.gap > at ? d.gap : d.gap + 1 });
      return;
    }
    this.drag = null;
    if (!from || from === c.id) run("tab.select", { id: c.id });
  }

  // The left button went up anywhere in the window. Herdr's window observers run before the
  // bubble handlers of the same release, so this ends the drag a step later, once a tab's
  // release() has had it (as file-explorer's ended()).
  ended(cx) {
    const d = this.drag;
    if (d) cx.timer.after(0, cx => { if (this.drag === d) { this.pressed = null; this.still(cx); } });
  }

  // One tab per wheel notch. A touchpad or smooth-scrolling mouse sends many
  // small events per gesture: a short swipe or one smoothed notch (about
  // 25 px) switches one tab, a longer swipe keeps going a tab per 60 px, at
  // most one every 100 ms so each shows.
  wheel(e) {
    if (e.delta_lines) {
      if (e.delta_lines.y) run(e.delta_lines.y > 0 ? "tab.prev" : "tab.next");
      return;
    }
    const s = this.swipe, now = Date.now();
    // Phases often arrive only as moves (a macOS touchpad included): a pause
    // or a turn starts a new gesture.
    if (e.touch_phase === "started" || now - s.at > 250 || e.delta.y * s.acc < 0) Object.assign(s, { acc: 0, steps: 0 });
    s.at = now;
    s.acc += e.delta.y;
    const need = s.steps ? 60 : 20;
    if (Math.abs(s.acc) < need || now - s.last < 100) return;
    s.acc -= Math.sign(s.acc) * need;
    s.steps++;
    s.last = now;
    run(e.delta.y > 0 ? "tab.prev" : "tab.next");
  }

  // The first space follows the saved layout clicks. Only a space switch
  // restores a panel from the tab row's own store.
  syncPanel(space, panel, body, enabled, cx) {
    if (!space || !panel) return;
    const now = shownPanel(panel, body);
    const stored = savedPanels()[space.id];
    if (space.id !== this.space) {
      const switching = this.space !== undefined;
      this.space = space.id;
      this.pending = null;
      const want = enabled.has(stored) ? stored : null;
      if (switching && want !== now) {
        this.showPanel(want, cx);
        return;
      }
    }
    if (this.pending && this.pending.want !== now) return;
    this.pending = null;
    // Keep choices for panels available in a different composition.
    if (now !== null || typeof stored !== "string" || enabled.has(stored)) {
      this.savePanel(space.id, now);
    }
  }

  renderMenu(t) {
    const close = () => closeOverlay(props().overlay);
    const allPanes = panes();
    const hidden = shared("names.hidden") === true; // names:
    const tabs = (spaces().find(s => s.active)?.tabs ?? []).filter(tab => this.menu.ids.includes(tab.id));
    const pick = tab => { close(); run("tab.select", { id: tab.id }); };
    return v_flex().id("hidden-tabs").track_focus(this.menu.focus).w_full().min_h(0).p(5).bg(t.popover).text_size(12.8)
      .when(tabs.length > 9, el => el.h(300).overflow_y_scrollbar().mode("hover").track_scroll(this.menu.scroll))
      .on_key_down((e, cx) => {
        if (e.key === "escape") close();
        else if ((e.key === "up" || e.key === "down") && tabs.length) {
          this.menu.at = (this.menu.at + (e.key === "down" ? 1 : tabs.length - 1)) % tabs.length;
          if (tabs.length > 9) this.menu.scroll.scroll_to_item(this.menu.at);
        }
        else if (e.key === "enter") { if (tabs[this.menu.at]) pick(tabs[this.menu.at]); }
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .children(tabs.map((tab, i) => {
        const lead = allPanes.find(p => p.tab === tab.id && p.program?.agent) ?? allPanes.find(p => p.tab === tab.id);
        const program = lead?.program;
        // names: the same made-up name as the tab in the row.
        const name = hidden ? alias.label(label(tab, lead), program?.name) : label(tab, lead);
        return h_flex().id(`hidden-tab-${tab.id}`).h(31).px(8).gap(9).rounded(7).items_center().flex_none()
          .text_color(t.foreground).when(i === this.menu.at, el => el.bg(t.selected)).hover(s => s.bg(t.hover)).cursor_pointer()
          .on_click(() => pick(tab))
          .child(div().size(14).flex_none().when(Boolean(program?.icon), el => el.child(program.tint ? svg(program.icon).size(14).text_color(t.muted) : image(program.icon).size(14))))
          .child(div().flex_1().min_w(0).truncate().child(name))
          .when(tab.status === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
          .when(tab.status === "blocked" || tab.status === "done", el => el.child(div().size(6).rounded(3).flex_none().bg(t[tab.status])))
          // names: the check stays on the active tab while the arrow keys move the highlight.
          .when(Boolean(tab.active), el => el.child(svg("mods/workspace-chrome/check.svg").size(12).flex_none().text_color(t.accent)));
      }));
  }

  render(cx) {
    const t = theme();
    if (this.menu) return this.renderMenu(t);
    const space = spaces().find(p => p.active);
    const shown = space?.tabs ?? [];
    const hidden = shared("names.hidden") === true; // names:
    const active = shown.findIndex(tab => tab.active);
    const selected = shown[active]?.id;
    const allPanes = panes();
    const root = layout(), sidebar = findNode(root, SIDEBAR.id), w = window();
    rememberWidth(root, sidebar);
    this.syncSidebar(sidebar);
    // With the sidebar gone the sheet would touch the window's edge: give it the same margin as on the right.
    const leftMargin = findNode(root, "sheet-left-margin");
    if (leftMargin && Boolean(leftMargin.hidden) === Boolean(sidebar?.hidden))
      run(sidebar?.hidden ? "layout.show" : "layout.hide", { id: "sheet-left-margin" });
    // Old saved rails and a dragged-narrow sidebar can be smaller than the window buttons.
    const lightsPadding = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights
      ? Math.max(0, (root.traffic_lights[0] + 64) / settings().zoom - (sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0))
      : 0;
    if (selected !== this.selected || active !== this.selectedIndex) {
      this.selected = selected;
      this.selectedIndex = active;
      if (active >= 0) this.scroll.scroll_to_item(active);
    }
    const panel = findNode(root, "panel"), body = findNode(root, "panel-body");
    // names: a new folder or space clears the shown count at once and reads the new one.
    const changesKey = this.changesTarget()?.key ?? null;
    if (changesKey !== this.changesKey) {
      this.changesKey = changesKey;
      setCount("changes", null);
      if (!checking()) cx.spawn(async cx => {
        await cx.sleep(0);
        if (window()?.visible && await this.readChanges()) cx.notify();
      });
    }
    // names: measure, restore and draw the same panels, even when only icons fit.
    setCount("commissions", waitingOf(shared("commissions")));
    const { main, more: moreTools, enabled } = panelTools(body, shared("workspace.panels"), this.pinned);
    const buttons = [...main, ...moreTools];
    const countOf = button => { const n = button.count?.(); return Number.isFinite(n) && n > 0 ? n : 0; };
    const editor = Boolean(this.hasEditor && selected);
    // names: Editor lives in the ⋯ popup, which marks it while this tab's editor is open.
    const editorOpen = editor && allPanes.some(p => p.tab === selected && p.mod === "file-editor");
    const windows = w?.platform === "windows";
    const rowWidth = (this.rowWidth ?? Infinity) / settings().zoom;
    const captions = w?.buttons ? 3 * (windows ? 28 : 22) + 2 * 8 + 16 : 0;
    const restore = sidebar?.hidden ? 28 : 0;
    // names: the + button, and the one listing every tab.
    const tabButtons = shown.length > 1 ? 56 : 28;
    const compact = rowWidth - Math.max(11, lightsPadding) - 12 - captions - restore - tabButtons < 90;
    const left = Math.max(compact ? 4 : 11, lightsPadding);
    const right = compact ? 4 : 12;
    const captionWidth = w?.buttons && compact ? 3 * 20 + 2 * 4 : captions;
    const tabRoom = rowWidth - left - right - restore - captionWidth - tabButtons;
    // Keep room for the active tab before giving any of it to the panels.
    // names: the main buttons are pills with a label and a count; the rest go behind one ⋯ button.
    // Labels when they fit, else icons, else Editor and the main panels join the ⋯ popup (see fitPanels()).
    const fit = fitPanels({ room: tabRoom - 110, main, more: moreTools, editor, labels: toolbarLabels(shared(TOOLBAR_LABELS)), count: countOf, pinned: this.pinned });
    const panelLabels = fit.mode === "labels";
    const panelIcons = fit.mode !== "popup";
    const popupItems = [...fit.popup, ...(fit.tail ?? []), ...moreTools.map(b => ({ ...b, group: "more" }))];
    // names: what the ⋯ button carries for counted panels folded into its popup (see moreBadge()).
    const badge = moreBadge(popupItems, countOf);
    const tabWidth = tabRoom - fit.need[fit.mode];
    const narrowTab = tabWidth < 145;

    const stop = (_e, cx) => cx.stop_propagation();
    const button = (id, icon, label, action, round = false, size = round ? 22 : 28) => div().id(id).size(size).flex_none().flex().items_center().justify_center()
      .rounded(round ? size / 2 : 6).when(round, el => el.bg(t.raised)).text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
      .accessibility_label(label).tooltip(label).on_mouse_down("left", stop).on_click(action).child(icon);
    // names: tabs are pills now (the Fantasy Glass look), so no tab joins the sheet below it and a program's
    // own background no longer colors the active tab.
    const blockedTabs = new Set(agents().filter(a => a.status === "blocked").map(a => a.tab));
    // names: the drag's feedback (see stir()).
    const moving = Boolean(this.drag?.moving);
    const dragged = moving ? this.drag.id : null;
    const landing = moving ? this.drag.gap : null;
    const marker = () => div().absolute().top(6).w(2).h(TAB_HEIGHT - 12).rounded(1).bg(t.accent);
    const item = (c, i) => {
      const lead = allPanes.find(p => p.tab === c.id && p.program?.agent) ?? allPanes.find(p => p.tab === c.id);
      const program = lead?.program;
      // names: a tab's number and a bare program's name stay; the rest is made up.
      const name = hidden ? alias.label(label(c, lead), program?.name) : label(c, lead);
      const ink = c.active ? t.foreground : t.muted;
      const squeeze = c.active && narrowTab;
      const blocked = blockedTabs.has(c.id);
      // names: a goodie's picture, if there is one. A wide one needs room.
      const extra = goodie(lead), picture = squeeze && extra?.width > extra?.height ? null : extra;
      // names: a pill (rounded full): the active one is `raised` with a 1 px border.
      const tab = h_flex().id(`tab-${c.id}`).h(PILL_HEIGHT).px(squeeze ? 8 : 13).gap(squeeze ? 4 : 7).rounded(PILL_HEIGHT / 2).items_center().flex_none().text_size(12.5)
        .border_1().border_color(c.active ? t.border : t.chrome + "00")
        .when(c.active, el => el.bg(t.raised).font_medium()
          .when(Number.isFinite(tabWidth), tab => tab.max_w(Math.max(0, tabWidth - (compact ? 0 : 18)))))
        .when(c.active || blocked, el => el.tooltip(blocked ? `${name} (needs you)` : name))
        .when(!c.active, el => el.hover(s => s.bg(t.hover)))
        // names: a dragged tab that isn't the selected one keeps a slab under it, so it reads as held.
        .when(!c.active && dragged === c.id, el => el.bg(t.selected))
        .text_color(ink)
        .on_mouse_down("left", (e, cx) => {
          cx.stop_propagation(); this.pressed = c.id;
          // names: arms the drag (stir() starts it); a drag left behind ends first.
          this.still(cx);
          this.drag = { id: c.id, x: e.position.x, y: e.position.y, moving: false, gap: null, hit: false, pane: null };
          if (e.click_count === 2) run("tab.rename", { id: c.id });
        })
        // names: the drop lands at the gap drawn (release()), not on the tab released over.
        .on_mouse_up("left", (_e, cx) => this.release(c, shown, cx))
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: c.id, space: space.id } } }); })
        // names: a tab with an agent that needs you has a 6 px `blocked` dot before its icon, a finished
        // one a `done` dot there (the mockup's tab: dot, icon, name, ×). Working keeps its spinner.
        .when(blocked || c.status === "blocked" || c.status === "done", el => el.child(div().size(6).rounded(3).flex_none().bg(blocked || c.status === "blocked" ? t.blocked : t.done)))
        .when(Boolean(program?.icon), el => el.child(div().flex_none().opacity(c.active ? 1 : 0.6)
          .child(picture ? image(picture.path).w(picture.width).h(picture.height)
            : program.tint ? svg(program.icon).size(14).text_color(ink) : image(program.icon).size(14))))
        .child(div().min_w(0).max_w(170).truncate().child(name))
        .when(!squeeze && Boolean(c.zoomed), el => el.child(svg("mods/pane/unzoom.svg").size(12).flex_none().text_color(t.accent)))
        .when(!squeeze && c.status === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
        .when(c.active && !squeeze, el => el.child(div().id(`close-${c.id}`).flex_none().text_color(t.dim).hover(s => s.text_color(ink))
          .accessibility_label("Close tab").tooltip("Close tab")
          .on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); run("tab.close", { id: c.id }); }).child(svg("mods/pane/close.svg").size(12))));
      return h_flex().id(`tab-slot-${c.id}`).relative().h(TAB_HEIGHT).items_center().flex_none().px(2.5)
        // names: the dragged tab fades, feet and all, as if lifted out of the row; the gap it
        // would land in is an accent line. over() finds the gap from the pointer.
        .opacity(dragged === c.id ? DRAG_DIM : 1).transition("opacity", { duration: 120, easing: "ease-out" })
        .when(moving, el => el.on_mouse_move((e, cx) => this.over(e, i, shown, cx)))
        .when(landing === i, el => el.child(marker().left(i === 0 ? 0 : -1)))
        .when(landing === shown.length && i === shown.length - 1, el => el.child(marker().right(0)))
        // A rename or status dot on this or an earlier tab can push the active one out.
        .on_size_change((size, cx) => {
          this.widths.set(c.id, size.width / settings().zoom);
          if (i <= active) { this.scroll.scroll_to_item(active); cx.notify(); }
          this.measure(cx);
        })
        .child(tab);
    };
    this.shown = shown;
    const ids = new Set(shown.map(tab => tab.id));
    for (const id of this.widths.keys()) if (!ids.has(id)) this.widths.delete(id);
    if (!shown.length) {
      this.measuring?.cancel();
      this.measuring = null;
      this.edges = { left: [], right: [] };
    }
    const shape = `${[...ids]}|${selected}|${this.rowWidth}`;
    if (shape !== this.shape) { this.shape = shape; this.measure(cx); }
    const hiddenLeft = this.edges.left.filter(id => ids.has(id)), hiddenRight = this.edges.right.filter(id => ids.has(id));
    // How many tabs are off that side; a click lists them.
    const more = (side, hidden) => div().h(TAB_HEIGHT).self_end().flex_none().flex().items_center().when(side === "left", el => el.mr(4)).when(side === "right", el => el.ml(4).mr(6))
      .child(h_flex().id(`more-${side}`).h(22).px(7).items_center().rounded(11).text_size(11.5).font_medium()
        .bg(t.raised).text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
        .accessibility_label(`${hidden.length} more tabs`).tooltip(`${hidden.length} more`)
        .on_mouse_down("left", stop).on_click(() => openOverlay({ mod: "tabs-names", kind: "popup", width: 220,
          height: Math.min(310, hidden.length * 31 + 10), props: { hidden } }))
        .child(side === "left" ? `‹ ${hidden.length}` : `${hidden.length} ›`));
    const rect = PathBuilder.fill().move_to("0%", "0%").line_to("100%", "0%").line_to("100%", "100%").line_to("0%", "100%").close().build();
    const fade = side => div().absolute().top(0).h_full().w(36).when(side === "left", el => el.left(0)).when(side === "right", el => el.right(0))
      .child(globalThis.window.paint_path(rect, Background.linear_gradient(side === "left" ? 270 : 90, `${t.chrome}00`, t.chrome)).absolute().top(0).left(0).size_full());
    this.syncPanel(space, panel, body, enabled, cx);
    // names: Editor toggles a pane, while Files, Search and Git switch the side panel through togglePanel().
    // names: a pill (rounded full); the one that is on is `raised` with a 1 px border. `count` is a badge:
    // beside the label, or small on the icon's corner when only icons fit. `words` is the count in words,
    // in the accessibility label and the tooltip (a labelled pill with a count gets one too).
    const toolButton = (id, label, icon, on, click, tip, count, words) => h_flex().id(id).relative().h(PILL_HEIGHT).flex_none().items_center().rounded(PILL_HEIGHT / 2)
      .when(panelLabels, el => el.px(9).gap(6)).when(!panelLabels, el => el.w(TOOL_ICON_WIDTH).justify_center())
      .role("button").accessibility_label(count ? `${label}, ${words || count}` : label)
      .when(Boolean(tip) || !panelLabels || count > 0, el => el.tooltip(tip ?? (count > 0 ? `${label}: ${words || count}` : label)))
      .text_size(12.5).border_1().border_color(on ? t.accent + "55" : t.chrome + "00").when(on, el => el.bg(t.raised)).text_color(on ? t.foreground : t.muted)
      .hover(s => s.bg(t.hover)).on_mouse_down("left", stop)
      // names: Commissions' sparkle in `t.accent`, as the mockup's gold ✦.
      .on_click(click).child(svg(icon).size(14).when(id === "panel-commissions", el => el.text_color(t.accent))).when(panelLabels, el => el.child(label))
      .when(panelLabels && count > 0, el => el.child(cnt(id, count)))
      .when(!panelLabels && count > 0, el => el.child(cnt(id, count, true)));
    // names: the count badge: 10 px; `blocked` for Commissions, violet (`ansi5`) at 20% for Changes, as the
    // mockup. `small`: on an icon's top right corner, over the 28 px square (the fit maths give icons no
    // extra room).
    const tone = blocked => blocked ? { bg: t.blocked, fg: t.background } : { bg: t.ansi5 + "33", fg: t.ansi5 };
    const cnt = (id, n, small) => {
      const c = tone(id === "panel-commissions");
      return div().id(`count-${id}`).px(small ? 4 : 6).rounded(8).flex_none().text_size(10).font_semibold().line_height(small ? "13px" : "15px")
        .when(Boolean(small), el => el.absolute().top(0).right(0))
        .bg(c.bg).text_color(c.fg).child(small ? badgeText(n) : String(n));
    };
    const bindings = panelIcons ? keys() : [];
    const panelButton = button => {
      const { id, label, icon, toggle } = button;
      const on = panel && !panel.hidden && body?.active === id;
      const n = countOf(button), words = countWords(id, n);
      // names: Editor, once pinned, is a pill too: on while this tab's editor is open.
      const editorPill = id === "editor";
      const click = editorPill ? () => this.editorAction(selected, "toggle-editor") : (_e, cx) => this.togglePanel(id, cx);
      const tip = panelLabels ? null : tipOf(n ? `${label}: ${words}` : label, editorPill ? "toggle-editor" : toggle, bindings);
      return toolButton(`panel-${id}`, label, icon, editorPill ? editorOpen : on, click, tip, n, words)
        // names: a pinned pill's right-click menu has Unpin, which puts it back into the ⋯ popup.
        .when(Boolean(button.pinned), el => el.on_mouse_down("right", (_e, cx) => {
          cx.stop_propagation();
          openOverlay({ mod: "tabs-more", kind: "popup", width: 200, height: 41, at: "pointer",
            props: { items: [{ id: `unpin-${id}`, label: `Unpin ${label}`, icon: "mods/workspace-chrome/pin-off.svg", command: `unpin-${id}`, group: "more" }] } });
        }));
    };
    // names: the ⋯ button lists the other panels in the tabs-more popup, which runs tabs-names.panel-<id>.
    const moreOn = panel && !panel.hidden && popupItems.some(b => b.id === body?.active);
    // names: with a counted panel folded in, it carries the waiting count (`blocked`) or a dot (`accent`).
    const moreTip = badge ? `More panels: ${badge.words}` : "More panels";
    const moreButton = () => h_flex().id("panel-more").relative().size(TOOL_ICON_WIDTH).flex_none().items_center().justify_center().rounded(PILL_HEIGHT / 2)
      .role("button").accessibility_label(moreTip).tooltip(moreTip)
      .border_1().border_color(moreOn ? t.border : t.chrome + "00").when(moreOn, el => el.bg(t.raised)).text_color(moreOn ? t.foreground : t.muted)
      .hover(s => s.bg(t.hover)).on_mouse_down("left", stop)
      .on_click(() => openOverlay({ mod: "tabs-more", kind: "popup", width: 200, height: popupItems.length * 31 + 10 + (fit.popup.length && (moreTools.length || fit.tail?.length) ? 7 : 0), at: "pointer",
        // names: a pick of what can be pinned runs pick-<id> (pins it, then opens it); Files and Changes, folded
        // in on a narrow bar, keep their own command.
        props: { items: popupItems.map(b => ({ id: b.id, label: b.label, icon: b.icon, command: PINNABLE.has(b.id) && !b.pinned ? `pick-${b.id}` : b.command, group: b.group,
          count: countOf(b), words: countWords(b.id, countOf(b)),
          on: b.id === "editor" ? editorOpen : Boolean(panel && !panel.hidden && body?.active === b.id) })) } }))
      .child(svg("mods/tabs-names/more.svg").size(15))
      .when(badge?.n > 0, el => el.child(div().id("count-panel-more").px(4).rounded(8).text_size(10).font_semibold().line_height("13px")
        .absolute().top(0).right(0).bg(tone(true).bg).text_color(tone(true).fg).child(badgeText(badge.n))))
      .when(Boolean(badge) && !(badge.n > 0), el => el.child(div().id("count-panel-more").size(6).rounded(3).absolute().top(4).right(4).bg(t.accent)));
    const windowIcon = name => svg(`mods/tabs-names/win-${name}.svg`).size(windows && !compact ? 16 : 14);
    const captionSize = compact ? 20 : windows ? 28 : 22;
    return h_flex().id("sheet-tab-row").relative().size_full().min_w(0).pl(left).pr(right)
      .on_size_change(({ width }, cx) => {
        if (width === this.rowWidth) return;
        this.rowWidth = width;
        cx.notify();
      })
      // names: the move also starts the drag (stir()), and outside the row nothing is aimed at;
      // without the button held, the drag ends with no move.
      .on_window_mouse_move((e, cx) => {
        if (e.pressed_button !== "left") { this.pressed = null; this.still(cx); return; }
        this.stir(e, cx);
        const l = e.local_position, b = e.bounds;
        if (l.x < 0 || l.y < 0 || l.x >= b.width || l.y >= b.height) this.aim(null, cx);
      })
      // names: over the row but not over a tab (the + button, the toolbar, empty space): nowhere.
      .when(moving, el => el.on_mouse_move((_e, cx) => { const d = this.drag; if (!d?.moving) return; if (!d.hit) this.aim(null, cx); d.hit = false; }))
      // names: a release in the row that no tab took, and any press that didn't start the drag,
      // end it with no move; a release elsewhere in the window too, a step later (ended()).
      .on_mouse_up("left", (_e, cx) => { this.pressed = null; this.still(cx); })
      .on_window_mouse_up("left", (_e, cx) => this.ended(cx))
      .on_mouse_down("left", (_e, cx) => this.still(cx))
      .on_mouse_down_out((_e, cx) => this.still(cx))
      .when(moving, el => el.cursor_grabbing())
      // names: holds the keyboard while a tab is dragged, for Escape. Not under the pointer, so a
      // click never focuses it.
      .child(div().id("tab-drag-keys").absolute().size(0).track_focus(this.keys).on_key_down((e, cx) => {
        if (e.key !== "escape" || !this.drag?.moving) return;
        cx.stop_propagation();
        this.pressed = null;
        this.still(cx);
      }))
      .on_scroll_wheel((e, cx) => { this.wheel(e); this.measure(cx); })
      .when(Boolean(sidebar?.hidden), el => el.child(h_flex().h(TAB_HEIGHT).self_end().flex_none().items_center()
        .child(Button.new("restore-sidebar").size(28).flex_none().flex().items_center().justify_center().rounded(6)
          .text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).focus(s => s.bg(t.selected))
          .accessibility_label("Show sidebar").tooltip("Show sidebar").on_mouse_down("left", stop)
          .on_click(toggleSidebar).child(svg("mods/workspace-chrome/sidebar.svg").size(15)))))
      .when(hiddenLeft.length > 0, el => el.child(more("left", hiddenLeft)))
      .child(div().relative().flex_initial().min_w(0).h_full()
        .child(h_flex().id("tab-scroll").h_full().items_center().overflow_x_scroll().track_scroll(this.scroll)
          .on_size_change((_size, cx) => { if (active >= 0) { this.scroll.scroll_to_item(active); cx.notify(); } this.measure(cx); })
          .children(shown.map(item)))
        .when(hiddenLeft.length > 0, el => el.child(fade("left")))
        .when(hiddenRight.length > 0, el => el.child(fade("right"))))
      .when(hiddenRight.length > 0, el => el.child(more("right", hiddenRight)))
      .child(div().h(TAB_HEIGHT).self_end().flex_none().flex().items_center()
        .child(button("tab-new", svg("mods/workspace-chrome/plus.svg").size(15), "New tab", () => openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 })))
        // names: lists every tab of the space, in the popup of more().
        .when(shown.length > 1, el => el.child(button("tab-list", svg("mods/workspace-chrome/chevron-down.svg").size(14), "List all tabs",
          () => openOverlay({ mod: "tabs-names", kind: "popup", width: 320, height: Math.min(310, shown.length * 31 + 10),
            props: { hidden: shown.map(tab => tab.id), at: Math.max(0, active) } })))))
      .child(div().flex_1())
      .child(h_flex().h(TAB_HEIGHT).self_end().flex_none().items_center()
        // names: the panels of panels.js; Editor is in the ⋯ popup (fitPanels()).
        .child(h_flex().gap(EDITOR_GAP).flex_none().items_center().children(fit.pills.map(panelButton))
          .when(popupItems.length > 0, el => el.child(moreButton())))
        .when(w?.buttons, el => el.child(h_flex().ml(compact ? 0 : 16).gap(compact ? 4 : 8).flex_none()
          .child(button("minimize", windowIcon("min"), "Minimize", () => run("window.minimize"), !windows, captionSize))
          .child(button("maximize", windowIcon(w.maximized ? "restore" : "max"), w.maximized ? "Restore" : "Maximize", () => run("window.maximize"), !windows, captionSize))
          .child(button("close-window", windowIcon("close"), "Close window", () => run("window.close"), !windows, captionSize)))));
  }
}
