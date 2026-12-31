// The status row stays mounted when the sidebar or an optional feature is hidden.
// Keep the layout file's hidden defaults so Herdr can load it without these packages.
import { platform } from "os";
import { appHome, layout, readTextFile, run, shared, setShared, watchFolder } from "herdr";

const KEY = "tradaonl.features";
// [preference, block id, mod, shown]. `shown: false`: kept hidden whatever the preference, and hidden
// again if an earlier version showed it (a saved Show click outlives the file's `hidden`). The usage
// widget (`usage-side`) is one since Fantasy Glass: the quota is in the status row, the sidebar is one
// tree. The block stays in the file, hidden, for other layouts' sake and older homes. The status row's
// quota keeps fresh through `usage-watch`, a 0 px copy of the widget that draws nothing and polls.
const blocks = [
  ["database_explorer", "database", "database-explorer"],
  ["spotify_mini", "spotify-status", "spotify-mini"],
  ["machine_stats", "machine-stats", "machine-stats"],
  ["agent_usage", "usage-side", "agent-usage", false],
  ["agent_usage", "usage-watch", "agent-usage"],
  ["issues", "issues", "issues"],
  ["ci_dash", "ci", "ci-dash"],
  ["commissions", "commissions-watch", "commissions"],
  ["hub", "hub-watch", "hub"],
];
// Whether the block should show now: supported here, its preference not false, and not kept hidden.
const wanted = (prefs, key, shown, supported = true) => supported && shown !== false && prefs?.[key] !== false;

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const match = find(child, id);
    if (match) return match;
  }
}

// The child a stack falls back to: Files when it has that child, else its first (Commissions is the
// first child of the right panel's stack, but a panel turned off still gives its place to Files).
const fallback = (stack) => stack.children.find((c) => c.id === "files" && !c.hidden) ?? stack.children[0];

// The stack that shows the block now, when another of its children could be shown instead.
function stackShowing(node, id) {
  if (node?.type === "stack" && node.active === id && fallback(node).id !== id) return node;
  for (const child of node?.children ?? []) {
    const match = stackShowing(child, id);
    if (match) return match;
  }
}

// Only import the former options once, from the layout the person actually uses.
// Never write settings.json or overwrite a choice made during the read.
export async function importFeatures() {
  if (shared(KEY) != null) return;
  const name = shared("layout");
  const text = await readTextFile(appHome() + "/settings.json");
  const old = JSON.parse(text ?? "{}")?.layouts?.[name] ?? {};
  const prefs = {};
  for (const key of ["spotify_mini", "machine_stats", "agent_usage", "container_discovery"]) {
    if (typeof old[key] === "boolean") prefs[key] = old[key];
  }
  if (["10", "30", "60"].includes(old.stats_interval)) prefs.stats_interval = old.stats_interval;
  if (shared(KEY) == null && shared("layout") === name) setShared(KEY, prefs);
}

// Only check a manifest for a block whose visibility needs to change. Missing
// blocks reject both show and hide, even when a saved Show click exists.
export async function syncBlocks() {
  const mac = ["darwin", "macos"].includes(platform());
  const name = shared("layout");
  const prefs = shared(KEY);
  if (!prefs) return false;
  const tree = layout();
  const missing = await Promise.all(blocks.map(async ([key, id, mod, shown]) => {
    const block = find(tree, id);
    const supported = key !== "spotify_mini" || mac;
    const on = wanted(prefs, key, shown, supported);
    if (block?.content?.mod !== mod || Boolean(block.hidden) !== on) return;
    const manifest = await readTextFile(appHome() + "/mods/" + mod + "/mod.json").catch(() => null);
    if (shared("layout") !== name || wanted(shared(KEY), key, shown, supported) !== on) return;
    if (manifest == null) return on;
    // A panel turned off while it is the one shown gives its place to Files (else the stack's first).
    const stack = on ? null : stackShowing(layout(), id);
    if (stack) run("layout.select", { stack: stack.id, child: fallback(stack).id });
    run(on ? "layout.show" : "layout.hide", { id });
  }));
  return missing.some(Boolean);
}

// A first installation has no saved Show click for Herdr to restore. Wait for
// a filesystem event only while a requested package is absent. No polling.
export function followBlocks(owner, cx) {
  const prefs = shared(KEY);
  if (!prefs) return;
  // A live update can load this mod before the layout adds its new blocks, or before it marks a
  // shown block hidden in the file (the Commissions and Hub watchers). Track membership, and
  // whether a block's visibility is off its preference: once syncBlocks has fixed it the signature
  // changes once more and the next check finds nothing to do, so this never loops.
  const tree = layout();
  const signature = JSON.stringify(blocks.map(([key, id, mod, shown]) => {
    const block = find(tree, id), on = wanted(prefs, key, shown);
    return [on, block?.content?.mod === mod, block?.content?.mod === mod && Boolean(block.hidden) === on];
  }));
  if (signature === owner.featureSignature) return;
  owner.featureSignature = signature;
  const request = owner.featureRequest = {};
  cx.spawn(async cx => {
    await cx.sleep(0);
    if (request !== owner.featureRequest) return;
    owner.installWatch?.cancel();
    while (await syncBlocks()) {
      if (request !== owner.featureRequest) return;
      try {
        const watch = owner.installWatch = watchFolder(appHome() + "/mods");
        await watch;
        if (request !== owner.featureRequest) return;
        owner.installWatch = null;
        await cx.sleep(500); // Let Herdr finish discovering the new mod.
        if (request !== owner.featureRequest) return;
      } catch { return; } // A new layout activation also checks the manifests.
    }
  });
}
