// Every call to `gh` of the CI panel, on the machine of the repository. Herdr's `exec` is handed in
// (`new Gh({ exec })`, `repoOf(exec, …)`), so this file imports nothing of the app and runs under node
// in the tests. The login is `gh`'s own: nothing here keeps a token.
//
// It reads runs, jobs, workflows, workflow files, branches and artifacts. It writes three things only,
// each after a yes in the panel: a workflow_dispatch (`dispatch()`), a rerun (`rerunRun()`) and a cancel
// (`cancelRun()`). `gh.test.mjs` fails on any other request that is not a read. `downloadArtifact()`
// writes files on the repository's machine, under the folder the panel names.

export class GhError extends Error {
  constructor(message, { status = null } = {}) {
    super(message);
    this.name = "GhError";
    this.status = status;
  }
}

// What `gh` said, in a few lines: GitHub's own message when it answered with JSON.
export function cleanError(stderr, stdout) {
  for (const text of [stdout, stderr]) {
    try {
      const parsed = JSON.parse(String(text ?? "").trim());
      if (parsed?.message) return String(parsed.message);
    } catch {}
  }
  const text = String(stderr || stdout || "").trim();
  return text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 3).join(" ");
}

// What to do about a refused request, said after the error.
export function errorHint(error) {
  const status = error?.status;
  if (status === 401) return "Sign in again with gh auth login.";
  if (status === 403) return "The login may need the Actions permission, or the organization may ask for SSO.";
  if (status === 404) return "GitHub doesn't know this repository for this login.";
  if (status === 429) return "GitHub's rate limit is reached. Try again in a while.";
  return "";
}

// `exec` resolves with the exit code; a code other than 0 is an error here. `timeout` in ms.
export async function gh(exec, args, { cwd, on, timeout } = {}) {
  let result;
  try {
    result = await exec("gh", args, { cwd, on, ...(timeout ? { timeout } : {}) });
  } catch (e) {
    throw new GhError(`Couldn't run gh: ${e?.message ?? e}`);
  }
  if (result.code !== 0) {
    const status = /HTTP (\d{3})/.exec(String(result.stderr ?? ""))?.[1];
    throw new GhError(cleanError(result.stderr, result.stdout) || `gh ended with ${result.code}`, { status: status ? Number(status) : null });
  }
  return String(result.stdout ?? "");
}

// `gh repo view` says this when the checkout has no remote on a GitHub host: no repository, no error.
const NO_GITHUB = /none of the git remotes|no git remotes|not a git repository|could not determine (the )?(base|current) repo/i;

// The GitHub repository of a checkout: { repo } with { host, owner, name, slug, defaultBranch }, or
// { none } when it has no remote on GitHub. A refused login, or no `gh`, throws.
export async function repoOf(exec, root, on) {
  let out;
  try {
    out = await gh(exec, ["repo", "view", "--json", "nameWithOwner,url,defaultBranchRef"], { cwd: root, on });
  } catch (e) {
    if (NO_GITHUB.test(e.message)) return { none: "No GitHub remote" };
    throw e;
  }
  const data = JSON.parse(out);
  const [owner, name] = String(data.nameWithOwner ?? "").split("/");
  if (!owner || !name) return { none: "No GitHub remote" };
  const host = new URL(data.url).host;
  return { repo: { host, owner, name, slug: `${owner}/${name}`, defaultBranch: data.defaultBranchRef?.name || "" } };
}

/** The arguments of the dispatch call. `-f` keeps every input a string (`-F` would send "12" as a number). */
export function dispatchArgs(repo, workflowId, ref, inputs) {
  const args = ["api", "--hostname", repo.host, "--method", "POST", "--header", "Accept: application/vnd.github+json",
    `repos/${repo.owner}/${repo.name}/actions/workflows/${workflowId}/dispatches`, "-f", `ref=${ref}`];
  for (const [name, value] of Object.entries(inputs)) args.push("-f", `inputs[${name}]=${value}`);
  args.push("-F", "return_run_details=true");
  return args;
}

