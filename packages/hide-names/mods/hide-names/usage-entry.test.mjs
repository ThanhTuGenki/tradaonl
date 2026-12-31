// The status row reads Agent Usage's manifest again when the layout, the feature switches or the
// poll's block change (main.js checkUsage()), so installing the package after start shows its entry.
import test from "node:test";
import assert from "node:assert/strict";
import { view, events } from "../../../../docs/tests/mod-view.mjs";

test("the status row finds Agent Usage installed after start, once the poll's block or the switches change", async () => {
  const state = { layout: "tradaonl" };
  let installed = false, reads = 0;
  const watch = { id: "usage-watch", hidden: true };
  const row = view(new URL("./main.js", import.meta.url), {
    shared: (k) => state[k], checking: () => false, appHome: () => "/fixture",
    layout: () => ({ id: "root", children: [watch] }),
    readTextFile: async () => { reads++; return installed ? "{}" : null; },
  });
  row.usage = false;
  row.usageSig = null;
  const { cx, settle } = events();
  row.checkUsage(cx);
  await settle();
  assert.equal(row.usage, false);
  // Nothing changed: no second read.
  row.checkUsage(cx);
  await settle();
  assert.equal(reads, 1);
  // Installed: the status row shows the poll's block, and the next draw reads again.
  installed = true;
  watch.hidden = false;
  row.checkUsage(cx);
  await settle();
  assert.equal(row.usage, true);
  assert.equal(reads, 2);
  // A feature switch changing reads again too.
  state["tradaonl.features"] = { agent_usage: false };
  row.checkUsage(cx);
  await settle();
  assert.equal(reads, 3);
});
