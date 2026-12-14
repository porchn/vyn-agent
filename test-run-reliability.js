// Offline integration tests for the main → sub → verify path.
const { project } = require("./tests/test-env.js");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
process.env.AGENT_NO_EVALS = "1";
delete process.env.AGENT_NO_CHECKPOINTS;
const agent = require("./research-agent.js");
agent.CONFIG.apiKey = "mock";

const read = name => fs.readFileSync(path.join(project, name), "utf8");
const write = (name, value) => fs.writeFileSync(path.join(project, name), value);
const events = () => fs.readFileSync(process.env.AGENT_EVENTS_FILE, "utf8").trim().split("\n").map(JSON.parse);
const edit = (path, oldString, newString) => ["file_edit", { path, oldString, newString }];
const delegate = (name, id = "d1") => ["research_subagent", { id, scope: [name], brief: "edit " + name, accept: ["manual review"] }];
const verify = (result, id = "d1") => ["task_verify", { id, result, reason: "review" }];
const run = task => agent.agentLoop(task, { root: project, mode: "code", delegate: true, maxSteps: 12, noBanner: true });

// Keep all requests local. Individual steps can simulate another run modifying state.
function mockModel(t, next) {
  let index = 0;
  t.mock.method(global, "fetch", async (_, opts) => {
    const { messages } = JSON.parse(opts.body);
    const task = messages.find(m => m.role === "user").content;
    const answer = /affect reader/.test(messages[0].content)
      ? JSON.stringify({ tone: "neutral", hasRequest: true, task: task.split("NEW MESSAGE:\n").pop().trim() })
      : await next(messages);
    const message = { role: "assistant", content: null };
    if (Array.isArray(answer) || answer?.calls) {
      message.tool_calls = (answer.calls || [answer]).map(([name, args]) => ({
        id: "tc" + ++index, type: "function", function: { name, arguments: JSON.stringify(args) },
      }));
    } else message.content = answer || "re-planned";
    return { ok: true, json: async () => ({ choices: [{ message }] }) };
  });
}

function fillHistory() {
  write("filler.txt", "unchanged");
  for (let i = 0; i < 30; i++) {
    agent.checkpointBefore("file_edit", { path: "filler.txt" }, { root: project, runId: "other", log() {} });
  }
}

for (const full of [false, true]) {
  test("fail restores the original after two edits, full history = " + full, async t => {
    if (full) { fillHistory(); assert.equal(agent.loadCkpts().length, 30); }
    const name = "twice.txt";
    write(name, "v0");
    const script = [delegate(name), edit(name, "v0", "v1"), edit(name, "v1", "v2"), "edited",
      verify("fail"), verify("escalate"), "done"];
    let before;
    mockModel(t, () => {
      if (script.length === 3) before = read(name);
      return script.shift();
    });
    await run("review two edits");
    assert.equal(before, "v2");
    assert.equal(read(name), "v0");
    assert.ok(agent.loadCkpts().length <= 30);
  });
}

test("create then edit, including other runs filling history before verification", async t => {
  const name = "new.txt";
  const script = [delegate(name), ["file_write", { path: name, content: "v1" }], edit(name, "v1", "v2"),
    "created", verify("fail"), verify("escalate"), "done"];
  let before;
  mockModel(t, () => {
    if (script.length === 3) {
      before = read(name);
      fillHistory();
    }
    return script.shift();
  });
  await run("review new file");
  assert.equal(before, "v2");
  assert.equal(fs.existsSync(path.join(project, name)), false);
  assert.ok(agent.loadCkpts().length <= 30);
});

test("main event keeps its own steps and tools, including child costs exactly once", async t => {
  const name = "stats.txt";
  write(name, "v0");
  const script = [delegate(name), edit(name, "v0", "v1"), "edited", verify("pass"), "done"];
  mockModel(t, () => script.shift());
  await run("record costs");
  await agent.whenLearned();
  const ev = events().at(-1);
  assert.equal(ev.task, "record costs");
  assert.equal(ev.steps, 4); // includes one main review after the worker edit
  assert.deepEqual(ev.tools, { research_subagent: 1, task_verify: 1 });
  assert.equal(ev.children.length, 1);
  const child = ev.children[0];
  assert.equal(child.parentRunId, ev.runId);
  assert.equal(child.runId, agent.loadCkpts()[0].runId);
  assert.equal(child.steps, 2);
  assert.deepEqual(child.tools, { file_edit: 1 });
  assert.ok(child.tok > 0 && ev.ownTok > 0);
  assert.equal(ev.tok, ev.ownTok + child.tok);
});

test("two simultaneous main runs cannot borrow each other's context", async t => {
  let release, started;
  const barrier = new Promise(resolve => { release = resolve; });
  const ready = new Promise(resolve => { started = resolve; });
  mockModel(t, async messages => {
    if (messages.some(m => m.role === "user" && m.content.includes("slow chat"))) {
      started();
      await barrier;
    }
    return "done";
  });
  const slow = run("slow chat");
  await ready;
  try { await run("fast chat"); } finally { release(); }
  await slow;
  const [a, b] = events().slice(-2);
  assert.deepEqual([a.task, b.task], ["fast chat", "slow chat"]);
  assert.notEqual(a.runId, b.runId);
});

