import os from "node:os";
import path from "node:path";
import { HubRuleError } from "./flow.mjs";

export function hubHome() {
  return process.env.HUB_HOME || path.join(os.homedir(), "hub");
}

export function safeId(kind, id) {
  if (typeof id !== "string" || id === "" || id === "." || id === ".." || /[/\\]/.test(id)) {
    throw new HubRuleError(`bad ${kind} id ${JSON.stringify(id)}`);
  }
  return id;
}

export function projectDir(project) {
  return path.join(hubHome(), "projects", safeId("project", project));
}

export function flowDir(project, flowId) {
  return path.join(projectDir(project), "flows", safeId("flow", flowId));
}
