// Board model: pure logic behind the Hub board. No imports, so both Herdr and
// `node --test` can load it.
//
// Inputs are the JSON of `hub status --all --json` and `hub pr-check --json`.

const LAUNCH_TYPES = ["ci-failed", "changes-requested", "review-comment", "comment", "merged"];

const SECTION_TITLES = { needs: "NEEDS YOU", running: "RUNNING" };
// What pr-check saw on a PR (`facts.checks`), as `hub.worktrees` and `hub.cards` say it.
const CI = { passing: "pass", failing: "fail", pending: "pending" };

// The steps of each part, as its line in the todo says them; without GitHub only the first two.
export const PART_STEPS = ["Code", "Review", "PR", "Merge"];
const BUILDING = ["build", "review", "pr"];
const AFTER_CODE = ["clean", "finish", "done"];
const finished = (p) => p.state === "merged" || p.state === "done";
const parts = (n) => `${n} part${n === 1 ? "" : "s"}`;

// A part's steps: the ones it is past "done", the one it is at `at` ("now", or "wait" while the flow
// waits for the user), the rest "todo". A PR whose merge the board offers (`ready`) is at Merge.
function partSteps(p, github, at, ready) {
  const labels = github ? PART_STEPS : PART_STEPS.slice(0, 2);
  const i = p.state === "todo" ? -1 : p.state === "doing" ? 0 : p.state === "review" ? 1 : p.state === "pr" ? (ready ? 3 : 2) : labels.length;
  return labels.map((label, k) => ({ label, state: i < 0 ? "todo" : k < i ? "done" : k === i ? at : "todo" }));
}

// A flow's progress as a todo list: Spec (large work only), Plan, Code with a line for each part, Clean
// up, Finish. Each item is { label, state, note, sub, steps }: `state` "done", "now", "wait" (the flow
// waits for the user there) or "todo"; `sub` for a part's line, with its `steps` (partSteps()).
// `ready` holds the numbers of the parts whose PR the board offers to merge.
export function todo(f, github = true, ready = new Set()) {
  const out = [], held = f.status === "needs-you" || f.status === "blocked" || f.status === "paused";
  const cur = held ? "wait" : "now", waitNote = (now) => (held ? "waiting for you" : now);
  const item = (label, state, note = "", more = {}) => out.push({ label, state, note, sub: false, steps: null, ...more });
  if (f.level === "large") {
    if (f.approvals?.spec) item("Spec", "done", "approved");
    else item("Spec", f.phase === "spec" ? cur : "todo", f.phase === "spec" ? waitNote("writing") : "");
  }
  if (f.approvals?.plan) item("Plan", "done", "approved");
  else item("Plan", f.phase === "plan" ? cur : "todo", f.phase === "plan" ? waitNote("writing") : "");
  const all = f.parts ?? [], n = all.length, building = BUILDING.includes(f.phase);
  if (AFTER_CODE.includes(f.phase) || (n && all.every(finished))) item("Code", "done", github ? `${parts(n)} merged` : `${parts(n)} done`);
  else if (building) item("Code", cur, n ? `part ${f.current_part} of ${n}` : "");
  else item("Code", "todo", n ? parts(n) : "parts come from the plan");
  for (const p of all) {
    const label = `Part ${p.n} · ${p.title}`;
    if (finished(p)) { item(label, "done", p.state === "merged" ? (p.pr ? `merged · PR #${p.pr}` : "merged") : "done", { sub: true }); continue; }
    const at = building && p.n === f.current_part ? cur : p.state === "todo" ? "todo" : "now";
    item(label, at, "", { sub: true, steps: partSteps(p, github, at === "todo" ? "now" : at, ready.has(p.n)) });
  }
  if (f.phase === "clean") item("Clean up", cur, waitNote("removing worktrees and branches"));
  else if (f.phase === "finish" || f.phase === "done") item("Clean up", "done", f.kept ? "some kept" : "done");
  else item("Clean up", "todo");
  if (f.phase === "finish") item("Finish", "wait", "waiting for you");
  else item("Finish", f.phase === "done" ? "done" : "todo");
  return out;
}

// Same derivation as `hub approve`.
const gateOf = (f) => (f.level === "large" && !f.approvals?.spec ? "spec" : "plan");