test("fail leaves a newer external edit intact and blocks retry", async t => {
  const name = "conflict.txt";
  write(name, "v0");
  const script = [delegate(name), edit(name, "v0", "v1"), "edited", verify("fail"), delegate(name), "done"];
  let response;
  mockModel(t, messages => {
    if (script.length === 3) write(name, "external");
    if (script.length === 1) response = messages.at(-1).content;
    return script.shift();
  });
  await run("review conflict");
  assert.equal(read(name), "external");
  assert.match(response, /Error:.*rollback/i);
});

test("rollback affects only the delegated task that failed", async t => {
  write("left.txt", "left");
  write("right.txt", "right");
  const script = [
    delegate("left.txt", "a"), edit("left.txt", "left", "LEFT"), "edited",
    delegate("right.txt", "b"), edit("right.txt", "right", "RIGHT"), "edited",
    verify("pass", "b"), verify("fail", "a"), verify("escalate", "a"), "done",
  ];
  mockModel(t, () => script.shift());
  await run("review independent tasks");
  assert.equal(read("left.txt"), "left");
  assert.equal(read("right.txt"), "RIGHT");
  const { children, ownTok, tok } = events().at(-1);
  assert.equal(children.length, 2);
  assert.notEqual(children[0].runId, children[1].runId);
  assert.equal(tok, ownTok + children[0].tok + children[1].tok);
});

test("missing backup stops retry and does not report a successful rollback", async t => {
  const name = "missing.txt";
  write(name, "v0");
  const script = [delegate(name), edit(name, "v0", "v1"), "edited", verify("fail"), delegate(name), "done"];
  let failure, retry;
  mockModel(t, messages => {
    if (script.length === 3) {
      const backup = agent.loadCkpts()[0].files[0].backup;
      fs.renameSync(backup, backup + ".unavailable");
    }
    if (script.length === 2) failure = messages.at(-1).content;
    if (script.length === 1) retry = messages.at(-1).content;
    return script.shift();
  });
  await run("review missing backup");
  assert.equal(read(name), "v1");
  assert.match(failure, /Error:.*Missing backup/);
  assert.match(retry, /Error:.*rollback/i);
  assert.equal(events().at(-1).children.length, 1);
});

function request(id, scope, accept = ["manual review"]) {
  return ["research_subagent", { id, brief: "worker " + id, scope, accept }];
}

test("parallel batch queues overlapping scopes, unrelated work starts immediately", async t => {
  const starts = [];
  const replies = [];
  let unblock;
  const barrier = new Promise(resolve => { unblock = resolve; });
  const scope = ["pkg/item.txt"];
  fs.mkdirSync(path.join(project, "pkg"), { recursive: true });
  write("pkg/item.txt", "ok");
  write("pkg2.txt", "ok");
  mockModel(t, async messages => {
    const msg = messages.find(m => m.role === "user").content;
    if (msg.startsWith("worker ")) {
      starts.push(msg);
      if (msg === "worker a") await barrier;
      if (msg === "worker c") unblock();
      return "finished";
    }
    if (!messages.some(m => m.role === "tool")) return { calls: [
      request("a", scope, ["file:pkg/item.txt exists"]),
      request("b", ["./pkg/"], ["file:pkg/item.txt exists"]),
      request("c", ["pkg2.txt"], ["file:pkg2.txt exists"]),
      request("c", ["extra.txt"]), request("d", [], ["file:pkg2.txt exists"]), request("e", []),
    ] };
    replies.push(...messages.filter(m => m.role === "tool").map(m => m.content));
    return "done";
  });
  await run("test simultaneous tasks");
  assert.deepEqual(starts, ["worker a", "worker c", "worker d", "worker b"]);
  assert.match(replies[3], /Error:.*task c/);
  assert.match(replies[5], /Error:.*4/);
  assert.equal(events().at(-1).children.length, 4);
});

test("manual review blocks overlapping work without deadlocking the same batch", async t => {
  const script = [
    { calls: [request("a", ["folder"]), request("b", ["folder/file.txt"])] },
    "worker done", verify("pass", "a"), request("b", ["folder/file.txt"]),
    "worker done", verify("pass", "b"), verify("fail", "b"), "done",
  ];
  const responses = [];
  mockModel(t, messages => {
    if (messages.at(-1).role === "tool") responses.push(messages.at(-1).content);
    return script.shift();
  });
  await run("test manual review");
  assert.match(responses[0], /scope busy.*task_verify/i);
  assert.match(responses.at(-1), /Error:.*task b/);
  assert.equal(events().at(-1).children.length, 2);
});

