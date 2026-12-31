// The idle fold under a space (agents.js): its idle agents go behind one line, "☾ 3 idle · oldest 9d",
// which a click opens and closes. Only a fold of what is drawn: open, each idle agent has its full row,
// its menu, pin and rename. Which spaces have it open is localStorage `agents.idleOpen` ([spaceId]),
// closed by default. Pure: no import, so the tests load it as it is.

export const IDLE_OPEN = "agents.idleOpen";
// One idle agent keeps its row: a line in its place would save nothing.
const FOLD_FROM = 2;

// `list`: one space's agents as drawn (an unread idle one is already "done"). An agent that needs you,
// a pinned one and the focused one are never folded, nor one `keep(a)` holds out: an idle lead whose
// helper needs you (its row is where that helper shows). `oldest`: ms since the longest-idle folded
// agent last changed (`since`), 0 when no folded agent has a known time.
export function splitIdle(list, now, keep = () => false) {
  const foldable = (a) => a.status === "idle" && !a.pinned && !a.focused && !keep(a);
  const idle = list.filter(foldable);
  if (idle.length < FOLD_FROM) return { live: list, idle: [], oldest: 0 };
  const times = idle.map((a) => a.since).filter((s) => typeof s === "number" && Number.isFinite(s));
  const oldest = times.length ? Math.max(0, now - Math.min(...times)) : 0;
  return { live: list.filter((a) => !foldable(a)), idle, oldest };
}

// "☾ 3 idle · oldest 9d", or "☾ 3 idle" with no known time. `duration`: agent-row.js's.
export function idleLine(n, oldest, duration) {
  return oldest > 0 ? `☾ ${n} idle · oldest ${duration(oldest)}` : `☾ ${n} idle`;
}

// The open folds, by space, and `<space id>:project` for the one fold of a project row's row-less spaces
// (keyed by its first space). `storage`: localStorage (absent in a test host).
export class IdleFold {
  constructor(storage) {
    this.storage = storage;
    try { this.open = new Set(JSON.parse(storage?.getItem(IDLE_OPEN) ?? "[]")); } catch { this.open = new Set(); }
  }

  isOpen(id) {
    return this.open.has(id);
  }

  toggle(id) {
    if (this.open.has(id)) this.open.delete(id);
    else this.open.add(id);
    this.save();
  }

  // Spaces that are gone (`ids`: those there now), once every machine's layout is readable.
  prune(ids) {
    const kept = [...this.open].filter((id) => ids.has(id.replace(/:project$/, "")));
    if (kept.length === this.open.size) return;
    this.open = new Set(kept);
    this.save();
  }

  save() {
    this.storage?.setItem(IDLE_OPEN, JSON.stringify([...this.open]));
  }
}
