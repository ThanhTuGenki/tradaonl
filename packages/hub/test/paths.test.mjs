import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { HubRuleError } from "../mods/hub/lib/flow.mjs";
import { hubHome, projectDir, flowDir } from "../mods/hub/lib/paths.mjs";

test("normal ids stay under HUB_HOME", () => {
  process.env.HUB_HOME = path.join(path.sep, "tmp", "hub-x");
  assert.equal(projectDir("proj"), path.join(hubHome(), "projects", "proj"));
  assert.equal(flowDir("proj", "01-a"), path.join(hubHome(), "projects", "proj", "flows", "01-a"));
  delete process.env.HUB_HOME;
});

test("ids that could escape HUB_HOME are rejected", () => {
  for (const bad of ["", ".", "..", "a/b", "a\\b", "../x", "/abs", undefined, 5]) {
    assert.throws(() => projectDir(bad), HubRuleError, JSON.stringify(bad));
    assert.throws(() => flowDir("p", bad), HubRuleError, JSON.stringify(bad));
  }
  assert.throws(() => flowDir("..", "01-a"), HubRuleError);
});
