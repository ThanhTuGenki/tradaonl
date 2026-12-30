import { test } from "node:test";
import assert from "node:assert/strict";
import { parseFrontmatter, serializeFrontmatter } from "../mods/hub/lib/frontmatter.mjs";

test("round-trips lists, strings and booleans with a body", () => {
  const data = { repos: ["/a", "/b"], github: "o/r", auto_merge: true, base_branch: "main" };
  const body = "# Notes\n\nSome text.\n";
  const text = serializeFrontmatter(data, body);
  assert.match(text, /^---\nrepos:\n  - \/a\n  - \/b\n/);
  assert.deepEqual(parseFrontmatter(text), { data, body });
});

test("auto_merge: false parses to boolean false", () => {
  const { data } = parseFrontmatter("---\nauto_merge: false\n---\nbody");
  assert.equal(data.auto_merge, false);
});

test("text without frontmatter is all body; unterminated is an error", () => {
  assert.deepEqual(parseFrontmatter("hello"), { data: {}, body: "hello" });
  assert.throws(() => parseFrontmatter("---\na: b\n"), /unterminated/);
});

test("awkward strings survive a round trip", () => {
  const data = { a: "true", b: " pad ", c: "x: y", d: "" };
  assert.deepEqual(parseFrontmatter(serializeFrontmatter(data, "")).data, data);
});
