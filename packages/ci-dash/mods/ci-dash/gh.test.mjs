import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Gh, repoOf, dispatchArgs, cleanError } from "./gh.js";

const repo = { host: "github.com", owner: "o", name: "r", slug: "o/r", defaultBranch: "main" };
const recorder = (answer = () => ({ code: 0, stdout: "{}", stderr: "" })) => {
  const calls = [];
  const exec = async (cmd, args, opts) => { calls.push({ cmd, args, opts }); return answer(cmd, args); };
  return { calls, exec };
};

test("the dispatch call: every input a string with -f, on the repository's host", () => {
  const args = dispatchArgs({ ...repo, host: "ghe.example" }, 8, "main", { env: "staging", n: "12" });
  assert.deepEqual(args, ["api", "--hostname", "ghe.example", "--method", "POST", "--header", "Accept: application/vnd.github+json",
    "repos/o/r/actions/workflows/8/dispatches", "-f", "ref=main", "-f", "inputs[env]=staging", "-f", "inputs[n]=12", "-F", "return_run_details=true"]);
});

test("reads name the host and run where the repository is", async () => {
  const { calls, exec } = recorder(() => ({ code: 0, stdout: JSON.stringify({ workflow_runs: [] }) }));
  const gh = new Gh({ repo, root: "/work/r", on: "vps", exec });
  await gh.listRuns(30);
  assert.deepEqual(calls[0].args, ["api", "--hostname", "github.com", "--header", "Accept: application/vnd.github+json", "repos/o/r/actions/runs?per_page=30"]);
  assert.deepEqual(calls[0].opts, { cwd: "/work/r", on: "vps" });
});

test("a download may take up to Herdr's longest exec", async () => {
  const { calls, exec } = recorder(() => ({ code: 0, stdout: "" }));
  await new Gh({ repo, root: "/w", on: null, exec }).downloadArtifact(11, "app", "/w/.ci-dash/artifacts/11/app");
  assert.deepEqual(calls[0].args, ["run", "download", "11", "--name", "app", "--dir", "/w/.ci-dash/artifacts/11/app", "-R", "github.com/o/r"]);
  assert.equal(calls[0].opts.timeout, 600000);
});

test("a checkout with no GitHub remote is no error", async () => {
  const none = recorder(() => ({ code: 1, stdout: "", stderr: "none of the git remotes configured for this repository point to a known GitHub host." }));
  assert.deepEqual(await repoOf(none.exec, "/w", null), { none: "No GitHub remote" });
  const found = recorder(() => ({ code: 0, stdout: JSON.stringify({ nameWithOwner: "o/r", url: "https://github.com/o/r", defaultBranchRef: { name: "main" } }) }));
  assert.deepEqual(await repoOf(found.exec, "/w", null), { repo });
  const refused = recorder(() => ({ code: 1, stdout: "", stderr: "HTTP 401: Bad credentials" }));
  await assert.rejects(repoOf(refused.exec, "/w", null), (e) => e.status === 401);
});

test("GitHub's own message is what an error says", () => {
  assert.equal(cleanError("gh: HTTP 422", '{"message":"Workflow does not have workflow_dispatch trigger"}'), "Workflow does not have workflow_dispatch trigger");
});

test("the only writes are a dispatch, a rerun and a cancel", () => {
  const source = readFileSync(new URL("./gh.js", import.meta.url), "utf8");
  const posts = [...source.matchAll(/method: "POST"|"--method", "POST"/g)].length;
  assert.equal(posts, 3, "dispatchArgs, rerunRun and cancelRun");
  assert.doesNotMatch(source, /"(PUT|PATCH|DELETE)"/);
  assert.doesNotMatch(source, /"workflow", "(run|enable|disable)"|"run", "(rerun|cancel|delete)"/, "no write through other gh commands");
  for (const name of ["main.js", "dispatch.js", "ui.js", "data.js", "artifacts.js"]) {
    const other = readFileSync(new URL(`./${name}`, import.meta.url), "utf8");
    assert.doesNotMatch(other, /exec\("gh"|"--method"|dispatchArgs\(/, `${name} sends nothing to GitHub itself`);
  }
});

test("a download makes its folder safe first", () => {
  const source = readFileSync(new URL("./main.js", import.meta.url), "utf8");
  const at = source.indexOf("download(a, cx) {");
  const body = source.slice(at, source.indexOf("\n  }\n", at));
  assert.ok(body.indexOf("prepareDir(") > 0 && body.indexOf("prepareDir(") < body.indexOf("downloadArtifact("), "prepareDir() runs before gh run download");
});
