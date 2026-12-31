// Modified from Herdr's `sheet-side` mod (version 0.1.21, Apache-2.0): see NOTICE at the repository
// root. The tradaonl layout shows only its `top` and `foot` parts; `spaces` and `agents` are left
// as shipped. Changes, each marked "names:": while shared `names.hidden` is on, the footer and the
// machine menu draw made-up machine names (alias.js); the top has no "Search or run" field (it only
// opened the palette); Escape folds the space menu's colors before it closes the menu; and what opens a
// dialog ends with "…". The popups it opens itself are `side-names`. Fantasy Glass (names:): the top
// has the sidebar's title "Herdr · Party" in the serif, Go To and the sidebar button; the footer has
// "Settings" with its words and the count of agents (party.js); the machines menu stays on the rail.

import { View, div, image } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { agents, appHome, checking, keys, layout, openOverlay, props, readTextFile, run, shared, spaces, theme, updates, window } from "herdr";
// names: a made-up machine name while shared `names.hidden` is on.
import * as alias from "./alias.js";
import { AgentList, groupedBySpace } from "./agents.js";
import { SidebarMenu, formatShortcut, icon } from "./menus.js";
import { SpaceList } from "./spaces.js";
import { SIDEBAR, DEFAULT_SIDEBAR_WIDTH, expanded, findNode, sidebarMode, rememberWidth, toggleSidebar } from "./sidebar.js";
// names: the Fantasy Glass title and count.
import { TITLE, partyCount } from "./party.js";

// names: the guide's serif chain is Iowan Old Style, Palatino, Georgia; font_family() takes one family,
// so the first one the system has: all three ship with macOS, and Windows has Georgia (its Palatino is
// "Palatino Linotype"). Elsewhere Georgia is the likeliest; a missing family falls back to the default.
const serif = () => (!window() || window().platform === "macos" ? "Iowan Old Style" : "Georgia");

export default class SheetSide extends View {
  init(_props, cx) {
    const options = props();
    if (options?.menu) { this.menu = new SidebarMenu(options, cx); return; }
    this.part = options?.part ?? "spaces";
    const persist = !checking();
    if (this.part === "spaces") {
      this.spaces = new SpaceList(cx, persist);
      this.scroll = ScrollHandle.new();
    } else if (this.part === "agents") {
      this.agents = new AgentList(cx, persist);
    } else if (this.part === "top" && persist) {
      // names: the search button opens Go To when it is installed, else the palette.
      cx.spawn(async (cx) => {
        await cx.sleep(0);
        this.hasGoTo = await readTextFile(`${appHome()}/mods/go-to/mod.json`).then((text) => text != null, () => false);
        if (this.hasGoTo) cx.notify();
      });
    }
  }

  button(t, id, glyph, label, action) {
    return h_flex().id(id).size(26).flex_none().items_center().justify_center().rounded(7)
      .text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().tooltip(label)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(action).child(icon(glyph, 15));
  }

  search(t, mac, width) {
    const hint = formatShortcut(keys().find(k => k.section === "global" && k.action === "app.palette")?.keys, mac);
    return h_flex().id("sheet-search").h(28).flex_1().min_w(0).items_center().px(9).gap(8).rounded(7)
      .bg(t.hover).text_color(t.dim).hover(s => s.bg(t.selected).text_color(t.foreground)).cursor_pointer()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(() => run("app.palette"))
      .child(image("frame/welcome/herdr.png").size(16).rounded(4).flex_none())
      .child(div().flex_1().min_w(0).truncate().text_size(12.5).child("Search or run"))
      .when(Boolean(hint) && width >= 210, el => el.child(div().flex_none().text_size(11).child(hint)));
  }

