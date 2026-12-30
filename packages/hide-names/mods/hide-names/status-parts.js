// The figures of the status row, as text: quota of the agents, this computer's CPU and memory,
// listening ports, commissions done today. Pure functions, so they are tested without Herdr.
// Quota colors use the plan's context thresholds: under 50 ok, 50 to 79 working, 80 and more blocked.

/** `ok`, `working` or `blocked`: names of theme colors. */
export const quotaTone = (pct) => (pct >= 80 ? "blocked" : pct >= 50 ? "working" : "ok");

// A reading counts while it has a figure and its window has not reset since.
const live = (x, now) => Number.isFinite(x?.pct) && !(x.resets > 0 && x.resets <= now);

/** [{ label, pct, tone }] from shared `agent-usage.limits`: Claude 5h, Claude 7d, Codex. */
export function quotaParts(limits, now = Date.now()) {
  if (!limits || typeof limits !== "object") return [];
  const out = [];
  const add = (label, x) => { if (live(x, now)) out.push({ label, pct: Math.round(x.pct), tone: quotaTone(Math.round(x.pct)) }); };
  add("Claude 5h", limits.claude?.fiveHour);
  add("7d", limits.claude);
  const codex = limits.codex;
  add("Codex", live(codex?.week, now) ? codex.week : codex?.short);
  return out;
}

// The collector publishes at least once a minute: older figures are an old sample (stats-row.js, STALE_MS).
const STALE_MS = 3 * 60 * 1000;

/** This computer's (or a machine's) current figures out of shared `machine-stats`, or null. */
export function localStats(value, machine, now = Date.now()) {
  const s = value?.machines?.[machine ?? ""];
  return s && typeof s.at === "number" && now - s.at < STALE_MS ? s : null;
}

/** "CPU 37% · 12.8 GB" (used memory in GiB, as Machine Stats draws it), or null. */
export function machinePart(stats) {
  const cpu = Number.isFinite(stats?.cpu) ? `CPU ${Math.round(stats.cpu)}%` : null;
  const used = stats?.more?.ramUsed;
  const g = Number.isFinite(used) ? used / 1024 ** 3 : null;
  const ram = g == null ? null : `${g >= 100 ? Math.round(g) : g.toFixed(1)} GB`;
  return [cpu, ram].filter(Boolean).join(" · ") || null;
}

/** How many distinct ports `lsof -nP -iTCP -sTCP:LISTEN -Fn` lists (lines `n*:3000`, `n[::1]:5432`). */
export function countPorts(out) {
  const ports = new Set();
  for (const line of String(out ?? "").split("\n")) {
    if (line[0] !== "n") continue;
    const port = line.slice(line.lastIndexOf(":") + 1).trim();
    if (port) ports.add(port);
  }
  return ports.size;
}

export const portsPart = (n) => (Number.isInteger(n) && n > 0 ? `${n} ${n === 1 ? "port" : "ports"}` : null);

/** "✦ 12 today": commissions done today (shared `commissions.doneToday`). */
export const commissionsPart = (n) => (Number.isFinite(n) && n > 0 ? `✦ ${n} today` : null);
