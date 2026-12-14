"use strict";
const { project, tmp } = require("./tests/test-env.js");
const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const { ScopeQueue, normalizeScopePath, checkScope } = require("./task-manager.js");
const task = (id, ...scope) => ({ id, scope });

test("scope paths are relative, normalized and matched by whole components", () => {
  assert.equal(normalizeScopePath("./src//lib\\file.js"), "src/lib/file.js");
  for (const value of ["", ".", "..", "../a", "src/../a", "/abs", "\\\\host\\folder", "D:\\abs", "x:", "a?", "file.", " file", 1]) {
    assert.throws(() => normalizeScopePath(value), /invalid scope/);
  }
  assert.ok(checkScope("src/child/new.txt", ["./src/"]));
  assert.ok(!checkScope("src2/a", ["src"]));
  assert.ok(!checkScope("src/a", []));
  assert.equal(checkScope("SRC/a", ["src"]), process.platform === "win32");
});

test("a multi-path request waits as a unit, preserving FIFO only among competitors", async () => {
  const q = new ScopeQueue(2000);
  const first = await q.acquire(project, task("a", "src/a"), "chat1");
  const order = [];
  const claim = async (id, ...scope) => {
    const lease = await q.acquire(project, task(id, ...scope), "chat2");
    order.push(id);
    return lease;
  };
  const b = claim("b", "assets", "src");
  const c = claim("c", "assets/new.txt");
  const other = await claim("d", "src2");
  assert.deepEqual(order, ["d"]);
  assert.throws(() => q.assertWrite(project, "assets/new.txt"), /scope busy/);
  q.release(first);
  const second = await b;
  assert.deepEqual(order, ["d", "b"]);
  q.assertWrite(project, "assets/new.txt", second);
  assert.throws(() => q.assertWrite(project, "src2", second), /scope violation/);
  q.release(second);
  const third = await c;
  assert.deepEqual(order, ["d", "b", "c"]);
  q.release(other);
  q.release(third);
  assert.throws(() => q.assertWrite(project, "assets/new.txt", third), /scope violation/);
});

test("cross-chat locks follow a nested workspace, not just relative file names", async () => {
  const q = new ScopeQueue(2000);
  const nested = path.join(project, "nested");
  const separate = path.join(tmp, "another");
  fs.mkdirSync(nested);
  fs.mkdirSync(separate);
  const a = await q.acquire(project, task("one", "./nested/"), "chat1");
  q.verifying(a);
  const second = q.acquire(nested, task("one", "new.txt"), "chat2");
  const independent = await q.acquire(separate, task("one", "new.txt"), "chat3");
  assert.throws(() => q.assertWrite(nested, "new.txt"), /scope busy/);
  if (process.platform === "win32") assert.throws(() => q.assertWrite(project, "NESTED\\NEW.TXT"), /scope busy/);
  q.release(a);
  const b = await second;
  q.assertWrite(nested, "new.txt", b);
  q.release(b);
  q.release(independent);
});

test("aborting a waiter unblocks its followers without releasing the active writer", async () => {
  const q = new ScopeQueue(2000);
  const a = await q.acquire(project, task("a", "src"), "first");
  const abort = new AbortController();
  const waiting = q.acquire(project, task("b", "src/a", "other"), "second", abort.signal);
  const independent = q.acquire(project, task("c", "other"), "third");
  abort.abort();
  await assert.rejects(waiting, /cancelled/);
  const c = await independent;
  await assert.rejects(q.acquire(project, task("d", "other"), "fourth", abort.signal), /cancelled/);
  assert.throws(() => q.assertWrite(project, "src/current"), /scope busy/);
  q.release(a);
  q.release(c);
  q.assertWrite(project, "src/current");
});

test("a timed out waiter releases its place in the queue", async () => {
  const q = new ScopeQueue(20);
  const a = await q.acquire(project, task("a", "file.txt"), "one");
  await assert.rejects(q.acquire(project, task("b", "file.txt"), "two"), /timed out/);
  q.release(a);
  const c = await q.acquire(project, task("c", "file.txt"), "three");
  q.release(c);
});
