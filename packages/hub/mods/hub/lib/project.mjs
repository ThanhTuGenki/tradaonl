import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { hubHome, projectDir, safeId } from "./paths.mjs";
import { HubFileError, writeTextAtomic, withLock } from "./fsx.mjs";
import { HubRuleError } from "./flow.mjs";
import { parseFrontmatter, serializeFrontmatter } from "./frontmatter.mjs";
import { runGh } from "./gh.mjs";

const MERGE_METHODS = ["squash", "merge", "rebase"];
const projectFile = (name) => path.join(projectDir(name), "project.md");

function git(cwd, args) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : null;
}

// The main checkout of the repo that contains cwd (a linked worktree maps to its main checkout), or null.
export function gitRoot(cwd) {
  const top = git(cwd, ["rev-parse", "--show-toplevel"]);
  if (!top) return null;
  const common = git(cwd, ["rev-parse", "--git-common-dir"]);
  if (!common) return fs.realpathSync(top);
  const abs = fs.realpathSync(path.resolve(cwd, common));
  return path.basename(abs) === ".git" ? path.dirname(abs) : fs.realpathSync(top);
}

// owner/repo from a github.com remote URL, or null.
export function parseGithubRemote(url) {
  const m = /^(?:https?:\/\/(?:[^@/]+@)?|ssh:\/\/git@|git@)github\.com[/:]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec((url || "").trim());
  return m ? `${m[1]}/${m[2]}` : null;
}

export function loadProject(name) {
  const file = projectFile(name);
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (e) {
    throw new HubFileError(file, e.code === "ENOENT" ? "file not found" : e.message);
  }
  let data;
  try {
    data = parseFrontmatter(text).data;
  } catch (e) {
    throw new HubFileError(file, e.message);
  }
  if (!Array.isArray(data.repos)) throw new HubFileError(file, "repos must be a list");
  return {
    name,
    ...(data.github ? { github: String(data.github) } : {}),
    auto_merge: data.auto_merge === true,
    require_checks: data.require_checks !== false,
    merge_method: MERGE_METHODS.includes(data.merge_method) ? data.merge_method : "squash",
    base_branch: data.base_branch ? String(data.base_branch) : "main",
    repos: data.repos.map(String),
  };
}

function saveProject(p) {
  const { name, ...data } = p;
  const file = projectFile(name);
  let body = `# ${name}\n`;
  try { body = parseFrontmatter(fs.readFileSync(file, "utf8")).body; } catch { /* new file */ }
  writeTextAtomic(file, serializeFrontmatter(data, body));
}

export function listProjects() {
  let names = [];
  try {
    names = fs.readdirSync(path.join(hubHome(), "projects"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  } catch { /* no projects yet */ }
  return names.flatMap((name) => {
    if (!fs.existsSync(projectFile(name))) return [];
    try {
      return [loadProject(name)];
    } catch (e) {
      if (!(e instanceof HubFileError)) throw e;
      return [{ name, error: e.message }];
    }
  });
}

// The project that lists this cwd's repo, or null. Skips projects with a broken project.md.
export function detectProject(cwd) {
  const root = gitRoot(cwd);
  if (!root) return { root: null, project: null };
  const all = listProjects();
  const project = all.find((p) => !p.error && p.repos.includes(root));
  return { root, project: project ?? null, broken: all.filter((p) => p.error).map((p) => p.error) };
}

export function initProject(cwd, name) {
  const root = gitRoot(cwd);
  if (!root) throw new HubRuleError("not inside a git repository; cd into the project checkout first");
  const pname = safeId("project", name || path.basename(root));
  const file = projectFile(pname);
  const github = parseGithubRemote(git(root, ["remote", "get-url", "origin"]));
  return withLock(file, () => {
    if (fs.existsSync(file)) {
      const p = loadProject(pname);
      if (!p.repos.includes(root)) {
        // Two clones that share a folder name are one project only when they share the GitHub
        // repository: else pr-check and Approve & merge would act on the wrong one.
        if ((p.github ?? null) !== github) {
          throw new HubRuleError(`project ${pname} already tracks ${p.github ?? "a repository without GitHub"}; pass --name <other>`);
        }
        p.repos.push(root);
        saveProject(p);
      }
      return p;
    }
    const head = git(root, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]);
    const base_branch = head ? head.replace(/^origin\//, "") : "main";
    let auto_merge = false;
    if (github) {
      try {
        auto_merge = runGh(["api", "user", "--jq", ".login"]).stdout.trim() === github.split("/")[0];
      } catch { /* gh missing or logged out: keep the safe default */ }
    }
    const p = { name: pname, ...(github ? { github } : {}), auto_merge, require_checks: true, merge_method: "squash", base_branch, repos: [root] };
    saveProject(p);
    return p;
  });
}

const SETTABLE = ["github", "base_branch", "auto_merge", "require_checks", "merge_method", "repos"];

export function setProjectKey(name, key, value) {
  if (!SETTABLE.includes(key)) throw new HubRuleError(`cannot set "${key}" (use ${SETTABLE.join(", ")})`);
  return withLock(projectFile(name), () => {
    const p = loadProject(name);
    if (key === "auto_merge" || key === "require_checks") {
      if (value !== "true" && value !== "false") throw new HubRuleError(`${key} must be true or false`);
      p[key] = value === "true";
    } else if (key === "merge_method") {
      if (!MERGE_METHODS.includes(value)) throw new HubRuleError(`merge_method must be one of ${MERGE_METHODS.join(", ")}`);
      p.merge_method = value;
    } else if (key === "repos") {
      let dir;
      try { dir = fs.realpathSync(path.resolve(value)); } catch { throw new HubRuleError(`no such folder: ${value}`); }
      if (!p.repos.includes(dir)) p.repos.push(dir);
    } else if (key === "github") {
      if (!/^[^/\s]+\/[^/\s]+$/.test(value)) throw new HubRuleError("github must look like owner/repo");
      p.github = value;
    } else {
      if (!value) throw new HubRuleError("base_branch needs a value");
      p.base_branch = value;
    }
    saveProject(p);
    return p;
  });
}