test("an empty scope is read-only and a main edit cannot bypass a reservation", async t => {
  write("busy.txt", "initial");
  const script = [
    request("read", []), edit("busy.txt", "initial", "unexpected"), "read done", verify("pass", "read"),
    request("write", ["busy.txt"]), edit("busy.txt", "initial", "worker"), "edited",
    edit("busy.txt", "worker", "unexpected"), verify("fail", "write"), verify("escalate", "write"),
    edit("busy.txt", "initial", "released"), "done",
  ];
  const responses = [];
  mockModel(t, messages => {
    if (messages.at(-1).role === "tool") responses.push(messages.at(-1).content);
    return script.shift();
  });
  await run("test main conflict");
  assert.ok(responses.some(s => s.includes("scope violation")));
  assert.ok(responses.some(s => s.includes("scope busy")));
  assert.equal(read("busy.txt"), "released");
});

test("a second chat enters only after the first chat finishes rollback", async t => {
  const name = "cross-chat.txt";
  write(name, "v0");
  let ready, resume;
  const verifying = new Promise(resolve => { ready = resolve; });
  const pending = new Promise(resolve => { resume = resolve; });
  const output = [];
  const actions = {
    "first run": [request("a", [name]), verify("fail", "a"), verify("escalate", "a"), "done"],
    "worker a": [edit(name, "v0", "v1"), "edited"],
    "second run": [request("b", [name], ["file:" + name + " contains:v2"]), "done"],
    "worker b": [edit(name, "v0", "v2"), "edited"],
  };
  mockModel(t, async messages => {
    const task = messages.find(m => m.role === "user").content;
    if (task === "first run" && actions[task].length === 3) {
      ready();
      await pending;
    }
    return actions[task]?.shift();
  });
  const opts = { root: project, mode: "code", delegate: true, noBanner: true, onLog(line) {
    output.push(line);
    if (line.includes("task b · pending")) resume();
  }};
  const first = agent.agentLoop("first run", opts);
  await verifying;
  assert.equal(read(name), "v1");
  await Promise.all([first, agent.agentLoop("second run", opts)]);
  const expected = ["task a · verifying", "task b · pending", "task a · reverting", "task a · reverted",
    "task b · running", "task b · passed"];
  assert.deepEqual(output.flatMap(line => expected.filter(label => line.includes(label))), expected);
  assert.equal(read(name), "v2");
});

test("an unfinished manual review releases its files at maxSteps", async t => {
  const name = "cleanup.txt";
  write(name, "before");
  const script = [request("waiting", [name]), "review needed", edit(name, "before", "after"), "done"];
  mockModel(t, () => script.shift());
  const stopped = await agent.agentLoop("stop at cap", { root: project, mode: "code", delegate: true, maxSteps: 1, noBanner: true });
  assert.match(stopped, /max steps/);
  await run("fresh run");
  assert.equal(read(name), "after");
});

test("one same-ID retry is allowed only after a successful rollback", async t => {
  const name = "retry.txt";
  write(name, "before");
  const script = [request("r", [name]), edit(name, "before", "wrong"), "edited", verify("fail", "r"),
    request("r", [name]), edit(name, "before", "correct"), "edited", verify("pass", "r"),
    request("r", [name]), "done"];
  mockModel(t, () => script.shift());
  await run("retry failed task");
  assert.equal(read(name), "correct");
  const ev = events().at(-1);
  assert.equal(ev.children.length, 2);
  assert.ok(ev.errors.some(e => /task r is passed/.test(e)));
});

test("verification tracks fresh runs, failures and parallel edits", () => {
  const r = new agent.EditReview();
  const check = (cmd, code) => { r.record({ cmd, code }); r.finishBatch(); };
  check("test", 0);
  r.write(); check("test", 0);
  assert.match(r.gap(), /ล่าสุด/);
  check("echo PASS", 0); check("git status", 0);
  assert.match(r.gap(), /ล่าสุด/);
  check("test", 1); check("lint", 0);
  assert.match(r.gap(), /ไม่ผ่าน/);
  check("test", 0);
  assert.equal(r.gap(), "");
  r.write(); r.finishBatch();
  assert.match(r.gap(), /ล่าสุด/);
});

test("one review request after an edit, no false success if model skips verification", async t => {
  write("review.js", "let value = 0");
  const logs = [];
  let requests = 0;
  mockModel(t, messages => {
    requests++;
    if (requests === 1) return edit("review.js", "0", "1");
    if (requests === 3) assert.match(messages.at(-1).content, /verify-edits/);
    return "done";
  });
  const result = await agent.agentLoop("edit review.js", {
    root: project, mode:"code", maxSteps:6, noBanner:true, onLog:s => logs.push(s)
  });
  assert.equal(read("review.js"), "let value = 1");
  assert.equal(requests, 3);
  assert.match(result, /ยังไม่มีผลรัน/);
  assert.equal(logs.filter(s => s.includes("◈ phase กำลังทบทวน")).length, 1);
});
