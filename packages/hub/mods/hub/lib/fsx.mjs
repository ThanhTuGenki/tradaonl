import fs from "node:fs";
import path from "node:path";

export class HubFileError extends Error {
  constructor(filePath, reason) {
    super(`${filePath}: ${reason}`);
    this.name = "HubFileError";
    this.path = filePath;
    this.reason = reason;
  }
}

export function writeTextAtomic(file, text, mode) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, text, mode === undefined ? undefined : { mode });
  if (mode !== undefined) fs.chmodSync(tmp, mode);
  fs.renameSync(tmp, file);
}

export function writeJsonAtomic(file, value) {
  writeTextAtomic(file, JSON.stringify(value, null, 2) + "\n");
}

export function readJson(file) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (e) {
    throw new HubFileError(file, e.code === "ENOENT" ? "file not found" : e.message);
  }
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new HubFileError(file, `invalid JSON (${e.message})`);
  }
}

export function appendLine(file, line) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, line.endsWith("\n") ? line : line + "\n");
}

const sleepBuf = new Int32Array(new SharedArrayBuffer(4));
const sleep = (ms) => Atomics.wait(sleepBuf, 0, 0, ms);

// Lock = a directory `<path>.lock`; retry 50 x 20 ms; a lock older than 30 s is stale.
export function withLock(file, fn) {
  const lock = `${file}.lock`;
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  let held = false;
  for (let i = 0; i < 50 && !held; i++) {
    try {
      fs.mkdirSync(lock);
      held = true;
    } catch (e) {
      if (e.code !== "EEXIST") throw new HubFileError(lock, e.message);
      try {
        if (Date.now() - fs.statSync(lock).mtimeMs > 30_000) fs.rmdirSync(lock);
        else sleep(20);
      } catch {
        // released or removed by someone else meanwhile: retry at once
      }
    }
  }
  if (!held) throw new HubFileError(lock, "could not get the lock (another hub command is running)");
  try {
    return fn();
  } finally {
    try { fs.rmdirSync(lock); } catch { /* already gone */ }
  }
}
