// The flow state machine. Every function is pure: it returns {flow, log} (a new
// flow object plus one log line) or throws HubRuleError.
import { printable } from "./text.mjs";

export class HubRuleError extends Error {
  constructor(message) {
    super(message);
    this.name = "HubRuleError";
  }
}

const PHASES = ["spec", "plan", "build", "review", "pr", "clean", "finish", "done"];
const TITLE_MAX = 120;
const RESULTS = ["APPROVED", "APPROVED_WITH_NOTES", "REJECTED"];
const MAX_REJECTIONS = 3;

const now = () => new Date().toISOString();
// Text a person or an agent passes in is stored on one line, without control characters.
const line = (s) => printable(s ?? "").trim();
const fail = (msg) => { throw new HubRuleError(msg); };

function edit(flow, fn) {
  const f = structuredClone(flow);
  const log = fn(f);
  f.updated = now();
  return { flow: f, log };
}

function stopped(f, p) {
  if (f.status === "needs-you" && p.review_rounds >= MAX_REJECTIONS) {
    fail(`part ${p.n} was rejected ${MAX_REJECTIONS} times; resume the flow first`);
  }
}

function part(f, n) {
  return f.parts.find((p) => p.n === n) ?? fail(`no part ${n}`);
}

// After a part is finished: go to the lowest unfinished other part, or, when every part is
// merged/done, to the clean-up step (clean.md), after which the user presses Finish.
const CLEAN_ACTION = "Clean up: remove the flow's worktrees and merged branches";
const finished = (p) => p.state === "merged" || p.state === "done";
const PART_PHASE = { todo: "build", doing: "build", review: "review", pr: "pr" };

