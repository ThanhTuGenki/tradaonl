// Modified from Herdr's `workspace-status` mod (version 0.1.19, Apache-2.0): see NOTICE at the
// repository root. Changes, each marked "names:": the command `hide-names.toggle` that turns shared
// `names.hidden` on and off, turning it off when the app has started again since it was turned on,
// and the Fantasy Glass row: no fill and no top border (it sits on the desk, under the cards), the
// quota and the figures, without the machine, branch, agents' count and palette hint of the original.

import { View, div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { props, notify, layoutOptions, settings, spaces, theme, run, window, shared, setShared, nextCommand, exec, checking, appHome, readTextFile, layout } from "herdr";
import { importFeatures, followBlocks } from "./feature-blocks.js";
import { usageQuota, localStats, machinePart, devPorts, portsPart, commissionsPart, usageEntry } from "./status-parts.js";
import { deskInk } from "./desk-ink.js";

// Fantasy Glass: the quota, this computer's figures, the listening ports and the commissions done
// today, drawn in the status row. A quota bar is 44 x 4, its color the tone's theme color.
const PORT_POLL_MS = 15_000;
const BAR_W = 44;

// names: the Herdr app's own process (its id and when it started), read through the parent of a
// program it runs. Its executable is called Herdr on macOS.
const BOOT = 'ps -o comm= -p "$PPID"; echo "$PPID $(ps -o lstart= -p "$PPID")"';

export default class WorkspaceStatus extends View {
  // names: the toggle, and the start check.
  init(_props, cx) {
    if (checking()) return;
    // names: only the tradaonl layout delegates its optional blocks to this row.
    this.manageFeatures = props()?.manageFeatures === true;
    if (this.manageFeatures && shared("tradaonl.features") == null) cx.spawn(async cx => {
      try { await importFeatures(); }
      catch { notify({ title: "Couldn't import tradaonl preferences", body: "Check settings.json and reopen the layout.", level: "warning" }); }
    });
    this.ports = null;
    this.pollPorts(cx);
    // Agent Usage installed: the quota (or "Usage" before any reading) opens its dialog. Read again
    // whenever the layout, the feature switches or the poll's block change (checkUsage()), so an
    // installation after start shows the entry.
    this.usage = false;
    this.usageSig = null;
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "toggle") setShared("names.hidden", shared("names.hidden") !== true);
        cx.notify();
      }
    });
    // Names hidden in an earlier run of the app are shown again: the mode is for a screenshot.
    cx.spawn(async () => {
      try {
        const r = await exec("sh", ["-c", BOOT], { timeout: 5000 });
        const [comm, id] = r.stdout.trim().split("\n").map((l) => l.trim());
        if (r.code !== 0 || !/(^|\/)Herdr$/i.test(comm ?? "") || !id) return;
        const boot = id.replace(/\s+/g, " ");
        if (shared("names.boot") === boot) return;
        if (shared("names.hidden") === true) setShared("names.hidden", false);
        setShared("names.boot", boot);
      } catch { /* no ps: the flag stays as it is */ }
    });
  }

  // Listening ports of this computer, polled while the window is shown. Hidden on Windows and
  // when lsof is missing or fails (this.ports stays null).
  pollPorts(cx) {
    cx.spawn(async (cx) => {
      await cx.sleep(0);
      if (window()?.platform === "windows") return;
      for (;;) {
        if (window()?.visible) {
          let ports = null;
          try {
            const r = await exec("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-Fcn"], { timeout: 5000 });
            if (r.code === 0) ports = devPorts(r.stdout);
          } catch { /* no lsof: the part stays hidden */ }
          if (ports !== this.ports) { this.ports = ports; cx.notify(); }
        }
        await cx.sleep(PORT_POLL_MS);
      }
    });
  }

  quotaPill(t, { label, pct, tone }) {
    const ink = tone === "blocked" ? t.blocked : tone === "working" ? t.working : t.ansi2;
    return h_flex().flex_none().gap(5).items_center()
      .child(div().flex_none().child(label))
      .child(div().flex_none().text_color(ink).child(`${pct}%`))
      .child(div().flex_none().w(BAR_W).h(4).rounded(2).overflow_hidden().bg(t.border)
        .child(div().h(4).w(Math.round(BAR_W * pct / 100)).rounded(2).bg(ink)));
  }

  // names: this part of the status row stays visible when Spotify Mini is hidden.
  // Remember each switch-off even if it happens entirely within a Spotify command.
  noteSpotifySwitch() {
    const on = (shared("tradaonl.features") ?? layoutOptions()).spotify_mini !== false;
    const turnedOff = this.spotifyOn === true && on === false;
    this.spotifyOn = on;
    if (turnedOff) {
      const key = "spotify-mini.generation";
      setShared(key, (Number(shared(key)) || 0) + 1);
    }
  }

  // Reads Agent Usage's manifest when the layout, the feature switches or the poll's block (shown once
  // the package is installed) changed since the last read. From render(): the read waits a sleep.
  checkUsage(cx) {
    const watch = (function find(node) {
      if (node?.id === "usage-watch") return node;
      for (const c of node?.children ?? []) { const m = find(c); if (m) return m; }
      return null;
    })(layout());
    const sig = JSON.stringify([shared("layout") ?? null, shared("tradaonl.features") ?? null, watch ? Boolean(watch.hidden) : null]);
    if (sig === this.usageSig || checking()) return;
    this.usageSig = sig;
    cx.spawn(async (cx) => {
      await cx.sleep(0);
      const installed = (await readTextFile(appHome() + "/mods/agent-usage/mod.json").catch(() => null)) != null;
      if (installed !== this.usage) { this.usage = installed; cx.notify(); }
    });
  }

  render(cx) {
    this.noteSpotifySwitch();
    if (this.manageFeatures) followBlocks(this, cx);
    // Fantasy Glass: light ink on the Glow desk, whatever the theme (deskInk()).
    const t = deskInk(theme(), layoutOptions(), settings()?.dark);
    const space = spaces().find(s => s.active);
    this.checkUsage(cx);
    // The quota moved here from the sidebar's widget (Fantasy Glass), none while Agent Usage is off.
    // Without a reading yet, a muted "Usage" opens the dialog.
    const usageOn = (shared("tradaonl.features") ?? {}).agent_usage !== false;
    const quota = usageQuota(shared("agent-usage.limits"), shared("agent-usage.polled"), usageOn);
    const usage = usageEntry(quota, this.usage, usageOn);
    const openUsage = (_e, cx) => { cx.stop_propagation(); run("mod.open", { name: "agent-usage" }); };
    const right = [
      machinePart(localStats(shared("machine-stats"), space?.machine || "")),
      portsPart(this.ports, space?.machine),
    ].filter(Boolean);
    const done = commissionsPart(shared("commissions")?.doneToday);
    // names: Fantasy Glass: no fill (the row sits on the desk, under the cards), the quota at the left and
    // the figures at the right. The machine, the branch and the agents' count left it: the sidebar's footer
    // counts the agents, the pane header names the folder and branch. No palette hint either.
    return h_flex().size_full().min_w(0).overflow_hidden().px(14).gap(16).items_center().text_size(11.8).text_color(t.muted)
      .when(quota.length > 0, el => el.child(h_flex().id("quota").flex_none().gap(16).items_center()
        .when(usage === "quota", el => el.cursor_pointer().tooltip("Agent Usage").on_click(openUsage))
        .children(quota.map(q => this.quotaPill(t, q)))))
      .when(usage === "entry", el => el.child(div().id("usage").flex_none().text_color(t.dim).cursor_pointer()
        .hover(s => s.text_color(t.foreground)).tooltip("Agent Usage: no reading yet").on_click(openUsage).child("Usage")))
      .child(div().flex_1())
      .children(right.map(text => div().flex_none().text_color(t.dim).child(text)))
      .when(Boolean(done), el => el.child(div().flex_none().text_color(t.accent).child(done)));
  }
}