  top(t, narrow, mac, width) {
    const label = narrow ? "Expand sidebar" : sidebarMode() === "hide" ? "Hide sidebar" : "Fold sidebar";
    const toggle = this.button(t, "sheet-sidebar-toggle", "sidebar", label,
      toggleSidebar);
    const hasLights = mac && !window()?.fullscreen;
    if (narrow) {
      // The bottom expand button stays clear of the native title bar at any zoom.
      const rail = h_flex().size_full().justify_center();
      return hasLights && window()?.titlebar === "none" ? rail : rail.pt(11).items_center().child(toggle);
    }

    // The window buttons take this row's left side, so the search field sits under them.
    // pt(11): the row's middle meets the tab labels' (46 - 35/2), one line across the top.
    // names: no "Search or run" field, on any platform. Fantasy Glass: the title after the window
    // buttons (the rail's 76 px; 16 px without them), in the serif at 17 in `t.accent`, then Go To
    // (or the palette) and the toggle. The title gives way first.
    const action = this.hasGoTo ? "mod.open:go-to" : "app.palette";
    // keys() reads a file: only while the pointer is on the button, as the pane header does.
    const key = this.searchHot ? formatShortcut(keys().find(k => k.section === "global" && k.action === action)?.keys, mac) : "";
    const words = this.hasGoTo ? "Go to…" : "Search or run…";
    const search = this.button(t, "sheet-search", "search", key ? `${words} (${key})` : words,
      () => (this.hasGoTo ? run("mod.open", { name: "go-to" }) : run("app.palette")))
      .on_hover((hovered, cx) => { if (hovered !== Boolean(this.searchHot)) { this.searchHot = hovered; cx.notify(); } });
    return h_flex().size_full().pt(11).pl(hasLights ? 76 : 16).pr(8).gap(2).items_center()
      .child(div().flex_1().min_w(0).truncate().font_family(serif()).text_size(17).text_color(t.accent).child(TITLE))
      .child(search).child(toggle);
  }

  // "Agents 12": the window has no status row to count them. Grouped by space, no
  // "Needs you" group says how many need you, so the heading does.
  agentsTitle(t) {
    const list = agents();
    const needs = groupedBySpace() ? list.filter(a => a.status === "blocked").length : 0;
    return h_flex().gap(6).items_center().child("Agents")
      .when(list.length > 0, el => el.child(div().text_color(t.dim).opacity(0.8).child(String(list.length))))
      .when(needs > 0, el => el.child(div().text_color(t.blocked).child(`${needs} ${needs === 1 ? "needs" : "need"} you`)));
  }

  heading(t, title) {
    return h_flex().h(30).flex_none().px(8).items_center().justify_between()
      .text_size(11.5).font_medium().text_color(t.dim).child(title);
  }

  footer(t, narrow) {
    const machine = spaces().find(s => s.active)?.machine ?? null;
    // names: made up while hidden; this computer's label stays.
    const label = machine ? (shared("names.hidden") === true ? alias.machine(machine) : machine) : "This computer";
    const openMachines = () => openOverlay({ mod: "side-names", kind: "popup", width: 220, height: 320,
      props: { menu: "machines" } });
    const { app, mode } = updates();
    // names: "Settings" without "…", as the footer says it (the mockup; see design.md).
    const settings = this.button(t, "sheet-settings", "settings", "Settings", () => run("app.settings"))
      .relative().when(Boolean(app.ready || (app.available && !(mode === "auto" && app.downloading))), el => el.child(div().absolute().top(3).right(3).size(5).rounded_full().bg(t.accent)));
    if (narrow) return h_flex().size_full().items_center().justify_center()
      .child(this.button(t, "sheet-machines", machine ? "server" : "monitor", label, openMachines).w(22))
      .child(settings.w(22));

    // A hairline like the one over Agents: a long list ends here instead of running into the footer.
    // names: Fantasy Glass: "Settings" with its words (no "…": the mockup's, the owner's choice; see
    // design.md) and at the right "5 agents · 2 need you" (party.js). No machine button: the machine
    // rows' right-click menu has Add machine… and Manage machines… (spaces-sidebar), and a click on a
    // space goes to its machine.
    const { agents: count, need } = partyCount(agents());
    const ready = Boolean(app.ready || (app.available && !(mode === "auto" && app.downloading)));
    const settingsWords = h_flex().id("sheet-settings").relative().h(26).flex_none().px(8).gap(7).items_center().rounded(7)
      .text_size(12).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(() => run("app.settings"))
      .child(icon("settings", 15)).child("Settings")
      .when(ready, el => el.child(div().absolute().top(3).left(17).size(5).rounded_full().bg(t.accent)));
    return h_flex().size_full().px(8).gap(2).items_center().border_t(1).border_color(t.border)
      .child(settingsWords)
      .child(h_flex().flex_1().min_w(0).justify_end().gap(4).pr(8).text_size(11).text_color(t.dim)
        .child(div().flex_none().child(count))
        .when(Boolean(need), el => el.child(div().min_w(0).truncate().text_color(t.blocked).child(`· ${need}`))));
  }