// An approval gate is waiting when the flow asked for the user in the spec or plan phase.
function waitingGate(f) {
  if (f.status !== "needs-you") return null;
  if (f.phase !== "spec" && f.phase !== "plan") return null;
  const gate = gateOf(f);
  if (f.approvals?.[gate]) return null;
  // `hub wait` is also the generic question mechanism: only the skill's approval request counts.
  return String(f.waiting_for ?? "").startsWith(`Approve the ${gate}`) ? gate : null;
}

// pr-check names who wrote an event (`login`); events from someone not trusted carry no text.
const loginOf = (e) => {
  if (e.login) return e.login;
  const d = String(e.detail ?? "");
  return /^([^\s:]+): /.exec(d)?.[1] ?? /^(\S+) requested changes$/.exec(d)?.[1] ?? "someone";
};

// Why the PR is not the part's own (the same words as `notThePartsPr()` in lib/github.mjs), or null.
function notThePartsPr(project, f, e) {
  const p = (f.parts ?? []).find((x) => x.n === e.part);
  const x = e.facts;
  if (!p || !x) return null;
  if (x.headRefName !== p.branch) return `PR #${e.pr} is from branch ${x.headRefName || "(none)"}, not ${p.branch}`;
  if (x.baseRefName !== project.base_branch) return `PR #${e.pr} targets ${x.baseRefName || "(none)"}, not ${project.base_branch}`;
  if (x.isCrossRepository !== false) return `PR #${e.pr} comes from another repository`;
  return null;
}

// Can the user merge this PR from the board? (`anyChecks`: leave the checks out of it.)
function ready(project, f, e, anyChecks = false) {
  const p = (f.parts ?? []).find((x) => x.n === e.part);
  const x = e.facts;
  return Boolean(
    p && p.state === "pr" && p.pr && p.pr === e.pr && x && x.state === "OPEN" && x.mergeable === true && !notThePartsPr(project, f, e) &&
      (anyChecks || x.checks === "passing" || (x.checks === "none" && project.require_checks === false)),
  );
}

export const NO_CHECKS_HELD = 'No checks reported — if this repo has no CI, run "hub project set require_checks false" in a terminal';

function waitingMessage(project, f, entries) {
  for (const e of entries) if (e.error) return e.error;
  for (const e of entries) {
    const x = e.facts;
    if (!x || x.state !== "OPEN") continue;
    const wrong = notThePartsPr(project, f, e);
    if (wrong) return wrong;
    if (x.checks === "pending") return "Waiting for CI";
    if (x.checks === "failing") return "Checks failed";
    // Approve & merge held back by require_checks alone: say how to allow it (a terminal only).
    if (x.checks === "none") return project.auto_merge === true && project.require_checks !== false && ready(project, f, e, true) ? NO_CHECKS_HELD : "No checks reported";
    if (!x.mergeable) return "Not mergeable yet";
  }
  return null;
}

// The current part has its PR open and nothing for an agent to do on it: no event handed out that no
// agent has handled (`unhandled`, from `hub status`). The flow waits for the merge, the user's step.
function waitsForMerge(f) {
  const p = (f.parts ?? []).find((x) => x.n === f.current_part);
  return Boolean(p && p.state === "pr" && p.pr && !f.unhandled?.length);
}

// Only the buttons that have something to do for the flow as it is: the user's own step first (Approve,
// Approve & merge…, Finish), then the flow's agent (Start, Go to agent or Resume, as its tab is: the
// board decides the word), Mark answered for a hold that is not an approval, and the PR.
function actionsOf(project, f, entries, extra = []) {
  const a = [...extra];
  // An approval: Mark answered would clear the wait without approving it.
  const gate = a.find((x) => x.type === "approve")?.gate;
  // Cleaned up: Finish, the user's last step, closes the agent's tab and ends the flow.
  if (f.phase === "finish") a.push({ type: "finish" });
  // Waiting for the merge, the user's step, the flow has nothing for an agent.
  if (!(f.status === "active" && waitsForMerge(f))) a.push({ type: "agent" });
  const held = f.status === "needs-you" || f.status === "blocked";
  if (f.status === "paused" || (held && !gate && f.phase !== "finish")) a.push({ type: "resume" });
  const parts = f.parts ?? [];
  const part = parts.find((p) => p.n === f.current_part && p.pr) ?? parts.find((p) => p.pr);
  const pr = entries.find((e) => e.pr)?.pr ?? part?.pr;
  if (pr) a.push({ type: "open-pr", pr, ...(project.github ? { repo: project.github, url: `https://github.com/${project.github}/pull/${pr}` } : {}) });
  return a;
}