// The holds this module sets about one part: a closed PR, and three rejections.
const closedText = (pr, n) => `PR #${pr} was closed without merging; decide what to do with part ${n}`;
const rejectedText = (n) => `Part ${n} was rejected ${MAX_REJECTIONS} times in review; decide how to go on`;
const HOLD_ABOUT_PART = [/^PR #\d+ was closed without merging; decide what to do with part (\d+)/, /^Part (\d+) was rejected \d+ times in review; decide how to go on/];
// The rest of waiting_for once the hold about part n is taken off its front ("" when nothing else
// waits), or null when the hold is not about part n. Holds added later follow after "; " (holdFor).
function holdWithout(f, n) {
  const text = f.waiting_for ?? "";
  for (const re of HOLD_ABOUT_PART) {
    const m = re.exec(text);
    if (!m || Number(m[1]) !== n) continue;
    const rest = text.slice(m[0].length);
    if (rest === "") return "";
    if (rest.startsWith("; ")) return rest.slice(2);
  }
  return null;
}

// A block or a question stays when a part finishes, unless it was about that part.
function moveOn(f, n) {
  const next = f.parts.filter((p) => p.n !== n && !finished(p)).sort((a, b) => a.n - b.n)[0];
  if (next) {
    f.current_part = next.n;
    f.phase = PART_PHASE[next.state];
    const rest = f.status === "active" ? "" : holdWithout(f, n);
    if (rest === "") {
      f.status = "active";
      f.waiting_for = null;
    } else if (rest !== null) {
      f.waiting_for = rest; // another hold still waits: keep the status
    }
    f.next_action = `Continue with part ${next.n}: ${next.title}`;
  } else {
    f.phase = "clean";
    f.status = "active";
    f.waiting_for = null;
    f.next_action = CLEAN_ACTION;
  }
}

export function newFlow({ id, title, level, notion = null }) {
  if (level === "small") fail("small work has no flow");
  if (level !== "medium" && level !== "large") fail(`unknown level "${level}"`);
  return {
    id,
    title,
    level,
    phase: level === "large" ? "spec" : "plan",
    status: "active",
    approvals: { spec: null, plan: null },
    parts: [],
    current_part: 1,
    next_action: level === "large" ? "Write the spec" : "Write the plan",
    waiting_for: null,
    notion: notion ? line(notion) : null,
    dispatched: {},
    updated: now(),
  };
}

export function approve(flow, gate) {
  if (gate !== "spec" && gate !== "plan") fail(`unknown gate "${gate}" (use spec or plan)`);
  return edit(flow, (f) => {
    const at = now();
    if (f.level === "medium") {
      if (gate === "spec") fail("medium work has no separate spec gate; approve the plan");
      f.approvals.spec = at;
      f.approvals.plan = at;
      f.next_action = "Split the plan into parts and start building";
    } else if (gate === "spec") {
      f.approvals.spec = at;
      f.next_action = "Write the plan";
    } else {
      if (!f.approvals.spec) fail("spec is not approved");
      f.approvals.plan = at;
      f.next_action = "Split the plan into parts and start building";
    }
    f.status = "active";
    f.waiting_for = null;
    return `approved ${gate}`;
  });
}

export function advance(flow, phase) {
  if (!PHASES.includes(phase)) fail(`unknown phase "${phase}"`);
  return edit(flow, (f) => {
    const target = PHASES.indexOf(phase);
    if (f.level === "medium" && phase === "spec") fail("medium work has no spec phase");
    if (target > PHASES.indexOf("spec") && f.level === "large" && !f.approvals.spec) fail("spec is not approved");
    if (target >= PHASES.indexOf("build")) {
      if (!f.approvals.plan) fail("plan is not approved");
      if (f.parts.length === 0) fail("the plan has no parts yet (add one with addPart)");
    }
    if (phase === "finish" || phase === "done") fail(`the flow reaches ${phase} through hub cleaned and hub finish`);
    if (phase === "clean" && !f.parts.every(finished)) {
      fail("not every part is finished");
    }
    const from = f.phase;
    f.phase = phase;
    return `advanced ${from} -> ${phase}`;
  });
}

export function addPart(flow, title) {
  return edit(flow, (f) => {
    const n = f.parts.length + 1;
    title = line(title);
    f.parts.push({ n, title, branch: `hub/${f.id}-${n}`, pr: null, state: "todo", review_rounds: 0 });
    return `added part ${n}: ${title}`;
  });
}

export function startPart(flow, n) {
  return edit(flow, (f) => {
    const p = part(f, n);
    if (!f.approvals.plan) fail("plan is not approved");
    if (p.state !== "todo" && p.state !== "doing") fail(`part ${n} is ${p.state}, cannot start it`);
    p.state = "doing";
    f.current_part = n;
    f.phase = "build";
    f.next_action = `Build part ${n}: ${p.title}`;
    return `started part ${n}`;
  });
}

export function partToReview(flow, n) {
  return edit(flow, (f) => {
    const p = part(f, n);
    if (p.state !== "doing") fail(`part ${n} is ${p.state}, not doing`);
    stopped(f, p);
    p.state = "review";
    f.phase = "review";
    f.next_action = `Review part ${n}`;
    return `part ${n} ready for review`;
  });
}

export function recordReview(flow, n, result, hasGithub) {
  if (!RESULTS.includes(result)) fail(`unknown review result "${result}"`);
  return edit(flow, (f) => {
    const p = part(f, n);
    if (!f.approvals.plan) fail("plan is not approved");
    if (p.state !== "review") fail(`part ${n} is ${p.state}, not in review`);
    stopped(f, p);
    if (result === "REJECTED") {
      p.review_rounds += 1;
      p.state = "doing";
      f.phase = "build";
      if (p.review_rounds >= MAX_REJECTIONS) {
        f.status = "needs-you";
        f.waiting_for = rejectedText(n);
        f.next_action = "Wait for your decision";
      } else {
        f.next_action = `Fix part ${n} after review`;
      }
    } else if (hasGithub) {
      p.state = "pr";
      f.phase = "pr";
      f.next_action = `Open the PR for part ${n}`;
    } else {
      p.state = "done";
      moveOn(f, n);
    }
    return `review of part ${n}: ${result}`;
  });
}

export function recordPr(flow, n, number) {
  if (!Number.isInteger(number) || number < 1) fail(`bad PR number "${number}"`);
  return edit(flow, (f) => {
    const p = part(f, n);
    if (!f.approvals.plan) fail("plan is not approved");
    if (p.state !== "pr") fail(`part ${n} is ${p.state}, not waiting for a PR`);
    if (p.pr !== null && p.pr !== number) fail(`part ${n} already has PR #${p.pr}`);
    p.pr = number;
    f.phase = "pr";
    f.next_action = `Wait for PR #${number} to be merged`;
    return `part ${n} PR #${number}`;
  });
}

export function partMerged(flow, n) {
  return edit(flow, (f) => {
    const p = part(f, n);
    if (p.state === "merged") fail(`part ${n} is already merged`);
    if (p.state !== "pr" || p.pr === null) fail(`part ${n} has no open PR to merge`);
    p.state = "merged";
    moveOn(f, n);
    return `part ${n} merged`;
  });
}

export function partClosed(flow, n) {
  return edit(flow, (f) => {
    const p = part(f, n);
    if (p.state !== "pr" || p.pr === null) fail(`part ${n} has no open PR`);
    f.status = "needs-you";
    f.waiting_for = closedText(p.pr, n);
    f.next_action = "Wait for your decision";
    return `part ${n} PR #${p.pr} closed without merging`;
  });
}

export function wait(flow, text) {
  return edit(flow, (f) => {
    f.status = "needs-you";
    f.waiting_for = line(text);
    return `waiting for you: ${f.waiting_for}`;
  });
}

// Asks for the user without dropping a hold already there: an active flow waits; a flow that
// already needs the user or is blocked (or paused, from before pause was removed) keeps its status and adds `text` to what it waits for.
export function holdFor(flow, text) {
  if (flow.status === "active") return wait(flow, text);
  return edit(flow, (f) => {
    const add = line(text);
    f.waiting_for = f.waiting_for ? `${f.waiting_for}; ${add}` : add;
    return `waiting for you (${f.status}): ${add}`;
  });
}

export function block(flow, text) {
  return edit(flow, (f) => {
    f.status = "blocked";
    f.waiting_for = line(text);
    return `blocked: ${f.waiting_for}`;
  });
}

export function resume(flow) {
  return edit(flow, (f) => {
    if (f.status === "done") fail("the flow is done");
    f.status = "active";
    f.waiting_for = null;
    return "resumed";
  });
}

// The clean-up is done (clean.md): the flow waits for the user to press Finish. `kept` says what was
// left on the machine and why (a worktree with changes not committed), or is empty.
export function cleaned(flow, kept) {
  return edit(flow, (f) => {
    if (f.phase !== "clean") fail(`the flow is in ${f.phase}, not clean`);
    const k = line(kept);
    f.phase = "finish";
    f.status = "needs-you";
    f.kept = k || null;
    f.waiting_for = k ? `Ready to finish. Kept: ${k}` : "Ready to finish";
    f.next_action = "Press Finish on the board";
    return k ? `cleaned up, kept: ${k}` : "cleaned up";
  });
}

// The user's last step: the flow is done and leaves the board.
export function finish(flow) {
  return edit(flow, (f) => {
    if (f.phase === "done") fail("the flow is already done");
    if (f.phase !== "finish") fail(`the flow is in ${f.phase}: it can be finished only after its clean-up`);
    f.phase = "done";
    f.status = "done";
    f.waiting_for = null;
    f.next_action = "";
    return "finished";
  });
}

// A clearer title for the flow. Its id, folder and branches keep the old words.
export function rename(flow, title) {
  const t = line(title).replace(/\s+/g, " ");
  if (!t) fail("the title is empty");
  if (t.length > TITLE_MAX) fail(`the title is longer than ${TITLE_MAX} characters`);
  return edit(flow, (f) => {
    const from = f.title;
    f.title = t;
    return `renamed "${from}" -> "${t}"`;
  });
}
