// What the CI panel knows without the app: the shape of GitHub's answers, the state of a run in
// words, the groups, the times and sizes, when to read again, and the inputs of a dispatch. Nothing
// here imports Herdr, so node runs it in the tests (`data.test.mjs`).

// How often the runs are read while the panel is on screen: soon while one runs, else seldom.
export const LIVE_MS = 12 * 1000;
export const IDLE_MS = 60 * 1000;
// How often the panel looks whether a read is due. It runs no program by itself.
export const TICK_MS = 4 * 1000;
// How many times a dispatched run is looked for, one each LIVE_MS: about three minutes.
export const LOCATE_TRIES = 15;

// What a run, a job or a step is now. `kind` picks its icon and color, `word` says it (nothing is said
// by color alone), `done` that it can no longer change.
export function stateOf(item) {
  const status = item?.status, conclusion = item?.conclusion;
  if (status === "in_progress") return { kind: "running", word: "running", done: false };
  if (status && status !== "completed") return { kind: "queued", word: String(status).replace(/_/g, " "), done: false };
  switch (conclusion) {
    case "success": return { kind: "success", word: "passed", done: true };
    case "failure": return { kind: "failure", word: "failed", done: true };
    case "timed_out": return { kind: "failure", word: "timed out", done: true };
    case "startup_failure": return { kind: "failure", word: "startup failure", done: true };
    case "action_required": return { kind: "waiting", word: "action required", done: true };
    case "cancelled": return { kind: "neutral", word: "cancelled", done: true };
    case "skipped": return { kind: "neutral", word: "skipped", done: true };
    case "neutral": return { kind: "neutral", word: "neutral", done: true };
    case "stale": return { kind: "neutral", word: "stale", done: true };
    default: return { kind: "neutral", word: conclusion ? String(conclusion).replace(/_/g, " ") : "completed", done: status === "completed" };
  }
}

const CHROME = "mods/workspace-chrome/";
// The icon of each kind. Running turns (`.spin(900)`), the rest stand.
export const ICONS = {
  success: CHROME + "check.svg", failure: CHROME + "x.svg", running: CHROME + "spinner.svg", queued: CHROME + "clock.svg",
  waiting: "mods/ci-dash/alert.svg", neutral: CHROME + "minus.svg",
};
export const colorOf = (kind, t) => ({ success: t.ansi2, failure: t.ansi1, running: t.working, queued: t.muted, waiting: t.blocked, neutral: t.muted })[kind] ?? t.muted;

// The runs in groups, by what the person has to do about them.
export const GROUPS = [
  { id: "live", title: "In progress" },
  { id: "attention", title: "Needs attention" },
  { id: "passed", title: "Passed" },
  { id: "other", title: "Other" },
];
export function groupOf(run) {
  const { kind } = stateOf(run);
  if (kind === "running" || kind === "queued") return "live";
  if (kind === "failure" || kind === "waiting") return "attention";
  return kind === "success" ? "passed" : "other";
}

const text = (v) => (v == null ? "" : String(v));
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);

// One run of GitHub's REST answer, in the panel's words.
export function parseRun(r) {
  if (!r || typeof r !== "object" || r.id == null) return null;
  return {
    id: r.id, number: num(r.run_number), attempt: num(r.run_attempt) ?? 1,
    workflow: text(r.name), workflowId: r.workflow_id ?? null, path: text(r.path),
    title: text(r.display_title) || text(r.name) || `Run ${r.id}`,
    branch: text(r.head_branch), sha: text(r.head_sha), event: text(r.event), actor: text(r.actor?.login ?? r.triggering_actor?.login),
    status: text(r.status), conclusion: r.conclusion ?? null,
    created: text(r.created_at), started: text(r.run_started_at || r.created_at), updated: text(r.updated_at), url: text(r.html_url),
  };
}

// `gh api …/actions/runs`: { workflow_runs: [...] }, or the list itself.
export function parseRuns(answer) {
  const list = Array.isArray(answer) ? answer : answer?.workflow_runs ?? [];
  return list.map(parseRun).filter(Boolean);
}

export function parseJobs(list) {
  return (Array.isArray(list) ? list : []).filter((j) => j && j.id != null).map((j) => ({
    id: j.id, name: text(j.name), status: text(j.status), conclusion: j.conclusion ?? null,
    started: text(j.started_at), completed: text(j.completed_at), url: text(j.html_url),
    steps: (Array.isArray(j.steps) ? j.steps : []).map((s) => ({
      number: num(s.number), name: text(s.name), status: text(s.status), conclusion: s.conclusion ?? null,
      started: text(s.started_at), completed: text(s.completed_at),
    })),
  }));
}

// `gh api …/actions/workflows`: the files under .github/workflows that are not deleted.
export function parseWorkflows(list) {
  return (Array.isArray(list) ? list : []).filter((w) => w && w.id != null && text(w.path).startsWith(".github/workflows/") && w.state !== "deleted")
    .map((w) => ({ id: w.id, name: text(w.name) || text(w.path), path: text(w.path), state: text(w.state) }));
}

