import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { hubHome, projectDir, flowDir } from "./paths.mjs";
import { HubFileError, readJson, writeJsonAtomic, writeTextAtomic, appendLine, withLock } from "./fsx.mjs";
import { HubRuleError } from "./flow.mjs";
import { printable } from "./text.mjs";

const dirs = (p) => {
  try {
    return fs.readdirSync(p, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  } catch {
    return [];
  }
};

const LEVELS = ["small", "medium", "large"];
const PHASES = ["spec", "plan", "build", "review", "pr", "clean", "finish", "done"];
// "paused" stays readable: a flow paused before `hub pause` was removed. `hub resume` takes it on.
const STATUSES = ["active", "needs-you", "blocked", "paused", "done"];
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

function checkShape(file, id, f) {
  const bad = (why) => { throw new HubFileError(file, `not a valid flow (${why})`); };
  if (!isObj(f)) bad("expected an object");
  if (f.id !== id) bad(`id is ${JSON.stringify(f.id)}, folder is ${JSON.stringify(id)}`);
  if (!LEVELS.includes(f.level)) bad(`level ${JSON.stringify(f.level)}`);
  if (!PHASES.includes(f.phase)) bad(`phase ${JSON.stringify(f.phase)}`);
  if (!STATUSES.includes(f.status)) bad(`status ${JSON.stringify(f.status)}`);
  if (!isObj(f.approvals)) bad("approvals must be an object");
  if (!Array.isArray(f.parts) || !f.parts.every(isObj)) bad("parts must be an array of objects");
  return f;
}

export function loadFlow(project, id) {
  const file = path.join(flowDir(project, id), "flow.json");
  return checkShape(file, id, readJson(file));
}

function writeFlow(project, flow, logLine) {
  const dir = flowDir(project, flow.id);
  writeJsonAtomic(path.join(dir, "flow.json"), flow);
  appendLine(path.join(dir, "log.md"), `- ${new Date().toISOString()} ${printable(logLine)}`);
}

const lockFile = (project, id) => path.join(flowDir(project, id), "flow.json");

export function saveFlow(project, flow, logLine) {
  withLock(lockFile(project, flow.id), () => writeFlow(project, flow, logLine));
}

// Load, apply a pure flow.mjs function and save, all under one lock.
// If fn throws, nothing is written.
export function updateFlow(project, id, fn) {
  if (!fs.existsSync(lockFile(project, id))) loadFlow(project, id); // throws; creates no folder
  return withLock(lockFile(project, id), () => {
    const result = fn(loadFlow(project, id));
    writeFlow(project, result.flow, result.log);
    return result;
  });
}

export function listFlows(project) {
  const projects = project ? [project] : dirs(path.join(hubHome(), "projects"));
  const out = [];
  for (const p of projects) {
    for (const id of dirs(path.join(projectDir(p), "flows"))) {
      try {
        out.push({ project: p, flow: loadFlow(p, id) });
      } catch (e) {
        if (!(e instanceof HubFileError)) throw e;
        out.push({ project: p, id, error: e.message });
      }
    }
  }
  return out;
}

export function slugify(title) {
  const slug = title
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, 40)
    .replace(/-+$/, "");
  return slug || "flow";
}

export function nextFlowId(project, title) {
  const used = dirs(path.join(projectDir(project), "flows"))
    .map((d) => /^(\d+)-/.exec(d))
    .filter(Boolean)
    .map((m) => Number(m[1]));
  const n = (used.length ? Math.max(...used) : 0) + 1;
  return `${String(n).padStart(2, "0")}-${slugify(title)}`;
}

// Items: `- [ ] text <!-- id:abc123 created:<iso> from:<who> -->` in projects/<p>/items.md
const itemsFile = (project) => path.join(projectDir(project), "items.md");
const ITEM = /^- \[( |x)\] (.*) <!-- id:(\w+) created:(\S+) from:(.*?) -->$/;

function readLines(project) {
  try {
    return fs.readFileSync(itemsFile(project), "utf8").split("\n").filter((l) => l.trim() !== "");
  } catch (e) {
    if (e.code === "ENOENT") return [];
    throw new HubFileError(itemsFile(project), e.message);
  }
}

const clean = (s) => String(s).replace(/\s+/g, " ").replace(/-->/g, "->").trim();

export function listItems(project) {
  return readLines(project).flatMap((line) => {
    const m = ITEM.exec(line);
    return m ? [{ id: m[3], text: m[2], done: m[1] === "x", created: m[4], from: m[5] }] : [];
  });
}

function mutate(project, fn) {
  const file = itemsFile(project);
  return withLock(file, () => {
    const lines = readLines(project);
    const result = fn(lines);
    writeTextAtomic(file, lines.length ? lines.join("\n") + "\n" : "");
    return result;
  });
}

export function addItem(project, text, from = "user") {
  const id = randomBytes(3).toString("hex");
  const body = clean(text);
  if (!body) throw new HubRuleError("an item needs text");
  mutate(project, (lines) => {
    lines.push(`- [ ] ${body} <!-- id:${id} created:${new Date().toISOString()} from:${clean(from)} -->`);
  });
  return id;
}

function findIndex(lines, id) {
  const i = lines.findIndex((l) => ITEM.exec(l)?.[3] === id);
  if (i === -1) throw new HubRuleError(`no item ${id}`);
  return i;
}

export function doneItem(project, id) {
  mutate(project, (lines) => {
    const i = findIndex(lines, id);
    lines[i] = lines[i].replace("- [ ] ", "- [x] ");
  });
}

export function rmItem(project, id) {
  mutate(project, (lines) => {
    lines.splice(findIndex(lines, id), 1);
  });
}
