// The download folder, made safe on a real `sh` in a scratch folder: a symbolic link that a
// repository commits on the way, or in the folder, stops the download.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync, existsSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { prepareDir } from "./artifacts.js";
import { artifactParts, artifactDir, safeName } from "./data.js";

// sh.js' sh() on macOS and Linux: `exec("sh", args)`. Not on Windows, where it is Git's sh.exe.
const unix = process.platform !== "win32";
const sh = async (args) => {
  const r = spawnSync("sh", args, { encoding: "utf8" });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
};
const scratch = () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "ci-dash-")));
  const outside = join(root, "..", `${root.split("/").pop()}-outside`);
  mkdirSync(outside);
  return { root, outside };
};

test("an artifact's folder name is one name: no separator, no `..`, nothing absolute", () => {
  for (const name of ["../x", "..", "a/../../b", "/etc", "\\\\server\\share", "C:x", "C:\\x", "a\\..\\b", "./.", "x/"]) {
    const n = safeName(name);
    assert.ok(!/[\\/]/.test(n) && !n.includes("..") && !/^[A-Za-z]:/.test(n) && n !== "." && n !== "", `${name} → ${n}`);
  }
  assert.deepEqual(artifactParts(11, "../app"), [".ci-dash", "artifacts", "11", "__app"]);
  assert.deepEqual(artifactParts("11/../..", "x"), [".ci-dash", "artifacts", "0", "x"], "the run id is a number");
  assert.equal(artifactDir("/r", 11, "../../x"), "/r/.ci-dash/artifacts/11/____x");
});

test("prepareDir refuses a part that is not one name, before running anything", async () => {
  let ran = false;
  const fake = async () => { ran = true; return { code: 0, stdout: "", stderr: "" }; };
  for (const part of ["..", ".", "", "a/b", "a\\b", "C:x"]) {
    await assert.rejects(prepareDir(fake, "/r", [".ci-dash", "artifacts", "1", part], null), /can't be a folder name/);
  }
  assert.equal(ran, false);
});

test("a fresh repository: the folders are made, with a .gitignore", { skip: !unix }, async () => {
  const { root } = scratch();
  await prepareDir(sh, root, artifactParts(5, "app"), null);
  assert.ok(existsSync(join(root, ".ci-dash/artifacts/5/app")));
  assert.equal(readFileSync(join(root, ".ci-dash/.gitignore"), "utf8"), "*\n");
  await prepareDir(sh, root, artifactParts(5, "app"), null);   // again: the same folder is fine
});

for (const [what, plant] of [
  [".ci-dash", (root, outside) => symlinkSync(outside, join(root, ".ci-dash"))],
  [".ci-dash/artifacts", (root, outside) => { mkdirSync(join(root, ".ci-dash")); symlinkSync(outside, join(root, ".ci-dash/artifacts")); }],
  ["the run's folder", (root, outside) => { mkdirSync(join(root, ".ci-dash/artifacts"), { recursive: true }); symlinkSync(outside, join(root, ".ci-dash/artifacts/5")); }],
  ["the artifact's folder", (root, outside) => { mkdirSync(join(root, ".ci-dash/artifacts/5"), { recursive: true }); symlinkSync(outside, join(root, ".ci-dash/artifacts/5/app")); }],
  ["a file in the artifact's folder", (root, outside) => { mkdirSync(join(root, ".ci-dash/artifacts/5/app"), { recursive: true }); symlinkSync(join(outside, "f"), join(root, ".ci-dash/artifacts/5/app/f")); }],
]) {
  test(`a symbolic link at ${what} stops the download`, { skip: !unix }, async () => {
    const { root, outside } = scratch();
    plant(root, outside);
    await assert.rejects(prepareDir(sh, root, artifactParts(5, "app"), null), /symbolic link/);
    assert.deepEqual(spawnSync("ls", ["-A", outside], { encoding: "utf8" }).stdout, "", "nothing was made outside");
  });
}

test("a file in the way stops it too", { skip: !unix }, async () => {
  const { root } = scratch();
  writeFileSync(join(root, ".ci-dash"), "x");
  await assert.rejects(prepareDir(sh, root, artifactParts(5, "app"), null), /is a file/);
});

test("the machine is passed on", async () => {
  let seen;
  await prepareDir(async (_args, o) => { seen = o.on; return { code: 0, stdout: "", stderr: "" }; }, "/r", artifactParts(1, "a"), "vps");
  assert.equal(seen, "vps");
});