  revealSpace() {
    if (this.spaces.activeAt >= 0) this.scroll.scroll_to_item(this.spaces.activeAt);
  }

  cancelSpaceDrag(cx) {
    if (this.spaces.pressed === null) return;
    this.spaces.pressed = this.spaces.over = null;
    cx.notify();
  }

  spaceList(t, narrow, mac, width) {
    const searchRow = mac && !narrow && !window()?.fullscreen;
    const allSpaces = spaces();
    const spaceRows = this.spaces.rows(t, narrow, allSpaces);
    const active = allSpaces.find(s => s.active)?.id;
    if (active !== this.revealed || this.spaces.activeAt !== this.revealedAt || this.narrow !== narrow) {
      this.revealed = active;
      this.revealedAt = this.spaces.activeAt;
      this.narrow = narrow;
      this.revealSpace();
    }
    return v_flex().size_full().min_h(0).text_size(13)
      .on_window_mouse_move((e, cx) => {
        if (e.pressed_button !== "left") this.cancelSpaceDrag(cx);
      })
      .when(searchRow, el => el.child(h_flex().flex_none().px(8).child(this.search(t, mac, width))))
      .child(this.heading(t, narrow ? "" : "Spaces").mt(1).mx(narrow ? 0 : 8)
        .when(narrow, el => el.justify_center().px(0))
        .child(this.button(t, "sheet-new-space", "plus", "New space", () => run("space.new"))))
      .child(v_flex().id("sheet-spaces").flex_1().min_h(0).px(narrow ? 0 : 8)
        .overflow_y_scrollbar().mode("hover").track_scroll(this.scroll)
        .on_size_change((_size, cx) => {
          if (this.spaces.activeAt < 0) return;
          this.revealSpace();
          cx.notify();
        })
        .on_mouse_up("left", (_e, cx) => this.cancelSpaceDrag(cx))
        .children(spaceRows));
  }

  agentList(t, narrow) {
    const grouped = groupedBySpace();
    const sort = this.button(t, "sheet-agent-sort", grouped ? "layers" : "clock",
      `Sort agents: ${grouped ? "Grouped by space" : "Priority"}`,
      () => openOverlay({ mod: "agents", kind: "popup", width: 200, height: 140, props: { sortMenu: true } }));
    return v_flex().size_full().min_h(0).text_size(13)
      .when(!narrow, el => el.child(this.heading(t, this.agentsTitle(t)).mx(8).mt(6).child(sort)))
      .when(!narrow && agents().length === 0, el => el.child(div().px(16).text_size(12).line_height("18px").text_color(t.dim)
        .tooltip("Older versions and agents inside tmux may not report it.")
        .child("Agents show up here once they report their status.")))
      .child(v_flex().id("sheet-agents").flex_1().min_h(0).px(narrow ? 0 : 8)
        .overflow_y_scrollbar().mode("hover").children(this.agents.rows(t, narrow)))
      .when(narrow, el => el.child(h_flex().h(28).flex_none().items_center().justify_center()
        .child(div().id("sheet-agents-expand").text_color(t.dim).hover(s => s.text_color(t.foreground)).tooltip("Expand sidebar")
          .on_click(toggleSidebar).child("»"))));
  }

  render() {
    const t = theme();
    if (this.menu) return this.menu.render(t);
    const root = layout();
    const node = findNode(root, SIDEBAR.id);
    const width = node?.size?.px ?? DEFAULT_SIDEBAR_WIDTH;
    const narrow = !expanded(width);
    if (this.part === "top") rememberWidth(root, node);
    switch (this.part) {
      case "top": return this.top(t, narrow, window()?.platform === "macos", width);
      case "foot": return this.footer(t, narrow);
      case "agents": return this.agents ? this.agentList(t, narrow) : div().size_full();
      default: return this.spaces ? this.spaceList(t, narrow, window()?.platform === "macos", width) : div().size_full();
    }
  }
}
