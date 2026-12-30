import test from "node:test";
import assert from "node:assert/strict";
import { splitIdle, idleLine, IdleFold, IDLE_OPEN } from "./idle.js";

const agent = (address, status, more = {}) => ({ address, status, pinned: false, ...more });
const DAY = 86_400_000;

test("idle agents fold, the others stay, in the list's order", () => {
  const list = [agent("t1", "idle", { since: 5 * DAY }), agent("t2", "working"), agent("t3", "idle", { since: 1 * DAY }), agent("t4", "done")];
  const { live, idle, oldest } = splitIdle(list, 10 * DAY);
  assert.deepEqual(live.map((a) => a.address), ["t2", "t4"]);
  assert.deepEqual(idle.map((a) => a.address), ["t1", "t3"]);
  assert.equal(oldest, 9 * DAY);
});

test("a blocked, pinned or focused agent is never folded", () => {
  const list = [
    agent("t1", "blocked", { since: 0 }),
    agent("t2", "idle", { pinned: true, since: 0 }),
    agent("t3", "idle", { focused: true, since: 0 }),
    agent("t4", "idle", { since: 2 * DAY }),
    agent("t5", "idle", { since: 3 * DAY }),
  ];
  const { live, idle, oldest } = splitIdle(list, 4 * DAY);
  assert.deepEqual(live.map((a) => a.address), ["t1", "t2", "t3"]);
  assert.deepEqual(idle.map((a) => a.address), ["t4", "t5"]);
  // The oldest is among those folded only: the pinned one's age is not the line's.
  assert.equal(oldest, 2 * DAY);
});

test("an idle agent the caller holds out (its helper needs you) stays", () => {
  const list = [agent("lead", "idle", { since: 0 }), agent("t2", "idle", { since: 0 }), agent("t3", "idle", { since: 0 })];
  const { live, idle } = splitIdle(list, DAY, (a) => a.address === "lead");
  assert.deepEqual(live.map((a) => a.address), ["lead"]);
  assert.deepEqual(idle.map((a) => a.address), ["t2", "t3"]);
});

test("one idle agent keeps its row: a line in its place saves nothing", () => {
  const list = [agent("t1", "working"), agent("t2", "idle", { since: 0 })];
  const { live, idle, oldest } = splitIdle(list, DAY);
  assert.deepEqual(live.map((a) => a.address), ["t1", "t2"]);
  assert.deepEqual(idle, []);
  assert.equal(oldest, 0);
});

test("empty, and idle agents with no known time", () => {
  assert.deepEqual(splitIdle([], 1), { live: [], idle: [], oldest: 0 });
  const { idle, oldest } = splitIdle([agent("t1", "idle", { since: null }), agent("t2", "idle")], DAY);
  assert.equal(idle.length, 2);
  assert.equal(oldest, 0);
  // A time in the future (another clock) counts as now.
  assert.equal(splitIdle([agent("t1", "idle", { since: 2 * DAY }), agent("t2", "idle", { since: 3 * DAY })], DAY).oldest, 0);
});

test("the line says how many and the oldest, and leaves out an unknown age", () => {
  const duration = (ms) => `${Math.floor(ms / DAY)}d`;
  assert.equal(idleLine(3, 9 * DAY, duration), "☾ 3 idle · oldest 9d");
  assert.equal(idleLine(2, 0, duration), "☾ 2 idle");
});

test("the fold is closed by default, kept per space in agents.idleOpen, and pruned", () => {
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const fold = new IdleFold(storage);
  assert.equal(IDLE_OPEN, "agents.idleOpen");
  assert.equal(fold.isOpen("a"), false);
  fold.toggle("a");
  fold.toggle("b");
  assert.equal(fold.isOpen("a"), true);
  assert.deepEqual(JSON.parse(store.get(IDLE_OPEN)), ["a", "b"]);
  // Read back by another copy.
  assert.equal(new IdleFold(storage).isOpen("b"), true);
  fold.toggle("a");
  assert.equal(fold.isOpen("a"), false);
  fold.prune(new Set(["c"]));
  assert.deepEqual(JSON.parse(store.get(IDLE_OPEN)), []);
  // A broken value reads as all closed.
  store.set(IDLE_OPEN, "{");
  assert.equal(new IdleFold(storage).isOpen("a"), false);
  // No storage (a test host without one) works too.
  assert.equal(new IdleFold(undefined).isOpen("a"), false);
});
