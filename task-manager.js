"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { safePathInRoot } = require("./security-guards.js");

const WAIT_MS = 30_000;

function normalizeScopePath(value) {
  if (typeof value !== "string") throw new Error("invalid scope path");
  const rel = value.replace(/\\/g, "/");
  const parts = rel.split("/").filter(part => part && part !== ".");
  if (!parts.length || rel.startsWith("/") || value.trim() !== value ||
      parts.some(part => part === ".." || /[\x00-\x1f\x7f:*?"<>|]|[. ]$/.test(part))) {
    throw new Error("invalid scope path: " + value);
  }
  return parts.join("/");
}

const fold = text => process.platform === "win32" ? text.toLowerCase() : text;
const within = (file, dir) => file === dir || file.startsWith(dir + "/");

function checkScope(rel, scope) {
  try {
    const key = fold(normalizeScopePath(rel));
    return scope.some(dir => within(key, fold(normalizeScopePath(dir))));
  } catch { return false; }
}

// Resolve the existing project root, including aliases. Target files may not exist yet.
function keyFor(root, rel) {
  const abs = safePathInRoot(root, rel);
  const real = path.resolve(fs.realpathSync(root), path.relative(root, abs));
  return fold(real.split(path.sep).join("/"));
}

function overlaps(a, b) {
  return a.paths.some(x => b.paths.some(y => within(x, y) || within(y, x)));
}

// One queue per engine process, shared across chats. Only competing requests
// observe FIFO order. A waiter never holds a partial set of paths.
class ScopeQueue {
  constructor(waitMs = WAIT_MS) {
    this.waitMs = waitMs;
    this.active = new Set();
    this.waiting = [];
  }

  acquire(root, { id, scope }, owner, signal) {
    const paths = [...new Set(scope.map(rel => keyFor(root, normalizeScopePath(rel))))];
    return new Promise((resolve, reject) => {
      const job = { id, owner, paths, verifying: false };
      const cancel = () => {
        job.error = new Error("scope wait cancelled: " + id);
        this.drain();
      };
      const timeout = setTimeout(() => {
        job.error = new Error("scope busy: timed out waiting for " + id);
        this.drain();
      }, this.waitMs);
      job.finish = error => {
        clearTimeout(timeout);
        signal?.removeEventListener("abort", cancel);
        if (error) return reject(error);
        this.active.add(job);
        resolve(job);
      };
      this.waiting.push(job);
      signal?.addEventListener("abort", cancel, { once: true });
      if (signal?.aborted) cancel();
      else this.drain();
    });
  }

  drain() {
    const waiting = [];
    for (const job of this.waiting) {
      if (job.error) { job.finish(job.error); continue; }
      const blockers = [...this.active].filter(other => overlaps(job, other));
      // The main loop cannot issue task_verify until its entire tool batch returns.
      const manual = blockers.find(other => job.owner === other.owner && other.verifying);
      if (manual) {
        job.finish(new Error("scope busy: task_verify " + manual.id + " before retrying " + job.id));
      } else if (blockers.length || waiting.some(other => overlaps(job, other))) {
        waiting.push(job);
      } else {
        job.finish();
      }
    }
    this.waiting = waiting;
  }

  verifying(job) {
    job.verifying = true;
    this.drain();
  }

  release(job) {
    if (this.active.delete(job)) this.drain();
  }

  // File writes are synchronous from this check through writeFileSync.
  assertWrite(root, rel, lease) {
    if (!lease && !this.active.size && !this.waiting.length) return;
    const key = keyFor(root, rel);
    if (lease && (!this.active.has(lease) || !lease.paths.some(dir => within(key, dir)))) {
      throw new Error("scope violation: " + rel + " is outside the active reservation");
    }
    const competitors = lease ? this.active : [...this.active, ...this.waiting];
    for (const other of competitors) {
      if (other !== lease && overlaps({ paths: [key] }, other)) {
        throw new Error("scope busy: " + rel + " reserved by task " + other.id);
      }
    }
  }
}

module.exports = { ScopeQueue, checkScope, normalizeScopePath };
