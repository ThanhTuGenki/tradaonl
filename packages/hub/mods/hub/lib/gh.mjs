import fs from "node:fs";
import { spawnSync } from "node:child_process";

// Run `gh`. With HUB_GH_FIXTURE set, answer from that JSON file instead (tests):
// keys are the args joined by a space; a value is the stdout (a string, or JSON
// that gets stringified) or {"error": "..."}. Every call is appended to <fixture>.calls.
export function runGh(args) {
  const fixture = process.env.HUB_GH_FIXTURE;
  if (fixture) {
    const key = args.join(" ");
    fs.appendFileSync(`${fixture}.calls`, `${key}\n`);
    const table = JSON.parse(fs.readFileSync(fixture, "utf8"));
    if (!(key in table)) throw new Error(`no gh fixture for "${key}"`);
    const v = table[key];
    if (v !== null && typeof v === "object" && typeof v.error === "string" && Object.keys(v).length === 1) {
      throw new Error(v.error);
    }
    return { stdout: typeof v === "string" ? v : JSON.stringify(v) };
  }
  const r = spawnSync("gh", args, { encoding: "utf8" });
  if (r.error) throw new Error(r.error.code === "ENOENT" ? "gh is not installed" : r.error.message);
  if (r.status !== 0) throw new Error((r.stderr || `gh exited with ${r.status}`).trim());
  return { stdout: r.stdout };
}
