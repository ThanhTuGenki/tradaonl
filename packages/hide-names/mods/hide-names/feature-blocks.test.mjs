import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { events, functionsFrom } from "../../../../docs/tests/mod-view.mjs";

const key = "tradaonl.features";
// Every optional block off (CI Dash too) but Issues, which the tests that use it turn on or off themselves.
const allOff = { agent_usage: false, machine_stats: false, database_explorer: false, spotify_mini: false, commissions: false, hub: false, ci_dash: false };
const layout = JSON.parse(readFileSync(new URL("../../../../layouts/tradaonl.json", import.meta.url), "utf8"));

function setup(readTextFile) {
  const values = { layout: "demo" }, calls = [];
  const host = {
    readTextFile, platform: () => "darwin", appHome: () => "/fixture", layout: () => layout,
    shared: name => values[name], setShared: (name, value) => { values[name] = value; },
    run: (command, { id }) => calls.push([command, id]),
  };
  return { values, calls, host, ...functionsFrom(new URL("feature-blocks.js", import.meta.url),
    host, ["importFeatures", "syncBlocks", "find", "followBlocks"]) };
}

test("the active layout seeds shared preferences once, without other layout fields", async () => {
  const saved = { spotify_mini: false, machine_stats: true, stats_interval: "60", container_discovery: false };
  let reads = 0;
  const h = setup(async () => {
    reads++;
    return JSON.stringify({ layouts: { demo: { ...saved, agent_usage: "false", helpers: "show" }, other: { agent_usage: false } } });
  });
  await h.importFeatures();
  assert.deepEqual({ ...h.values[key] }, saved);
  h.values[key].machine_stats = false;
  await h.importFeatures();
  assert.equal(reads, 1);
  assert.equal(h.values[key].machine_stats, false);
});

test("late migration cannot overwrite a change or an active layout switch", async () => {
  for (const change of [{ layout: "other" }, { [key]: { machine_stats: true } }]) {
    const h = setup(async () => '{"layouts":{"demo":{"machine_stats":false}}}');
    const pending = h.importFeatures();
    Object.assign(h.values, change);
    await pending;
    assert.equal(h.values[key], change[key]);
  }
});

test("the status block shows only installed, enabled features and hides them without editing the layout file", async () => {
  const h = setup(async path => path.includes("/spotify-mini/") ? null : "{}");
  assert.equal(h.find(layout, "status").content.props.manageFeatures, true);
  h.values[key] = { agent_usage: false, issues: false, commissions: false, hub: false, ci_dash: false };
  await h.syncBlocks();
  assert.deepEqual(h.calls, [["layout.show", "database"], ["layout.show", "machine-stats"]]);
  const block = h.find(layout, "machine-stats");
  assert.equal(block.hidden, true);
  block.hidden = false;
  try {
    h.values[key].machine_stats = false;
    await h.syncBlocks();
    assert.deepEqual(h.calls.at(-1), ["layout.hide", "machine-stats"]);
  } finally { block.hidden = true; }
});

test("turning Issues off while it is the panel shown goes back to Files first", async () => {
  const h = setup(async () => "{}");
  const block = h.find(layout, "issues"), body = h.find(layout, "panel-body");
  assert.equal(block.hidden, true);
  h.values[key] = { ...allOff, issues: false };
  block.hidden = false;
  try {
    await h.syncBlocks();
    assert.deepEqual(h.calls.splice(0), [["layout.hide", "issues"]], "another panel stays");
    body.active = "issues";
    const selected = [];
    h.host.run = (command, args) => selected.push([command, { ...args }]);
    await h.syncBlocks();
    assert.deepEqual(selected, [["layout.select", { stack: "panel-body", child: "files" }], ["layout.hide", { id: "issues" }]]);
  } finally { block.hidden = true; body.active = "files"; }
});

test("late manifest replies do not show disabled blocks", async () => {
  const h = setup(async () => "{}");
  h.values[key] = {};
  const pending = h.syncBlocks();
  h.values[key] = { ...allOff, issues: false };
  await pending;
  assert.deepEqual(h.calls, []);
});

test("a live layout update adds Issues after the status mod has checked the old layout", async () => {
  const h = setup(async () => "{}");
  const owner = {}, { cx, settle } = events();
  const old = structuredClone(layout);
  const body = h.find(old, "panel-body");
  body.children = body.children.filter(child => child.id !== "issues");
  h.host.layout = () => old;
  h.values[key] = { ...allOff };
  h.followBlocks(owner, cx);
  await settle();
  assert.deepEqual(h.calls, []);

  h.host.layout = () => layout;
  h.followBlocks(owner, cx);
  await settle();
  h.followBlocks(owner, cx);
  await settle();
  assert.deepEqual(h.calls, [["layout.show", "issues"]]);
});

test("watch only for missing enabled packages, and release the watch on disable", async () => {
  const h = setup(async () => null);
  const owner = {}, tasks = [];
  const cx = { sleep: async () => {}, spawn: fn => tasks.push(fn(cx)) };
  let watches = 0, cancels = 0;
  h.host.watchFolder = () => {
    watches++;
    let resolve;
    const pending = new Promise(done => { resolve = done; });
    pending.cancel = () => { cancels++; resolve([]); };
    return pending;
  };
  // tradaonl: no Spotify Mini block in the layout, so Databases (hidden by default) is the missing package.
  h.values[key] = { machine_stats: false, agent_usage: false, issues: false, commissions: false, hub: false, ci_dash: false };
  h.followBlocks(owner, cx);
  h.followBlocks(owner, cx);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(watches, 1);
  h.values[key].database_explorer = false;
  h.followBlocks(owner, cx);
  await Promise.all(tasks);
  assert.equal(cancels, 1);
  assert.equal(watches, 1);
});

