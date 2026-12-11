/**
 * test-tools.js — Circuit 2 (Need→Tool) ทดสอบ offline สมบูรณ์:
 * จัดฉาก OpenRouter ปลอม (global.fetch) ทุกเทรน, ยกเว้น:
 *  - run child node tools/<name>.js จริง (tool_create ทดสอบ + runCustomTool รันจริง)
 *  A) สร้าง tool ใหม่ผ่านการทดสอบ → ลงทะเบียน → spec อยู่ใน request ใช้งานต่อได้จริง (live injection)
 *  B) โค้ดพัง → ถูกปฏิเสธ, ไม่ลงทะเบียน
 *  C) ชนชื่อ built-in → ถูกบล็อก
 *  D) usage bump หลังใช้งาน + run ต่อมา (reflector ได้กฎถอดจาก error จริง)
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// isolation ทุกไฟล์สถานะ
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agent-tools-test-"));
process.env.OPENROUTER_API_KEY = "sk-or-v1-mock-test-key-0000000000000000";
process.env.AGENT_PROJECT_DIR = tmp;
process.env.AGENT_EVENTS_FILE = path.join(tmp, "events.jsonl");
process.env.AGENT_PLAYBOOK_FILE = path.join(tmp, "playbook.json");
process.env.AGENT_NO_EVALS = "1"; // Circuit 3 ปิดใน test เดิม — กัน eval-reflector ยิง LLM นอกสคริปต์
process.env.AGENT_NO_CHECKPOINTS = "1"; // Tier 1 ปิดใน test เดิม — ไม่เขียนลง repo จริง
process.env.AGENT_SKILLS_FILE = path.join(tmp, "skills", "index.json");
// รอบ #13 — state ต่อ scope (AGENTS.md/memory/playbook) แยกตามโปรเจค → เก็บไว้ใน tmp
// ไม่งั้น test จะเขียน projects/<scope>/ ลง repo ตัวจริง
process.env.AGENT_SCOPE_DIR = path.join(tmp, "projects");

const ra = require("./research-agent.js");

/* mock world — สคริปต์ทางเลือกตาม task */
const fakeFetch = async (url, opts = {}) => {
  const body = JSON.parse(opts.body || "{}");
  const sys = (body.messages || []).find((m) => m.role === "system")?.content || "";
  const user = (body.messages || []).filter((m) => m.role === "user").map((m) => m.content).join(" ");
  const nxt = body.messages.filter((m) => m.role === "assistant").length; // มโดเทิร์นนี้พูดไปกี่ครั้ง

  // reflector (Circuit 1) — ระบุจาก system แล้วตอบบรรทัดกฎ
  if (/agent's own reflector/.test(sys)) {
    return mk({ choices: [{ message: { role: "assistant", content: "tools: If tool_create fails its test run, fix the printed error and call tool_create again." } }] });
  }
  // AFFECT ชั้น LLM (รอบ #11) — ตอบ JSON ให้ถูกรูป ไม่ให้กิน script ของ loop หลัก
  if (/affect reader/.test(sys)) {
    const u = (body.messages || []).filter((m) => m.role === "user").map((m) => m.content).join(" ");
    const msg = (u.split("NEW MESSAGE:\n")[1] || "").trim();
    return mk({ choices: [{ message: { role: "assistant", content: JSON.stringify({ tone: "neutral", hasRequest: true, task: msg }) } }] });
  }
  const seenTools = (body.tools || []).map((t) => t.function.name); // จับเพื่อ assert รายชื่อ tool ที่โมเดลเห็นจริง

  if (/GOOD/.test(user)) {
    const code = 'const a=JSON.parse(process.argv[2]||"{}");const t=String(a.text||"");console.log(JSON.stringify({len:t.length,words:t.split(/\\s+/).filter(Boolean).length}));';
    if (nxt === 0) return mk({ choices: [{ message: { role: "assistant", tool_calls: [call("t1", "tool_create", { name: "string_stats", description: "Count chars and words of a text", code, test_args: { text: "hello world" }, params: { type: "object", properties: { text: { type: "string" } }, required: ["text"] } })] } }], usage: { completion_tokens: 10 } });
    if (nxt === 1) { LAST_SEEN = seenTools; return mk({ choices: [{ message: { role: "assistant", tool_calls: [call("t2", "string_stats", { text: "ขอให้โชคดี" })] } }], usage: { completion_tokens: 10 } }); }
    LAST_SEEN2 = seenTools; return mk({ choices: [{ message: { role: "assistant", content: "DONE" } }], usage: { completion_tokens: 10 } });
  }
  if (/BAD/.test(user)) {
    if (nxt === 0) return mk({ choices: [{ message: { role: "assistant", tool_calls: [call("t1", "tool_create", { name: "broken_tool", description: "bad js", code: "this is (( not js", test_args: {} })] } }] });
    LAST_TOOL = (body.messages.filter((m) => m.role === "tool").pop() || {}).content || "";
    return mk({ choices: [{ message: { role: "assistant", content: "FAILED accepted" } }] });
  }
  if (/BUILTIN/.test(user)) {
    if (nxt === 0) return mk({ choices: [{ message: { role: "assistant", tool_calls: [call("t1", "tool_create", { name: "web_search", description: "impersonate built-in", code: "console.log(JSON.stringify({}))", test_args: {} })] } }] });
    LAST_TOOL = (body.messages.filter((m) => m.role === "tool").pop() || {}).content || "";
    return mk({ choices: [{ message: { role: "assistant", content: "BLOCKED accepted" } }] });
  }
  throw new Error("mock: unknown task " + user.slice(0, 40));
};
let LAST_SEEN = null, LAST_SEEN2 = null, LAST_TOOL = "";
const call = (id, name, args) => ({ id, type: "function", function: { name, arguments: JSON.stringify(args) } });
const mk = (o) => ({ ok: true, status: 200, text: async () => JSON.stringify(o), json: async () => o, body: null, overlaps: true });

