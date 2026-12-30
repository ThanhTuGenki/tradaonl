import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setProjectKey } from "../mods/hub/lib/project.mjs";

export const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "mods", "hub", "bin", "hub.mjs");

export function cleanEnv(extra = {}) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k.startsWith("GIT_")) delete env[k];
  delete env.HUB_GH_FIXTURE;
  return { ...env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", ...extra };
}

export function git(cwd, ...args) {
  const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, env: cleanEnv(), encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

export function mkRepo(parent, name = "repo") {
  const dir = path.join(parent, name);
  fs.mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  git(dir, "commit", "-q", "--allow-empty", "-m", "init");
  return fs.realpathSync(dir);
}

export function hub(args, { cwd, home, env = {}, input } = {}) {
  const r = spawnSync(process.execPath, [BIN, ...args], {
    cwd, input, encoding: "utf8", env: cleanEnv({ HUB_HOME: home, ...env }),
  });
  return { code: r.status, out: r.stdout, err: r.stderr, json: () => JSON.parse(r.stdout) };
}

export const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "hub-cli-"));
export const rm = (d) => fs.rmSync(d, { recursive: true, force: true });

// `project set github|auto_merge|require_checks` is for a terminal only (a TTY and "yes"); tests set
// those keys through the library instead, against their own HUB_HOME.
export function setKey(home, project, key, value) {
  const before = process.env.HUB_HOME;
  process.env.HUB_HOME = home;
  try {
    return setProjectKey(project, key, value);
  } finally {
    if (before === undefined) delete process.env.HUB_HOME;
    else process.env.HUB_HOME = before;
  }
}
