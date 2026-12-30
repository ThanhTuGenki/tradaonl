// Pull request logic: what changed on each open PR (pr-check) and the guarded merge.
import { runGh } from "./gh.mjs";
import * as F from "./flow.mjs";
import { listFlows, updateFlow, loadFlow } from "./store.mjs";
import { listProjects } from "./project.mjs";
import { printable } from "./text.mjs";

export const AGENT_MARKER = "<!-- hub:agent -->";
const FIELDS = "number,state,headRefOid,headRefName,baseRefName,isCrossRepository,title,statusCheckRollup,mergeable,mergeStateStatus,author,reviews,comments";
const BAD_CONCLUSIONS = ["FAILURE", "CANCELLED", "TIMED_OUT", "ACTION_REQUIRED", "STARTUP_FAILURE", "STALE", "ERROR"];
const OK_CONCLUSIONS = ["SUCCESS", "NEUTRAL", "SKIPPED"];
const NOT_MERGEABLE_STATES = ["BLOCKED", "DIRTY", "BEHIND", "UNKNOWN"];

const snippet = (s) => printable(s ?? "").replace(/\s+/g, " ").trim().slice(0, 200);

export function fetchPr(github, number) {
  const { stdout } = runGh(["pr", "view", String(number), "--repo", github, "--json", FIELDS]);
  try {
    return JSON.parse(stdout);
  } catch {
    throw new Error(`gh returned unreadable output for PR #${number}`);
  }
}

// "passing" | "failing" | "pending" | "none" from a statusCheckRollup array.
export function checksState(rollup) {
  const list = Array.isArray(rollup) ? rollup : [];
  if (list.length === 0) return "none";
  let pending = false;
  for (const c of list) {
    const verdict = c.conclusion || c.state || "";
    if (BAD_CONCLUSIONS.includes(verdict)) return "failing";
    if (OK_CONCLUSIONS.includes(verdict)) continue;
    pending = true;
  }
  return pending ? "pending" : "passing";
}

export function factsOf(view) {
  return {
    state: view.state,
    headRefOid: view.headRefOid,
    headRefName: printable(view.headRefName ?? ""),
    baseRefName: printable(view.baseRefName ?? ""),
    isCrossRepository: view.isCrossRepository !== false,
    title: snippet(view.title),
    checks: checksState(view.statusCheckRollup),
    mergeable: view.mergeable === "MERGEABLE" && !NOT_MERGEABLE_STATES.includes(view.mergeStateStatus),
  };
}

// Why this PR is not the part's own (its branch, the project's base, from this repository), or
// null. `hub pr` may record any number, so the merge checks it; board/model.js has the same words.
export function notThePartsPr(view, part, project) {
  const f = factsOf(view);
  const n = printable(String(view.number ?? part.pr ?? "?"));
  if (f.headRefName !== part.branch) return `PR #${n} is from branch ${f.headRefName || "(none)"}, not ${part.branch}`;
  if (f.baseRefName !== project.base_branch) return `PR #${n} targets ${f.baseRefName || "(none)"}, not ${project.base_branch}`;
  if (f.isCrossRepository) return `PR #${n} comes from another repository`;
  return null;
}

// gh reports the app's login without "[bot]" (GraphQL); the REST form is kept too. The org that owns
// the app holds the bare login, so no person can sign up with it.
const CODERABBIT = ["coderabbitai", "coderabbitai[bot]"];
const isCodeRabbit = (item) => CODERABBIT.includes(item.author?.login);
const TRUSTED_ASSOCIATIONS = ["OWNER", "MEMBER", "COLLABORATOR"];
// Text from anyone else may be an injection attempt: the agent must not act on it unprompted.
const trusted = (item) => TRUSTED_ASSOCIATIONS.includes(item.authorAssociation);

// Text from someone not trusted is left out of the event: the agent must not read it unprompted.
function event(key, type, item, detail, isTrusted = trusted(item)) {
  const login = printable(item.author?.login ?? "someone");
  return isTrusted ? { key, type, trusted: true, login, detail } : { key, type, trusted: false, login };
}

// Merged and closed are keyed by PR, so a later part's merge is not taken for an earlier one's.
const prKey = (word, view) => (Number.isInteger(view.number) ? `${word}:${view.number}` : word);

