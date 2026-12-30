import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { hubHome, projectDir, flowDir } from "./paths.mjs";
import { HubFileError, readJson, writeJsonAtomic, writeTextAtomic, appendLine, withLock } from "./fsx.mjs";
import { HubRuleError } from "./flow.mjs";

const dirs = (p) => {
  try {
    return fs.readdirSync(p, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  } catch {
    return [];
  }
};

export function loadFlow(project, id) {
  return readJson(path.join(flowDir(project, id), "flow.json"));
}

export function saveFlow(project, flow, logLine) {
  const dir = flowDir(project, flow.id);
  const file = path.join(dir, "flow.json");
  withLock(file, () => {
    writeJsonAtomic(file, flow);
    appendLine(path.join(dir, "log.md"), `- ${new Date().toISOString()} ${logLine}`);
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