test("the Commissions and Hub watchers are hidden in the file and shown once their package is installed and enabled", async () => {
  for (const id of ["commissions-watch", "hub-watch"]) assert.equal(find(id).hidden, true, id);
  // Installed and on (the default: no switch is false).
  const h = setup(async path => /\/(commissions|hub)\//.test(path) ? "{}" : null);
  h.values[key] = { agent_usage: false, machine_stats: false, database_explorer: false, spotify_mini: false, issues: false, ci_dash: false };
  await h.syncBlocks();
  assert.deepEqual(h.calls, [["layout.show", "commissions-watch"], ["layout.show", "hub-watch"]]);
  // Not installed: nothing is shown, and the check reports a missing package to wait for.
  const missing = setup(async () => null);
  missing.values[key] = { ...h.values[key] };
  assert.equal(await missing.syncBlocks(), true);
  assert.deepEqual(missing.calls, []);
  // Switched off (shared tradaonl.features.hub, the key hubOn() reads): a shown watcher is hidden.
  const block = find("hub-watch");
  block.hidden = false;
  try {
    const off = setup(async () => "{}");
    off.values[key] = { ...allOff, issues: false, commissions: false, hub: false, ci_dash: false };
    await off.syncBlocks();
    assert.deepEqual(off.calls, [["layout.hide", "hub-watch"]]);
  } finally { block.hidden = true; }
});

function find(id, node = layout) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) { const m = find(id, child); if (m) return m; }
}

test("a live layout update that hides a shown watcher in the file is caught without a restart", async () => {
  const h = setup(async () => "{}");
  const owner = {}, { cx, settle } = events();
  // The status mod first sees the old file, where hub-watch was shown.
  const old = structuredClone(layout);
  find("hub-watch", old).hidden = false;
  h.host.layout = () => old;
  h.values[key] = { ...allOff, issues: false, hub: true };
  h.followBlocks(owner, cx);
  await settle();
  assert.deepEqual(h.calls, []);
  // The new file arrives with hub-watch hidden: the same blocks, another visibility.
  const live = structuredClone(layout);
  h.host.layout = () => live;
  h.followBlocks(owner, cx);
  await settle();
  assert.deepEqual(h.calls, [["layout.show", "hub-watch"]]);
  // Shown now: one more check, which changes nothing, and then none.
  find("hub-watch", live).hidden = false;
  h.followBlocks(owner, cx);
  await settle();
  h.followBlocks(owner, cx);
  await settle();
  assert.deepEqual(h.calls, [["layout.show", "hub-watch"]]);
});

test("the usage widget stays out of the sidebar: never shown, and hidden again if an older version showed it", async () => {
  const block = find("usage-side");
  assert.equal(block.hidden, true);
  // Agent Usage installed and on: the widget is not shown, its headless poll is.
  const h = setup(async () => "{}");
  h.values[key] = { ...allOff, agent_usage: true, issues: false };
  await h.syncBlocks();
  assert.deepEqual(h.calls, [["layout.show", "usage-watch"]]);
  // A saved Show click from before: hidden.
  block.hidden = false;
  try {
    await h.syncBlocks();
    assert.deepEqual(h.calls.slice(1).sort(), [["layout.hide", "usage-side"], ["layout.show", "usage-watch"]]);
  } finally { block.hidden = true; }
});

test("the status row's quota poll: a 0 px headless copy of the widget, shown while Agent Usage is installed and on", async () => {
  const watch = find("usage-watch");
  assert.deepEqual([watch.size, watch.content, watch.hidden], [{ px: 0 }, { mod: "agent-usage", props: { role: "side", headless: true } }, true]);
  // Not installed: not shown.
  const missing = setup(async () => null);
  missing.values[key] = { ...allOff, agent_usage: true, issues: false };
  assert.equal(await missing.syncBlocks(), true);
  assert.deepEqual(missing.calls, []);
  // Switched off: a shown poll is hidden.
  watch.hidden = false;
  try {
    const off = setup(async () => "{}");
    off.values[key] = { ...allOff, issues: false };
    await off.syncBlocks();
    assert.deepEqual(off.calls, [["layout.hide", "usage-watch"]]);
  } finally { watch.hidden = true; }
});

test("CI Dash: hidden in the file, shown once installed and on, hidden again when switched off", async () => {
  const block = find("ci");
  assert.equal(block.hidden, true);
  assert.equal(block.content.mod, "ci-dash");
  assert.equal(block.content.props, undefined, "no props: it draws bare inside the sheet");
  const h = setup(async path => path.includes("/ci-dash/") ? "{}" : null);
  h.values[key] = { ...allOff, issues: false, ci_dash: true };
  await h.syncBlocks();
  assert.deepEqual(h.calls, [["layout.show", "ci"]]);
  block.hidden = false;
  try {
    const off = setup(async () => "{}");
    off.values[key] = { ...allOff, issues: false, ci_dash: false };
    await off.syncBlocks();
    assert.deepEqual(off.calls, [["layout.hide", "ci"]]);
  } finally { block.hidden = true; }
});