export function eventsOf(view, facts) {
  if (facts.state === "MERGED") return [{ key: prKey("merged", view), type: "merged", trusted: true, detail: "PR was merged" }];
  if (facts.state === "CLOSED") return [{ key: prKey("closed", view), type: "closed", trusted: true, detail: "PR was closed without merging" }];
  const events = [];
  if (facts.checks === "failing") events.push({ key: `ci:${facts.headRefOid}`, type: "ci-failed", trusted: true, detail: `checks failed on ${String(facts.headRefOid).slice(0, 7)}` });
  for (const r of view.reviews ?? []) {
    // CodeRabbit is trusted for its reviews of the current head only. A review of an older commit
    // is skipped, not held: CodeRabbit reviews each new head, and that review is the one that counts.
    let ok = trusted(r);
    if (isCodeRabbit(r)) {
      if (!r.commit?.oid || r.commit.oid !== facts.headRefOid) continue;
      ok = true;
    }
    const who = printable(r.author?.login ?? "reviewer");
    if (r.state === "CHANGES_REQUESTED") events.push(event(`review:${r.id}`, "changes-requested", r, snippet(r.body) || `${who} requested changes`, ok));
    // A review that only comments counts when someone trusted wrote something in it (a CodeRabbit summary).
    else if (r.state === "COMMENTED" && ok && snippet(r.body)) events.push(event(`review:${r.id}`, "review-comment", r, `${who}: ${snippet(r.body)}`, ok));
  }
  const prAuthor = view.author?.login;
  for (const c of view.comments ?? []) {
    const login = c.author?.login ?? "";
    // CodeRabbit's issue comments make no event: a reply can quote anyone, and its walkthrough would
    // hold every new PR. Its actionable feedback comes as reviews (above).
    if (isCodeRabbit(c)) continue;
    // The agent marker counts only on a trusted comment: anyone else could paste it to hide a comment.
    const agent = trusted(c) && (c.body ?? "").includes(AGENT_MARKER);
    if (!agent && login !== prAuthor) {
      events.push(event(`comment:${c.id}`, "comment", c, `${printable(login)}: ${snippet(c.body)}`));
    }
  }
  return events;
}

class NothingToClaim extends Error {}

// Who wrote an event: "login: text" or "login requested changes".
const loginOf = (e) => {
  if (e.login) return e.login;
  const d = String(e.detail ?? "");
  return /^([^\s:]+): /.exec(d)?.[1] ?? /^(\S+) requested changes$/.exec(d)?.[1] ?? "someone";
};

// Record events as dispatched and apply merged/closed, all under the flow lock.
// Returns the events that this call won. While the flow is not active, or when an event from someone
// not trusted is among them, only those and merged/closed are taken: the trusted ones stay unclaimed,
// so they come back once the user resumes the flow.
function claim(project, flowId, n, number, events) {
  try {
    let won = [];
    updateFlow(project, flowId, (cur) => {
      const p = cur.parts.find((x) => x.n === n);
      if (!p || p.state !== "pr" || p.pr !== number) throw new NothingToClaim();
      const done = cur.dispatched ?? {};
      won = events.filter((e) => !(e.key in done));
      const held = (e) => e.trusted === false || e.type === "merged" || e.type === "closed";
      if (cur.status !== "active" || won.some((e) => e.trusted === false)) won = won.filter(held);
      if (won.length === 0) throw new NothingToClaim();
      const at = new Date().toISOString();
      let flow = { ...structuredClone(cur), dispatched: { ...done, ...Object.fromEntries(won.map((e) => [e.key, at])) } };
      const logs = [`claimed ${won.map((e) => e.key).join(", ")} for part ${n}`];
      for (const e of won) {
        if (e.type === "merged" || e.type === "closed") {
          const r = (e.type === "merged" ? F.partMerged : F.partClosed)(flow, n);
          flow = r.flow;
          logs.push(r.log);
        }
      }
      // An event from someone not trusted is claimed once, so it would not come back: the flow
      // waits for the user instead, which also keeps the board from launching agents for it. A hold
      // already there stays (holdFor adds to it). `held <key>` keeps it out of `hub show`'s unhandled.
      const untrusted = won.filter((e) => e.trusted === false);
      if (untrusted.length) logs.push(`held ${untrusted.map((e) => e.key).join(", ")} (not trusted)`);
      if (untrusted.length && flow.status !== "done") {
        const r = F.holdFor(flow, `Comment from ${loginOf(untrusted[0])} needs you`);
        flow = r.flow;
        logs.push(r.log);
      }
      return { flow, log: logs.join("; ") };
    });
    return won;
  } catch (e) {
    if (e instanceof NothingToClaim) return [];
    throw e;
  }
}

