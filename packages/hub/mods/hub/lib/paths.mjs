import os from "node:os";
import path from "node:path";

export function hubHome() {
  return process.env.HUB_HOME || path.join(os.homedir(), "hub");
}

export function projectDir(project) {
  return path.join(hubHome(), "projects", project);
}

export function flowDir(project, flowId) {
  return path.join(projectDir(project), "flows", flowId);
}
