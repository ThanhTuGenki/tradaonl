#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { COMMANDS, SUBCOMMANDS } from "../lib/commands.mjs";
import { HubFileError } from "../lib/fsx.mjs";
import * as F from "../lib/flow.mjs";
import { projectDir, flowDir, hubHome } from "../lib/paths.mjs";
import {
  loadFlow, updateFlow, saveFlow, listFlows, nextFlowId,
  listItems, addItem, doneItem, rmItem,
} from "../lib/store.mjs";
import {
  detectProject, initProject, loadProject, setProjectKey, listProjects,
} from "../lib/project.mjs";
import { withLock } from "../lib/fsx.mjs";
import { prCheck, prepareMerge, executeMerge } from "../lib/github.mjs";
import { printable } from "../lib/text.mjs";
import { setup } from "../lib/setup.mjs";


const { HubRuleError } = F;
const BOOLEAN_FLAGS = new Set(["json", "all", "from-board", "claim", "dry-run"]);

function parseArgs(argv) {
  const pos = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--") && a.length > 2) {
      const name = a.slice(2);
      if (BOOLEAN_FLAGS.has(name)) flags[name] = true;
      else {
        if (i + 1 >= argv.length) throw new HubRuleError(`--${name} needs a value`);
        flags[name] = argv[++i];
      }
    } else pos.push(a);
  }
  return { pos, flags };
}

const fail = (msg) => { throw new HubRuleError(msg); };
const need = (pos, n, usage) => { if (pos.length < n) fail(`usage: hub ${usage}`); };

// ---- project and flow resolution
function currentProject(flags) {
  if (flags.project) return loadProject(flags.project);
  const { root, project, broken } = detectProject(process.cwd());
  if (!root) fail("not inside a git repository; cd into a project checkout (or pass --project NAME), then run `hub project init` if it is new");
  if (!project) fail(`no hub project for ${root}; run \`hub project init\` first${broken.length ? ` (unreadable project files: ${broken.join("; ")})` : ""}`);
  return project;
}

function resolveFlow(project, ref) {
  const ids = listFlows(project).map((e) => e.flow?.id ?? e.id);
  if (ids.includes(ref)) return ref;
  if (/^\d+$/.test(ref)) {
    const hit = ids.find((id) => Number(/^(\d+)-/.exec(id)?.[1]) === Number(ref));
    if (hit) return hit;
  }
  return fail(`no flow "${ref}" in project ${project}`);
}

// ---- output
let json = false;
const safeText = (t) => t.split("\n").map(printable).join("\n");
const emit = (obj, text) => {
  if (json) process.stdout.write(JSON.stringify(obj) + "\n");
  else if (text !== undefined) process.stdout.write(safeText(text.endsWith("\n") ? text : text + "\n"));
};

