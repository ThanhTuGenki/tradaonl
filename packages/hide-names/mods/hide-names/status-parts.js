// The figures of the status row, as text: quota of the agents, this computer's CPU and memory,
// listening ports, commissions done today. Pure functions, so they are tested without Herdr.
// Quota colors use the plan's context thresholds: under 50 ok, 50 to 79 working, 80 and more blocked.

/** `ok`, `working` or `blocked`: names of theme colors. */
export const quotaTone = (pct) => (pct >= 80 ? "blocked" : pct >= 50 ? "working" : "ok");

// A reading counts while it has a figure and its window has not reset since.
const live = (x, now) => Number.isFinite(x?.pct) && !(x.resets > 0 && x.resets <= now);

/** The limits the status row reads: the dashboard's (`agent-usage.limits`) or the background poll's
 * (`agent-usage.polled`), whichever was published later, agent by agent. An agent the newer one lacks
 * keeps the other's reading. Each `at` is when its publisher read the figures. */
export function freshLimits(dashboard, polled) {
  const d = dashboard && typeof dashboard === "object" ? dashboard : null;
  const p = polled && typeof polled === "object" ? polled : null;
  if (!p) return d;
  if (!d) return p;
  const [newer, older] = (p.at ?? 0) >= (d.at ?? 0) ? [p, d] : [d, p];
  return { ...d, claude: newer.claude ?? older.claude ?? null, codex: newer.codex ?? older.codex ?? null };
}

/** The status row's quota: quotaParts() of freshLimits(), or none while Agent Usage is switched off
 * (`on` false), whatever readings are kept. */
export function usageQuota(dashboard, polled, on, now = Date.now()) {
  return on ? quotaParts(freshLimits(dashboard, polled), now) : [];
}

/** [{ label, pct, tone }] from the limits (freshLimits()): Claude 5h, Claude 7d, Codex. */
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

/** What the status row offers for Agent Usage: "quota" (the figures, a click opens the dialog), "entry" (a
 * muted "Usage" that opens it, before any reading), or null (the package missing or switched off: only
 * the figures, if any were kept). */
export function usageEntry(quota, installed, on) {
  if (!installed || !on) return null;
  return quota?.length ? "quota" : "entry";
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

// Commands of dev servers, compared case-insensitively by prefix. System agents (rapportd,
// ControlCenter, ...) are not in it. Docker publishes compose ports through its own helpers on macOS.
const DEV = [
  "node", "bun", "deno", "python", "ruby", "php", "java", "dotnet", "beam.smp", "erl",
  "docker", "com.docker", "vpnkit", "docker-proxy", "orbstack",
  "hugo", "caddy", "nginx", "httpd", "postgres", "mysqld", "redis-server", "mongod", "minio",
];

/** How many distinct dev ports `lsof -nP -iTCP -sTCP:LISTEN -Fcn` lists: a port of 1024 or more, held by
 * a process whose command (`c` line, ahead of its `n` lines) starts like one of DEV. */
export function devPorts(out) {
  const ports = new Set();
  let dev = false;
  for (const line of String(out ?? "").split("\n")) {
    if (line[0] === "p") dev = false; // a new process, its command comes next
    else if (line[0] === "c") {
      const cmd = line.slice(1).toLowerCase();
      dev = DEV.some((d) => cmd.startsWith(d));
    } else if (line[0] === "n" && dev) {
      const port = Number(line.slice(line.lastIndexOf(":") + 1));
      if (Number.isInteger(port) && port >= 1024) ports.add(port);
    }
  }
  return ports.size;
}

// The ports are this computer's (lsof runs here), so they show only while the shown space is local:
// a space on another machine (`space.machine` set) has none to show.
export const portsPart = (n, machine = null) =>
  (!machine && Number.isInteger(n) && n > 0 ? `${n} ${n === 1 ? "port" : "ports"}` : null);

/** "✦ 12 done today": commissions done today (shared `commissions.doneToday`), in the Commissions
 * panel's words ("3 waiting · 12 done today"); none at 0. */
export const commissionsPart = (n) => (Number.isFinite(n) && n > 0 ? `✦ ${n} done today` : null);