// `part`, `ci` and `updated` are for shared `hub.cards` (hubCards()): the current part's number, what
// pr-check last saw on its PR, and when the flow last changed.
// `todo` is the flow's progress (todo()), `files` its documents for the reader (`docs`, from `hub
// status`) with their paths.
const row = (project, f, message, actions, entries = []) => ({
  project: project.name,
  flow: f.id,
  title: f.title,
  level: f.level,
  phase: f.phase,
  todo: todo(f, Boolean(project.github), new Set(actions.filter((x) => x.type === "approve-merge").map((x) => x.part))),
  files: f.dir ? (f.docs ?? []).map((name) => ({ name, path: `${f.dir}/${name}` })) : [],
  part: f.parts?.length && Number.isInteger(f.current_part) ? f.current_part : null,
  ci: CI[entries.find((e) => e.part === f.current_part && e.pr)?.facts?.checks] ?? null,
  updated: f.updated ?? null,
  dir: f.dir,
  status: f.status,
  message,
  actions,
});

const errorRow = (project, id, error) => ({
  project,
  flow: id,
  title: id ?? project,
  level: null,
  phase: null,
  todo: [],
  files: [],
  part: null,
  ci: null,
  updated: null,
  dir: null,
  status: null,
  message: `Can't read ${String(error).split(": ")[0]}`,
  actions: [],
});

export function sections(status, prCheck) {
  const needs = [];
  const running = [];
  const checks = prCheck?.flows ?? [];
  for (const project of status?.projects ?? []) {
    if (project.error) {
      needs.push(errorRow(project.name, null, project.error));
      continue;
    }
    for (const f of project.flows ?? []) {
      if (f.error) {
        needs.push(errorRow(project.name, f.id, f.error));
        continue;
      }
      if (f.status === "done") continue;
      const entries = checks.filter((e) => e.project === project.name && e.flow === f.id);
      if (f.status === "needs-you" || f.status === "blocked") {
        const gate = waitingGate(f);
        const extra = gate ? [{ type: "approve", gate }] : [];
        // An approval and Ready to finish say what they wait for in the todo; what was kept stays.
        const message = gate ? "" : f.phase === "finish" ? (f.kept ? `Kept: ${f.kept}` : "") : f.waiting_for || f.next_action || "Needs you";
        needs.push(row(project, f, message, actionsOf(project, f, entries, extra), entries));
        continue;
      }
      if (f.status === "active") {
        const untrusted = entries.flatMap((e) => e.events ?? []).find((e) => e.trusted === false);
        if (untrusted) {
          needs.push(row(project, f, `Comment from ${loginOf(untrusted)} needs you`, actionsOf(project, f, entries), entries));
          continue;
        }
        const e = project.auto_merge === true ? entries.find((x) => ready(project, f, x)) : null;
        if (e) {
          const merge = { type: "approve-merge", part: e.part, pr: e.pr, head: e.facts.headRefOid, title: e.facts.title, branch: e.facts.headRefName, base: e.facts.baseRefName };
          needs.push(row(project, f, "", actionsOf(project, f, entries, [merge]), entries));
          continue;
        }
      }
      const isReady = entries.some((x) => ready(project, f, x));
      const message = waitingMessage(project, f, entries)
        ?? (isReady ? "PR ready — merge it on GitHub" : f.status === "paused" ? "Paused" : waitsForMerge(f) ? f.next_action || "" : "");
      running.push(row(project, f, message, actionsOf(project, f, entries), entries));
    }
  }
  return [
    { key: "needs", title: SECTION_TITLES.needs, rows: needs },
    { key: "running", title: SECTION_TITLES.running, rows: running },
  ];
}