function flowText(flow, dir) {
  const lines = [
    `${flow.id}  ${flow.title}`,
    `level ${flow.level}, phase ${flow.phase}, status ${flow.status}`,
    `next: ${flow.next_action || "-"}`,
  ];
  if (flow.waiting_for) lines.push(`waiting for: ${flow.waiting_for}`);
  if (flow.notion) lines.push(`notion: ${flow.notion}`);
  lines.push(`approvals: spec ${flow.approvals.spec ?? "-"}, plan ${flow.approvals.plan ?? "-"}`);
  for (const p of flow.parts) lines.push(`  part ${p.n} [${p.state}] ${p.title}${p.pr ? ` (PR #${p.pr})` : ""}`);
  lines.push(`dir: ${dir}`);
  return lines.join("\n");
}

// ---- commands
async function confirmTty(summary) {
  process.stdout.write(`${safeText(summary)}\nType yes to confirm: `);
  const rl = readline.createInterface({ input: process.stdin });
  const answer = await new Promise((res) => rl.once("line", res).once("close", () => res("")));
  rl.close();
  return String(answer).trim() === "yes";
}

// Only the user acts: the board passes --from-board, a terminal asks for "yes".
const needUser = (flags) => {
  if (!flags["from-board"] && !process.stdin.isTTY) {
    fail("only the user can do this: run it in a terminal and type yes, or press the button on the board");
  }
};
async function userGate(flags, question, refusal, verb = "do this") {
  if (flags["from-board"]) return;
  if (!process.stdin.isTTY) fail(`only the user can ${verb}: run this in a terminal and type yes, or press the button on the board`);
  if (!(await confirmTty(question))) fail(refusal);
}

async function approveCmd(pos, flags) {
  need(pos, 1, "approve <flow> [--from-board]");
  const project = currentProject(flags);
  const id = resolveFlow(project.name, pos[0]);
  const f = loadFlow(project.name, id);
  const gate = flags.gate ?? (f.level === "large" && !f.approvals.spec ? "spec" : "plan");
  await userGate(flags, `Approve the ${gate} of ${f.id} (${f.title})?`, "not approved", "approve");
  const via = flags["from-board"] ? "board" : "terminal";
  const r = updateFlow(project.name, id, (cur) => {
    const res = F.approve(cur, gate);
    return { flow: res.flow, log: `approve ${gate} (${via})` };
  });
  emit({ flow: r.flow, gate }, `approved ${gate} of ${id}`);
}

function itemCmd(sub, pos, flags) {
  const project = currentProject(flags).name;
  if (sub === "add") {
    need(pos, 1, 'item add "<text>" [--from user|agent|triage]');
    const id = addItem(project, pos[0], flags.from ?? "user");
    emit({ id }, `added item ${id}`);
  } else if (sub === "done" || sub === "rm") {
    need(pos, 1, `item ${sub} <id>`);
    (sub === "done" ? doneItem : rmItem)(project, pos[0]);
    emit({ id: pos[0] }, `${sub} ${pos[0]}`);
  } else {
    const items = listItems(project);
    emit({ items }, items.map((i) => `${i.done ? "[x]" : "[ ]"} ${i.id}  ${i.text}`).join("\n") || "no items");
  }
}

async function projectCmd(sub, pos, flags) {
  if (sub === "init") {
    const p = initProject(process.cwd(), flags.name);
    emit({ project: p }, `project ${p.name}: ${p.repos.join(", ")}${p.github ? ` (${p.github})` : ""}`);
  } else if (sub === "show") {
    const p = currentProject(flags);
    emit({ project: p }, Object.entries(p).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : v}`).join("\n"));
  } else {
    need(pos, 2, "project set <key> <value>");
    if (pos[0] === "auto_merge" || pos[0] === "require_checks") {
      await userGate(flags, `Set ${pos[0]} to ${pos[1]}?`, "not changed");
    }
    const p = setProjectKey(currentProject(flags).name, pos[0], pos[1]);
    emit({ project: p }, `set ${pos[0]}`);
  }
}

function statusCmd(flags) {
  let projects;
  if (flags.all) projects = listProjects();
  else projects = [currentProject(flags)];
  const out = projects.map((p) => {
    if (p.error) return p;
    const flows = listFlows(p.name).map((e) =>
      e.error ? { id: e.id, error: e.error } : { ...e.flow, dir: flowDir(p.name, e.flow.id) });
    return { ...p, items: listItems(p.name), flows };
  });
  const text = out.map((p) => {
    if (p.error) return `${p.name}: ERROR ${p.error}`;
    const rows = p.flows.map((f) => (f.error ? `  ${f.id}  ERROR ${f.error}` : `  ${f.id}  ${f.phase}/${f.status}  ${f.next_action || ""}`));
    return [`${p.name}${p.github ? ` (${p.github})` : ""}, ${p.items.filter((i) => !i.done).length} open items`, ...(rows.length ? rows : ["  no flows"])].join("\n");
  }).join("\n");
  emit({ projects: out }, text || "no projects");
}

// A flow-changing command: resolve project and flow, apply fn under the lock.
function change(pos, flags, usage, fn) {
  need(pos, 1, usage);
  const project = currentProject(flags);
  const id = resolveFlow(project.name, pos[0]);
  const r = updateFlow(project.name, id, (cur) => fn(cur, project, flowDir(project.name, id)));
  emit({ flow: r.flow }, `${id}: ${r.log}`);
}

const num = (s, what) => {
  if (!/^\d+$/.test(String(s))) fail(`${what} must be a number`);
  return Number(s);
};

const HANDLERS = {
  async project(pos, flags) {
    const sub = pos[0];
    if (!SUBCOMMANDS.project.includes(sub)) fail(`usage: hub project ${SUBCOMMANDS.project.join("|")}`);
    await projectCmd(sub, pos.slice(1), flags);
  },
  async new(pos, flags) {
    need(pos, 1, 'new "<title>" --level medium|large [--notion URL]');
    if (!flags.level) fail("--level medium|large is required");
    const project = currentProject(flags).name;
    const dir = path.join(projectDir(project), "flows");
    const flow = withLock(path.join(dir, ".new"), () => {
      const id = nextFlowId(project, printable(pos[0]));
      const f = F.newFlow({ id, title: printable(pos[0]).trim(), level: flags.level, notion: flags.notion ?? null });
      saveFlow(project, f, `created ${f.level} flow`);
      return f;
    });
    emit({ flow }, `created ${flow.id}`);
  },
  async status(_pos, flags) { statusCmd(flags); },
  async show(pos, flags) {
    need(pos, 1, "show <flow>");
    const project = currentProject(flags).name;
    const id = resolveFlow(project, pos[0]);
    const flow = loadFlow(project, id);
    const dir = flowDir(project, id);
    emit({ flow, dir }, flowText(flow, dir));
  },
  async advance(pos, flags) {
    need(pos, 2, "advance <flow> <phase>");
    change(pos, flags, "advance <flow> <phase>", (cur) => F.advance(cur, pos[1]));
  },
  approve: approveCmd,
  async part(pos, flags) {
    const sub = pos[0];
    if (!SUBCOMMANDS.part.includes(sub)) fail(`usage: hub part ${SUBCOMMANDS.part.join("|")} <flow> ...`);
    const rest = pos.slice(1);
    if (sub === "add") {
      need(rest, 2, 'part add <flow> "<title>"');
      change(rest, flags, 'part add <flow> "<title>"', (cur) => F.addPart(cur, rest[1]));
    } else {
      need(rest, 2, `part ${sub} <flow> <n>`);
      const n = num(rest[1], "part number");
      change(rest, flags, `part ${sub} <flow> <n>`, (cur) => (sub === "start" ? F.startPart(cur, n) : F.partToReview(cur, n)));
    }
  },
  async review(pos, flags) {
    need(pos, 2, "review <flow> <n> --status <result> --file <path>");
    if (!flags.status) fail("--status APPROVED|APPROVED_WITH_NOTES|REJECTED is required");
    if (!flags.file) fail("--file <path> is required");
    if (!fs.existsSync(flags.file)) fail(`report file not found: ${flags.file}`);
    const n = num(pos[1], "part number");
    change(pos, flags, "review <flow> <n>", (cur, project, dir) => {
      const res = F.recordReview(cur, n, flags.status, Boolean(project.github));
      const reviews = path.join(dir, "reviews");
      fs.mkdirSync(reviews, { recursive: true });
      const count = fs.readdirSync(reviews).filter((f) => /^review_\d+\.md$/.test(f)).length + 1;
      fs.copyFileSync(flags.file, path.join(reviews, `review_${String(count).padStart(2, "0")}.md`));
      return res;
    });
  },
  async pr(pos, flags) {
    need(pos, 3, "pr <flow> <n> <number>");
    const n = num(pos[1], "part number");
    const number = num(pos[2], "PR number");
    change(pos, flags, "pr <flow> <n> <number>", (cur) => F.recordPr(cur, n, number));
  },
  async merged(pos, flags) {
    need(pos, 2, "merged <flow> <n>");
    const n = num(pos[1], "part number");
    change(pos, flags, "merged <flow> <n>", (cur) => F.partMerged(cur, n));
  },
  async "pr-check"(_pos, flags) {
    const res = prCheck({ claim: Boolean(flags.claim) });
    const text = res.flows.map((f) => {
      const head = `${f.project}/${f.flow} part ${f.part} PR #${f.pr}`;
      if (f.error) return `${head}: ERROR ${f.error}`;
      return [`${head}: ${f.facts.state}, checks ${f.facts.checks}`, ...f.events.map((e) => `  ${e.type}: ${e.detail}`)].join("\n");
    }).join("\n");
    emit(res, text || "no open pull requests");
  },
  async merge(pos, flags) {
    need(pos, 2, "merge <flow> <n> --head <oid> [--from-board]");
    if (!flags.head) fail("--head <oid> is required");
    needUser(flags);
    const project = currentProject(flags);
    const id = resolveFlow(project.name, pos[0]);
    const n = num(pos[1], "part number");
    const number = prepareMerge(project, loadFlow(project.name, id), n, flags.head);
    if (!flags["from-board"]) {
      await userGate(flags, `Merge PR #${number} of ${id} at ${flags.head}?`, "not merged: not confirmed");
      // The prompt can wait a long time: check all four conditions again right before gh.
      prepareMerge(project, loadFlow(project.name, id), n, flags.head);
    }
    const r = executeMerge(project, id, n, number, flags.head);
    emit({ flow: r.flow, merged: { pr: number, head: flags.head } }, `${id}: merged PR #${number}`);
  },
  async setup(_pos, flags) {
    const home = os.homedir();
    const modDir = path.resolve(path.dirname(fs.realpathSync(fileURLToPath(import.meta.url))), "..");
    const lines = setup({ home, binDir: path.join(home, ".local", "bin"), hubHome: hubHome(), modDir, dryRun: Boolean(flags["dry-run"]) });
    emit({ changes: lines }, lines.join("\n") || "nothing to change");
    if (lines.some((l) => l.startsWith("error:"))) process.exitCode = 1;
  },
  async wait(pos, flags) { need(pos, 2, 'wait <flow> "<text>"'); change(pos, flags, "wait", (cur) => F.wait(cur, pos[1])); },
  async block(pos, flags) { need(pos, 2, 'block <flow> "<text>"'); change(pos, flags, "block", (cur) => F.block(cur, pos[1])); },
  async pause(pos, flags) { change(pos, flags, "pause <flow>", (cur) => F.pause(cur)); },
  async resume(pos, flags) { change(pos, flags, "resume <flow>", (cur) => F.resume(cur)); },
  async log(pos, flags) {
    need(pos, 2, 'log <flow> "<decision>" --undo "<how>"');
    if (!flags.undo) fail('--undo "<how to undo it>" is required');
    const clean = (s) => printable(s).replace(/\s+/g, " ").trim();
    change(pos, flags, "log", (cur) => ({ flow: cur, log: `decision: ${clean(pos[1])} (undo: ${clean(flags.undo)})` }));
  },
  async item(pos, flags) {
    const sub = pos[0];
    if (!SUBCOMMANDS.item.includes(sub)) fail(`usage: hub item ${SUBCOMMANDS.item.join("|")}`);
    itemCmd(sub, pos.slice(1), flags);
  },
};

async function main() {
  const argv = process.argv.slice(2);
  json = argv.includes("--json");
  try {
    const { pos, flags } = parseArgs(argv);
    // The first word must be the command, so prefix deny rules like `Bash(hub approve*)` always match.
    const cmd = argv[0];
    if (!cmd) fail(`usage: hub <${COMMANDS.join("|")}> ...`);
    if (!COMMANDS.includes(cmd)) fail(`unknown command "${cmd}"`);
    pos.shift();
    const rest = pos;
    const handler = HANDLERS[cmd];
    if (!handler) fail(`"${cmd}" is not available yet`);
    await handler(rest, flags);
  } catch (e) {
    if (!(e instanceof HubRuleError || e instanceof HubFileError)) throw e;
    if (json) process.stdout.write(JSON.stringify({ error: e.message }) + "\n");
    else process.stderr.write(`hub: ${printable(e.message)}\n`);
    process.exitCode = 1;
  }
}

main();