const DOWNLOAD_MS = 10 * 60 * 1000;   // Herdr's longest exec
const BRANCHES_MS = 2 * 60 * 1000;

export class Gh {
  constructor({ repo, root, on, exec }) {
    this.repo = repo;
    this.root = root;
    this.on = on ?? null;
    this.exec = exec;
  }

  rp(suffix = "") { return `repos/${this.repo.owner}/${this.repo.name}${suffix}`; }

  run(args, timeout) { return gh(this.exec, args, { cwd: this.root, on: this.on, timeout }); }

  async json(path, { method, paginate = false, timeout } = {}) {
    const args = ["api", "--hostname", this.repo.host];
    if (method) args.push("--method", method);
    if (paginate) args.push("--paginate", "--slurp");
    args.push("--header", "Accept: application/vnd.github+json", path);
    const out = (await this.run(args, timeout)).trim();
    if (!out) return null;
    try { return JSON.parse(out); } catch { throw new GhError(`GitHub's answer for ${path} wasn't JSON`); }
  }

  async pages(path, key, timeout) {
    const data = await this.json(path, { paginate: true, timeout });
    return (Array.isArray(data) ? data : [data]).flatMap((page) => (Array.isArray(page) ? page : page?.[key] ?? []));
  }

  // A file as text. The mods' engine has no Buffer, so it is never asked for in base64.
  async rawFile(path, ref) {
    const file = String(path).split("/").map(encodeURIComponent).join("/");
    const text = await this.run(["api", "--hostname", this.repo.host, "--header", "Accept: application/vnd.github.raw+json",
      this.rp(`/contents/${file}?ref=${encodeURIComponent(ref)}`)]);
    if (!text.trim()) throw new GhError(`${path} is empty on ${ref}`);
    return text;
  }

  listRuns(perPage = 30) { return this.json(this.rp(`/actions/runs?per_page=${perPage}`)); }
  getRun(id) { return this.json(this.rp(`/actions/runs/${id}`)); }
  listJobs(id) { return this.pages(this.rp(`/actions/runs/${id}/jobs?per_page=100`), "jobs"); }
  runArtifacts(id) { return this.pages(this.rp(`/actions/runs/${id}/artifacts?per_page=100`), "artifacts"); }
  // The newest artifacts of the repository, one request.
  listArtifacts(perPage = 100) { return this.json(this.rp(`/actions/artifacts?per_page=${perPage}`)); }
  listWorkflows() { return this.pages(this.rp("/actions/workflows?per_page=100"), "workflows"); }
  // Every page in one `gh` run: a repository with thousands of branches takes a while.
  listBranches() { return this.pages(this.rp("/branches?per_page=100"), "branches", BRANCHES_MS); }
  async login() { return (await this.json("user"))?.login ?? ""; }

  listDispatchRuns(workflowId, { ref, actor, perPage = 20 } = {}) {
    const params = new URLSearchParams({ event: "workflow_dispatch", per_page: String(perPage) });
    if (ref) params.set("branch", ref);
    if (actor) params.set("actor", actor);
    return this.json(this.rp(`/actions/workflows/${workflowId}/runs?${params}`));
  }

  // ---- the writes: each only after the panel's question has a yes

  /** Starts a workflow run. Resolves with the new run's id when GitHub gives it, else null. */
  async dispatch(workflowId, ref, inputs) {
    const out = (await this.run(dispatchArgs(this.repo, workflowId, ref, inputs))).trim();
    try { return { runId: JSON.parse(out)?.workflow_run_id ?? null }; } catch { return { runId: null }; }
  }

  async rerunRun(id) { await this.json(this.rp(`/actions/runs/${id}/rerun`), { method: "POST" }); }
  async cancelRun(id) { await this.json(this.rp(`/actions/runs/${id}/cancel`), { method: "POST" }); }

  /** Downloads one artifact into `dir`, on the repository's machine. */
  async downloadArtifact(runId, name, dir) {
    await this.run(["run", "download", String(runId), "--name", name, "--dir", dir, "-R", `${this.repo.host}/${this.repo.slug}`], DOWNLOAD_MS);
  }
}