export function prCheck({ claim: doClaim = false } = {}) {
  const out = [];
  for (const proj of listProjects()) {
    if (proj.error || !proj.github) continue;
    for (const entry of listFlows(proj.name)) {
      if (entry.error) continue;
      for (const p of entry.flow.parts) {
        if (p.state !== "pr" || !Number.isInteger(p.pr)) continue;
        const item = { project: proj.name, flow: entry.flow.id, part: p.n, pr: p.pr };
        try {
          const view = fetchPr(proj.github, p.pr);
          const facts = factsOf(view);
          let events = eventsOf(view, facts);
          if (doClaim) events = claim(proj.name, entry.flow.id, p.n, p.pr, events);
          out.push({ ...item, facts, events });
        } catch (e) {
          out.push({ ...item, facts: null, events: [], error: printable(e.message) });
        }
      }
    }
  }
  return { flows: out };
}

const refuse = (why) => { throw new F.HubRuleError(`not merged: ${why}`); };

// Check everything that can be checked before the user confirms. Returns the PR number and its facts.
export function prepareMerge(project, flow, n, head) {
  if (!project.github) refuse("this project has no GitHub repository");
  if (project.auto_merge !== true) refuse("auto-merge is off for this project");
  const p = flow.parts.find((x) => x.n === n);
  if (!p) refuse(`no part ${n}`);
  if (p.state !== "pr" || !Number.isInteger(p.pr)) refuse(`part ${n} has no open PR (it is ${p.state})`);
  let view;
  try {
    view = fetchPr(project.github, p.pr);
  } catch (e) {
    refuse(`could not read PR #${p.pr}: ${printable(e.message)}`);
  }
  const wrong = notThePartsPr({ number: p.pr, ...view }, p, project);
  if (wrong) refuse(wrong);
  const facts = factsOf(view);
  if (facts.state !== "OPEN") refuse(`PR is ${facts.state}`);
  if (facts.headRefOid !== head) refuse(`head moved (the board showed ${head}, the PR is at ${facts.headRefOid})`);
  if (facts.checks === "failing" || facts.checks === "pending") refuse(`checks are ${facts.checks}`);
  if (facts.checks === "none" && project.require_checks !== false) refuse("no checks reported yet");
  if (!facts.mergeable) refuse(`not mergeable (mergeable ${view.mergeable}, status ${view.mergeStateStatus})`);
  return { number: p.pr, facts };
}

// The terminal's merge question: the PR, its title, head and base branches and the commit.
export function mergeQuestion(flowId, number, facts, head) {
  const title = facts.title ? ` “${facts.title}”` : "";
  return `Merge PR #${number}${title} of ${flowId}, from ${facts.headRefName || "(unknown branch)"} into ${facts.baseRefName || "(unknown base)"} at ${head}?`;
}

export function executeMerge(project, flowId, n, number, head) {
  try {
    runGh(["pr", "merge", String(number), "--repo", project.github, `--${project.merge_method}`, "--match-head-commit", head]);
  } catch (e) {
    if (/timed out/.test(e.message)) {
      throw new F.HubRuleError("gh timed out; the merge may have gone through — the next pr-check will tell");
    }
    refuse(`gh refused: ${printable(e.message)}`);
  }
  try {
    return updateFlow(project.name, flowId, (cur) => {
      const r = F.partMerged(cur, n);
      return { flow: r.flow, log: `${r.log} (PR #${number} merged at ${head})` };
    });
  } catch (e) {
    // Someone (pr-check, `hub merged`) recorded the merge meanwhile: that is the outcome wanted.
    if (/already merged/.test(e.message)) return { flow: loadFlow(project.name, flowId), log: "" };
    throw new F.HubRuleError(`merged on GitHub; local record failed: ${printable(e.message)}`);
  }
}
