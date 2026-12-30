// Run with node --test.
import { test } from "node:test";
import assert from "node:assert/strict";
import { quotaParts, quotaTone, machinePart, portsPart, commissionsPart, countPorts, localStats } from "./status-parts.js";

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

test("countPorts: distinct ports of lsof -Fn output", () => {
  const out = ["p101", "f9", "n*:3000", "f10", "n127.0.0.1:3000", "p202", "f4", "n[::1]:5432", "f5", "n*:8080", "p303", "f6", "n*:8080"].join("\n");
  assert.equal(countPorts(out), 3);
  assert.equal(countPorts(""), 0);
  assert.equal(countPorts(undefined), 0);
  assert.equal(countPorts("p1\nnlocalhost:http-alt\n"), 1);
});

test("portsPart", () => {
  assert.equal(portsPart(2), "2 ports");
  assert.equal(portsPart(1), "1 port");
  for (const v of [0, null, undefined, NaN, -1]) assert.equal(portsPart(v), null);
});

test("commissionsPart: done today, hidden without a figure", () => {
  assert.equal(commissionsPart(12), "✦ 12 today");
  for (const v of [0, null, undefined, NaN, "3"]) assert.equal(commissionsPart(v), null);
});
