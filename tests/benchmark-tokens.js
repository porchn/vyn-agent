// Deterministic offline replay. Measure the actual JSON sent to fetch, independent
// of internal counters. No API requests, model pricing or accuracy claims.
"use strict";
const { project } = require("./test-env.js");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
process.env.AGENT_NO_EVALS = "1";
const agent = require("../research-agent.js");
agent.CONFIG.apiKey = "mock";

const write = (file, data) => fs.writeFileSync(path.join(project, file), data);
const read = file => ["file_read", { path: file }];
const edit = (file, oldString, newString) => ["file_edit", { path: file, oldString, newString }];
const est = obj => Math.ceil([...JSON.stringify(obj)].length / 4);
const delegateAll = process.argv.includes("--delegate-all");
const cases = [
  {
    name: "find", task: "หาไฟล์ที่กำหนด RETRY_LIMIT", mode: "research",
    script: [["file_list", { path: "." }], read("settings.js"), "settings.js"],
    evidence: ["settings.js", "RETRY_LIMIT = 3"],
  },
  {
    name: "fix", task: "แก้ฟังก์ชันบวกเลขแล้วอ่านไฟล์ตรวจผล", mode: "code",
    script: [read("calc.js"), edit("calc.js", "return a - b", "return a + b"), read("calc.js"), "fixed"],
    evidence: ["return a - b", "Edited calc.js", "return a + b"],
    verify: () => assert.equal(require(path.join(project, "calc.js")).add(2, 3), 5),
  },
  {
    name: "compare", task: "เปรียบเทียบรายงานสามฉบับและยืนยันรหัสที่ตรงกัน", mode: "research",
    script: [read("one.txt"), read("two.txt"), read("three.txt"), "R-27"],
    evidence: ["one: R-27", "two: R-27", "three: R-27"],
  },
  {
    name: "delegate", task: "ให้ผู้ช่วยเพิ่มสถานะแล้วตรวจผล", mode: "code", delegate: true,
    script: [["research_subagent", { id: "a", brief: "update status", scope: ["state.txt"],
      accept: ["file:state.txt contains:ready"] }], read("state.txt"), edit("state.txt", "pending", "ready"),
      "updated", read("state.txt"), "ready"],
    evidence: ["pending", "Edited state.txt", "ready", "ready"],
    verify: () => assert.equal(fs.readFileSync(path.join(project, "state.txt"), "utf8"), "ready"),
  },
];

async function replay(c) {
  const calls = [], evidence = [], errors = [];
  const answer = (message) => ({ ok: true, status: 200, json: async () => ({ choices: [{ message }] }) });
  global.fetch = async (_, opts) => {
    const { messages, tools } = JSON.parse(opts.body);
    if (/affect reader/.test(messages[0].content)) {
      return answer({ content: JSON.stringify({ tone: "neutral", hasRequest: true, task: c.task }) });
    }
    calls.push(est(messages) + est(tools));
    const last = messages.at(-1);
    if (last.role === "tool") evidence.push(last.content);
    const item = c.script[calls.length - 1];
    if (!Array.isArray(item)) return answer({ content: item || "unexpected call" });
    const [name, args] = item;
    if (!tools.some(t => t.function.name === name)) errors.push("missing tool " + name);
    return answer({ content: null, tool_calls: [{ id: "c" + calls.length, type: "function",
      function: { name, arguments: JSON.stringify(args) } }] });
  };
  const result = await agent.agentLoop(c.task, { root: project, mode: c.mode, delegate: delegateAll || !!c.delegate, noBanner: true });
  await agent.whenLearned();
  assert.deepEqual(errors, []);
  assert.equal(result, c.script.at(-1));
  assert.equal(calls.length, c.script.length);
  assert.equal(evidence.length, c.evidence.length);
  c.evidence.forEach((needle, i) => assert.ok(evidence[i].includes(needle), c.name + " missing " + needle));
  c.verify?.();
  return { name: c.name, calls: calls.length, estimatedInput: calls.reduce((sum, n) => sum + n, 0) };
}

async function main() {
  write("settings.js", "const RETRY_LIMIT = 3;\n");
  write("calc.js", "exports.add = (a, b) => { return a - b; };\n");
  write("state.txt", "pending");
  for (const name of ["one", "two", "three"]) {
    const lines = Array.from({ length: 160 }, (_, i) => "row " + i + " account " + name + " status completed");
    lines[80] = name + ": R-27";
    write(name + ".txt", lines.join("\n"));
  }
  const rows = [];
  for (const c of cases) rows.push(await replay(c));
  console.log(JSON.stringify({ rows, total: rows.reduce((sum, row) => sum + row.estimatedInput, 0) }));
}
main().catch(e => { console.error(e); process.exitCode = 1; });
