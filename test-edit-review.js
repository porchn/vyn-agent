// Offline end-to-end edit/review/retry. Only the model and Docker are simulated.
const { project } = require("./tests/test-env.js");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
process.env.AGENT_NO_EVALS = "1";

test("review requests correction, then accepts a fresh successful rerun", async t => {
  const file = path.join(project, "app.js");
  fs.writeFileSync(file, "value = 0");
  const read = () => fs.readFileSync(file, "utf8");
  const logs = [], runs = [];
  t.mock.method(require("node:child_process"), "execFile", (bin, args, opts, cb) => {
    assert.equal(bin, "docker");
    assert.equal(args.at(-1), "node app.js");
    const passed = read() === "value = 2";
    queueMicrotask(() => cb(passed ? null : { code: 1 }, passed ? "PASS" : "FAIL", ""));
    return {};
  });
  const agent = require("./research-agent.js");
  agent.CONFIG.apiKey = "mock";
  const edit = n => ["file_edit", { path: "app.js", oldString: String(n-1), newString: String(n) }];
  const check = ["run_command", { command: "node app.js" }];
  const script = [edit(1), check, "premature", edit(2), check, "verified"];
  let reviewed = false, turn = 0;
  t.mock.method(global, "fetch", async (_, opts) => {
    const { messages } = JSON.parse(opts.body);
    const message = { role: "assistant", content: null };
    if (/affect reader/.test(messages[0].content)) {
      message.content = JSON.stringify({ tone:"neutral", hasRequest:true, task:"fix app.js" });
    } else {
      if (turn === 3) reviewed = messages.at(-1).content.includes("[verify-edits]");
      const action = script[turn++];
      if (Array.isArray(action)) {
        if (turn === 1) message.content = "🎯 app.js must pass";
        message.tool_calls = [{id:"id"+turn, type:"function", function:{name:action[0], arguments:JSON.stringify(action[1])}}];
      } else message.content = action;
    }
    return { ok:true, json:async () => ({choices:[{message}]}) };
  });
  const answer = await agent.agentLoop("fix app.js", {
    root:project, mode:"code", maxSteps:7, onLog:l=>logs.push(l), onRun:r=>runs.push(r)
  });
  assert.equal(reviewed, true);
  assert.equal(answer, "verified");
  assert.equal(read(), "value = 2");
  assert.deepEqual(runs.map(r=>r.code), [1,0]);
  assert.ok(logs.some(l=>l.includes("◈ goal app.js must pass")));
  assert.ok(logs.some(l=>l.includes("◈ check ยังมีคำสั่ง")));
  assert.ok(logs.some(l=>l.includes("◈ check คำสั่งหลังแก้ไฟล์จบด้วย exit 0")));
});
