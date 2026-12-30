// A repo's open pull requests, for the project row's "PR n" mark: how many are open and how many wait
// for a review (GitHub's decision is REVIEW_REQUIRED, or a review is requested from someone). Read with
// `gh pr list` in the repo folder on this computer only, at most once in five minutes per repo, and
// never from a draw. No import, so `node --test` loads it. Nothing read here is logged or kept longer
// than the counts: a title or a number never leaves `parsePulls()`.

export const PULLS_TTL = 5 * 60 * 1000;
// A hung gh or git must not hold a slot for ever.
const TIMEOUT = 20000;

// Git's read flags, before the command: no index write, no fsmonitor daemon, no bare repo surprises.
const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false", "-c", "safe.bareRepository=explicit"];

// `gh pr list --limit 100 --json number,reviewDecision,reviewRequests`, as a string or already parsed.
// gh lists 30 by default; 100 covers a busy repo, and "PR 100" then means at least that many.
export function parsePulls(json) {
  let list = json;
  if (typeof json === "string") {
    try { list = JSON.parse(json); } catch { list = null; }
  }
  const out = { open: 0, review: 0 };
  if (!Array.isArray(list)) return out;
  for (const pr of list) {
    if (!pr || typeof pr !== "object") continue;
    out.open++;
    if (pr.reviewDecision === "REVIEW_REQUIRED" || (Array.isArray(pr.reviewRequests) && pr.reviewRequests.length > 0)) out.review++;
  }
  return out;
}

// A GitHub remote: https, ssh:// or scp-like, host exactly github.com.
export function isGithub(url) {
  return /^(?:https?:\/\/(?:[^@/]+@)?|ssh:\/\/(?:[^@/]+@)?|[^@/\s]+@)github\.com(?::\d+)?[/:]/i.test(String(url ?? "").trim());
}

export class PullCache {
  // `run(cmd, args, { cwd })` resolves with { code, stdout } (the mod's `exec`, this computer only).
  constructor(run, now = Date.now) {
    this.run = run;
    this.now = now;
    this.entries = new Map(); // repo key -> { at, value: { open, review } | null }
    this.busy = new Map(); // repo key -> the read under way
  }

  get(key) {
    return this.entries.get(key)?.value ?? null;
  }

  due(key) {
    if (this.busy.has(key)) return false;
    const e = this.entries.get(key);
    return !e || this.now() - e.at >= PULLS_TTL;
  }

  load(key, dir) {
    if (this.busy.has(key)) return this.busy.get(key);
    const job = this.read(dir).catch(() => null).then((value) => {
      this.entries.set(key, { at: this.now(), value });
    }).finally(() => this.busy.delete(key));
    this.busy.set(key, job);
    return job;
  }

  // The counts, or null when the remote is not GitHub, `gh` is missing or fails, or its answer is no list.
  async read(dir) {
    const remote = await this.run("git", [...READ, "remote", "get-url", "origin"], { cwd: dir, timeout: TIMEOUT });
    if (remote.code !== 0 || !isGithub(remote.stdout)) return null;
    const r = await this.run("gh", ["pr", "list", "--state", "open", "--limit", "100", "--json", "number,reviewDecision,reviewRequests"], { cwd: dir, timeout: TIMEOUT });
    if (r.code !== 0) return null;
    try {
      if (!Array.isArray(JSON.parse(r.stdout))) return null;
    } catch { return null; }
    return parsePulls(r.stdout);
  }
}