let realFetch = global.fetch;
global.fetch = async (u, o) => (String(u).includes("/chat/completions") ? fakeFetch(u, o) : realFetch(u, o));

/* ผู้รัน + เก็บ assert */
const results = [];
const assert = (c, msg) => { results.push(c); console.log((c ? "✅" : "❌") + " " + msg); };

(async () => {
  try {
    // A: สร้าง tool ใหม่และใช้งานใน run เดียว
    const a = await ra.agentLoop("GOOD TASK", { noBanner: true });
    assert(/DONE/.test(a || ""), "A: run เสร็จด้วยคำตอบรอบสุดท้าย");
    const skills = ra.loadSkills();
    const entry = skills.find((s) => s.name === "string_stats");
    assert(!!entry, "A: ลงทะเบียน string_stats ลง skills/index.json แล้ว");
    assert(entry && /chars and words/.test(entry.description), "A: description ถูกจัดเก็บถูกต้อง");
    assert(fs.existsSync(path.join(tmp, "tools", "string_stats.js")), "A: ไฟล์ tools/string_stats.js ได้เขียนลง disk");
    assert(LAST_SEEN && LAST_SEEN.includes("string_stats"), "A: live injection — request ครั้งที่ 2 เห็น spec string_stats เพิ่มใหม่");
    assert(LAST_SEEN2 && LAST_SEEN2.includes("string_stats"), "A: ใช้งาน string_stats ใน tool list ในครั้งที่ 3 ได้ (persist ต่อ)");
    assert(entry && entry.calls === 1, "A: bump usage หลังใช้งานจริง 1 ครั้ง");

    // B: โค้ด JS พัง → ถูกปฏิเสธ ไม่ลงทะเบียน
    await ra.agentLoop("BAD TOOL", { noBanner: true });
    assert(/FAILED test/.test(LAST_TOOL) && /not js/.test(LAST_TOOL), "B: โค้ดที่พังถูกปฏิเสธ (พร้อม stderr อธิบาย)");
    assert(!ra.loadSkills().some((s) => s.name === "broken_tool"), "B: broken_tool ไม่ถูกลงทะเบียน");
    assert(!fs.existsSync(path.join(tmp, "tools", "broken_tool.js")), "B: ลบไฟล์ broken_tool.js ทิ้งแล้ว");

    // C: ชนชื่อ built-in → บล็อกพร้อมข้อความอธิบาย
    await ra.agentLoop("BUILTIN TOOL", { noBanner: true });
    assert(/built-in tool name/.test(LAST_TOOL), "C: ชื่อชนกับ built-in ถูกบล็อก");
    assert(!ra.loadSkills().some((s) => s.name === "web_search"), "C: ไม่ register คน built-in web_search");

    // D: run ต่อไป — tool ที่เคยสร้างยังอยู่และได้ log reflector
    const seen = LAST_SEEN; // ยืนยัน tool list ยังคงมี string_stats ใน run ที่ 2
    assert(seen.includes("string_stats"), "D: skill ค้างรอในทะเบียน (persist ข้าม run)");

    // E: file_read แบ่งหน้า (รอบ #12 — parity กับ Rust) ไฟล์ใหญ่ต้องอ่านเป็นหน้าได้
    {
      const text = "x".repeat(6000);
      const a = ra.readSlice(text, "big.txt", 0, 100);
      assert(/of 6000/.test(a), "E: รายงานความยาวไฟล์ทั้งหมด");
      assert(/next offset=100/.test(a), "E: บอก offset ถัดไป");
      const b = ra.readSlice(text, "big.txt", 100, 100);
      assert(/\(chars 100-200 of 6000\)/.test(b), "E: อ่านช่วงกลางได้");
      const c = ra.readSlice(text, "big.txt", 0, 100000);
      assert(/\(chars 0-6000 of 6000\)/.test(c), "E: limit เกินเพดานถูก clamp");
      assert(/end of file/.test(c), "E: บอกว่าถึงท้ายไฟล์");
      let threw = false;
      try {
        ra.readSlice(text, "big.txt", 99999, 100);
      } catch (e) {
        threw = /past end of file/.test(String(e.message || e));
      }
      assert(threw, "E: offset เกินท้ายไฟล์ต้อง error");
      const real = ra.readSlice("ก".repeat(50), "th.txt", 0, 10);
      assert(/ก{10}/.test(real), "E: ตัดกลางตัวอักษรไทยไม่ได้");
    }

    // F: PROJECT block + listRootEntries (รอบ #12 — parity กับ Rust)
    {
      const b = ra.projectBlock("Game-Core-Engine", "D:\\Github\\Game-Core-Engine", ["reports/", "index.html"]);
      assert(/Game-Core-Engine/.test(b), "F: ต้องมีชื่อโปรเจกต์");
      assert(/Files at root: reports\/, index\.html/.test(b), "F: ต้องมีรายการไฟล์ระดับบน");
      assert(/Never say you cannot see the project/.test(b), "F: ต้องห้ามบอกว่ามองไม่เห็นโปรเจกต์");
      const empty = ra.projectBlock("x", "C:/tmp", []);
      assert(/\(none visible\)/.test(empty), "F: ไม่มีไฟล์ = none visible");
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ta-proj-"));
      fs.writeFileSync(path.join(tmpDir, "a.txt"), "x");
      fs.mkdirSync(path.join(tmpDir, "sub"));
      fs.mkdirSync(path.join(tmpDir, "node_modules"));
      const names = ra.listRootEntries(tmpDir);
      assert(names.includes("a.txt") && names.includes("sub"), "F: ต้องระบุไฟล์+โฟลเดอร์");
      assert(!names.includes("node_modules"), "F: ต้องข้ามโฟลเดอร์ระบบ");
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    // G: loop guard — กันโมเดลวนเรียก tool เดิม (รอบ #12 — parity กับ Rust)
    {
      const w = ra.repeatWarning("file_read", "reports/index.html", 3);
      assert(/file_read/.test(w), "G: ต้องบอกชื่อ tool");
      assert(/reports\/index\.html/.test(w), "G: ต้องบอก path");
      assert(/Change your approach/.test(w), "G: ต้องบอกให้เปลี่ยนวิธี");
      assert(ra.repeatWarning("file_read", "reports/index.html", 2) === "", "G: ครั้งที่ 2 ยังไม่ต้องเตือน");
      assert(ra.repeatWarning("calculator", "", 5) === "", "G: tool ที่ไม่มี path = ไม่เตือน");
    }

    // H: delegation helpers (รอบ #15 — parity กับ Rust agent/delegate.rs)
    {
      // parseAccept — รูปแบบที่ตรวจได้ด้วยเครื่อง / อย่างอื่น = ให้ main ตัดสิน
      assert(ra.parseAccept("file:a.js exists")?.kind === "exists", "H: parse exists");
      assert(ra.parseAccept("file:a.js contains:fn x")?.kind === "contains", "H: parse contains");
      assert(ra.parseAccept("file:a.js not-contains:XXX")?.kind === "not-contains", "H: parse not-contains");
      assert(ra.parseAccept("file:a.js contains:fn x")?.text === "fn x", "H: parse contains เก็บ text");
      assert(ra.parseAccept("งานนี้ดีแล้ว") === null, "H: ข้อความธรรมดา = null (ให้ main ตัดสิน)");
      assert(ra.parseAccept("file: exists") === null, "H: path ว่าง = null");
      // checkScope — ไฟล์นอก scope ถูกบล็อก + path escape
      const scope = ["src/a.js"];
      assert(ra.checkScope("src/a.js", scope), "H: ไฟล์ใน scope");
      assert(ra.checkScope(".\\src\\a.js", scope), "H: path Windows เทียบได้");
      assert(!ra.checkScope("src/b.js", scope), "H: ไฟล์นอก scope");
      assert(!ra.checkScope("../x.js", scope), "H: path escape ถูกบล็อก");
      assert(ra.checkScope("src/deep/c.js", ["src"]), "H: โฟลเดอร์ = prefix ได้");
      // runMachineCheck — ชั้นเครื่อง (ไม่กินโทเคนของ main)
      const d = fs.mkdtempSync(path.join(os.tmpdir(), "ta-del-"));
      fs.writeFileSync(path.join(d, "a.js"), "fn parse() {}\n");
      fs.writeFileSync(path.join(d, "b.js"), "no marker\n");
      const mc = ra.runMachineCheck(d, ["file:a.js exists", "file:a.js contains:fn parse", "file:b.js contains:zzz", "file:missing.js exists"]);
      assert(mc.passed.length === 2 && mc.failed.length === 2, "H: เครื่องตรวจผ่าน/ไม่ผ่าน");
      assert(mc.passed[0] === "file:a.js exists", "H: label ตรงกับ Rust");
      assert(ra.runMachineCheck(d, ["file:a.js not-contains:XXX"]).passed.length === 1, "H: not-contains ผ่าน");
      assert(ra.runMachineCheck(d, ["file:missing.js not-contains:XXX"]).failed.length === 1, "H: ไฟล์ไม่มี = ไม่ผ่าน (ตรงกับ Rust)");
      fs.rmSync(d, { recursive: true, force: true });
      // buildReport — JSON ที่ main อ่าน
      const rep = JSON.parse(ra.buildReport("t1", "sum", ["a.js:1"], ["file:a.js exists"], [], "notes"));
      assert(rep.id === "t1" && rep.status === "ok" && rep.verify.passed.length === 1, "H: report JSON");
      assert(JSON.parse(ra.buildReport("t1", "s", [], [], ["x"], "n")).status === "failed", "H: report failed");
      // prompt 2 ชุด
      assert(/DELEGATION \(main agent\)/.test(ra.DELEGATE_RULES) && /task_verify/.test(ra.DELEGATE_RULES), "H: DELEGATE_RULES ครบ");
      assert(/SUB-AGENT RULES/.test(ra.SUB_RULES) && /scope/.test(ra.SUB_RULES), "H: SUB_RULES ครบ");
      assert(ra.SUB_SYSTEM_PROMPT === ra.SYSTEM_PROMPT + ra.SUB_RULES, "H: SUB_SYSTEM_PROMPT = SYSTEM_PROMPT + SUB_RULES");
      // ชุด tool ของ sub-agent (รอบ #16: ได้ file_write เพิ่ม → 8 ตัว)
      const subNames = ra.SUBAGENT_TOOLS.map((t) => t.function.name);
      assert(subNames.length === 8, "H: sub tools = 8");
      assert(subNames.includes("file_edit"), "H: sub ได้ file_edit");
      assert(subNames.includes("file_write"), "H: sub ได้ file_write (เขียนไฟล์ใหม่ใน scope ได้)");
      assert(!subNames.includes("run_command") && !subNames.includes("task_verify"), "H: sub ไม่ได้ run_command/task_verify");
      assert(ra.TOOL_SPECS.some((t) => t.function.name === "task_verify"), "H: main มี task_verify");
      // รอบ #16: prompt บอกว่า sub สร้างไฟล์ใหม่ใน scope ได้
      assert(/ไฟล์ใหม่/.test(ra.SUB_RULES) && /file_write/.test(ra.SUB_RULES), "H: SUB_RULES บอกว่าสร้างไฟล์ใหม่ได้");
      assert(/รวมถึงไฟล์ใหม่/.test(ra.DELEGATE_RULES), "H: DELEGATE_RULES บอกว่า scope รวมไฟล์ใหม่");
    }

    await ra.whenLearned(); // รอ reflector ทุกตัวที่ pending ให้จบ (non-blocking แล้วจะรอถูก)
    console.log("\n" + (results.every(Boolean) ? "ทุกข้อผ่าน ✓" : "มีข้อไม่ผ่าน ✗") + ` (${results.filter(Boolean).length}/${results.length})`);
    process.exit(results.every(Boolean) ? 0 : 1);
  } catch (e) {
    console.error("FATAL:", e.message);
    process.exit(1);
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ยอม */ }
  }
})();
