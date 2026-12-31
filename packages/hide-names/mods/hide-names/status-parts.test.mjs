// Run with node --test.
import { test } from "node:test";
import assert from "node:assert/strict";
import { quotaParts, freshLimits, usageQuota, quotaTone, machinePart, portsPart, commissionsPart, devPorts, localStats, usageEntry } from "./status-parts.js";
import { deskInk, DESK_INK } from "./desk-ink.js";

test("the row keeps light ink on the Glow desk under a light theme, and the theme's own elsewhere", () => {
  const light = { foreground: "#111111", muted: "#444444", background: "#ffffff" };
  assert.equal(deskInk(light, { desk: "glow" }, false).foreground, DESK_INK.foreground);
  assert.equal(deskInk(light, { desk: "glow" }, false).background, "#ffffff");
  assert.equal(deskInk(light, { desk: "plain" }, false), light);
  assert.equal(deskInk(light, {}, false), light, "another layout has no desk");
  assert.equal(deskInk(light, { desk: "glow" }, true), light, "the dark theme is Fantasy Glass already");
});

const NOW = Date.parse("2026-12-30T10:00:00Z");
const H = 3_600_000;
const GiB = 1024 ** 3;

// Real-shaped copy of shared `agent-usage.limits` (glance.js snapshotLimits), made-up numbers.
const LIMITS = {
  at: NOW - 60_000,
  agents: ["claude", "codex"],
  claude: { at: NOW - 60_000, shortAt: NOW - 60_000, pct: 21, resets: NOW + 3 * 24 * H, samples: [], fiveHour: { pct: 38, resets: NOW + 2 * H } },
  codex: {
    at: NOW - 120_000,
    week: { pct: 64, resets: NOW + 2 * 24 * H, windowMs: 7 * 24 * H, samples: [], at: NOW - 120_000 },
    shorts: [{ pct: 12, resets: NOW + H, windowMs: 5 * H }], short: { pct: 12, resets: NOW + H, windowMs: 5 * H },
  },
  copilot: null, mistral: null, agy: null, quotas: [], online: [],
};

test("quotaTone: under 50 ok, 50 to 79 working, 80 and more blocked", () => {
  assert.deepEqual([0, 49, 50, 79, 80, 100].map(quotaTone), ["ok", "ok", "working", "working", "blocked", "blocked"]);
});

test("quotaParts: Claude 5h, Claude 7d and Codex, with their tone", () => {
  assert.deepEqual(quotaParts(LIMITS, NOW), [
    { label: "Claude 5h", pct: 38, tone: "ok" },
    { label: "7d", pct: 21, tone: "ok" },
    { label: "Codex", pct: 64, tone: "working" },
  ]);
});

test("quotaParts: a reading without a figure, or already reset, is left out", () => {
  const l = { ...LIMITS, claude: { ...LIMITS.claude, fiveHour: { pct: 90, resets: NOW - 1 }, pct: null }, codex: null };
  assert.deepEqual(quotaParts(l, NOW), []);
  const codexShort = { ...LIMITS, claude: null, codex: { week: null, short: { pct: 85.4, resets: NOW + H } } };
  assert.deepEqual(quotaParts(codexShort, NOW), [{ label: "Codex", pct: 85, tone: "blocked" }]);
});

test("quotaParts: empty input gives []", () => {
  for (const v of [undefined, null, {}, { claude: null, codex: null }, "x"]) assert.deepEqual(quotaParts(v, NOW), []);
});

test("localStats: this computer's figures, null when missing or stale", () => {
  const s = { at: NOW - 30_000, cpu: 37, ram: 80, more: { ramUsed: 12.8 * GiB, ramTotal: 16 * GiB } };
  assert.equal(localStats({ machines: { "": s } }, "", NOW), s);
  assert.equal(localStats({ machines: { "": s } }, undefined, NOW), s);
  assert.equal(localStats({ machines: { "": { ...s, at: NOW - 10 * 60_000 } } }, "", NOW), null);
  for (const v of [undefined, null, {}, { machines: {} }]) assert.equal(localStats(v, "", NOW), null);
});

test("machinePart: CPU and used memory", () => {
  const s = { at: NOW, cpu: 36.6, ram: 80, more: { ramUsed: 12.8 * GiB, ramTotal: 16 * GiB } };
  assert.equal(machinePart(s), "CPU 37% · 12.8 GB");
  assert.equal(machinePart({ at: NOW, cpu: 5, more: { ramUsed: 120 * GiB } }), "CPU 5% · 120 GB");
  assert.equal(machinePart({ at: NOW, cpu: 37 }), "CPU 37%");
  assert.equal(machinePart({ at: NOW, cpu: null, more: { ramUsed: 2 * GiB } }), "2.0 GB");
});