// Shared `hub.cards`, for the Commissions panel: one card per row of NEEDS YOU, in the board's order.
// `kind` is what the row lets the user do: "approve-plan" (an approval gate, Approve), "approve-merge"
// (a ready PR, Approve & merge…), else "needs" (a question, a hold, a block). `id` is the row's key
// (board/panel.js rowKey()), which a request in shared `hub.request` names. `pr` and `ci` are the
// current part's (the merge's for "approve-merge"), `since` when the flow last changed (ms, 0 when
// unknown). `gate` is the approval's ("spec" or "plan", else null): spec and plan share the row key,
// so a request names the gate it approves. A row Hub couldn't read (no status) is no card.
export function hubCards(secs) {
  const needs = (secs ?? []).find((s) => s.key === "needs")?.rows ?? [];
  return needs.filter((r) => r.flow && r.status).map((r) => {
    const merge = r.actions?.find((a) => a.type === "approve-merge");
    const approve = r.actions?.find((a) => a.type === "approve");
    const part = merge ? merge.part : r.part ?? null;
    const pr = merge ? merge.pr : r.actions?.find((a) => a.type === "open-pr")?.pr ?? null;
    return {
      id: `${r.project}/${r.flow}`,
      kind: merge ? "approve-merge" : approve ? "approve-plan" : "needs",
      title: r.title ?? "",
      flow: r.flow,
      part,
      pr,
      ci: part === r.part ? r.ci ?? null : null,
      since: Date.parse(r.updated ?? "") || 0,
      gate: !merge && approve ? approve.gate : null,
    };
  });
}

// One request per flow: trusted events of an active flow, keys in event order.
// `prCheck` is the pr-check JSON (or its flows array); `status` the status JSON
// (used to see which flows are active).
export function launchRequests(prCheck, status) {
  const entries = Array.isArray(prCheck) ? prCheck : prCheck?.flows ?? [];
  const state = new Map();
  for (const p of status?.projects ?? []) for (const f of p.flows ?? []) if (!f.error) state.set(`${p.name}\0${f.id}`, f.status);
  const out = new Map();
  for (const e of entries) {
    if (e.error) continue;
    const id = `${e.project}\0${e.flow}`;
    if (state.get(id) !== "active") continue;
    const keys = (e.events ?? []).filter((x) => x.trusted === true && LAUNCH_TYPES.includes(x.type)).map((x) => x.key);
    if (!keys.length) continue;
    const cur = out.get(id) ?? { project: e.project, flow: e.flow, keys: [] };
    cur.keys.push(...keys.filter((k) => !cur.keys.includes(k)));
    out.set(id, cur);
  }
  return [...out.values()].map(({ project, flow, keys }) => ({ project, flow, task: `/hub continue ${flow} --events ${keys.join(",")}` }));
}

// The parts being worked on, by the absolute path of their worktree, for shared `hub.worktrees`
// (the spaces sidebar marks those spaces). The path is skill/build.md's:
// `<home>/.herdr/worktrees/<repo folder name>/hub-<flow>-<n>`, once for each of the project's repos
// (a part's repo is not recorded). `ci` is what pr-check last saw on the part's PR ("passing",
// "failing", "pending"), else null: Hub has no other CI data. Parts that are `doing` or `pr` count.
export function worktreeMap(status, prCheck, home) {
  const out = {};
  const base = String(home ?? "").replace(/\/+$/, "");
  if (!base) return out;
  const checks = prCheck?.flows ?? [];
  for (const project of status?.projects ?? []) {
    if (project.error) continue;
    const dirs = (project.repos ?? []).map((r) => String(r).replace(/\/+$/, "").split("/").pop()).filter(Boolean);
    for (const f of project.flows ?? []) {
      if (f.error || f.status === "done") continue;
      for (const p of f.parts ?? []) {
        if (p.state !== "doing" && p.state !== "pr") continue;
        const seen = checks.find((e) => e.project === project.name && e.flow === f.id && e.part === p.n && e.pr === p.pr);
        const entry = { flow: f.id, part: p.n, pr: Number.isInteger(p.pr) ? p.pr : null, ci: (p.pr !== null && CI[seen?.facts?.checks]) || null };
        for (const d of dirs) out[`${base}/.herdr/worktrees/${d}/hub-${f.id}-${p.n}`] = entry;
      }
    }
  }
  return out;
}
