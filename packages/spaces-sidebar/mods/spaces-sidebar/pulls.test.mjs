import test from "node:test";
import assert from "node:assert/strict";
import { parsePulls, isGithub, PullCache, PULLS_TTL } from "./pulls.js";

const list = [
  { number: 1, reviewDecision: "REVIEW_REQUIRED", reviewRequests: [] },
  { number: 2, reviewDecision: "APPROVED", reviewRequests: [] },
  { number: 3, reviewDecision: "", reviewRequests: [{ login: "someone" }] },
  { number: 4, reviewDecision: "CHANGES_REQUESTED", reviewRequests: [] },
];

test("parsePulls counts open and review-requested", () => {
  assert.deepEqual(parsePulls(list), { open: 4, review: 2 });
  assert.deepEqual(parsePulls(JSON.stringify(list)), { open: 4, review: 2 });
});

test("parsePulls of empty or bad json is {open:0,review:0}", () => {
  for (const bad of ["", "nope", "{}", null, undefined, 7]) assert.deepEqual(parsePulls(bad), { open: 0, review: 0 });
  assert.deepEqual(parsePulls([]), { open: 0, review: 0 });
  // Entries that are not objects are not pull requests.
  assert.deepEqual(parsePulls([1, null, "x", { number: 9 }]), { open: 1, review: 0 });
});

test("isGithub accepts the GitHub remote forms only", () => {
  for (const url of ["https://github.com/o/r.git", "git@github.com:o/r.git", "ssh://git@github.com/o/r", "https://user@github.com/o/r"]) assert.equal(isGithub(url), true, url);
  for (const url of ["https://gitlab.com/o/r.git", "git@example.com:o/r.git", "https://github.com.evil.test/o/r", "", null]) assert.equal(isGithub(url), false, String(url));
});

function harness(options = {}) {
  const calls = [];
  let now = 1000;
  const run = async (cmd, args, opts) => {
    calls.push([cmd, args, opts]);
    if (cmd === "git") return options.remote ?? { code: 0, stdout: "git@github.com:o/r.git\n" };
    if (options.gh instanceof Error) throw options.gh;
    return options.gh ?? { code: 0, stdout: JSON.stringify(list) };
  };
  const cache = new PullCache(run, () => now);
  return { calls, cache, wait: ms => { now += ms; } };
}

test("the pull request read is cached for five minutes per repo", async () => {
  const { calls, cache, wait } = harness();
  assert.equal(cache.due("r"), true);
  await cache.load("r", "/repo");
  assert.deepEqual(cache.get("r"), { open: 4, review: 2 });
  const gh = () => calls.filter(c => c[0] === "gh");
  assert.equal(gh().length, 1);
  assert.deepEqual(gh()[0][1], ["pr", "list", "--state", "open", "--limit", "100", "--json", "number,reviewDecision,reviewRequests"]);
  assert.equal(gh()[0][2].cwd, "/repo");
  assert.equal(cache.due("r"), false);
  wait(PULLS_TTL - 1);
  assert.equal(cache.due("r"), false);
  wait(2);
  assert.equal(cache.due("r"), true);
  await cache.load("r", "/repo");
  assert.equal(gh().length, 2);
});

test("git runs with the safe read flags", async () => {
  const { calls, cache } = harness();
  await cache.load("r", "/repo");
  const git = calls.find(c => c[0] === "git")[1];
  assert.deepEqual(git.slice(0, 7), ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false", "-c", "safe.bareRepository=explicit"]);
  assert.deepEqual(git.slice(7), ["remote", "get-url", "origin"]);
});

test("a non-GitHub remote never runs gh and shows nothing", async () => {
  const { calls, cache } = harness({ remote: { code: 0, stdout: "https://gitlab.com/o/r.git\n" } });
  await cache.load("r", "/repo");
  assert.equal(cache.get("r"), null);
  assert.equal(calls.some(c => c[0] === "gh"), false);
  assert.equal(cache.due("r"), false);
});

test("a missing or failing gh hides the mark", async () => {
  for (const gh of [new Error("cannot run gh"), { code: 1, stdout: "", stderr: "not logged in" }, { code: 0, stdout: "garbage" }]) {
    const { cache } = harness({ gh });
    await cache.load("r", "/repo");
    assert.equal(cache.get("r"), null);
  }
});

test("a failing gh keeps no stale number once it has failed", async () => {
  const state = { gh: undefined };
  const calls = [];
  let now = 0;
  const cache = new PullCache(async (cmd) => {
    calls.push(cmd);
    if (cmd === "git") return { code: 0, stdout: "https://github.com/o/r\n" };
    return state.gh ?? { code: 0, stdout: JSON.stringify(list) };
  }, () => now);
  await cache.load("r", "/repo");
  assert.equal(cache.get("r").open, 4);
  now += PULLS_TTL + 1;
  state.gh = { code: 1, stdout: "", stderr: "rate limited" };
  await cache.load("r", "/repo");
  assert.equal(cache.get("r"), null);
});

test("a read already running is not started twice", async () => {
  const { calls, cache } = harness();
  await Promise.all([cache.load("r", "/repo"), cache.load("r", "/repo")]);
  assert.equal(calls.filter(c => c[0] === "gh").length, 1);
});