test("machinePart: nothing to show gives null", () => {
  for (const v of [undefined, null, {}, { at: NOW, cpu: null, ram: 50 }]) assert.equal(machinePart(v), null);
});

test("devPorts: distinct ports of dev servers only, from lsof -Fcn output", () => {
  const out = [
    "p412", "crapportd", "f9", "n*:49152", "f10", "n[::]:49152",
    "p455", "cControlCenter", "f7", "n*:7000", "f8", "n*:5000",
    "p901", "cnode", "f20", "n*:5173", "f21", "n[::1]:5173", "f22", "n127.0.0.1:5173",
    "p902", "cnode", "f23", "n*:80",
    "p950", "ccom.docker.backend", "f30", "n*:3306", "f31", "n[::]:3306",
    "p960", "cvpnkit-bridge", "f32", "n127.0.0.1:3306",
    "p977", "cPython", "f33", "n[::1]:8000",
    "p980", "cpostgres", "f34", "n127.0.0.1:5432",
  ].join("\n");
  // 5173 (node, three sockets), 3306 (docker, three), 8000 (Python), 5432 (postgres); not 80, 7000, 5000, 49152.
  assert.equal(devPorts(out), 4);
  assert.equal(devPorts("p1\ncrapportd\nn*:49152\n"), 0);
  assert.equal(devPorts("p1\ncnode\nn*:1023\nn*:1024\n"), 1);
  assert.equal(devPorts(""), 0);
  assert.equal(devPorts(undefined), 0);
});

test("portsPart", () => {
  assert.equal(portsPart(2), "2 ports");
  assert.equal(portsPart(1), "1 port");
  for (const v of [0, null, undefined, NaN, -1]) assert.equal(portsPart(v), null);
  // A space on another machine: lsof counted this computer's ports, so none show.
  assert.equal(portsPart(2, "vps"), null);
  assert.equal(portsPart(2, null), "2 ports");
  assert.equal(portsPart(2, ""), "2 ports");
});

test("commissionsPart: done today, hidden without a figure", () => {
  assert.equal(commissionsPart(12), "✦ 12 done today");
  for (const v of [0, null, undefined, NaN, "3"]) assert.equal(commissionsPart(v), null);
});

test("usageEntry: the quota opens Agent Usage; before a reading a Usage entry does; nothing without the package or with it off", () => {
  const quota = [{ label: "7d", pct: 12, tone: "ok" }];
  assert.equal(usageEntry(quota, true, true), "quota");
  assert.equal(usageEntry([], true, true), "entry");
  assert.equal(usageEntry(null, true, true), "entry");
  assert.equal(usageEntry(quota, false, true), null);
  assert.equal(usageEntry([], true, false), null);
});

test("freshLimits: the later of the dashboard's limits and the background poll's, agent by agent", () => {
  const dash = { at: 100, claude: { pct: 10 }, codex: { week: { pct: 20 } }, quotas: [1] };
  const poll = { at: 200, claude: { pct: 15 }, codex: null };
  // The poll is newer: its Claude; Codex it did not read stays the dashboard's; the rest is the dashboard's.
  assert.deepEqual(freshLimits(dash, poll), { at: 100, claude: { pct: 15 }, codex: { week: { pct: 20 } }, quotas: [1] });
  // A dashboard collection after the poll wins.
  assert.deepEqual(freshLimits({ ...dash, at: 300 }, poll).claude, { pct: 10 });
  // Either alone is used as it is; neither gives null.
  assert.equal(freshLimits(null, poll), poll);
  assert.equal(freshLimits(dash, undefined), dash);
  assert.equal(freshLimits(null, null), null);
  // The poll alone feeds quotaParts.
  assert.deepEqual(quotaParts(freshLimits(null, { at: 1, claude: { pct: 42, fiveHour: { pct: 7 } }, codex: null }), 0).map(q => q.label), ["Claude 5h", "7d"]);
});

test("usageQuota: the quota of the later limits, and none while Agent Usage is switched off", () => {
  const polled = { at: 2, claude: { pct: 42 }, codex: null };
  assert.deepEqual(usageQuota(null, polled, true, 0).map(q => q.label), ["7d"]);
  assert.deepEqual(usageQuota({ at: 1, claude: { pct: 10 } }, polled, false, 0), []);
});