// `gh api …/actions/artifacts` ({ artifacts, total_count }) or a run's list.
export function parseArtifacts(answer) {
  const list = Array.isArray(answer) ? answer : answer?.artifacts ?? [];
  return list.filter((a) => a && a.id != null && a.name).map((a) => ({
    id: a.id, name: text(a.name), size: num(a.size_in_bytes), expired: a.expired === true, created: text(a.created_at),
    runId: a.workflow_run?.id ?? null, branch: text(a.workflow_run?.head_branch),
  }));
}

export const totalOf = (answer) => num(answer?.total_count);

// The branches of `gh api …/branches`, the default first, then the one of the focused terminal.
export function parseBranches(list, first, current) {
  const names = [...new Set((Array.isArray(list) ? list : []).map((b) => text(b?.name)).filter(Boolean))];
  const rank = (n) => (n === first ? 0 : n === current ? 1 : 2);
  return names.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

// "3m", "5h", "2d": how long ago. A date after a month.
export function ago(iso, now = Date.now()) {
  const at = Date.parse(iso || "");
  if (!Number.isFinite(at)) return "";
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d`;
  return new Date(at).toISOString().slice(0, 10);
}

export function duration(from, to = Date.now()) {
  const a = Date.parse(from || ""), b = typeof to === "number" ? to : Date.parse(to || "");
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return "";
  const s = Math.round((b - a) / 1000);
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
  return `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}m`;
}

// How long a run took, or runs so far.
export const runTime = (run, now = Date.now()) => duration(run.started, stateOf(run).done ? run.updated : now);

export function bytes(n) {
  if (!Number.isFinite(n)) return "";
  const units = ["B", "KB", "MB", "GB"];
  let i = 0, v = n;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i += 1; }
  return `${v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

// The second line of a run: its state in words, then what it is.
export function facts(run, now = Date.now()) {
  const { word } = stateOf(run);
  return [word, run.workflow, run.branch, run.number != null && `#${run.number}`, run.event && run.event !== "push" && run.event.replace(/_/g, " "),
    run.attempt > 1 && `attempt ${run.attempt}`, runTime(run, now)].filter(Boolean).join(" · ");
}

/** A folder name that Windows, macOS and Linux all take: no separator, no `..`, nothing absolute. */
export function safeName(name) {
  const cleaned = String(name || "").trim().replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").replace(/\.{2,}/g, "_")
    .replace(/^\.+/, "_").replace(/[. ]+$/, "");
  return cleaned || "artifact";
}

// Where an artifact goes: `<repository>/.ci-dash/artifacts/<run id>/<name>`, on the repository's machine.
export const ARTIFACTS = ".ci-dash/artifacts";
export function artifactDir(root, runId, name) {
  const sep = /^[A-Za-z]:\\/.test(root) && !root.includes("/") ? "\\" : "/";
  return [String(root).replace(/[\\/]+$/, ""), ...artifactParts(runId, name)].join(sep);
}

// The folders from the repository's root down to an artifact's, each a single name.
export function artifactParts(runId, name) {
  return [...ARTIFACTS.split("/"), String(Math.trunc(Number(runId)) || 0), safeName(name)];
}

// What a check of the timer does. Nothing at all with the feature off, or out of sight (the panel or
// Herdr's window hidden, another app in front), unless the person asked (`force`, a refresh): then the
// folder is looked up again. Else the folder when it moved, then the runs when they are due.
export function plan({ enabled, shown, force = false, moved = false, age = Infinity, live = false }) {
  if (!enabled) return "none";
  if (force) return "place";
  if (!shown) return "none";
  if (moved) return "place";
  return age >= (live ? LIVE_MS : IDLE_MS) ? "runs" : "none";
}

// ---- dispatch

// The values of the form, each a string, as GitHub takes them.
export function payload(fields) {
  const out = {};
  for (const f of fields) {
    const value = String(f.value ?? "");
    out[f.name] = f.type === "boolean" ? (value === "true" ? "true" : "false") : value;
  }
  return out;
}

// What is wrong with the form: { name, error } for the first field, else null.
export function problem(fields) {
  if (fields.length > 25) return { name: null, error: "GitHub takes at most 25 inputs." };
  for (const f of fields) {
    const value = String(f.value ?? "");
    if (f.required && value.trim() === "") return { name: f.name, error: `${f.name} is required.` };
    if (f.type === "number" && value.trim() !== "" && !Number.isFinite(Number(value))) return { name: f.name, error: `${f.name} must be a number.` };
    if (f.type === "choice" && f.options.length && !f.options.includes(value)) return { name: f.name, error: `${f.name} must be one of ${f.options.join(", ")}.` };
  }
  return null;
}

// The question before a run: what will be sent, frozen when the question opens. The Run button sends
// this very object, so a field typed in afterwards, or another repository, can't change what was read.
export function question({ repo, on, workflow, ref, fields }) {
  return Object.freeze({
    repo: Object.freeze({ ...repo }), on: on ?? null,
    workflow: Object.freeze({ id: workflow.id, name: workflow.name, path: workflow.path }),
    ref, inputs: Object.freeze(payload(fields)),
  });
}

// The same repository on the same machine: a question asked for another one is no yes for this one.
export const sameRepo = (a, b) => Boolean(a && b) && a.host === b.host && a.slug === b.slug;
