"use strict";
const { project, startTestServer } = require("./tests/test-env.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const { TokenBudget, parseTokenBudget, usageFor, trimToolResults } = require("./token-budget.js");
process.env.AGENT_NO_EVALS = "1";
process.env.AGENT_NO_AUTH = "1";
const { agentLoop, whenLearned } = require("./research-agent.js");
const lastEvent = () => JSON.parse(fs.readFileSync(process.env.AGENT_EVENTS_FILE, "utf8").trim().split("\n").at(-1));
const call = (name, args) => ({ role: "assistant", content: null, tool_calls: [
  { id: "t1", type: "function", function: { name, arguments: JSON.stringify(args) } },
] });
const run = (limit, opts = {}) => agentLoop("check settings", { root: project, noBanner: true, mode: "code", tokenBudget: limit, ...opts });
const usage = (prompt_tokens, completion_tokens) => ({ prompt_tokens, completion_tokens });
function script(t, steps) {
  const bodies = [];
  const actual = global.fetch;
  t.mock.method(global, "fetch", async (url, opts) => {
    if (String(url).startsWith("http://127.0.0.1:")) return actual(url, opts);
    const body = JSON.parse(opts.body);
    const json = message => Response.json({ choices: [{ message }] });
    if (/affect reader/.test(body.messages[0].content)) {
      return json({ content: JSON.stringify({ tone: "neutral", hasRequest: true, task: "check settings" }) });
    }
    if (!body.tools) {
      bodies.push(body);
      return json({ content: "" });
    }
    const [message, counts] = steps[bodies.length] || [{ content: "unexpected" }];
    bodies.push(body);
    if (body.stream) return new Response("data: " + JSON.stringify({ choices: [{ delta: message }] }) + "\n\n" +
      "data: " + JSON.stringify({ choices: [], usage: counts }));
    return Response.json({ choices: [{ message }], usage: counts });
  });
  return bodies;
}

test("unlimited by default and invalid input cannot silently disable the cap", async () => {
  for (const v of [0, "", null, undefined]) assert.equal(parseTokenBudget(v), 0);
  for (const v of [-1, 1.1, NaN, "free", false, Number.MAX_SAFE_INTEGER + 1]) assert.throws(() => parseTokenBudget(v));
  assert.equal(parseTokenBudget("5000"), 5000);
  const unlimited = new TokenBudget();
  const ticket = await unlimited.reserve(123456);
  assert.equal(ticket.maxTokens, undefined);
  ticket.settle(123456);
  assert.equal(unlimited.stopped, false);
  const small = new TokenBudget(164);
  assert.equal((await small.reserve(100)).maxTokens, 64);
  assert.equal(await new TokenBudget(163).reserve(100), null);
});

test("concurrent reservations share one cap, wake on settle and cancel safely", async () => {
  const budget = new TokenBudget(5000);
  const a = await budget.reserve(1000);
  assert.equal(a.maxTokens, 4000);
  let granted = false;
  const b = budget.reserve(1200).then(ticket => { granted = true; return ticket; });
  const controller = new AbortController();
  const cancelled = budget.reserve(1200, controller.signal);
  controller.abort();
  await assert.rejects(cancelled, { name: "AbortError" });
  assert.equal(granted, false);
  a.settle(1500);
  a.settle(1500);
  const ticket = await b;
  assert.equal(ticket.maxTokens, 2300);
  ticket.settle(1500);
  assert.equal(budget.used, 3000);
  assert.equal(budget.held, 0);
  assert.ok(budget.reached(60) && budget.canDelegate);
  (await budget.reserve(100)).settle(1000);
  assert.ok(!budget.canDelegate && !budget.stopped);
  (await budget.reserve(100)).settle(750);
  assert.ok(budget.stopped);
  assert.equal(await budget.reserve(1), null);
});

test("keep a complete parallel batch, shorten older results and retain every id", () => {
  const tool = (id, content) => ({ role: "tool", tool_call_id: id, content });
  const text = "🐘".repeat(1000) + " end";
  const m = [{ role: "system", content: "rules" }, tool("old", text), tool("prior", "a" + text),
    { role: "assistant", tool_calls: [] }, tool("1", text), tool("2", text), tool("3", text)];
  const latest = structuredClone(m.slice(-3));
  trimToolResults(m, false, 200);
  assert.match(m[1].content, /tool_call_id=3/);
  assert.equal([...m[2].content].length, 600);
  assert.ok(m[2].content.endsWith(" end") && m[2].content.startsWith("a"));
  trimToolResults(m, true, 200);
  assert.equal([...m[2].content].length, 120);
  assert.equal(m[2].tool_call_id, "prior");
  assert.deepEqual(m.slice(-3), latest);
  assert.equal(m[0].content, "rules");
});

test("partial provider usage falls back per field, preserving zero", () => {
  const a = usageFor(10, { content: "12345" }, { prompt_tokens: 0 });
  const b = usageFor(10, { content: "12345" }, { completion_tokens: 0 });
  assert.deepEqual([a.input, a.output, b.input, b.output], [0, 2, 10, 0]);
  assert.ok(a.estimated && b.estimated);
});

test("insufficient budget sends no main request and records a zero-step stop", async t => {
  const bodies = script(t, []);
  const logs = [];
  assert.match(await run(10, { onLog: line => logs.push(line) }), /^Stopped: token budget/);
  assert.equal(bodies.length, 0);
  const ev = lastEvent();
  assert.deepEqual([ev.steps, ev.tok, ev.outcome], [0, 0, "budget"]);
  assert.ok(logs.some(x => /usage main=0 sub=0 total=0 budget=10/.test(x)));
});

test("usage is charged to main + worker once, exact fields win over estimates", async t => {
  const bodies = script(t, [
    [call("research_subagent", { id: "sub", brief: "inspect", accept: ["file:fixture.txt exists"] }), usage(2000, 120)],
    [{ content: "inspected" }, usage(1300, 20)], [{ content: "done" }, usage(1700, 80)],
  ]);
  fs.writeFileSync(path.join(project, "fixture.txt"), "ok");
  assert.equal(await run(12000, { delegate: true }), "done");
  const e = lastEvent();
  assert.equal(bodies.length, 3);
  assert.ok(bodies.every(b => b.max_tokens > 0 && b.max_tokens <= 4096));
  assert.deepEqual([e.ownTok, e.childTok, e.tok, e.inputTok, e.outputTok], [3900, 1320, 5220, 5000, 220]);
  assert.equal(e.estimated, false);
  assert.equal(e.children[0].tokenBudget, 12000);
});

test("at 80% the model can still review but cannot start another worker", async t => {
  const bodies = script(t, [
    [call("research_subagent", { brief: "must not run" }), usage(16000, 0)],
    [{ content: "done" }, usage(1000, 12)],
  ]);
  await run(20000, { delegate: true });
  await whenLearned();
  assert.equal(bodies.filter(b => b.tools).length, 2);
  assert.match(bodies[1].messages.at(-1).content, /80%/);
  assert.equal(lastEvent().children.length, 0);
});

test("a worker hitting 95% cannot auto-pass or execute its last write", async t => {
  const file = path.join(project, "stop.txt");
  fs.writeFileSync(file, "original");
  const bodies = script(t, [
    [call("research_subagent", { id: "x", brief: "edit", scope: ["stop.txt"], accept: ["file:stop.txt exists"] }), usage(2500, 0)],
    [call("file_edit", { path: "stop.txt", oldString: "original", newString: "changed" }), usage(6950, 50)],
  ]);
  const answer = await run(10000, { delegate: true });
  assert.match(answer, /^Stopped: token budget.*x \(escalated\)/);
  assert.equal(fs.readFileSync(file, "utf8"), "original");
  await whenLearned();
  assert.equal(bodies.length, 2, "budget stops should not trigger reflection");
  const e = lastEvent();
  assert.equal(e.tok, 9500);
  assert.equal(e.outcome, "budget");
  assert.equal(e.children[0].outcome, "budget");
});

test("HTTP validation and streaming preserve per-request settings with one usage summary", async t => {
  const bodies = script(t, [[{ content: "hello" }, usage(121, 4)]]);
  const url = (await startTestServer()) + "/api/ask";
  const server = require("./server.js");
  t.after(() => { server.close(); server.closeAllConnections(); });
  const ask = tokenBudget => fetch(url, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ task: "check settings", delegate: false, tokenBudget }) });
  assert.equal((await ask(-1)).status, 400);
  const text = await (await ask(5000)).text();
  assert.equal((text.match(/⛁ usage main=125 sub=0 total=125 budget=5000/g) || []).length, 1);
  assert.equal(bodies.length, 1);
  assert.ok(bodies[0].stream && bodies[0].max_tokens <= 4096);
  assert.ok(!bodies[0].tools.some(tool => ["research_subagent", "task_verify"].includes(tool.function.name)));
  const stopped = await (await ask(1)).text();
  assert.match(stopped, /Stopped: token budget/);
  assert.match(stopped, /usage main=0 sub=0 total=0 budget=1/);
  assert.equal(bodies.length, 1);
});
