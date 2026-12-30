// The "more panels" popup of the tab row: a context-menu-style list of the panel buttons that do
// not fit as pills. It shows panel labels only (no space or project names), so it needs no alias.js.
// A pick runs the command `tabs-names.panel-<id>`, which `tabs-names` answers with the same
// togglePanel() as the button of its own row.

import { View, div, svg } from "gpui-kit";
import { Button, v_flex } from "gpui-base";
import { props, run, closeOverlay, theme } from "herdr";

export default class TabsMore extends View {
  init(_props, cx) {
    const items = Array.isArray(props()?.items) ? props().items : [];
    this.items = items;
    this.overlay = props()?.overlay;
    this.at = 0;
    this.focus = cx.focus_handle();
    this.focus.focus();
  }

  pick(item) {
    if (this.overlay) closeOverlay(this.overlay);
    run(item.command ? `tabs-names.${item.command}` : `tabs-names.panel-${item.id}`);
  }

  render() {
    const t = theme();
    const items = this.items ?? [];
    return v_flex().id("tabs-more").track_focus(this.focus).w_full().p(5).bg(t.popover).text_size(12.8)
      .on_key_down((e, cx) => {
        if (e.key === "escape") { if (this.overlay) closeOverlay(this.overlay); }
        else if ((e.key === "up" || e.key === "down") && items.length) this.at = (this.at + (e.key === "down" ? 1 : items.length - 1)) % items.length;
        else if (e.key === "enter") { if (items[this.at]) this.pick(items[this.at]); }
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .children(items.flatMap((item, i) => [
        // A thin line between the main panels (and Editor) and the more group.
        ...(i > 0 && item.group !== items[i - 1].group ? [div().h(1).mx(8).my(3).flex_none().bg(t.border)] : []),
        Button.new(`more-${item.id}`).role("menu_item").accessibility_label(item.label)
        .h(31).w_full().px(8).flex().flex_row().gap(9).rounded(7).items_center().flex_none().text_color(t.foreground)
        .when(i === this.at, el => el.bg(t.selected)).hover(s => s.bg(t.hover)).cursor_pointer()
        .on_click(() => this.pick(item))
        .child(svg(item.icon).size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().min_w(0).truncate().child(item.label))]));
  }
}
