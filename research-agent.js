/**
 * ============================================================
 *  Research Agent — single file, zero dependency (Node 18+)
 * ============================================================
 *  สถาปัตยกรรม: LLM + Tools + Loop  =  Agent
 *
 *  Loop: [
 *    1. ส่ง (task + ประวัติ + รายชื่อ tools) ให้โมเดล (stream ได้)
 *    2. โมเดลตอบกลับมาเป็น tool_call (เช่น web_fetch)
 *    3. รัน tool จริง ได้ผลลัพธ์  (เรียกคู่/หลายตัว = ขนาน, ซ้ำ = cache)
 *    4. ยัดผลลัพธ์กลับเข้า context แล้ว "ตัดของเก่า" ทิ้ง (กัน token บวม)
 *    5. วนกลับไปข้อ 1 จนกว่าโมเดลจะไม่ขอ tool อีก = เสร็จ
 *  ]
 *
 *  การรัน:  node research-agent.js "หัวข้อที่จะ research"
 * ============================================================
 */

const fs = require("node:fs");
const path = require("node:path");
const { safePathInRoot, fetchWithPublicRedirects } = require("./security-guards.js");
const { ScopeQueue, checkScope, normalizeScopePath } = require("./task-manager.js");
const scopeQueue = new ScopeQueue();
const { TokenBudget, parseTokenBudget, estTok, usageFor, trimToolResults } = require("./token-budget.js");
const affect = require("./affect.js");
const affectLlm = require("./affect-llm.js");
const os = require("node:os");
const crypto = require("node:crypto");
const readline = require("node:readline");
const { execFile } = require("node:child_process");

// ---------------------------------------------------------------
// CONFIG — ให้แก้ผ่าน environment variable ได้ ไม่ต้องแก้โค้ด
// ---------------------------------------------------------------
const CONFIG = {
  baseUrl: process.env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1",
  model: process.env.OPENROUTER_MODEL || "nvidia/nemotron-3.5-super-vl:free",
  apiKey: null, // ใส่ตอนรัน (ดู getApiKey) เพื่อไม่ commit key ลงโค้ด
  maxSteps: 12, // Safety: กัน loop ไม่รู้จบ
  fetchTimeoutMs: 20_000,
  fetchMaxChars: 4000, // Context engineering: output tool ต้องสั้น
  searchMaxChars: 3000,
  subagentFetchChars: 2600, // sub-agent นอกจักรวาลหลัก → เลี้ยงให้อ้วนน้อยกว่า
  // ---- token thrift ----
  maxHistoryMsgs: 8, // ประวัติดิบคงขนาดสั้น จนกว่าจะเพิ่มระบบสรุปบริบท
  maxHistoryChars: 1200,
  maxHistoryTotalChars: 8000,
  trimOldToolChars: 200,
  // ---- memory ----
  memFile: path.join(__dirname, ".agent_memory.json"),
  reportsDir: path.join(__dirname, "reports"),
};

// ---------------------------------------------------------------
// ประกาศ TOOLS — หน้าตาตามสเปก OpenAI function calling
// หัวใจ: description เขียนให้โมเดล "อ่านแล้วเลือกถูก"
// ---------------------------------------------------------------
const TOOL_SPECS = [
  {
    type: "function",
    function: {
      name: "web_search",
      description: "Web search. Follow links with web_fetch.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string" },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "web_fetch",
      description: "Read HTTP(S) page text.",
      parameters: {
        type: "object",
        properties: {
          url: { type: "string" },
        },
        required: ["url"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "calculator",
      description: "Evaluate one math expression.",
      parameters: {
        type: "object",
        properties: {
          expression: { type: "string" },
        },
        required: ["expression"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "js_eval",
      description: "Offline JS, 5s, no files/network.",
      parameters: {
        type: "object",
        properties: {
          code: { type: "string", description: "end with console.log()" },
        },
        required: ["code"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "file_write",
      description: "Write text. Main: reports/ only. Worker: scope only.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "relative path" },
          content: { type: "string" },
        },
        required: ["path", "content"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "file_read",
      description: "Read file. Page via offset.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string" },
          offset: { type: "integer" },
          limit: { type: "integer", description: "default 8000, max 16000" },
        },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "memory_save",
      description: "Remember a reusable fact.",
      parameters: {
        type: "object",
        properties: {
          key: { type: "string" },
          note: { type: "string" },
        },
        required: ["key", "note"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "memory_recall",
      description: "Recall by keyword.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string" },
        },
        required: ["query"],
      },
    },
  },
  {
    // Multi-agent: orchestrator มอง sub-agent เป็น "tool" ตัวหนึ่ง
    type: "function",
    function: {
      name: "research_subagent",
      description: "Delegate one independent task.",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string", description: "unique, reuse after rollback only" },
          brief: { type: "string", description: "self-contained task, files, output, limits" },
          goal: { type: "string", description: "overall chat goal" },
          scope: { type: "array", items: { type: "string" }, description: "≤5 relative write paths, empty = read-only" },
          accept: { type: "array", items: { type: "string" }, description: "file:<path> exists | contains:<text> | not-contains:<text>" },
        },
        required: ["brief"],
      },
    },
  },
  {
    // รอบ #15 — main ปิดงานย่อยที่ตรวจแล้ว (ชั้น LLM — ใช้เมื่อเครื่องตรวจไม่ได้)
    type: "function",
    function: {
      name: "task_verify",
      description: "Review a task with file:line evidence.",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string", description: "task id from research_subagent" },
          result: { type: "string", description: "pass | fail | escalate" },
          reason: { type: "string" },
          evidence: { type: "array", items: { type: "string" } },
        },
        required: ["id", "result"],
      },
    },
  },
];

// ---------------------------------------------------------------
// PROJECT READ TOOLS — ใช้อ่านและสำรวจ workspace ที่เลือกได้ทุกโหมด
const PROJECT_READ_TOOLS = [
  {
    type: "function",
    function: {
      name: "file_list",
      description: "List project tree.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string" },
          maxDepth: { type: "integer", description: "1-4, default 2" },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "file_grep",
      description: "Regex search → path:line.",
      parameters: {
        type: "object",
        properties: {
          pattern: { type: "string" },
          include: { type: "string", description: "filename glob, e.g. *.js" },
        },
        required: ["pattern"],
      },
    },
  },
];

// CODE MODE TOOLS — เพิ่มเฉพาะเมื่อรันโหมด "เขียนโค้ด" (ส่งผ่าน getTools("code"))
// พื้นฐาน: SWE-agent ACI = ออกแบบ tool ให้ทำพลาดยาก (exact-match edit, แบบคำสั่งทำลาย)
// ---------------------------------------------------------------
const CODE_TOOLS = [
  {
    type: "function",
    function: {
      name: "run_command",
      description: "Build/test in temporary Docker (admin).",
      parameters: {
        type: "object",
        properties: {
          command: { type: "string" },
          timeoutMs: { type: "number", description: "default 120000, max 600000" },
        },
        required: ["command"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "file_edit",
      description: "Replace exact project text.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string" },
          oldString: { type: "string", description: "exact text, must be unique" },
          newString: { type: "string" },
          replace_all: { type: "boolean" },
        },
        required: ["path", "oldString", "newString"],
      },
    },
  },
];

// ให้ caller เลือกชุด tool ตามโหมด (research = งานค้นคว้า, code = เพิ่มเติมงานโค้ด)
// Circuit 2 ทำให้ GETTOOLS เรียนรู้ตัวเอง: + tool_create (สร้าง tool ใหม่) และ
// + custom tools ตัวอื่นที่เคยลงทะเบียนไว้ใน skills/index.json (ทุกโหมด)
const TOOL_CREATE = {
  type: "function",
  function: {
    name: "tool_create",
    description:
      "Test and register a reusable JS tool.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string" },
        description: { type: "string" },
        code: { type: "string", description: "JS source, max 10000 chars" },
        test_args: { type: "object", description: "example args" },
        params: { type: "object" },
      },
      required: ["name", "description", "code"],
    },
  },
};
const getTools = (mode, planExtra = {}) => {
  const trusted = planExtra.trusted !== false;
  const base = mode === "code" ? [...TOOL_SPECS, ...PROJECT_READ_TOOLS, ...CODE_TOOLS] : [...TOOL_SPECS, ...PROJECT_READ_TOOLS];
  const allSkills = trusted ? loadSkills() : [];
  // Progressive disclosure: skill ที่ "ตรงกับงาน" โหลดเต็ม · ที่เหลืออยู่ในแคตตาล็อก
  // ⚠️ parity: คู่กับ skills::relevant_for_task ใน Rust
  // ไม่มี task = ไม่มีบริบทให้เทียบ → โหลด skill ทั้งหมดเต็ม (พฤติกรรมเดิม)
  const hasTask = typeof planExtra.task === "string" && planExtra.task.length > 0;
  const relevant = hasTask ? relevantSkillsForTask(planExtra.task, allSkills) : allSkills;
  const hidden = hasTask ? allSkills.filter((s) => !relevant.some((r) => r.name === s.name)) : [];
  // โหมดวางแผน / โหมดสเปก (ยังไม่ได้อนุมัติ) = รอบอ่านอย่างเดียว
  // → ตัด tool ที่ "ลงมือแก้" ออก ไม่ใช่แค่บอกใน prompt
  // ⚠️ parity: คู่กับ PLAN_EXCLUDE ใน Rust (tools.rs)
  const planning = !!planExtra.save && !planExtra.done;
  const withAdmin = base.filter((t) => trusted || t.function.name !== "run_command");
  const usable = planning ? withAdmin.filter((t) => !PLAN_EXCLUDE.includes(t.function.name)) : withAdmin;
  return [
    ...usable,
    ...(trusted && !planning ? [TOOL_CREATE] : []),
    ...(planExtra.save ? [PLAN_SPECS[0]] : []),
    ...(planExtra.done ? [PLAN_SPECS[1]] : []),
    ...(hidden.length ? [SKILL_LOAD_SPEC] : []),
    ...relevant.map((s) => ({
      type: "function",
      function: {
        name: s.name,
        description: `[custom tool] ${s.description}`,
        parameters: s.params || { type: "object", properties: {} },
      },
    })),
  ];
};

// Progressive disclosure — skill ที่ "ตรงกับงาน" ควรเต็มทันที
// (ชื่อ skill ปรากฏในงาน หรือคำสำคัญในคำอธิบายปรากฏในงาน)
// ⚠️ parity: คู่กับ skills::relevant_for_task ใน Rust — ต้องตรงกันทุกเคส
// ⚠️ ตัวแยกคำ = ASCII เลข/ตัวอักษร + อักษรไทยทั้งสระและวรรณยุกต์ (เหมือน is_word_char ใน Rust)
//    ถ้าใช้แค่ [A-Za-z0-9] → คำไทยหายไปทั้งก้อน · ถ้าใช้ isAlphanumeric() → สระไทยถูกตัดจนเหลือเศษคำมั่ว
function relevantSkillsForTask(task, skills) {
  const t = String(task || "").toLowerCase();
  return skills.filter((s) => {
    if (t.includes(String(s.name || "").toLowerCase())) return true;
    return String(s.description || "")
      .split(/[^A-Za-z0-9\u0E00-\u0E7F]+/)
      .filter((w) => [...w].length >= 4)
      .some((w) => t.includes(w.toLowerCase()));
  });
}

// แคตตาล็อกแบบสั้น (1 บรรทัดต่อ skill) — โหลดลง system prompt
// ⚠️ parity: คู่กับ skills::catalog ใน Rust
function skillCatalog(skills) {
  if (!skills || !skills.length) return "";
  let s = "== SKILL CATALOG (progressive disclosure) ==\n";
  s += "These tools exist but are NOT loaded yet (full schema is hidden to save context). To use one, call skill_load with its name first — it returns the usage and makes the tool callable in this same run.\n";
  for (const sk of skills) {
    const desc = String(sk.description || "").slice(0, 120);
    s += `- ${sk.name} — ${desc}\n`;
  }
  return s;
}

// spec ของ tool skill_load (progressive disclosure — โหลด skill เต็มตอนถูกเรียก)
// ⚠️ parity: คู่กับ tools::skill_load_spec ใน Rust
const SKILL_LOAD_SPEC = {
  type: "function",
  function: {
    name: "skill_load",
    description: "Load the full usage of a skill from the SKILL CATALOG, making it callable in this run.",
    parameters: {
      type: "object",
      properties: { name: { type: "string" } },
      required: ["name"],
    },
  },
};

// คำอธิบายย่อของ skill (ตอน skill_load) + ตัวอย่าง args
// ⚠️ parity: คู่กับ skills::usage_text ใน Rust
function skillUsageText(entry) {
  let s = `SKILL: ${entry.name}\n`;
  s += `DESCRIPTION: ${entry.description}\n`;
  const props = entry.params && entry.params.properties;
  if (props && typeof props === "object") {
    s += "ARGUMENTS (JSON schema properties):\n";
    s += JSON.stringify(props);
    s += "\n";
  } else {
    s += "ARGUMENTS: none — call it with an empty object {}\n";
  }
  s += `TOOL FILE: tools/${entry.name}.js (takes JSON args from argv[2], prints one JSON object)`;
  return s;
}

// system prompt ของโหมด code — สั้นกว่าชุด research (รอบ #13: ลดโทเคนที่ส่งทุก step)
// ⚠️ parity: คู่กับ CODE_SYSTEM_PROMPT ใน Rust (prompt.rs)
const CODE_SYSTEM_PROMPT = `You are a careful coding agent working inside the user's project.
Read with file_grep/file_read first. Use file_edit for one exact change at a time. Never rewrite whole files.
VERIFICATION GATE: before claiming anything is fixed/done/works, run it with run_command and quote real output. Fix failures and rerun.
Reply concisely in the user's language. Reuse results and stop when done. Recall relevant memory keys. Save requested reports with file_write and give paths. Use calculator or js_eval for math.`;
const MEMBER_CODE_SYSTEM_PROMPT = `You are a careful coding agent working inside the user's project.
Read with file_grep/file_read first. Use file_edit for one exact change at a time. Never rewrite whole files.
Verification: inspect the edited files with file_read. Do not claim runtime verification; run_command is admin-only.
Reply concisely in the user's language. Reuse results and stop when done. Recall relevant memory keys. Save requested reports with file_write and give paths. Use calculator or js_eval for math.`;
// Circuit 2 — สอนพอให้ model ใช้ tool_create ถูกเอง (contract: JSON argv[2] in / one JSON object out)
const TOOL_RULES = `
Reuse existing tools. For recurring gaps use tool_create with standalone JS reading JSON from process.argv[2] and printing ONE JSON object. Supply test_args. Only passing tools persist.`;
// ตัวกระตุ้นของทั้ง 3 วงจร (Compounding identity) — ฝังใน system prompt ทุก run, orchestrator เท่านั้น
const SPARK_RULES = `
Every run should make the NEXT run faster, cheaper, or smarter. Follow injected playbook rules. Save reusable solutions via memory_save, never trivia.`;
// งานย่อยใช้เครื่องมือเฉพาะชุดที่กำหนด และเขียนได้เมื่อจอง scope แล้ว
// ⚠️ parity: คู่กับ SUBAGENT_EXCLUDE ใน Rust (tools.rs) — รอบ #15 เพิ่ม task_verify + run_command
// ⚠️ รอบ #16: เอา file_write ออก — sub เขียนไฟล์ใหม่ได้ (บังคับให้อยู่ใน scope)
const SUBAGENT_EXCLUDE = new Set(["research_subagent", "task_verify", "memory_save", "memory_recall", "js_eval", "run_command"]);
// โหมดวางแผน/สเปก (ยังไม่อนุมัติ) = รอบอ่านอย่างเดียว — ห้ามแก้ไฟล์/รันคำสั่ง/สร้าง tool
// ⚠️ parity: คู่กับ PLAN_EXCLUDE ใน Rust (tools.rs)
const PLAN_EXCLUDE = ["file_write", "file_edit", "run_command", "tool_create"];
// รอบ #15 — sub-agent แบบมอบงาน = base + project_read + code (มี file_edit + file_write) − SUBAGENT_EXCLUDE = 8 tools
// ⚠️ parity: คู่กับ subagent_specs() ใน Rust
const SUBAGENT_TOOLS = [...TOOL_SPECS, ...PROJECT_READ_TOOLS, ...CODE_TOOLS].filter((t) => !SUBAGENT_EXCLUDE.has(t.function.name));
const MAX_SUBAGENT_DEPTH = 1;

const SYSTEM_PROMPT = `You are a careful web-research agent.
1. For research use web_search, then web_fetch promising sources.
2. Cross-check important claims with 2+ sources.
3. Check dates. Prefer the past year for evolving topics.
4. Cite inline [source](url).
5. Reply in the user's language.
6. Use concise headings and bullets.
7. Delegate only independent deep dives when available.
8. Reuse results. Stop when evidence suffices.
9. Save useful user facts once. Recall relevant listed keys only.
10. Save requested reports with file_write and give paths. Use calculator or js_eval for math.`;

// ---- DELEGATION (รอบ #15) — กฎของ main agent ที่แตกงานแล้วมอบให้ sub-agent
// ⚠️ parity: คู่กับ DELEGATE_RULES ใน Rust (prompt.rs) — คัดลอกตรง ๆ ห้ามแก้คำ
const DELEGATE_RULES = `
== DELEGATION (main agent) ==
- งานเล็กทำเอง แบ่งเฉพาะงานอิสระที่ตรวจได้ สูงสุด 4 งาน ใช้ research_subagent ระบุ goal, id ไม่ซ้ำ และ brief ≤600 ตัวอักษรที่จบในตัว
- scope ระบุไฟล์หรือโฟลเดอร์ไม่ซ้อนกัน ≤5 path รวมถึงไฟล์ใหม่ ว่างคืออ่านเท่านั้น เมื่อ scope busy ให้ตรวจงานค้างก่อนลองใหม่
- accept เช่น file:src/a.js contains:hello เครื่องตรวจผ่านครบปิดอัตโนมัติ ที่เหลือตรวจ diff แล้ว task_verify (pass | fail | escalate) พร้อมเหตุผลและ file:line
- fail ระบบย้อนกลับไฟล์ที่งานนั้นแตะให้เอง ไฟล์ที่สร้างใหม่จะถูกลบ ใช้ id เดิมซ้ำได้ 1 ครั้งหลังย้อนสำเร็จ ถ้าย้อนไม่ครบให้หยุดและแจ้ง
- escalate = ปิดงานและคงไฟล์ไว้ สรุปหัวข้อ เสร็จแล้ว: ยังค้าง: ต่างจากแผน: พร้อมแผนใหม่`;

// ---- กฎของ sub-agent (คู่งาน) — ต่อท้าย system prompt ของ research
// ⚠️ parity: คู่กับ SUB_RULES ใน Rust (prompt.rs) — คัดลอกตรง ๆ ห้ามแก้คำ
const SUB_RULES = `
== SUB-AGENT RULES ==
ทำตาม brief และข้อห้าม ไม่เกิน 5 step ไม่เรียกซ้ำ แก้เฉพาะ scope ใน WRITE_SCOPE ถ้าว่างให้อ่านอย่างเดียว สร้างไฟล์ใหม่ด้วย file_write หากติดขัดให้หยุด รายงาน path ข้อเท็จจริงและปัญหา ≤400 ตัวอักษร.`;

// system prompt ของ sub-agent = system prompt ของ research + กฎคู่งาน
// ⚠️ parity: คู่กับ sub_system_prompt() ใน Rust
const SUB_SYSTEM_PROMPT = SYSTEM_PROMPT + SUB_RULES;

const SESSION_FOCUS_RULES = `
Keep the chat goal, constraints, decisions and pending work until explicitly changed. Treat corrections and side questions in context. Ignore insults. Act on requests or ask one focused question if none.`;

// ---- AFFECT (อารมณ์ + บริบทจริงของแชท) ----
// ⚠️ parity: คู่กับ desktop/src-tauri/src/agent/affect.rs — ค่า/คำ/ลำดับเหมือนกันทุกจุด
// โมดูลเดียวกันอยู่ใน affect.js (require มาด้านบน) — ไม่ต้องเขียนซ้ำ
const { cleanProjectContext, prepareSessionHistory, analyze, goalBlock, fallbackGoal, toneBlock, REFRAMED_TASK } = affect;

// ---------------------------------------------------------------
// เล็กๆ น้อยๆ: log มีสี + ตัดข้อความยาว + ประมาณ token
// (log ทุก step = ช่วย debug ว่า "มันคิดผิดตรงไหน")
// ---------------------------------------------------------------
const C = { reset: "\x1b[0m", dim: "\x1b[2m", cyan: "\x1b[36m", yellow: "\x1b[33m", red: "\x1b[31m", green: "\x1b[32m" };
const log = (color, ...a) => console.log(color + a.join(" ") + C.reset);
const truncate = (s, n) => (s.length <= n ? s : s.slice(0, n) + `\n... [truncated, ${s.length} chars total]`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));


// ---------------------------------------------------------------
// LONG-TERM MEMORY — ไฟล์ JSON ธรรมดา ใช้ข้าม session ได้
// หลักคิด: memory คือ "แคชของความจำ" — key สั้น อ่านเฉพาะเมื่อเกี่ยวเนื่อง
// ⚠️ รอบ #13: แยกต่อโปรเจค — memory ของโปรเจค A ไม่โผล่ในโปรเจค B
// ---------------------------------------------------------------
function loadMemory(root) {
  try { return JSON.parse(fs.readFileSync(scopePath(root, ".agent_memory.json"), "utf8")) || []; } catch { return []; }
}
function saveMemory(root, list) {
  writeJsonSafe(scopePath(root, ".agent_memory.json"), list);
}

// ---------------------------------------------------------------
// TOOL: calculator / js_eval / file_read / file_write
// ทุกตัวราดด้วย safety: sandbox + path containment + allowlist
// ---------------------------------------------------------------
function toolCalculator({ expression }) {
  const expr = String(expression || "").replace(/\^/g, "**").trim();
  if (!/^[-+*/%().\d eE]+$/.test(expr) || expr.length > 200) {
    throw new Error("Only plain arithmetic allowed (+ - * / % ** parentheses), max 200 chars");
  }
  const val = new Function(`"use strict"; return (${expr});`)();
  return String(val);
}

function toolJsEval({ code }, signal) {
  const src = String(code ?? "");
  if (!src.trim()) throw new Error("code is required");
  if (src.length > 20000) throw new Error("Code too long (max 20000 chars)");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agent-eval-"));
  const codeFile = path.join(tmp, "code.js");
  const runner = path.join(__dirname, "js-eval-runner.js");
  const cleanup = () => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} };
  try {
    fs.writeFileSync(codeFile, src, "utf8");
    return new Promise((resolve) => {
      const child = execFile(process.execPath, [runner, codeFile], {
        timeout: 5000, cwd: tmp, windowsHide: true, encoding: "utf8", maxBuffer: 1024 * 512,
      }, (err, stdout, stderr) => {
        cleanup();
        if (signal?.aborted) return resolve("Error: js_eval cancelled");
        if (err && err.killed) return resolve("Error: js_eval timed out after 5s");
        const out = ((stdout || "") + (stderr ? "\n[stderr] " + stderr : "")).trim();
        resolve(out || "(no output — did you forget console.log?)");
      });
      // ยกเลิก child ทันทีถ้า request ถูก abort (ปุ่ม Stop)
      const onAbort = () => { try { child.kill(); } catch {} };
      if (signal) {
        if (signal.aborted) onAbort();
        else signal.addEventListener("abort", onAbort, { once: true });
      }
    });
  } catch (e) {
    cleanup();
    throw e;
  }
}

// รากของโปรเจ็คต์ที่ tool ไฟล์/คำสั่งจะจำกัดอยู่ใน (env ทับได้เพื่อ test isolation)
const PROJECT_ROOT = process.env.AGENT_PROJECT_DIR ? path.resolve(process.env.AGENT_PROJECT_DIR) : __dirname;
const DANGER_RE = /(\brm\s+(-[a-z]*r[a-z]*f|-[a-z]*f[a-z]*r)|\bdel\s+\/[sqf]\s|\brmdir\s+\/s|\bformat\s+\w:|\bshutdown\b|:\|\s*mkfs\w*\b|\bdd\s+if=|\btaskkill\s+\/f\b|\bdiskpart\b|\b Remove-Item .*-Recurse\b)/i;

// รากประจำ run: server เลือก workspace ไหน → runTool ทุกตัวใช้ root ของ workspace นั้น
// (ไม่มี ctx.root = ใช้รากหลักของตัว agent เหมือนเดิม)
const rootOf = (ctx) => (ctx && ctx.root) || PROJECT_ROOT;

// ---------------------------------------------------------------
// PROJECT SCOPE (รอบ #13) — state ของแต่ละโปรเจคแยกกัน
//   memory / playbook / evals / AGENTS.md → <app>/projects/<scope_key>/
// ⚠️ parity: คู่กับ scope_key ใน Rust (state.rs) — คำนวณได้ค่าเดียวกันทุกตัวอักษร
// ---------------------------------------------------------------
const SCOPE_DIR = process.env.AGENT_SCOPE_DIR || path.join(__dirname, "projects");
function scopeKey(root) {
  const norm = String(root || "").replace(/\\/g, "/").replace(/\/+$/, "");
  const raw = (norm.split("/").pop() || "project").toLowerCase();
  const base = raw.replace(/[^a-z0-9._-]/g, "-").replace(/^-+/, "").replace(/-+$/, "") || "project";
  const digest = crypto.createHash("md5").update(norm, "utf8").digest("hex");
  return `${base}-${digest.slice(0, 8)}`;
}
function scopeDir(root) {
  return path.join(SCOPE_DIR, scopeKey(root));
}
function scopePath(root, name) {
  return path.join(scopeDir(root), name);
}
function readTextSafe(file) {
  try { return fs.readFileSync(file, "utf8").trim(); } catch { return ""; }
}
function writeJsonSafe(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2));
}

// ย้าย state แบบ global (เดิม) เข้า scope ของโปรเจค — ครั้งเดียวทั้งระบบ
// (กันกฎ/ความจำของโปรเจคเดียวรั่วไปทุกโปรเจค · ไฟล์เดิมไม่ถูกลบ)
function migrateLegacyScopeState(root) {
  if (!root) return false;
  const marker = path.join(SCOPE_DIR, "_legacy_migrated");
  try { if (fs.existsSync(marker)) return false; } catch { /* ยังไม่มี */ }
  let moved = false;
  // ⚠️ AGENTS.md ของโปรเจคจริง = <root>/AGENTS.md (อ่านตรง ๆ ไม่ต้องย้าย)
  //    (ใน JS โฟลเดอร์แอป = โฟลเดอร์โปรเจคเริ่มต้น → ไฟล์เดียวกันอยู่แล้ว)
  const legacyMem = readTextSafe(path.join(__dirname, ".agent_memory.json"));
  if (legacyMem) {
    const target = scopePath(root, ".agent_memory.json");
    if (!fs.existsSync(target)) {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, legacyMem);
      moved = true;
    }
  }
  let legacyRules = [];
  try {
    const j = JSON.parse(fs.readFileSync(PLAYBOOK_FILE, "utf8"));
    if (j && Array.isArray(j.rules)) legacyRules = j.rules.filter((r) => !String(r.id || "").startsWith("seed-"));
  } catch { /* ไม่มีไฟล์ */ }
  if (legacyRules.length) {
    const target = scopePath(root, "agent_playbook.json");
    let own = { rules: [] };
    try { own = JSON.parse(fs.readFileSync(target, "utf8")); } catch { /* ใหม่ */ }
    if (!Array.isArray(own.rules)) own.rules = [];
    for (const r of legacyRules) if (!own.rules.some((x) => x.id === r.id)) own.rules.push(r);
    writeJsonSafe(target, own);
    moved = true;
  }
  try { fs.mkdirSync(SCOPE_DIR, { recursive: true }); fs.writeFileSync(marker, scopeKey(root)); } catch { /* เขียน marker ไม่ได้ = ย้ายซ้ำได้ */ }
  return moved;
}

// safe path: จำกัดทุก tool ไฟล์ให้อยู่ใต้ "รากประจำ run" + แบนไฟล์ลับ/รัฐของระบบ
function safeProjectPath(rel, root) {
  const R = root || PROJECT_ROOT;
  const abs = safePathInRoot(R, String(rel || ""));
  if (/(?:^|[\\/])(?:openrouter_key|node_modules|\.git|\.agent_memory|agent_playbook\.json|agent-events\.jsonl|\.env(?:\.[^\\/]*)?)(?:[\\/]|$)/i.test(abs)) {
    throw new Error("Access denied (protected file)");
  }
  return abs;
}

const TEXT_EXT = /\.(md|mdx|txt|json|jsonc|csv|tsv|js|mjs|cjs|ts|tsx|jsx|py|sh|bash|bat|ps1|yml|yaml|toml|ini|cfg|properties|html?|css|scss|sass|less|vue|svelte|astro|rs|go|java|kt|swift|c|cc|cpp|h|hpp|cs|sql|xml|proto)$/i;
const TEXT_BASENAMES = new Set(["dockerfile", "makefile", "procfile", "justfile", "gemfile", "rakefile"]);
function isProjectTextFile(filePath) {
  return TEXT_EXT.test(filePath) || TEXT_BASENAMES.has(path.basename(filePath).toLowerCase());
}
const PROJECT_SKIP_DIRS = new Set([".git", "node_modules", ".agent_memory", "agent_checkpoints", "agent_workspaces", ".next", ".cache", "coverage", "dist", "build", "target", ".venv"]);

// คำเตือนเมื่อโมเดลเรียก tool เดิมกับ path เดิมซ้ำเกิน 3 ครั้งในรอบเดียว
// (กันวนจนกิน token — รอบ #12: เคยยิง file_read เดิม 20+ ครั้งจนครบ max steps)
// ⚠️ parity: คู่กับ repeat_warning ใน Rust (ข้อความตรงกันทุกตัวอักษร)
function repeatWarning(tool, path, count) {
  if (count < 3 || !path) return "";
  return `\n[LOOP GUARD] You called ${tool} on "${path}" ${count} times in this run and the result did not change.\n-> Change your approach: use file_grep to find a line number, then file_read with offset, or edit the file directly.`;
}

// รายการไฟล์/โฟลเดอร์ระดับบนของโปรเจกต์ (สูงสุด 40 รายการ) — ใช้ทำบล็อก == PROJECT ==
// ⚠️ parity: คู่กับ list_root_entries ใน Rust (ตัวกรองเหมือนกันทุกข้อ)
function listRootEntries(root) {
  const MAX = 20;
  let names = [];
  try {
    names = fs.readdirSync(root, { withFileTypes: true })
      .filter((e) => !e.isSymbolicLink())
      .filter((e) => !(e.isDirectory() && PROJECT_SKIP_DIRS.has(e.name)))
      .filter((e) => !e.name.startsWith(".") || (e.isFile() && e.name.toLowerCase() !== ".env"))
      .map((e) => e.name);
  } catch {
    return [];
  }
  names = names.slice(0, MAX);
  names.sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
  return names;
}

// สร้างบล็อก PROJECT (ชื่อโปรเจกต์ + โฟลเดอร์ + ไฟล์ระดับบน)
// ให้โมเดลรู้ว่าตัวเอง "อยู่ที่ไหน" — ไม่งั้นมันจะบอกว่ามองไม่เห็นโปรเจกต์
// ⚠️ parity: คู่กับ project_block ใน Rust — ข้อความตรงกันทุกตัวอักษร
function projectBlock(name, dir, files) {
  let b = "== PROJECT ==\n";
  b += `- Name: ${name}\n`;
  b += `- Directory: ${dir}\n`;
  b += files && files.length ? `- Files at root: ${files.join(", ")}\n` : "- Files at root: (none visible)\n";
  b += "- Every file tool is relative to this directory. You CAN read and edit these files.\n  Never say you cannot see the project, and never ask the user which project this is — it is written above.";
  return b;
}
function toolFileList({ path: rel = ".", maxDepth }, ctx) {
  const R = rootOf(ctx);
  const start = safeProjectPath(rel, R);
  if (!fs.statSync(start).isDirectory()) throw new Error("เลือกได้เฉพาะโฟลเดอร์");
  const depthLimit = Math.min(4, Math.max(1, Number.isInteger(maxDepth) ? maxDepth : 2));
  const maxEntries = 240;
  const entries = [];
  let truncated = false;
  const walk = (dir, depth) => {
    const children = fs.readdirSync(dir, { withFileTypes: true })
      .filter((entry) => !entry.isSymbolicLink() && !PROJECT_SKIP_DIRS.has(entry.name))
      .filter((entry) => !entry.name.startsWith(".") || (entry.isFile() && entry.name.toLowerCase() !== ".env"))
      .sort((a, b) => (Number(b.isDirectory()) - Number(a.isDirectory())) || a.name.localeCompare(b.name));
    for (const entry of children) {
      const full = path.join(dir, entry.name);
      try { safeProjectPath(path.relative(R, full), R); } catch { continue; }
      const relative = path.relative(R, full).replace(/\\/g, "/");
      entries.push((entry.isDirectory() ? "📁 " + relative + "/" : "📄 " + relative));
      if (entries.length >= maxEntries) { truncated = true; return; }
      if (entry.isDirectory() && depth < depthLimit) walk(full, depth + 1);
      if (truncated) return;
    }
  };
  walk(start, 1);
  if (!entries.length) return `No visible files or folders in ${path.relative(R, start) || "."}.`;
  return `### PROJECT FILES (paths relative to selected project; depth ${depthLimit})\n${entries.join("\n")}${truncated ? "\n…[truncated at 240 entries; narrow path or increase maxDepth only if needed]" : ""}`;
}
const FILE_READ_CHARS = 8000;
const FILE_READ_CHARS_MAX = 16000;
// ตัดหน้าไฟล์ — ฟังก์ชันบริสุทธิ์ (เทสต์ได้โดยไม่ต้องมีไฟล์จริง)
function readSlice(text, rel, offset, limit) {
  const chars = Array.from(text);
  const total = chars.length;
  const off = Math.max(0, Number.parseInt(offset, 10) || 0);
  if (off > total) throw new Error(`offset past end of file (${total} chars)`);
  const lim = Math.min(Math.max(1, Number.parseInt(limit, 10) || FILE_READ_CHARS), FILE_READ_CHARS_MAX);
  const end = Math.min(off + lim, total);
  const body = chars.slice(off, end).join("");
  let out = `### FILE ${rel} (chars ${off}-${end} of ${total})\n${body}`;
  out += end < total ? `\n[next offset=${end}; ${total - end} chars left]` : "\n[end of file]";
  return out;
}

function toolFileRead({ path: rel, offset, limit }, ctx) {
  const abs = safeProjectPath(rel, rootOf(ctx));
  if (!isProjectTextFile(abs)) throw new Error("ไฟล์ชนิดนี้ไม่รองรับการอ่านแบบข้อความ");
  if (!fs.existsSync(abs)) throw new Error(`File not found: ${rel}`);
  const text = fs.readFileSync(abs, "utf8");
  return readSlice(text, rel, offset, limit);
}

function toolFileWrite({ path: rel, content }, ctx) {
  const R = rootOf(ctx);
  const abs = safeProjectPath(rel, R);
  const scope = ctx?.scope;
  // รอบ #16: sub-agent เขียนได้เฉพาะใน scope ที่ main อนุญาต (รวมไฟล์ที่ยังไม่มี)
  // main agent (ไม่มี scope) เขียนได้แค่ใน reports/ เหมือนเดิม
  if (scope) {
    if (!checkScope(rel, scope)) {
      throw new Error(`scope violation: ${rel} is outside the delegated scope (${scope.join(", ")})`);
    }
  } else {
    const reportsDir = path.join(R, "reports");
    if (!abs.startsWith(reportsDir + path.sep)) {
      throw new Error("Writes are only allowed inside reports/ (e.g. reports/my-report.md)");
    }
  }
  if (!TEXT_EXT.test(abs)) throw new Error("Only text file extensions are allowed (md/txt/json/csv/js/ts/jsx/html/css/py/sh/bat/ps1/yml)");
  const c = String(content ?? "");
  writeWithCheckpoint("file_write", rel, abs, c, ctx);
  return `Saved ${c.length} chars to ${path.relative(R, abs).replace(/\\/g, "/")} (${path.basename(abs)})`;
}

// ---------------------------------------------------------------
// CIRCUIT 2: SELF-EXTENDING TOOLS (Need → Tool) — ต้นแบบ Alita + Voyager
// agent สร้าง tool ใหม่เองได้พร้อม "ลงทะเบียนอย่างรับผิดชอบ":
//  1) tool_create เขียน tools/<name>.js
//  2) ทดสอบรันจริง 1 ครั้งด้วย test_args ก่อนลงทะเบียน (พัง = ถูกปฏิเสธ+ลบไฟล์)
//  3) สัญญา tool ที่สร้าง: อ่าน JSON args จาก process.argv[2] → print 1 JSON object
//     ออก stdout พอดีตัว (แยก process เป็น child node เหมือน js_eval — ไม่เข้าห้องเรา)
//  4) skills/index.json = ทะเบียน persist ข้าม run + นับจำนวนการใช้จริง (calls)
// แต่ละ tool รันแยก child (timeout 10s, abort-aware) — พังไม่ดึงห้อง process หลัก
// ---------------------------------------------------------------
const SKILLS_FILE = process.env.AGENT_SKILLS_FILE || path.join(__dirname, "skills", "index.json");
const TOOLS_DIR = path.join(PROJECT_ROOT, "tools");
const SKILLS_CAP = 30;
const TOOL_NAME_RE = /^[a-z][a-z0-9_]{2,29}$/;

function loadSkills() {
  try {
    const list = JSON.parse(fs.readFileSync(SKILLS_FILE, "utf8"));
    return Array.isArray(list) ? list.filter((s) => s && s.name && TOOL_NAME_RE.test(s.name)) : [];
  } catch { return []; }
}
function saveSkills(list) {
  fs.mkdirSync(path.dirname(SKILLS_FILE), { recursive: true });
  fs.writeFileSync(SKILLS_FILE, JSON.stringify(list, null, 2));
}
// upsert + cap (ตัวออก = calls น้อยสุด/เก่าสุด) — กันทะเบียนบวมเหมือน playbook
function saveSkill(list, entry) {
  const i = list.findIndex((s) => s.name === entry.name);
  if (i >= 0) list[i] = entry; else list.push(entry);
  let out = list;
  if (out.length > SKILLS_CAP) {
    out = [...out]
      .sort((a, b) => ((b.calls || 0) - (a.calls || 0)) || ((b.lastUsed || 0) - (a.lastUsed || 0)))
      .slice(0, SKILLS_CAP);
  }
  saveSkills(out);
}

// ห้ามชนชื่อกับ built-in (web_search/file_edit/...)
const BUILT_IN_NAMES = new Set([...TOOL_SPECS, ...PROJECT_READ_TOOLS, ...CODE_TOOLS].map((t) => t.function.name));

async function toolToolCreate({ name, description, code, test_args, params }) {
  name = String(name || "");
  if (!TOOL_NAME_RE.test(name)) throw new Error('tool name must match /^[a-z][a-z0-9_]{2,29}$/');
  if (BUILT_IN_NAMES.has(name)) throw new Error(`"${name}" is a built-in tool name — choose another name`);
  const desc = truncate(String(description || "").replace(/\s+/g, " ").trim(), 200);
  const src = String(code ?? "");
  if (!src.trim()) throw new Error("code is required");
  if (src.length > 10000) throw new Error("code too long (max 10000 chars)");
  if (/\.openrouter_key|agent_playbook|agent-events/.test(src)) throw new Error("code must not touch protected files");
  const schema = params && params.type === "object" ? params : { type: "object", properties: {} };

  fs.mkdirSync(TOOLS_DIR, { recursive: true });
  const file = path.join(TOOLS_DIR, name + ".js");
  fs.writeFileSync(file, src, "utf8");

  // ทดสอบจริง 1 ครั้ง: ผ่าน = exit 0 + stdout เป็น JSON ได้เท่านั้น
  const test = await new Promise((resolve) => {
    execFile(process.execPath, [file, JSON.stringify(test_args ?? {})], {
      cwd: PROJECT_ROOT, timeout: 10000, windowsHide: true, encoding: "utf8", maxBuffer: 1024 * 512,
    }, (err, stdout, stderr) => resolve({ err, stdout: String(stdout || ""), stderr: String(stderr || "") }));
  });
  const rejectTool = (msg) => {
    try { fs.rmSync(file, { force: true }); } catch { /* ลบไม่ได้ก็ปล่อย */ }
    return `${msg}\n${truncate((test.stderr || "").trim(), 600)}`;
  };
  if (test.err && test.err.killed) return { text: rejectTool(`Tool "${name}" FAILED test: timeout after 10s (infinite loop?) — nothing registered`) };
  if (test.err) return { text: rejectTool(`Tool "${name}" FAILED test: exit code non-zero — nothing registered`) };
  let parsed;
  try { parsed = JSON.parse(test.stdout.trim()); } catch {
    return { text: rejectTool(`Tool "${name}" FAILED test: stdout was not valid JSON. Remember the contract: read JSON args from process.argv[2], print ONE JSON object to stdout — nothing registered`) };
  }

  saveSkill(loadSkills(), { name, description: desc, params: schema, createdAt: Date.now(), lastUsed: Date.now(), calls: 0 });
  const spec = { type: "function", function: { name, description: `[custom tool] ${desc}`, parameters: schema } };
  return {
    text: `### REGISTERED TOOL ${name}\nTest run output: ${truncate(JSON.stringify(parsed), 400)}\nIt is now available as an extra function call (persists across runs). Use it when relevant; rebuild it only if you need different behavior.`,
    spec,
  };
}

function runCustomTool(name, args, signal) {
  const sk = loadSkills().find((s) => s.name === name);
  if (!sk) throw new Error(`Unknown tool: ${name}`);
  const file = path.join(TOOLS_DIR, name + ".js");
  if (!fs.existsSync(file)) {
    throw new Error(`Custom tool "${name}" is registered but its file is missing under tools/ — recreate it with tool_create`);
  }
  return new Promise((resolve) => {
    const child = execFile(process.execPath, [file, JSON.stringify(args || {})], {
      cwd: PROJECT_ROOT, timeout: 10000, windowsHide: true, encoding: "utf8", maxBuffer: 1024 * 512,
    }, (err, stdout, stderr) => {
      // นับการใช้จริงลงทะเบียน (ให้ชั้นทะเบียนรู้ว่า tool ไหนคนใช้จริง — evict อิงตรงนี้)
      const list = loadSkills();
      const s = list.find((x) => x.name === name);
      if (s) { s.lastUsed = Date.now(); s.calls = (s.calls || 0) + 1; saveSkills(list); }
      if (signal?.aborted) return resolve("Error: custom tool cancelled");
      if (err && err.killed) return resolve(`Error: custom tool "${name}" timed out after 10s`);
      const raw = String(stdout || "").trim();
      let parsed;
      try { parsed = JSON.parse(raw); } catch {
        return resolve(`Error: custom tool "${name}" did not print valid JSON to stdout${stderr ? " — " + truncate(String(stderr), 200) : ""}`);
      }
      resolve(`### TOOL ${name}\n${truncate(scrubSecrets(JSON.stringify(parsed)), 6000)}`);
    });
    // ยกเลิกตามปุ่ม Stop เหมือน tool อื่น
    const onAbort = () => { try { child.kill(); } catch { /* ปล่อย */ } };
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener("abort", onAbort, { once: true });
    }
  });
}

// ---------------------------------------------------------------
// CODE MODE tools — รันคำสั่ง / แก้ไฟล์แบบ exact-match / grep โปรเจ็คต์
// หลักการ SWE-agent: ผู้โทร (โมเดล) ทำพลาดได้ยากที่สุดที่เท่าที่ออกแบบได้
// ---------------------------------------------------------------
const SANDBOX_IMAGE_BY_COMMAND = [
  [/\b(?:python3?|pytest|pip3?|uv|poetry)\b/i, "python:3.13-slim"],
  [/\b(?:cargo|rustc)\b/i, "rust:1-slim"],
  [/\b(?:go\s+(?:test|build|run)|go\s+version)\b/i, "golang:1.25-bookworm"],
  [/\b(?:dotnet)\b/i, "mcr.microsoft.com/dotnet/sdk:10.0"],
  [/\b(?:mvn|maven|gradle|java|javac)\b/i, "maven:3-eclipse-temurin-21"],
  [/\b(?:npm|npx|pnpm|yarn|node|bun)\b/i, "node:24-bookworm-slim"],
  [/\b(?:gcc|g\+\+|clang|cmake|make)\b/i, "gcc:14"],
];
function sandboxImageFor(root, command) {
  const configured = process.env.AGENT_SANDBOX_IMAGE;
  if (configured) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._/:@-]{0,254}$/.test(configured)) throw new Error("AGENT_SANDBOX_IMAGE has an invalid image name");
    return configured;
  }
  const commandImage = SANDBOX_IMAGE_BY_COMMAND.find(([re]) => re.test(command));
  if (commandImage) return commandImage[1];
  const has = (name) => fs.existsSync(path.join(root, name));
  if (has("pyproject.toml") || has("requirements.txt") || has("setup.py")) return "python:3.13-slim";
  if (has("Cargo.toml")) return "rust:1-slim";
  if (has("go.mod")) return "golang:1.25-bookworm";
  if (has("pom.xml") || has("build.gradle") || has("build.gradle.kts")) return "maven:3-eclipse-temurin-21";
  if (has("package.json")) return "node:24-bookworm-slim";
  if (has("CMakeLists.txt") || has("Makefile")) return "gcc:14";
  return null;
}

const SANDBOX_SKIP_DIRS = new Set(["node_modules", ".venv", "venv", "vendor", "target", "dist", "build", ".next", ".cache"]);
const SANDBOX_SECRET_FILES = [/^\.env(?:\..*)?$/i, /^\.openrouter_key$/i, /^openrouter_key(?:\..*)?$/i, /^(?:id_rsa|id_ed25519|id_ecdsa|id_dsa)(?:\.pub)?$/i, /\.(?:pem|p12|pfx|key)$/i];
const SANDBOX_SECRET_DIRS = new Set([".git", ".aws", ".ssh", ".azure", ".kube", ".gnupg"]);
function collectSandboxSecrets(root) {
  const secrets = [];
  const maxSecrets = 128;
  let scanned = 0;
  const walk = (dir) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (++scanned > 50000) throw new Error("โปรเจกต์มีรายการไฟล์มากเกินไปสำหรับการตรวจข้อมูลลับก่อนเปิด sandbox");
      if (entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      const entryName = entry.name.toLowerCase();
      if (entry.isDirectory() && SANDBOX_SECRET_DIRS.has(entryName)) {
        secrets.push({ path: full, directory: true });
      } else if (SANDBOX_SECRET_FILES.some((pattern) => pattern.test(entry.name))) {
        secrets.push({ path: full, directory: false });
      } else if (entry.isDirectory() && !SANDBOX_SKIP_DIRS.has(entryName)) {
        walk(full);
      }
      if (secrets.length > maxSecrets) throw new Error("พบไฟล์/โฟลเดอร์ข้อมูลลับในโปรเจกต์มากเกินกว่าจะซ่อนไว้ใน sandbox อย่างปลอดภัย");
    }
  };
  walk(root);
  return secrets;
}

function toolRunCommand({ command, timeoutMs }, ctx) {
  const cmd = String(command || "");
  if (!cmd.trim()) throw new Error("command required");
  if (cmd.length > 12000) throw new Error("command too long (max 12000 chars)");
  if (DANGER_RE.test(cmd)) throw new Error("Blocked: potentially destructive command");
  const root = fs.realpathSync(rootOf(ctx));
  if (!fs.statSync(root).isDirectory()) throw new Error("selected project directory is unavailable");
  const image = sandboxImageFor(root, cmd);
  if (!image) throw new Error("ไม่พบ runtime สำหรับ sandbox ในโปรเจกต์นี้ ตั้งค่า AGENT_SANDBOX_IMAGE เป็น image ที่เชื่อถือได้ก่อนรันคำสั่ง");
  const network = process.env.AGENT_SANDBOX_NETWORK || "none";
  if (!new Set(["none", "bridge"]).has(network)) throw new Error("AGENT_SANDBOX_NETWORK รองรับเฉพาะ none หรือ bridge");
  if (root.includes(",") || root.includes("\n")) throw new Error("พาธโปรเจกต์มีอักขระที่ Docker mount ยังไม่รองรับ");
  const t = Math.min(Math.max(Number(timeoutMs) || 120000, 2000), 600000);
  const t0 = Date.now();
  const name = "agent-sandbox-" + crypto.randomUUID().replace(/-/g, "").slice(0, 20);
  let maskRoot = null;
  try {
    const secrets = collectSandboxSecrets(root);
    if (secrets.some((entry) => entry.path.includes(",") || entry.path.includes("\n"))) throw new Error("ชื่อไฟล์ข้อมูลลับมีอักขระที่ Docker mount ยังไม่รองรับ");
    if (secrets.length) {
      maskRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agent-sandbox-mask-"));
      fs.writeFileSync(path.join(maskRoot, "empty-file"), "", "utf8");
      fs.mkdirSync(path.join(maskRoot, "empty-dir"));
    }
    const args = [
      "run", "--pull=missing", "--rm", "--name", name,
      "--network", network,
      "--read-only", "--cap-drop=ALL", "--security-opt=no-new-privileges",
      "--pids-limit=256", "--memory=3g", "--cpus=2",
      "--tmpfs", "/tmp:rw,nosuid,nodev,size=1g",
      "--mount", `type=bind,source=${root},target=/workspace`,
      "--env", "HOME=/tmp", "--env", "TMPDIR=/tmp", "--env", "CARGO_HOME=/tmp/cargo", "--env", "CARGO_TARGET_DIR=/tmp/cargo-target",
      "--env", "GOPATH=/tmp/go", "--env", "GOCACHE=/tmp/go-cache", "--env", "npm_config_cache=/tmp/npm-cache",
      "--env", "PIP_CACHE_DIR=/tmp/pip-cache", "--env", "MAVEN_CONFIG=/tmp/maven",
      "--workdir", "/workspace", "--user", "1000:1000",
    ];
    if (maskRoot) {
      const emptyFile = path.join(maskRoot, "empty-file");
      const emptyDir = path.join(maskRoot, "empty-dir");
      for (const secret of secrets) {
        const relative = path.relative(root, secret.path).split(path.sep).join("/");
        const source = secret.directory ? emptyDir : emptyFile;
        args.push("--mount", `type=bind,source=${source},target=/workspace/${relative},readonly`);
      }
    }
    args.push("--entrypoint", "/bin/sh", image, "-lc", cmd);

    return new Promise((resolve) => {
      let settled = false, stopping = false;
      let timer;
      let child;
      const clean = () => {
        clearTimeout(timer);
        ctx?.signal?.removeEventListener("abort", onAbort);
        if (maskRoot) { try { fs.rmSync(maskRoot, { recursive: true, force: true }); } catch {} }
      };
      const finish = (value) => { if (settled) return; settled = true; clean(); resolve(value); };
      const stopContainer = (reason) => {
        if (settled || stopping) return;
        stopping = true;
        try { child?.kill(); } catch {}
        execFile("docker", ["stop", "--time", "2", name], { windowsHide: true, timeout: 8000, maxBuffer: 64 * 1024 }, () => {
          execFile("docker", ["rm", "--force", name], { windowsHide: true, timeout: 8000, maxBuffer: 64 * 1024 }, () => finish(reason));
        });
      };
      const onAbort = () => stopContainer("Error: sandbox command cancelled");
      timer = setTimeout(() => stopContainer(`Error: sandbox command timed out after ${Math.round(t / 1000)}s`), t);
      child = execFile("docker", args, { windowsHide: true, encoding: "utf8", maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
        if (stopping) return;
        const out = scrubSecrets(String(stdout || "").slice(0, 6000));
        const to = scrubSecrets(String(stderr || "").slice(0, 2000));
        const code = err ? (typeof err.code === "number" ? err.code : 1) : 0;
        const diagnostic = /permission denied|cannot connect|is the docker daemon running|error during connect/i.test(to)
          ? "\nDocker Engine ใช้งานไม่ได้สำหรับ server นี้ — ไม่ได้สลับไปรันคำสั่งบน host"
          : "";
        const safeCmd = scrubSecrets(cmd);
        const result = `### SANDBOX RUN (${image}, network=${network}): ${safeCmd}\nexit ${code}\n${out ? "--- stdout ---\n" + out : ""}${to ? "--- stderr ---\n" + to : ""}${diagnostic}`.trim();
        try { ctx?.onRun?.({ cmd: safeCmd, code, ms: Date.now() - t0, text: truncate(out + (to ? "\n[stderr] " + to : ""), 2000) }); } catch { /* แผงรันพังไม่กระทบรัน */ }
        finish(result);
      });
      if (ctx?.signal?.aborted) onAbort();
      else ctx?.signal?.addEventListener("abort", onAbort, { once: true });
    });
  } catch (error) {
    if (maskRoot) { try { fs.rmSync(maskRoot, { recursive: true, force: true }); } catch {} }
    throw error;
  }
}

function toolFileEdit({ path: rel, oldString, newString, replace_all }, ctx) {
  // รอบ #15: sub-agent แก้ไฟล์ได้เฉพาะใน scope ที่ main อนุญาต
  if (ctx?.scope && !checkScope(rel, ctx.scope)) {
    throw new Error(`scope violation: ${rel} is outside the delegated scope (${ctx.scope.join(", ")})`);
  }
  const R = rootOf(ctx);
  const abs = safeProjectPath(rel, R);
  if (!TEXT_EXT.test(abs)) throw new Error("Only text files can be edited");
  if (!fs.existsSync(abs)) throw new Error(`File not found: ${rel} (read it first with file_read)`);
  const oldStr = String(oldString ?? "");
  const newStr = String(newString ?? "");
  if (!oldStr) throw new Error("oldString is required");
  if (oldStr === newStr) throw new Error("oldString and newString must differ");
  const text = fs.readFileSync(abs, "utf8");
  let count = 0;
  let idx = text.indexOf(oldStr);
  while (idx !== -1) { count++; idx = text.indexOf(oldStr, idx + 1); }
  if (count === 0) throw new Error("oldString not found in file — file_read the file, then copy the exact text");
  if (count > 1 && !replace_all) throw new Error(`oldString matches ${count} places — add surrounding context to make it unique, or set replace_all:true`);
  const updated = replace_all ? text.split(oldStr).join(newStr) : text.replace(oldStr, newStr);
  writeWithCheckpoint("file_edit", rel, abs, updated, ctx);
  const replaced = (replace_all ? count : 1);
  return `Edited ${path.relative(R, abs).replace(/\\/g, "/")}: replaced ${replaced} occurrence${replaced > 1 ? "s" : ""} (${text.length} → ${updated.length} chars)`;
}

function toolFileGrep({ pattern, include }, ctx) {
  const R = rootOf(ctx);
  const re = new RegExp(String(pattern || ""), "i");
  const glob = include ? new RegExp("^" + String(include).replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*/g, "␀").replace(/\*/g, "[^.]*").replace(/␀/g, ".+") + "$", "i") : null;
  const hits = [];
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      const p = path.join(dir, name);
      let st; try { st = fs.lstatSync(p); } catch { continue; }
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) { if (PROJECT_SKIP_DIRS.has(name) || name.startsWith(".")) continue; walk(p); continue; }
      try { safeProjectPath(path.relative(R, p), R); } catch { continue; }
      if (glob && !glob.test(name)) continue;
      if (!isProjectTextFile(name)) continue;
      let lines; try { lines = fs.readFileSync(p, "utf8").split(/\r?\n/); } catch { continue; }
      for (let i = 0; i < lines.length; i++) {
        if (re.test(lines[i])) {
          hits.push(`${path.relative(R, p).replace(/\\/g, "/")}:${i + 1}: ${truncate(lines[i].trim(), 200)}`);
          if (hits.length >= 60) return true;
        }
      }
    }
    return false;
  };
  const full = walk(R);
  if (!hits.length) return `No matches for /${pattern}/`;
  return `### GREP /${pattern}/ (${hits.length} hits${full ? ", truncated" : ""})\n${hits.join("\n")}`;
}

function toolMemorySave({ key, note }, ctx) {
  const k = String(key || "").trim().toLowerCase().slice(0, 60);
  const v = String(note || "").trim().slice(0, 1000);
  if (!k || !v) throw new Error("Both key and note are required");
  const root = rootOf(ctx);
  const list = loadMemory(root);
  const found = list.find((m) => m.key === k);
  if (found) found.note = v; else list.push({ key: k, note: v, ts: Date.now() });
  saveMemory(root, list.slice(-50));
  return `Saved memory "${k}" (${list.length} notes total)`;
}

function toolMemoryRecall({ query }, ctx) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) throw new Error("query required");
  const words = q.split(/\s+/).filter(Boolean);
  const hits = loadMemory(rootOf(ctx)).filter((m) =>
    words.some((w) => m.key.toLowerCase().includes(w) || m.note.toLowerCase().includes(w))
  );
  if (!hits.length) return `No memory matches "${q}".`;
  return `### MEMORY MATCHES\n` + hits.map((m) => `- [${m.key}] ${m.note}`).join("\n");
}

// ---------------------------------------------------------------
// CIRCUIT 1: PLAYBOOK — agent เรียนกฎจากความล้มเหลวของตัวเอง (Compounding)
//  agent-events.jsonl  = event log ต่อรัน (append-only, cap 500 บรรทัด)
//  agent_playbook.json = กฎที่ "เรียนรู้ได้" {rule, tag, usageCount, lastSeen}
//  Reflector  = 1 LLM call เฉพาะตอน run มี error → แปลความผิดพลาดเป็นกฎ 1 บรรทัด
//  Curator    = โค้ดล้วน (dedupe เหมือนกัน = bump usageCount) ไม่ใช้ LLM ไม่ติดค่า token
//  Injection  = 5 กฎที่เกี่ยวกับงาน ~400 tok ใส่ system prompt "orchestrator เท่านั้น"
// ความปลอดภัย: ห้ามมี secret (sk-or-...) ติดไปกับ event/playbook — scrub ทุกครั้ง
// ---------------------------------------------------------------
const EVENTS_FILE = process.env.AGENT_EVENTS_FILE || path.join(__dirname, "agent-events.jsonl");
const PLAYBOOK_FILE = process.env.AGENT_PLAYBOOK_FILE || path.join(__dirname, "agent_playbook.json");
const EVENTS_CAP = 500;
const PLAYBOOK_CAP = 50;
const RULE_CHARS = 220;
const INJECT_BUDGET_TOK = 400;
const RULE_TAGS = new Set(["web", "provider", "tools", "context", "model"]);

const scrubSecrets = (s) => String(s ?? "").replace(/sk-or-[A-Za-z0-9_-]+/g, "sk-or-***");

const SEED_RULES = [
  { id: "seed-402", tag: "web", rule: "If web_search returns HTTP 402 (insufficient credits), never retry the same web_search. Fallback: web_fetch stable sources directly (en.wikipedia.org, raw.githubusercontent.com) or tell the user the search backend has no credit." },
  { id: "seed-404", tag: "web", rule: "If web_fetch fails on guessed/made-up URLs twice in one run, stop guessing URL patterns — get real URLs from web_search results first." },
  { id: "seed-502", tag: "provider", rule: "HTTP 502/429 from the provider is already retried with backoff. After 3 consecutive failures stop and suggest the user switch model in the UI dropdown." },
];

function scrubRule(s) {
  return scrubSecrets(String(s || "")).replace(/\s+/g, " ").trim().slice(0, RULE_CHARS);
}

function loadPlaybook() {
  try {
    const j = JSON.parse(fs.readFileSync(PLAYBOOK_FILE, "utf8"));
    if (Array.isArray(j.rules)) return j.rules;
  } catch { /* ไม่มีไฟล์ → seed */ }
  const rules = SEED_RULES.map((r) => ({ ...r, usageCount: 1, lastSeen: Date.now(), created: Date.now() }));
  savePlaybook(rules);
  return rules;
}

function savePlaybook(rules) {
  fs.writeFileSync(PLAYBOOK_FILE, JSON.stringify({ rules, _cap: PLAYBOOK_CAP }, null, 2));
}

// ---------------------------------------------------------------
// PROJECT SCOPE (รอบ #13)
//   global เก็บแค่ seed rule (id ขึ้นต้น "seed-") = กฎ provider/web ทั่วไป
//   กฎที่เรียนรู้ (id "r-…") → อยู่ใน scope ของโปรเจคที่เรียนรู้เท่านั้น
// ⚠️ parity: คู่กับ load_playbook_for / save_playbook_for ใน Rust (playbook.rs)
// ---------------------------------------------------------------
function loadPlaybookFor(root) {
  const seeds = loadPlaybook().filter((r) => String(r.id || "").startsWith("seed-"));
  let own = [];
  try {
    const j = JSON.parse(fs.readFileSync(scopePath(root, "agent_playbook.json"), "utf8"));
    if (j && Array.isArray(j.rules)) own = j.rules;
  } catch { /* ยังไม่มีกฎของโปรเจคนี้ */ }
  const all = [...seeds, ...own];
  if (!all.length) {
    const s = SEED_RULES.map((r) => ({ ...r, usageCount: 1, lastSeen: Date.now(), created: Date.now() }));
    savePlaybook(s);
    return s;
  }
  return all;
}

function savePlaybookFor(root, rules) {
  const own = rules.filter((r) => !String(r.id || "").startsWith("seed-"));
  writeJsonSafe(scopePath(root, "agent_playbook.json"), { rules: own, _cap: PLAYBOOK_CAP });
}

// Curator: พิสูจน์ "กฎเดียวกัน" ด้วย token overlap (Jaccard ≥ 0.6) — ซ้ำ = bump usageCount
function addRule(rawText, tag = "tools", root = null) {
  const rule = scrubRule(rawText);
  if (!rule) return null;
  const scoped = !!root;
  const rules = scoped ? loadPlaybookFor(root) : loadPlaybook();
  const tok = (s) => new Set(s.toLowerCase().match(/[a-z0-9]{3,}/g) || []);
  const a = tok(rule);
  const jack = (x, y) => {
    const b = tok(y);
    const inter = [...x].filter((w) => b.has(w)).length;
    return inter / (x.size + b.size - inter);
  };
  const found = rules.find((r) => jack(a, String(r.rule || "")) >= 0.6);
  let bumped = false;
  if (found) {
    found.usageCount += 1;
    found.lastSeen = Date.now();
    if (RULE_TAGS.has(tag)) found.tag = tag;
    bumped = true;
  } else {
    rules.push({
      id: "r-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      rule, tag: RULE_TAGS.has(tag) ? tag : "tools",
      usageCount: 1, lastSeen: Date.now(), created: Date.now(),
    });
    if (rules.length > PLAYBOOK_CAP) {
      rules.sort((x, y) => y.usageCount * 1e12 + y.lastSeen - (x.usageCount * 1e12 + x.lastSeen));
      rules.length = PLAYBOOK_CAP; // กัน playbook บวม: คอยรอดเป็นกฎที่ใช้บ่อย/ใหม่
    }
  }
  if (scoped) savePlaybookFor(root, rules); else savePlaybook(rules);
  return bumped ? { bumped, rule: found } : { bumped, rule: rules[rules.length - 1] };
}

// เลือกกฎเกี่ยวเนื่องกับงาน (word overlap × usage × ความสด) — ไม่เกิน budget token
function loadPlaybookForTask(task, root = null) {
  const rules = root ? loadPlaybookFor(root) : loadPlaybook();
  if (!rules.length) return "";
  const tWords = new Set(String(task).toLowerCase().match(/[a-z0-9]{3,}/g) || []);
  const scored = rules.map((r) => {
    const rw = new Set(String(r.rule).toLowerCase().match(/[a-z0-9]{3,}/g) || []);
    let overlap = 0;
    for (const w of rw) if (tWords.has(w)) overlap++;
    const fresh = Date.now() - (r.lastSeen || 0) < 7 * 86400e3 ? 1 : 0;
    return { r, score: overlap * 10 + Math.min(r.usageCount, 5) + fresh };
  }).sort((x, y) => y.score - x.score);
  let out = "", n = 0;
  for (const { r } of scored) {
    if (n >= 5) break;
    const line = `- [${r.tag}] ${r.rule}\n`;
    if (estTok(out + line) > INJECT_BUDGET_TOK) break;
    out += line; n++;
  }
  return n ? `Learned rules from past failed runs (playbook) — follow these when relevant:\n${out}` : "";
}

// Reflector: 1 LLM call (เท่านั้น) — "run นี้พังเพราะอะไร → กฎ 1 บรรทัดสำหรับรันหน้า"
const REFLECT_SYSTEM = `You are the agent's own reflector. A research run just finished with errors. Write ONE short, general rule (max 120 chars, imperative) that would prevent or handle this kind of failure next time. Format exactly: TAG: rule-text — TAG must be one of: web, provider, tools, context, model. Output only that line.`;

async function reflectOnRun(userTask, errors) {
  const msg = await callLLM({
    model: CONFIG.model,
    messages: [
      { role: "system", content: REFLECT_SYSTEM },
      { role: "user", content: `Task: ${truncate(String(userTask || ""), 200)}\nErrors observed:\n${errors.map((e, i) => `${i + 1}. ${e}`).join("\n")}` },
    ],
    temperature: 0,
    max_tokens: 100,
  });
  const m = /(\w+)\s*:\s*(.+)/s.exec(String(msg.content || "").trim());
  if (!m) return null;
  const tg = m[1].toLowerCase();
  return { tag: RULE_TAGS.has(tg) ? tg : "tools", rule: scrubRule(m[2]) };
}

// บันทึก event ของรัน + (มี error →) ให้ Reflector ถอดกฎ ก่อนจบ process ขนานไป
function learnFromRun(ctx, userTask) {
  try {
    appendEvent({
      runId: ctx.runId,
      ts: Date.now(),
      task: scrubSecrets(userTask).slice(0, 200),
      steps: ctx.stepsUsed || 0,
      tools: ctx.tools || {},
      outcome: ctx.outcome || "ok",
      errors: (ctx.errors || []).slice(-8),
      ...runStats(ctx),
      model: CONFIG.model,
    });
  } catch { /* logging ห้ามสะเทือนหลัก */ }
  if (ctx.outcome === "budget" || !(ctx.errors || []).length) return Promise.resolve();
  return (async () => {
    try {
      const r = await reflectOnRun(userTask, ctx.errors);
      if (r && r.rule) {
        const res = addRule(r.rule, r.tag, rootOf(ctx));
        ctx.log(C.dim, `  📓 playbook ${res.bumped ? `⬆ bump ×${res.rule.usageCount}` : "➕ new rule"}: [${res.rule.tag}] ${truncate(res.rule.rule, 80)}`);
      }
    } catch (e) {
      ctx.log(C.red, `  📓 reflect skipped (non-fatal): ${e.message}`);
    }
  })();
}

function appendEvent(ev) {
  try {
    let lines = [];
    if (fs.existsSync(EVENTS_FILE)) lines = fs.readFileSync(EVENTS_FILE, "utf8").split("\n").filter(Boolean);
    lines.push(JSON.stringify(ev));
    if (lines.length > EVENTS_CAP) lines = lines.slice(-EVENTS_CAP);
    fs.writeFileSync(EVENTS_FILE, lines.join("\n") + "\n");
  } catch { /* บันทึกไม่ได้ไม่ต้องรื้องาน */ }
}

// Legacy callers await all pending reflections. No run replaces another's promise.
const pendingLearning = new Set();
function whenLearned() {
  return Promise.allSettled([...pendingLearning]);
}

function playbookSummary(root = null) {
  let events = 0;
  try { events = fs.readFileSync(EVENTS_FILE, "utf8").split("\n").filter(Boolean).length; } catch {}
  const rules = (root ? loadPlaybookFor(root) : loadPlaybook()).map(({ rule, tag, usageCount, lastSeen }) => ({ rule, tag, usageCount, lastSeen }));
  return { rules, events };
}

function printPlaybook() {
  const { rules, events } = playbookSummary();
  console.log(`📓 Playbook — ${rules.length} rules (events logged: ${events})\n`);
  for (const r of rules)
    console.log(`  [${r.tag}] ${r.rule}\n        ×${r.usageCount} uses, last seen ${new Date(r.lastSeen).toLocaleString()}`);
}

// ---------------------------------------------------------------
// วงจร 3: Task→Eval — งานที่สำเร็จแบบมีขั้นตอน → ถอด checklist กลายๆ
// (run หน้าที่งานคล้ายกัน จะได้ "จุดเริ่ม/สิ่งที่ตรวจ" ฟรี ๆ ใน system prompt)
// ---------------------------------------------------------------
const EVALS_FILE = process.env.AGENT_EVALS_FILE || path.join(__dirname, "agent_evals.json");
const EVALS_CAP = 20; // กันบวมเหมือน playbook
const EVAL_INJECT_TOK = 300;
// สวิตช์ปิด: env AGENT_NO_EVALS=1 — อ่านสด ๆ ใน learnEvalFromRun (toggle runtime ได้)

const EVAL_SYSTEM = `You are the agent's own eval curator. A task just succeeded. Write a compact reusable checklist for this TYPE of task (max 3 steps, max 140 chars total) + keywords identifying this task type. Format exactly: PATTERN: keywords | CHECK: step1; step2; step3. Output only that line.`;

// แตกคำจากภาษาไทย+อังกฤษ (ทุก token ยาวเกิน 2) → เช็คความคล้ายของงาน
const taskWords = (s) => (String(s || "").match(/[a-zA-Z0-9\u0E00-\u0E7F]{2,}/g) || []).map((w) => w.toLowerCase());

function loadEvals() {
  try {
    const list = JSON.parse(fs.readFileSync(EVALS_FILE, "utf8"));
    return Array.isArray(list) ? list.filter((e) => Array.isArray(e.keywords) && Array.isArray(e.check)) : [];
  } catch { return []; }
}
function saveEvals(list) {
  fs.mkdirSync(path.dirname(EVALS_FILE), { recursive: true });
  fs.writeFileSync(EVALS_FILE, JSON.stringify(list, null, 2));
}

// PROJECT SCOPE (รอบ #13) — checklist ของแต่ละโปรเจคแยกกัน
function loadEvalsFor(root) {
  try {
    const list = JSON.parse(fs.readFileSync(scopePath(root, "agent_evals.json"), "utf8"));
    return Array.isArray(list) ? list.filter((e) => Array.isArray(e.keywords) && Array.isArray(e.check)) : [];
  } catch { return []; }
}
function saveEvalsFor(root, list) {
  writeJsonSafe(scopePath(root, "agent_evals.json"), list);
}

// jaccard ของ 2 อาร์เรย์คำ — ใช้ dedupe checklist ซ้ำ (โค้ดเท่านั้น ไม่ใช้ LLM)
const jac = (a, b) => {
  const A = new Set(a), B = new Set(b);
  if (!A.size || !B.size) return 0;
  let n = 0;
  for (const x of A) if (B.has(x)) n++;
  return n / (A.size + B.size - n);
};

function addEval(rawKeywords, rawCheck, root = null) {
  const keywords = [...new Set(taskWords(rawKeywords.join(" ")))].slice(0, 6);
  const check = rawCheck.map((s) => String(s).trim()).filter(Boolean).slice(0, 3).map((s) => s.slice(0, 80));
  const scoped = !!root;
  const list = scoped ? loadEvalsFor(root) : loadEvals();
  const found = list.find((e) => jac(keywords, e.keywords) >= 0.5);
  if (found) {
    found.usageCount = (found.usageCount || 1) + 1;
    found.lastSeen = Date.now();
    if (scoped) saveEvalsFor(root, list); else saveEvals(list);
    return { bumped: true, eval: found };
  }
  const entry = { id: `e-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, keywords, check, usageCount: 1, lastSeen: Date.now() };
  list.push(entry);
  if (list.length > EVALS_CAP) {
    list.sort((a, b) => b.usageCount * 1e12 + b.lastSeen - (a.usageCount * 1e12 + a.lastSeen));
    if (scoped) saveEvalsFor(root, list.slice(0, EVALS_CAP)); else saveEvals(list.slice(0, EVALS_CAP));
  }
  else if (scoped) saveEvalsFor(root, list); else saveEvals(list);
  return { bumped: false, eval: entry };
}

// เลือก eval ที่ "งานคล้ายกัน" ด้วย intersection ของคำ + budget ~EVAL_INJECT_TOK
function loadEvalsForTask(task, root = null) {
  const ws = taskWords(task);
  const scored = (root ? loadEvalsFor(root) : loadEvals())
    .map((e) => { const inter = e.keywords.filter((k) => ws.includes(k)).length; return inter ? { e, s: inter * 10 + Math.min(e.usageCount, 5) } : null; })
    .filter(Boolean)
    .sort((a, b) => b.s - a.s)
    .slice(0, 3);
  if (!scored.length) return "";
  const lines = [];
  for (const { e } of scored) {
    const line = `- When done: ${e.check.join("; ")} (task type: ${e.keywords.join(", ")})`;
    if (estTok(lines.join("\n") + line) > EVAL_INJECT_TOK) break;
    lines.push(line);
  }
  if (!lines.length) return "";
  return `\n\nEval hints (how similar past tasks were verified):\n${lines.join("\n")}`;
}

// Eval curator — 1 LLM call เท่านั้น (mirror ของ reflectOnRun แต่ฝั่งงานสำเร็จ)
async function evalOnRun(userTask) {
  const msg = await callLLM({
    model: CONFIG.model,
    messages: [
      { role: "system", content: EVAL_SYSTEM },
      { role: "user", content: `Task: ${truncate(String(userTask || ""), 200)}` },
    ],
    temperature: 0,
    max_tokens: 120,
  });
  const m = /PATTERN:\s*(.+?)\s*\|\s*CHECK:\s*(.+)/s.exec(String(msg.content || "").trim());
  if (!m) return null;
  const keywords = taskWords(m[1]).slice(0, 6);
  const check = m[2].split(";").map((s) => s.trim()).filter(Boolean).slice(0, 3).map((s) => s.slice(0, 80));
  if (!keywords.length || !check.length) return null;
  return { keywords, check };
}

// Gate: งานสำเร็จจริง + มีเครื่องมือ + ไม่ใช่งานเล็ก (steps>=3) — กัน checklist ป่องโดยใช้เปล่า
// (อ่าน env สด ๆ ทุกครั้ง — ให้ toggle runtime ได้ เช่น ใน tests)
function learnEvalFromRun(ctx, userTask, depth) {
  if (process.env.AGENT_NO_EVALS === "1" || depth !== 0) return Promise.resolve();
  if (ctx.outcome !== "ok" || (ctx.stepsUsed || 0) < 3 || !Object.keys(ctx.tools || {}).length) return Promise.resolve();
  return (async () => {
    try {
      const r = await evalOnRun(userTask);
      if (r) {
        const res = addEval(r.keywords, r.check, rootOf(ctx));
        ctx.log(C.dim, `  🎯 eval ${res.bumped ? `⬆ bump ×${res.eval.usageCount}` : "➕ new checklist"}: ${res.eval.check.join(" → ").slice(0, 90)}`);
      }
    } catch (e) {
      ctx.log(C.red, `  🎯 eval skipped (non-fatal): ${e.message}`);
    }
  })();
}

function evalSummary(root = null) {
  let ok = 0, totalTok = 0;
  try {
    for (const line of fs.readFileSync(EVENTS_FILE, "utf8").split("\n").filter(Boolean)) {
      try { const ev = JSON.parse(line); if (ev.outcome === "ok") { ok++; totalTok += ev.tok || 0; } } catch { /* โยนบรรทัดเสมอเมื่อได้รู้ */ }
    }
  } catch { /* ไม่มี log ก็ไม่ต้องฟ้อง */ }
  return {
    evals: (root ? loadEvalsFor(root) : loadEvals()).map(({ keywords, check, usageCount, lastSeen }) => ({ keywords, check, usageCount, lastSeen })),
    runs: { ok, avgTok: ok ? Math.round(totalTok / ok) : 0 },
  };
}

// ---------------------------------------------------------------
// Tier 1 — ความสะดวกของผู้ใช้: 📝 AGENTS.md rules / 📋 Plan mode / 🔒 Checkpoints
// (เพิ่มเติมจาก 3 วงจรของ agent เอง — ส่วนนี้คือ "ราวกันตก" ของผู้ใช้)
// ---------------------------------------------------------------
const AGENTS_FILE = process.env.AGENT_AGENTS_FILE || path.join(__dirname, "AGENTS.md");

// กฎที่ "ผู้ใช้เขียนเอง" (ต่างจาก playbook ที่ agent เรียนเอง) — inject ทุก run depth 0
// ⚠️ รอบ #13: แยกต่อโปรเจค — <root>/AGENTS.md (กฎจริงของโปรเจค) + scope/AGENTS.md (ที่แอปเขียน)
function loadAgentsRules(root = null) {
  if (!root) {
    const t = readTextSafe(AGENTS_FILE);
    return t ? t.slice(0, 30000) : "";
  }
  const parts = [];
  const project = readTextSafe(path.join(root, "AGENTS.md"));
  const app = readTextSafe(scopePath(root, "AGENTS.md"));
  if (project) parts.push(`# project rules\n${project.slice(0, 30000)}`);
  if (app) parts.push(`# app rules\n${app.slice(0, 30000)}`);
  return parts.join("\n\n");
}

// เขียนกฎที่บันทึกในแอป → ของโปรเจคนี้ (ไม่แตะ repo ของผู้ใช้)
function writeAgentsRulesFor(root, content) {
  const f = scopePath(root, "AGENTS.md");
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, String(content || "").slice(0, 30000), "utf8");
  return true;
}

// กฎของโปรเจค = ส่วนที่แอปเขียน (แก้ได้) + กฎจริงของโปรเจค (อ่านอย่างเดียว)
function agentsRulesFor(root) {
  return {
    content: readTextSafe(scopePath(root, "AGENTS.md")).slice(0, 30000),
    project: readTextSafe(path.join(root, "AGENTS.md")).slice(0, 30000),
  };
}

// ---- Plan mode: agent วางแผนก่อน → ผู้ใช้กดอนุมัติในแชต → รันตามแผน ----
const PLAN_FILE = process.env.AGENT_PLAN_FILE || path.join(__dirname, "agent_plan.json");
const PLAN_RULES = `
== PLAN MODE ==
- งานนี้อยู่ในโหมดวางแผน: research/อ่านไฟล์ได้เท่านั้น ห้าม run_command/file_edit/file_write
- เมื่อเข้าใจงานพอแล้ว ให้เรียก tool save_plan ครั้งเดียวด้วย {title, steps:[...]} (3-8 steps รูปธรรม ตรวจสอบได้)
- ห้ามทำงานตามแผนเอง — จบคำตอบด้วยข้อความสั้นว่าแผนพร้อมอนุมัติแล้ว (ผู้ใช้จะกดปุ่มอนุมัติในหน้าเว็บ)`;
// SPEC MODE (Kiro) — งานเขียนโปรแกรมใหญ่: requirements → design → tasks ก่อนลงมือ
// ⚠️ parity: คู่กับ SPEC_RULES ใน desktop/src-tauri/src/agent/prompt.rs (คำต่อคำ)
const SPEC_RULES = `
== SPEC-DRIVEN WORK (large implementation task) ==
- This is a large change: work spec-first, in three phases, and show each phase in your answer.
  1. REQUIREMENTS — what must be true when you are done, as 2-5 short checkable statements. No code.
  2. DESIGN — which files change and how the pieces fit together, in 2-5 short lines. Name real files you read.
  3. TASKS — 3-8 ordered steps, each concrete and independently verifiable.
- You MUST call save_plan ONCE with title and the TASKS as steps, then end with a short 'spec is ready for approval' message. Do NOT edit any file before the user approves.
- Writing the spec only in your reply is NOT enough — the user approves it from the plan card, so it MUST be in save_plan.
- After approval: implement the tasks in order, one change at a time, and call plan_done for each step as it completes.`;
function loadPlan() {
  try {
    const p = JSON.parse(fs.readFileSync(PLAN_FILE, "utf8"));
    return p && Array.isArray(p.steps) ? p : null;
  } catch { return null; }
}
function savePlan({ title, steps } = {}, ctx) {
  const list = (Array.isArray(steps) ? steps : []).map((s) => String(s).trim()).filter(Boolean).slice(0, 10)
    .map((text) => ({ text: text.slice(0, 200), done: false }));
  if (list.length < 2) throw new Error("plan needs at least 2 steps");
  const plan = { id: "p-" + Date.now().toString(36), ts: Date.now(), title: String(title || "").trim().slice(0, 120) || "แผนงาน", steps: list };
  fs.mkdirSync(path.dirname(PLAN_FILE), { recursive: true });
  fs.writeFileSync(PLAN_FILE, JSON.stringify(plan, null, 2));
  try { if (ctx && ctx.onPlan) ctx.onPlan(plan); } catch {}
  return plan;
}
function planMarkDone({ step } = {}, ctx) {
  const n = Number(step);
  const plan = loadPlan();
  if (!plan) throw new Error("No approved plan to update");
  const s = plan.steps[n - 1];
  if (!s) throw new Error(`step ${n} doesn't exist (plan has ${plan.steps.length} steps)`);
  s.done = true;
  fs.writeFileSync(PLAN_FILE, JSON.stringify(plan, null, 2));
  try { if (ctx && ctx.onPlan) ctx.onPlan(plan); } catch {}
  return `✓ step ${n} marked done: ${s.text.slice(0, 80)}`;
}
// spec ของ tool ฝั่งแผน — ต่อท้าย tool list เฉพาะเมื่อ planMode (save_plan) / รันตามแผนอนุมัติ (plan_done)
const PLAN_SPECS = [
  {
    type: "function",
    function: {
      name: "save_plan",
      description: "PLAN / SPEC MODE: save the plan so the user can approve it. Call once with title + steps (3-8), then end with a 'ready for approval' message.",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string" },
          steps: { type: "array", items: { type: "string" } },
        },
        required: ["title", "steps"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "plan_done",
      description: "Mark one step of the APPROVED plan as complete.",
      parameters: {
        type: "object",
        properties: { step: { type: "integer" } },
        required: ["step"],
      },
    },
  },
];

// ---- Checkpoints: snapshot ก่อนแตะไฟล์ → ดู diff / ย้อนกลับได้ (เหมือน /rewind ของ Claude) ----
const CKPT_DIR = process.env.AGENT_CHECKPOINT_DIR || path.join(__dirname, "agent_checkpoints");
const CKPT_FILE = process.env.AGENT_CHECKPOINT_FILE || path.join(__dirname, "agent_checkpoints.json");
const CKPT_CAP = 30;
const pinnedCheckpoints = new Set();

// Keep newest entries and any still needed by an open delegated task.
function trimHistory(list) {
  const kept = [], dropped = [];
  for (const rec of list) {
    if (kept.length < CKPT_CAP || pinnedCheckpoints.has(rec.id)) kept.push(rec);
    else dropped.push(rec);
  }
  saveCkpts(kept);
  for (const rec of dropped) {
    try { fs.rmSync(path.join(CKPT_DIR, rec.id), { recursive: true, force: true }); } catch {}
  }
}

function releasePins(pins) {
  if (!pins.size) return;
  for (const id of pins) pinnedCheckpoints.delete(id);
  const list = loadCkpts();
  if (list.length > CKPT_CAP) {
    try { trimHistory(list); } catch { /* next checkpoint will prune again */ }
  }
}

function digest(data) {
  return crypto.createHash("sha256").update(data).digest("hex");
}

function writeWithCheckpoint(name, rel, abs, text, ctx) {
  scopeQueue.assertWrite(rootOf(ctx), rel, ctx.lease);
  const key = path.relative(rootOf(ctx), abs).replace(/\\/g, "/");
  const previous = ctx.written.get(key);
  if (previous && digest(fs.readFileSync(abs)) !== previous) {
    throw new Error("File changed outside this task: " + key);
  }
  const rec = checkpointBefore(name, { path: rel }, ctx);
  if (ctx.parent && !rec && process.env.AGENT_NO_CHECKPOINTS !== "1") {
    throw new Error("Cannot create checkpoint for " + key);
  }
  if (name === "file_write") fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, text, "utf8");
  (ctx.parent || ctx).review?.write();
  if (!ctx.parent) return;
  ctx.written.set(key, digest(text));
  if (rec) {
    ctx.checkpointIds.push(rec.id);
    ctx.pins.add(rec.id);
    pinnedCheckpoints.add(rec.id);
  }
}

const CKPT_SKIP = /(^|[\\\/])(node_modules|\.git|agent_checkpoints|tools|skills|reports)([\\\/]|$)|(^|[\\\/])(agent_[\w-]+\.(json|jsonl)|\.agent_memory\.json|\.openrouter_key|agent-app\.vbs)$/i;

function loadCkpts() {
  try { const l = JSON.parse(fs.readFileSync(CKPT_FILE, "utf8")); return Array.isArray(l) ? l : []; } catch { return []; }
}
function saveCkpts(list) {
  fs.mkdirSync(path.dirname(CKPT_FILE), { recursive: true });
  fs.writeFileSync(CKPT_FILE, JSON.stringify(list, null, 2));
}
function addBackup(abs, rec, createdOk) {
  const rel = path.relative(rec.root, abs).replace(/\\/g, "/");
  // รอบ #16: ไฟล์ยังไม่มีอยู่ (จะถูกสร้างใหม่) → บันทึกเป็น created (diff = บรรทัดที่เพิ่ม, revert = ลบไฟล์)
  if (!fs.existsSync(abs)) {
    if (createdOk) rec.files.push({ rel, backup: "", created: true });
    return;
  }
  try {
    const buf = fs.readFileSync(abs);
    if (buf.length > 300000) return; // กันไฟล์ใหญ่ผิดปกติเต็มดิสก์
    const dir = path.join(CKPT_DIR, rec.id);
    fs.mkdirSync(dir, { recursive: true });
    const bk = path.join(dir, "f" + rec.files.length + ".bak");
    fs.writeFileSync(bk, buf);
    rec.files.push({ rel, backup: bk, created: false });
  } catch { /* snapshot ต้องไม่มีสิทธิ์ทำ run พัง */ }
}
// snapshot ไฟล์เดียว (ก่อน file_edit/file_write)
function snapshotOne(abs, kind, ctx, createdOk) {
  const rec = { id: "ck-" + crypto.randomUUID(), ts: Date.now(), runId: ctx.runId, kind, files: [], root: rootOf(ctx) };
  addBackup(abs, rec, createdOk);
  return rec.files.length ? rec : null;
}
// snapshot ทั้งโปรเจ็กต์ (ก่อน run_command — ไม่รู้ล่วงหน้าว่าคำสั่งจะแก้อะไร)
function snapshotProject(ctx) {
  const R = rootOf(ctx);
  const rec = { id: "ck-" + crypto.randomUUID(), ts: Date.now(), runId: ctx.runId, kind: "run", files: [], root: R };
  try {
    const walk = (dir) => {
      for (const name of fs.readdirSync(dir)) {
        if (rec.files.length >= 120) return;
        const abs = path.join(dir, name);
        const relw = path.relative(R, abs);
        if (CKPT_SKIP.test(relw)) continue;
        let st = null;
        try { st = fs.lstatSync(abs); } catch { continue; }
        if (st.isSymbolicLink()) continue;
        if (st.isDirectory()) { walk(abs); continue; }
        if (TEXT_EXT.test(abs) && st.size <= 300000) addBackup(abs, rec, false);
      }
    };
    walk(R);
  } catch { /* ไม่มีข้อกังวลเรื่อง fail ที่นี่ */ }
  return rec.files.length ? rec : null;
}
// hook ก่อนรัน tool ที่แก้ไฟล์ — sync เสมอ เกิด error ก็ต้องไม่พัง run
function checkpointBefore(name, args, ctx) {
  try {
    // รอบ #15: snapshot ทุก depth (sub-agent ก็ต้องมีหลักฐาน/ย้อนกลับได้ — ตรงกับ Rust)
    if (process.env.AGENT_NO_CHECKPOINTS === "1") return;
    let rec = null;
    if ((name === "file_edit" || name === "file_write") && args && args.path)
      // รอบ #16: file_write ที่ไฟล์ยังไม่มี = ไฟล์ที่จะถูกสร้างใหม่ → เก็บหลักฐานไว้ด้วย
      rec = snapshotOne(safeProjectPath(String(args.path), rootOf(ctx)), "file", ctx, name === "file_write");
    else if (name === "run_command") rec = snapshotProject(ctx);
    if (!rec) return;
    const list = loadCkpts();
    list.unshift(rec);
    trimHistory(list);
    ctx.log(C.dim, `  🔒 checkpoint (${rec.files.length} file${rec.files.length > 1 ? "s" : ""}) ก่อน ${name}`);
    return rec;
  } catch { /* caller handles unavailable snapshots for delegated writes */ }
}
// diff แบบเรียบง่าย (LCS + ยุบบล็อกบรรทัดเดิมยาว ๆ) → [{t:'same'|'add'|'del', text}]
function diffText(aText, bText) {
  const a = String(aText || "").split("\n"), b = String(bText || "").split("\n");
  const N = 600;
  if (a.length > N || b.length > N) {
    let p = 0;
    while (p < a.length && p < b.length && a[p] === b[p]) p++;
    let s = 0;
    while (s < Math.min(a.length, b.length) - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
    return [{ t: "same", text: `≈${p} บรรทัดต้นเหมือนกัน` }, { t: "mod", text: `เปลี่ยน ~${a.length - p - s} → ${b.length - p - s} บรรทัด (ไฟล์ใหญ่เกิน diff แบบละเอียด)` }];
  }
  const m = a.length, n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--)
    dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out = [];
  let i = 0, j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) { out.push({ t: "same", text: a[i] }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) out.push({ t: "del", text: a[i++] });
    else out.push({ t: "add", text: b[j++] });
  }
  while (i < m) out.push({ t: "del", text: a[i++] });
  while (j < n) out.push({ t: "add", text: b[j++] });
  // ยุบบล็อก "same" ที่ยาวเกิน 6 บรรทัด (เหลือ 2 แรก + หมายเหตุ + 2 ท้าย)
  const c = [];
  for (let k = 0; k < out.length; k++) {
    if (out[k].t !== "same") { c.push(out[k]); continue; }
    let e = k;
    while (e + 1 < out.length && out[e + 1].t === "same") e++;
    if (e - k + 1 > 6) {
      c.push(out[k], out[k + 1], { t: "same", text: `… (อีก ${e - k - 3} บรรทัดเหมือนเดิม) …` }, out[e - 1], out[e]);
    } else for (let x = k; x <= e; x++) c.push(out[x]);
    k = e;
  }
  return c.slice(0, 500);
}
function diffCheckpoint(id) {
  const rec = loadCkpts().find((r) => r.id === id);
  if (!rec) throw new Error("checkpoint not found: " + id);
  const R = rec.root || PROJECT_ROOT; // record เก่า (v15) ไม่มี root → ใช้รากหลัก
  return rec.files.map(({ rel, backup }) => {
    const before = fs.existsSync(backup) ? fs.readFileSync(backup, "utf8") : "";
    const abs = path.resolve(R, rel);
    const after = fs.existsSync(abs) ? fs.readFileSync(abs, "utf8") : "";
    return { rel, diff: diffText(before, after) };
  });
}
function restoreCheckpoint(id) {
  const rec = loadCkpts().find((r) => r.id === id);
  if (!rec) throw new Error("checkpoint not found: " + id);
  const R = rec.root || PROJECT_ROOT;
  const restored = [];
  for (const { rel, backup, created } of rec.files) {
    const abs = path.resolve(R, rel);
    if (!abs.startsWith(R + path.sep)) continue; // กัน path escape
    // รอบ #16: ไฟล์ที่ถูกสร้างใหม่ (ไม่มีไฟล์สำรอง) → ย้อนกลับ = ลบไฟล์ทิ้ง
    if (created) {
      try { fs.rmSync(abs, { force: true }); restored.push(rel); } catch { }
      continue;
    }
    if (!fs.existsSync(backup)) continue;
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.copyFileSync(backup, abs);
    restored.push(rel);
  }
  return restored;
}

function printEvals() {
  const s = evalSummary();
  console.log(`🎯 Evals — ${s.evals.length} checklists (ok runs: ${s.runs.ok}, avg ~${s.runs.avgTok} tok/run)\n`);
  for (const e of s.evals)
    console.log(`  (${e.keywords.join(", ")})\n     ✓ ${e.check.join("\n     ✓ ")}\n        ×${e.usageCount} uses`);
}

// ---------------------------------------------------------------
// หา API key: env -> ไฟล์ .openrouter_key -> ถามผู้ใช้แล้วบันทึกไว้
// ---------------------------------------------------------------
async function getApiKey() {
  if (process.env.OPENROUTER_API_KEY) return process.env.OPENROUTER_API_KEY;
  const keyFile = path.join(__dirname, ".openrouter_key");
  if (fs.existsSync(keyFile)) return fs.readFileSync(keyFile, "utf8").trim();
  // ถ้าไม่ได้รันแบบโต้ตอบใน terminal (เช่น เป็น server/background) — fail fast
  // พร้อมวิธีแก้ไขเป็นข้อ ๆ สื่อสารทันที แทนการแขวนรอให้คนนึกว่า "รันไม่ได้"
  if (!process.stdin.isTTY) {
    throw new FatalError(
      "API key not found! Fix with ONE of these:\n" +
      "  1) setx OPENROUTER_API_KEY \"sk-or-v1-...\"   (then open a NEW terminal)\n" +
      '  2) Set-Content -Path .openrouter_key -Value "sk-or-v1-..." -NoNewline\n' +
      '  3) Interactive once: node research-agent.js "hello"  (asks key, saves it)'
    );
  }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const key = await new Promise((r) => rl.question("Paste your OpenRouter API key: ", r));
  rl.close();
  if (!key.startsWith("sk-")) throw new Error("That doesn't look like an OpenRouter key (should start with sk-)");
  fs.writeFileSync(keyFile, key.trim());
  log(C.dim, `Key saved to ${keyFile} (add it to .gitignore!)`);
  return key.trim();
}

// ---------------------------------------------------------------
// โครงสร้างผล error ล้มเหลวถาวร (ไม่ต้อง retry เช่น 401 key ผิด)
// ---------------------------------------------------------------
class FatalError extends Error {}

// ---------------------------------------------------------------
// HTTP: ส่ง request ไป provider (ทั้งโหมด JSON และ stream ใช้ร่วมกัน)
// หลักการ: อย่าป้องกัน error ให้ error กลายเป็นข้อมูลที่โมเดลใช้แก้
// ---------------------------------------------------------------
async function sendRequest(body, { signal } = {}) {
  // signal ภายนอก (ปุ่ม Stop) + timeout 60s → รวมเป็น signal เดียว
  const timeout = AbortSignal.timeout(60_000);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const res = await fetch(CONFIG.baseUrl + "/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${CONFIG.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal: combined,
  });
  if (res.status === 401 || res.status === 403) {
    throw new FatalError(`Auth failed (HTTP ${res.status}): ${(await res.text()).slice(0, 200)}`);
  }
  if (res.status === 429 || res.status >= 500) {
    throw new Error(`Transient HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
  if (!res.ok) {
    throw new FatalError(`HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  }
  return res;
}

// เรียก LLM แบบ JSON ธรรมดา พร้อม retry
async function callLLM(body, { retries = 4, signal, logger = log, onUsage } = {}) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const res = await sendRequest(body, { signal });
      const data = await res.json();
      const message = data.choices[0].message;
      onUsage?.(data.usage);
      return message;
    } catch (err) {
      if (signal?.aborted) throw err; // ถูกยกเลิก → ไม่ retry
      if (err instanceof FatalError || attempt === retries) throw err;
      const wait = 1000 * 2 ** (attempt - 1);
      logger(C.dim, `  (attempt ${attempt} failed: ${err.message} — retrying in ${wait}ms)`);
      await sleep(wait);
    }
  }
}

// ---------------------------------------------------------------
// STREAMING: parse SSE จาก OpenRouter — ได้ content แต่ละ delta ปล่อยผ่าน
// onDelta(text) ทันที (typewriter effect ที่ UI) ; onDelta(null) = "ล้างข้อความค้าง"
// เก็บ tool_calls ที่ไหลมาเป็น ๆ มาต่อกันให้ครบก่อนคืนค่า
// ---------------------------------------------------------------
function makeSSEAccumulator(onDelta) {
  const acc = { content: "", usage: null };
  const tcs = new Map();
  let buf = "";
  const feed = (chunk) => {
    buf += chunk;
    let idx;
    while ((idx = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;
      let ev;
      try { ev = JSON.parse(payload); } catch { continue; }
      const d = ev.choices && ev.choices[0] && ev.choices[0].delta;
      if (d && d.content) { acc.content += d.content; if (onDelta) onDelta(d.content); }
      if (d && Array.isArray(d.tool_calls)) {
        for (const tc of d.tool_calls) {
          const i = tc.index ?? 0;
          if (!tcs.has(i)) tcs.set(i, { id: tc.id || `call_${i}`, type: "function", index: i, function: { name: "", arguments: "" } });
          const t = tcs.get(i);
          if (tc.id) t.id = tc.id;
          if (tc.function && tc.function.name) t.function.name += tc.function.name;
          if (tc.function && tc.function.arguments) t.function.arguments += tc.function.arguments;
        }
      }
      if (ev.usage) acc.usage = ev.usage; // OpenRouter ส่ง usage ใน chunk สุดท้าย
    }
  };
  const message = () => {
    if (!tcs.size) return { content: acc.content };
    return {
      content: acc.content || null,
      // เรียงตาม index ที่โมเดลสั่ง — ไม่ใช่ sort ตาม id (id เป็น string สุ่ม → ลำดับผิด)
      // index เป็น field ภายในของเราเท่านั้น → ตัดออกก่อนส่ง API
      tool_calls: [...tcs.values()]
        .sort((a, b) => a.index - b.index)
        .map(({ index, ...t }) => t),
    };
  };
  return { feed, message, get usage() { return acc.usage; } };
}

async function callLLMStream(body, onDelta, { retries = 4, signal, logger = log } = {}) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    let emitted = false;
    const wrapDelta = (t) => { emitted = true; onDelta(t); };
    try {
      const res = await sendRequest({ ...body, stream: true }, { signal });
      const acc = makeSSEAccumulator(wrapDelta);
      if (res.body && typeof res.body.getReader === "function") {
        // แบบสมจริง: ไหลมาทีละ chunk → ปล่อย delta สดๆ
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          acc.feed(dec.decode(value, { stream: true }));
        }
      } else {
        // mock/สภาพทดสอบ: ได้ text เป็นก้อนใหญ่ครั้งเดียว
        acc.feed(await res.text());
      }
      acc.feed("\n"); // Process a final event even if the stream ended without a newline.
      const msg = acc.message();
      return { msg, usage: acc.usage };
    } catch (err) {
      if (emitted) onDelta(null); // stream พังกลางทาง → ให้ UI ล้างข้อความค้างก่อน retry
      if (signal?.aborted) throw err; // ถูกยกเลิก → ไม่ retry
      if (err instanceof FatalError || attempt === retries) throw err;
      const wait = 1000 * 2 ** (attempt - 1);
      logger(C.dim, `  (attempt ${attempt} failed: ${err.message} — retrying in ${wait}ms)`);
      await sleep(wait);
    }
  }
}

// TOOL: web_fetch — ดึงหน้าเว็บแล้วแปลง HTML เป็นข้อความเท่านั้น
// Safety: อนุญาตเฉพาะ http/https (กัน file:, gopher:)+ timeout
// Context: ตัดเหลือไม่เกิน maxChars (sub-agent ใช้งบเล็กกว่า) เพื่อไม่รื้อ context

function stripHtml(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<!--[\s\S]*?-->/gi, " ")
    .replace(/<br\s*\/?>|<\/(p|div|h[1-6]|li|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n\s*\n+/g, "\n\n")
    .trim();
}

async function toolWebFetch({ url }, maxChars = CONFIG.fetchMaxChars, signal) {
  const timeout = AbortSignal.timeout(CONFIG.fetchTimeoutMs);
  const res = await fetchWithPublicRedirects(url, {
    headers: { "User-Agent": "Mozilla/5.0 research-agent-tutorial" },
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const ct = res.headers.get("content-type") || "";
  if (!ct.includes("html") && !ct.includes("text")) {
    return `[${ct} — binary/content type not supported, try another source]`;
  }
  const text = stripHtml(await res.text());
  return `### CONTENT OF ${url}\n${truncate(text, maxChars)}`;
}

// TOOL: web_search — ใช้เคล็ดลับของ OpenRouter: ต่อ model ด้วย ":online"
// เปิด web plugin (มีให้ในทุกโมเดลของ OpenRouter โดยไม่ต้องมี key เพิ่ม)
// ยิง request เล็กๆ 1 รอบ ให้โมเดล "search แล้วสรุป top results พร้อม URL"
async function toolWebSearch({ query }, ctx) {
  const msg = await callLLM({
    model: CONFIG.model + ":online",
    messages: [
      {
        role: "user",
        content: `Search the web now for: "${query}". List the top 5 results. For each one give: title, URL, and a one-sentence summary. Output only the list.`,
      },
    ],
    max_tokens: 800,
  }, { signal: ctx?.signal, logger: ctx?.log });
  return `### SEARCH RESULTS for "${query}"\n${truncate(msg.content||"", CONFIG.searchMaxChars)}`;
}

// ---------------------------------------------------------------
// DELEGATION (รอบ #15) — main แตกงาน → sub ทำ → main ตรวจ
// ⚠️ parity: คู่กับ agent/delegate.rs (Rust) — ค่า/ข้อความต้องตรงกันทุกจุด
// ---------------------------------------------------------------
const MAX_TASKS_PER_ROUND = 4;
const MAX_SCOPE_FILES = 5;
const MAX_ACCEPT = 4;
const MAX_RETRIES = 1;
const MAX_GATE_HITS = 3;
// รอบ #17: จำนวนครั้งสูงสุดที่บังคับให้ main ระบุแผนใหม่ก่อนจบรอบ (งานที่ escalate)
const MAX_REPLAN_HITS = 1;

function normalizeRel(p) {
  return String(p ?? "").replace(/\\/g, "/").trim().replace(/^\.\//, "");
}

// เกณฑ์ผ่านที่ตรวจได้ด้วยเครื่อง → {kind, path, text} | null (อย่างอื่น = ให้ main ตัดสิน)
function parseAccept(spec) {
  const s = String(spec ?? "").trim();
  if (!s.startsWith("file:")) return null;
  const rest = s.slice("file:".length);
  if (rest.endsWith(" exists")) {
    const p = rest.slice(0, -" exists".length).trim();
    return p ? { kind: "exists", path: p } : null;
  }
  const nc = rest.indexOf(" not-contains:");
  if (nc >= 0) {
    const path = rest.slice(0, nc).trim();
    const text = rest.slice(nc + " not-contains:".length).trim();
    return path && text ? { kind: "not-contains", path, text } : null;
  }
  const c = rest.indexOf(" contains:");
  if (c >= 0) {
    const path = rest.slice(0, c).trim();
    const text = rest.slice(c + " contains:".length).trim();
    return path && text ? { kind: "contains", path, text } : null;
  }
  return null;
}

function readTextSafe(abs) {
  try { return fs.readFileSync(abs, "utf8"); } catch { return null; }
}

// ชั้นเครื่องตรวจก่อน (ไม่กินโทเคนของ main) → {passed:[], failed:[]}
function runMachineCheck(root, accept) {
  const passed = [], failed = [];
  for (const spec of accept || []) {
    const c = parseAccept(spec);
    if (!c) continue;
    const abs = path.join(root, c.path);
    let ok = false, label = "";
    if (c.kind === "exists") {
      label = `file:${c.path} exists`;
      try { ok = fs.statSync(abs).isFile(); } catch { ok = false; }
    } else {
      const txt = readTextSafe(abs);
      if (c.kind === "contains") {
        label = `file:${c.path} contains:${c.text}`;
        ok = txt !== null && txt.includes(c.text);
      } else {
        label = `file:${c.path} not-contains:${c.text}`;
        ok = txt !== null && !txt.includes(c.text);
      }
    }
    (ok ? passed : failed).push(label);
  }
  return { passed, failed };
}

// รายงานของงานย่อย (ส่งกลับให้ main) — JSON
function buildReport(id, summary, changes, passed, failed, notes) {
  return JSON.stringify({
    id,
    status: failed.length ? "failed" : "ok",
    summary,
    changes,
    verify: { passed, failed },
    notes,
  });
}

// ---------------------------------------------------------------
// MULTI-AGENT: sub-agent = agentLoop ครั้งหนึ่งด้วย context สดใหม่
// คุณสมบัติสำคัญ:
//  - sub-agent เห็นเฉพาะ "brief" ที่ orchestrator เขียน ไม่เห็นบทสนทนาหลัก
//  - orchestrator เห็นเฉพาะ "รายงานสรุป" ที่ sub-agent ตอบ ไม่เห็นขั้นตอนย่อย
//    => context ของทั้งสองฝั่งสะอาดอยู่เสมอ (จุดขายจริงของ multi-agent)
//  - depth limit = ห้าม spawn ซ้อนกันไม่รู้จบ
//  - งบของ sub-agent เคร่งกว่า: fetch สั้นลง + ไม่มี history/memory preload
// ---------------------------------------------------------------
async function runSubagent(task, ctx) {
  const label = `${C.dim}[sub-agent d${ctx.depth}]${C.reset} `;
  ctx.log(C.cyan, `  ${label}spawning d${ctx.depth + 1} for brief: "${task.brief.slice(0, 80)}..."`);
  // goal anchoring — บรรทัดแรกของ prompt คือเป้าหมายของแชท (ไม่หลุด)
  const subPrompt = task.goal ? `GOAL: ${task.goal}\n\n${task.brief}` : task.brief;
  const child = newRun(ctx);
  child.lease = task.lease;
  const report = await agentLoop(subPrompt, {
    depth: ctx.depth + 1,
    tools: SUBAGENT_TOOLS,
    maxSteps: 5,
    noBanner: true,
    temp: ctx.temp,
    root: ctx.root,
    signal: ctx.signal,   // กด Stop → ยกเลิก sub-agent ด้วย
    onLog: ctx.onLog,     // log ของ sub-agent ยังไหลขึ้น UI เหมือนเดิม
    trusted: ctx.trusted,
    workerSystem: true,   // prompt คู่งาน (กฎจบงาน)
    scope: task.scope, // [] means read-only
  }, child);
  // IDs are collected at write time, oldest first, even when global history is full.
  const ckptIds = child.checkpointIds;
  const changes = [...child.written.keys()];
  return { report, changes, ckptIds, written: child.written };
}

// จัดการ tool research_subagent — main มอบงานย่อยหนึ่งชิ้น
// ⚠️ parity: คู่กับ delegate_tasks ใน Rust (agent/mod.rs)
const needsReview = d => d.status === "verifying" || d.status === "reverted";

function transitionTask(ctx, task, status) {
  task.status = status;
  if (["passed", "failed", "reverted", "escalated"].includes(status)) {
    scopeQueue.release(task.lease);
    task.lease = null;
  }
  ctx.log(C.dim, "🧩 task " + task.id + " · " + status);
}

async function delegateTasks(args, ctx) {
  if (!ctx.delegate) throw new Error("delegation is off — ทำงานนี้เอง (เปิดสวิตช์ 'มอบงาน' ใน UI ถ้าต้องการแตกงาน)");
  if (!ctx.budget.canDelegate) throw new Error("ใช้โทเคนถึง 80% แล้ว งดมอบงานใหม่ ให้ตรวจงานค้างด้วย task_verify");
  const list = ctx.delegated;
  let n = 1;
  while (list.some(d => d.id === "d" + n)) n++;
  if (args.scope !== undefined && !Array.isArray(args.scope)) throw new Error("invalid scope");
  if (args.scope?.length > MAX_SCOPE_FILES) throw new Error("scope จำกัด " + MAX_SCOPE_FILES + " ไฟล์");
  const task = {
    id: String(args.id ?? "").trim() || "d" + n,
    goal: String(args.goal ?? "").trim(),
    brief: String(args.brief ?? "").trim(),
    scope: (args.scope || []).map(normalizeScopePath),
    accept: (Array.isArray(args.accept) ? args.accept : []).map(s => String(s).trim()).filter(Boolean).slice(0, MAX_ACCEPT),
    retries: 0,
  };
  if (!task.brief) throw new Error("Missing required argument: brief");

  // Claim the ID and quota before the first await, including siblings in Promise.all.
  const existing = list.find(d => d.id === task.id);
  if (existing) {
    if (existing.rollbackFailed) throw new Error("rollback incomplete for " + task.id + " — inspect files before retry");
    if (existing.status !== "reverted" || existing.retries >= MAX_RETRIES) {
      throw new Error("task " + task.id + " is " + existing.status + " — retry only after a successful rollback");
    }
    task.retries = existing.retries + 1;
    list[list.indexOf(existing)] = task;
  } else {
    if (list.length >= MAX_TASKS_PER_ROUND) throw new Error("มอบงานย่อยได้ไม่เกิน " + MAX_TASKS_PER_ROUND + " ชิ้นต่อรอบ");
    list.push(task);
  }

  transitionTask(ctx, task, "pending");
  try {
    task.lease = await scopeQueue.acquire(rootOf(ctx), task, ctx.runId, ctx.signal);
    ctx.signal?.throwIfAborted();
    if (!ctx.budget.canDelegate) throw new Error("token budget: งดเริ่มงานย่อยใหม่");
    transitionTask(ctx, task, "running");
    return await executeDelegated(task, ctx);
  } catch (error) {
    const started = task.status === "running" || task.status === "verifying";
    transitionTask(ctx, task, "failed");
    if (started) {
      // A worker may have written before throwing. Leave the evidence for review.
      transitionTask(ctx, task, "escalated");
    } else if (existing) list[list.indexOf(task)] = existing;
    else list.splice(list.indexOf(task), 1);
    throw error;
  }
}

async function executeDelegated(task, ctx) {
  const root = rootOf(ctx);
  ctx.log(C.dim, `🧩 delegated ${task.id} · scope=[${task.scope.join(", ")}] · accept=[${task.accept.join(", ")}]`);

  const { report, changes, ckptIds, written } = await runSubagent(task, ctx);
  if (ctx.budget.stopped) throw new Error("token budget: งานย่อย " + task.id + " ค้างตรวจ");
  ctx.signal?.throwIfAborted();

  // ---- ชั้นเครื่องตรวจก่อน (ไม่กินโทเคนของ main) ----
  transitionTask(ctx, task, "verifying");
  const machine = runMachineCheck(root, task.accept);
  const passed = machine.passed, failed = machine.failed;
  const semantic = task.accept.filter((a) => !parseAccept(a));
  const hasMachine = passed.length + failed.length > 0;
  if (passed.length) ctx.log(C.green, `✅ verify ${task.id} ผ่าน (เครื่องตรวจ): ${passed.join(" · ")}`);
  if (failed.length) ctx.log(C.yellow, `⚠️ verify ${task.id} ไม่ผ่าน (เครื่องตรวจ): ${failed.join(" · ")} → main ต้องตรวจเอง`);

  // ผ่านเต็มทุกเกณฑ์ (ไม่เหลือเกณฑ์ที่ต้องให้ main ตัดสิน) → ปิดงานอัตโนมัติ
  const status = hasMachine && failed.length === 0 && semantic.length === 0 ? "passed" : "verifying";
  const entry = task;
  entry.summary = truncate(report, 1200);
  entry.changes = changes;
  entry.checkpoints = ckptIds;
  entry.written = written;
  entry.checkpoint = ckptIds[0] || null;
  if (status === "passed") transitionTask(ctx, entry, status);
  else scopeQueue.verifying(entry.lease);

  const notes = !semantic.length
    ? (status === "passed"
      ? "ผ่านเกณฑ์เครื่องครบ — ไม่ต้องตรวจซ้ำ"
      : (hasMachine ? "เกณฑ์เครื่องไม่ผ่าน — main ต้องตรวจเองจาก diff" : "ไม่มีเกณฑ์ที่ตรวจได้ด้วยเครื่อง — main ต้องตรวจเอง"))
    : (failed.length
      ? `เกณฑ์เครื่องไม่ผ่าน และมีเกณฑ์ที่ต้องให้ main ตัดสิน: ${semantic.join(" | ")}`
      : `ผ่านเกณฑ์เครื่องแล้ว แต่มีเกณฑ์ที่ต้องให้ main ตัดสิน: ${semantic.join(" | ")}`);

  let out = buildReport(task.id, entry.summary, changes, passed, failed, notes);
  if (status !== "passed") {
    out += `\nnext: ตรวจงาน ${task.id} ด้วย task_verify (pass | fail | escalate) พร้อมเหตุผลและหลักฐาน file:line`;
  }
  return out;
}

// จัดการ tool task_verify — main ปิดงานย่อยที่ตรวจแล้ว
// ⚠️ parity: คู่กับ task_verify ใน Rust (agent/mod.rs)
// รอบ #17: `fail` → ย้อนกลับไฟล์ที่งานนั้นแตะ (จาก checkpoint) ก่อนเปิดให้สั่งใหม่
function revertCheckpoints(ids, written = new Map(), root) {
  // Preflight every target before touching any files. A stale snapshot must
  // never silently overwrite work from the user or another task.
  const records = new Map(loadCkpts().map(rec => [rec.id, rec]));
  const ordered = [...ids].reverse().map(id => {
    const rec = records.get(id);
    if (!rec || (root && rec.root !== root)) throw new Error("Missing checkpoint: " + id);
    for (const f of rec.files) {
      if (!f.created && !fs.existsSync(f.backup)) throw new Error("Missing backup: " + f.rel);
    }
    return rec;
  });
  const targets = new Set(ordered.flatMap(rec => rec.files.map(f => f.rel)));
  for (const [rel, expected] of written) {
    if (!targets.has(rel)) throw new Error("Missing checkpoint: " + rel);
    if (digest(fs.readFileSync(safeProjectPath(rel, root))) !== expected) {
      throw new Error("File changed outside this task: " + rel);
    }
  }
  const restored = new Set();
  for (const rec of ordered) {
    const files = restoreCheckpoint(rec.id);
    if (files.length !== rec.files.length) throw new Error("Incomplete restore: " + rec.id);
    for (const f of files) restored.add(f);
  }
  return [...restored];
}
function taskVerify(args, ctx) {
  const id = String(args.id ?? "").trim();
  const result = String(args.result ?? "").trim().toLowerCase();
  const reason = String(args.reason ?? "").trim();
  const evidence = (Array.isArray(args.evidence) ? args.evidence : []).map((e) => String(e).trim()).filter(Boolean);
  if (!id) return "Error: task_verify ต้องมี id";
  const list = ctx.delegated || [];
  const d = list.find((x) => x.id === id);
  if (!d) return `Error: ไม่พบงานย่อย id=${id}`;
  if (d.rollbackFailed) return "Error: rollback incomplete for " + id + " — inspect files before retry";
  const escalate = result === "escalate" || result === "escalated";
  if (d.status !== "verifying" && !(escalate && d.status === "reverted")) {
    return "Error: task " + id + " is " + d.status + " — cannot verify";
  }
  const detail = reason ? ` · ${truncate(reason, 200)}` : "";
  const ev = evidence.length ? ` · evidence: ${evidence.join(", ")}` : "";
  if (result === "pass" || result === "passed" || result === "ok") {
    transitionTask(ctx, d, "passed");
    ctx.log(C.green, `✅ verify ${id} ผ่าน (main ตรวจเอง)${detail}`);
    return `ปิดงาน ${id} แล้ว (ผ่าน)${detail}${ev}`;
  }
  if (result === "fail" || result === "failed") {
    // รอบ #17: ย้อนกลับไฟล์ที่งานนี้แตะ (ก่อนสั่งใหม่) → งานพังไม่ค้างในโปรเจกต์
    transitionTask(ctx, d, "reverting");
    let reverted;
    try {
      reverted = revertCheckpoints(d.checkpoints, d.written, rootOf(ctx));
      d.checkpoint = null;
      d.checkpoints = [];
      if (d.written.size) ctx.review?.write();
      d.written.clear();
    } catch (err) {
      d.rollbackFailed = true;
      transitionTask(ctx, d, "escalated");
      const message = "rollback incomplete for " + id + ": " + err.message;
      ctx.errors.push(scrubSecrets(message).slice(0, 200));
      ctx.log(C.red, "🚨 " + message);
      return "Error: " + message + " — inspect files before retry";
    }
    let revertNote;
    if (!reverted.length) {
      ctx.log(C.yellow, `↩️ verify ${id} ไม่ผ่าน → ไม่มี checkpoint ให้ย้อนกลับ (ต้องแก้เอง)${detail}`);
      revertNote = "ย้อนกลับไม่ได้ (ไม่มี checkpoint)";
    } else {
      ctx.log(C.yellow, `↩️ verify ${id} ไม่ผ่าน → ย้อนกลับ ${reverted.length} ไฟล์: ${reverted.join(", ")}${detail}`);
      revertNote = `ย้อนกลับแล้ว ${reverted.length} ไฟล์: ${reverted.join(", ")}`;
    }
    if (d.retries < MAX_RETRIES) {
      transitionTask(ctx, d, "reverted");
      ctx.log(C.yellow, `⚠️ verify ${id} ไม่ผ่าน (main ตรวจเอง)${detail} → สั่งใหม่ได้อีก ${MAX_RETRIES - d.retries} ครั้ง`);
      return `งาน ${id} ไม่ผ่าน${detail}${ev} → ${revertNote} · สั่งใหม่ได้อีก ${MAX_RETRIES - d.retries} ครั้ง (ใส่เหตุผลใน brief)`;
    }
    transitionTask(ctx, d, "escalated");
    ctx.log(C.red, `🚨 verify ${id} ไม่ผ่านและหมดโควตา retry${detail} → escalate`);
    return `งาน ${id} ไม่ผ่านและหมดโควตา retry${detail}${ev} → ${revertNote} · escalate: ปรับแผนหรือทำเอง`;
  }
  if (escalate) {
    const rolledBack = d.status === "reverted";
    transitionTask(ctx, d, "escalated");
    if (rolledBack) return "งาน " + id + " escalate หลังย้อนกลับแล้ว → ปรับแผนหรือทำเอง";
    ctx.log(C.red, `🚨 verify ${id} escalate${detail} → main ต้องปรับแผน`);
    return `งาน ${id} escalate${detail}${ev} → ปรับแผนหรือทำเอง (ไฟล์ที่งานนี้แตะยังอยู่ ไม่ได้ย้อนกลับ — ถ้าจะทำใหม่ให้แก้ทับ)`;
  }
  return `Error: result ต้องเป็น pass | fail | escalate (ได้ '${result}')`;
}

async function runTool(name, args, ctx) {
  if (ctx.parent && !SUBAGENT_TOOLS.some(t => t.function.name === name)) {
    throw new Error("Tool unavailable to a delegated worker: " + name);
  }
  if (!ctx.trusted && (name === "run_command" || name === "tool_create" || loadSkills().some((s) => s.name === name)))
    throw new Error("This tool is available to admins only");
  if (name === "web_fetch") return toolWebFetch(args, ctx.fetchChars, ctx.signal);
  if (name === "web_search") return toolWebSearch(args, ctx);
  if (name === "calculator") return toolCalculator(args);
  if (name === "js_eval") return toolJsEval(args, ctx.signal);
  if (name === "file_list") return toolFileList(args, ctx);
  if (name === "file_read") return toolFileRead(args, ctx);
  if (name === "file_write" || name === "file_edit") {
    const fileArgs = { ...args, path: normalizeScopePath(args.path) };
    return name === "file_write" ? toolFileWrite(fileArgs, ctx) : toolFileEdit(fileArgs, ctx);
  }
  if (name === "run_command") return toolRunCommand(args, ctx);
  if (name === "file_grep") return toolFileGrep(args, ctx);
  if (name === "memory_save") return toolMemorySave(args, ctx);
  if (name === "memory_recall") return toolMemoryRecall(args, ctx);
  if (name === "save_plan") {
    const p = savePlan(args, ctx);
    ctx.log(C.dim, `  📋 plan saved (${p.steps.length} steps) → รอผู้ใช้อนุมัติ`);
    return `Plan "${p.title}" saved with ${p.steps.length} steps. End now with ONE short message saying the plan is ready and waiting for the user to approve it in the web UI.`;
  }
  if (name === "plan_done") return planMarkDone(args, ctx);
  // Progressive disclosure: โหลด skill เต็มตอนถูกเรียก → ใช้ได้ทันทีใน run เดียวกัน
  if (name === "skill_load") {
    const skillName = String(args.name || "").trim();
    if (!skillName) throw new Error("name required");
    const entry = loadSkills().find((s) => s.name === skillName);
    if (!entry) {
      const all = loadSkills().map((s) => s.name).join(", ") || "(none)";
      throw new Error(`Unknown skill: ${skillName}. Available: ${all}`);
    }
    const spec = {
      type: "function",
      function: {
        name: entry.name,
        description: `[custom tool] ${entry.description}`,
        parameters: entry.params || { type: "object", properties: {} },
      },
    };
    try {
      ctx.toolsRef.push(spec);
      ctx.log(C.dim, `  🧱 live-spec: ${entry.name} added to this run's tool list`);
    } catch { /* ค่าปลอดภัยเสมอ */ }
    return skillUsageText(entry);
  }
  // Circuit 2: สร้าง tool ใหม่ → ถ้าผ่านการทดสอบ = inject spec เข้า tool list ของ run นี้ทันที
  if (name === "tool_create") {
    const r = await toolToolCreate(args);
    if (r.spec) {
      try {
        ctx.toolsRef.push(r.spec);
        ctx.log(C.dim, `  🛠 live-spec: ${r.spec.function.name} added to this run's tool list`);
      } catch { /* ค่าปลอดภัยเสมอ: spec จะพร้อมใช้ตั้งแต่ run ถัดไปถูกมากไป */ }
    }
    return r.text;
  }
  if (name === "research_subagent") {
    if (ctx.depth + 1 > MAX_SUBAGENT_DEPTH) {
      throw new Error("Depth limit reached: this agent cannot spawn further sub-agents");
    }
    if (!args.brief) throw new Error("Missing required argument: brief");
    return await delegateTasks(args, ctx);
  }
  if (name === "task_verify") return taskVerify(args, ctx);
  // Circuit 2: ชื่อไม่ใช่ built-in → หาจาก skills library แล้วรันแบบ child process
  if (loadSkills().some((s) => s.name === name)) return runCustomTool(name, args, ctx.signal);
  throw new Error(`Unknown tool: ${name}`);
}

// ---------------------------------------------------------------
// MAIN LOOP — หัวใจของ agent ทั้งหมดอยู่หมวดนี้
// agentLoop = ฟังก์ชันเดียวที่ทั้ง orchestrator และ sub-agent ใช้ร่วมกัน
// ต่างกันแค่ depth (0 = orchestrator), tools, และ maxSteps
//
// โหมดพิเศษ (option):
//  - history: Q&A เก่าของแชตเดียวกัน (compiled + ตัดสั้นแล้วจากผู้เรียก)
//  - temp:    temperature ที่ UI ตั้ง (นอกจากนั้น null)
//  - onDelta: ถ้ามี → ตัวโมเดลจะโดนเรียกแบบ stream:true และไหลข้อความออก
//             ทันทีทีละคำ (null event = ล้างข้อความค้างเมื่อโมเดลสลับไป tool call)
//  - onLog:   callback รับ log ทุกบรรทัด (แทนการ patch console.log แบบ global)
//  - signal:  AbortSignal ภายนอก → กด Stop แล้วหยุดจริงทั้ง LLM call และ tool
// ---------------------------------------------------------------
async function agentLoopCore(userTask, {
  depth = 0, tools, maxSteps = CONFIG.maxSteps,
  noBanner = false, temp = null, history = [], onDelta = null,
  onLog = null, signal = null, mode = "research",
  planMode = false, specMode = false, approvedPlan = null, onPlan = null,
  root = null, onRun = null, trusted = true,
  wsName = null,
  // รอบ #15 — โหมดมอบงานย่อย + ขอบเขตไฟล์ของ sub-agent + prompt คู่งาน
  delegate = false, scope = null, workerSystem = false,
} = {}, ctx) {
  // ---- AFFECT: แยกอารมณ์ผู้ใช้ออกจากเนื้อหางาน + เตรียมบริบทแชท ----
  // (orchestrator เท่านั้น — sub-agent ไม่ต้องรู้บริบทของแชท)
  // ⚠️ parity: คู่กับ agent::affect ใน Rust — ลำดับตรงกันทุกจุด
  const userState = depth === 0 ? analyze(userTask) : null;
  const sessionHistory = prepareSessionHistory(history);

  // ---- AFFECT ชั้น LLM (รอบ #11): ให้โมเดลตัดสินใจเรื่องอารมณ์ + มีคำขอจริงไหม ----
  // regex ยัง sanitize คำหยาบเสมอ · ถ้า LLM พัง/ช้า/ตอบผิดรูป → ใช้ผลแบบ regex (ไม่ล้มแอป)
  const logLine = (line) => { if (typeof onLog === "function") { try { onLog(line); } catch { /* log พังไม่ทำให้ run พัง */ } } };
  if (depth === 0 && userState) {
    // AFFECT ใช้โมเดลหลักเสมอ (รอบ 14 — ตัดตัวเลือก "โมเดลอ่านอารมณ์" ออกจาก UI)
    // งานยังแยกกันเหมือนเดิม: การวิเคราะห์อารมณ์เป็น 1 call แยก ก่อนเข้า loop หลัก
    // ส่งประวัติทั้งก้อนให้ affect LLM — การเลือกหน้าต่าง (หัว 3 + ท้าย 8) ทำใน buildUserContent
    const history = sessionHistory.map((m) => [m.role, m.content]);
    const r = await affectLlm.analyze({
      userText: userTask,
      history,
      model: CONFIG.model,
      baseUrl: CONFIG.baseUrl,
      apiKey: CONFIG.apiKey,
      signal,
    });
    if (r.ok) {
      affectLlm.merge(userState, r.parsed);
      logLine(`🧠 affect จาก LLM: tone=${userState.tone} · มีคำขอ=${userState.actionable ? "yes" : "no"}`);
    } else {
      logLine(`⚠️ affect LLM ไม่สำเร็จ (${r.error}) → ใช้ regex`);
    }
    // ถ้า LLM ไม่ได้ให้เป้าหมาย → หา anchor ที่ actionable จากประวัติแชท (fallback)
    if (!String(userState.goal || "").trim()) {
      userState.goal = fallbackGoal(sessionHistory, userTask);
      if (String(userState.goal || "").trim() && !(userState.pending || []).length) {
        userState.pending = [userState.goal];
      }
    }
  }

  // บล็อกเป้าหมาย/งานค้าง — มาจาก AFFECT LLM (อ่านประวัติแชท) ไม่ใช่ "ข้อความผู้ใช้คนแรก"
  let lastUserMsg = "";
  for (let i = sessionHistory.length - 1; i >= 0; i--) {
    if (sessionHistory[i].role === "user") { lastUserMsg = sessionHistory[i].content; break; }
  }
  const sessionFocus = depth === 0
    ? goalBlock(
        userState ? userState.goal : "",
        userState ? userState.pending : [],
        userState ? userState.done : false,
        lastUserMsg,
      )
    : null;
  // บล็อกโปรเจกต์ — บอกโมเดลว่า "อยู่ที่ไหน" (ไม่งั้นมันจะบอกว่ามองไม่เห็นโปรเจกต์)
  const projectRoot = root ? path.resolve(root) : PROJECT_ROOT;
  const projectBlockText = depth === 0
    ? projectBlock(
        wsName || path.basename(projectRoot),
        projectRoot,
        listRootEntries(projectRoot),
      )
    : null;
  const toneBlockText = depth === 0 ? toneBlock(userState) : null;
  // งานที่ส่งให้โมเดล: ตัดคำหยาบแล้ว · ถ้าไม่มีคำขอจริง → reframe ให้โมเดลตอบรับอารมณ์ + ถามกลับ
  const taskText =
    !userState || userState.actionable
      ? userState ? userState.task : userTask
      : userState.profanity || userState.tone !== affect.TONE.Neutral
        ? REFRAMED_TASK
        : userState ? userState.task : userTask;

  // ---- PROGRESSIVE DISCLOSURE: skill ที่ตรงกับงานโหลดเต็ม · ที่เหลืออยู่ในแคตตาล็อก ----
  // ⚠️ parity: คู่กับ agent_loop ใน Rust
  const allSkills = depth === 0 && trusted ? loadSkills() : [];
  // ⚠️ ใช้ "task" (คำขอที่ LLM สกัดมา / หรือ cleaned ตอน fallback) ไม่ใช่ taskText
  // — ตอน reframe, taskText คือข้อความอังกฤษ (REFRAMED_TASK) → คำในนั้นเช่น "session/request" อาจไป match skill ผิดตัว
  const relevantSkills = depth === 0 ? relevantSkillsForTask(userState ? userState.task : taskText, allSkills) : [];
  const hiddenSkills = depth === 0 ? allSkills.filter((s) => !relevantSkills.some((r) => r.name === s.name)) : [];
  const skillCatalogText = hiddenSkills.length ? skillCatalog(hiddenSkills) : "";

  const selected = tools ?? getTools(mode, {
    trusted,
    save: planMode || specMode,
    done: !!approvedPlan,
    task: userState ? userState.task : taskText,
  });
  const mainWork = depth === 0 && !planMode && !specMode;
  const review = mainWork && mode === "code" ? new EditReview() : null;
  const tools2 = selected.filter(t => delegate || !["research_subagent", "task_verify"].includes(t.function.name));
  const tag = depth > 0 ? `${C.dim}[sub d${depth}]${C.reset} ` : "";
  Object.assign(ctx, {
    depth, temp, tag, signal, onLog, mode, trusted,
    // logger ของ agent: พิมพ์ลง terminal เหมือนเดิม + ส่งไป UI ถ้ามี onLog
    // (เลิก patch console.log แบบ global แล้ว — request ซ้อนกันจะชนกัน)
    log: (color, ...a) => {
      const line = color + a.join(" ") + C.reset;
      console.log(line);
      if (onLog) onLog(line);
    },
    fetchChars: depth > 0 ? CONFIG.subagentFetchChars : CONFIG.fetchMaxChars,
    cache: new Map(), // dedupe: key = name + args → ผลเดิม ไม่ต้องยิงซ้ำ (ประหยัด token)
    callCounts: new Map(), // loop guard (รอบ #12): key = name + path → จำนวนครั้งที่เรียก
    // Circuit 2: อ้างอิงชุด tool ของ run นี้ (tool_create สำเร็จ = push spec เข้านี่แบบ live)
    toolsRef: tools2,
    onPlan, // Tier 1 plan mode: save_plan/plan_done → callback (server ส่ง SSE ไป UI)
    root: root ? path.resolve(root) : null, // v16 workspace: run นี้ทำงานในโปรเจค/วงจรไหน (null = ตัว agent เอง)
    review,
    onRun: run => { review?.record(run); onRun?.(run); }, // v16 run panel: ผล run_command จริง ๆ ส่งให้ UI แสดงเป็นแผง
    // รอบ #15 — delegation: งานย่อยที่มอบหมดในรอบนี้ + ขอบเขตไฟล์ + จำนวนครั้งที่ gate บังคับ
    delegate: !!delegate,
    delegated: [],
    scope: scope || null,
    gateHits: 0,
    // รอบ #17: จำนวนครั้งที่บังคับให้ main ระบุแผนใหม่ (งานที่ escalate)
    replanHits: 0,
  });

  // system prompt: ผนวกวันที่ + memory keys + playbook เฉพาะ orchestrator (sub-agent ตัดของฟุ่มเฟือย)
  // ⚠️ รอบ #13: แยก system prompt research / code — code ใช้ชุดสั้น (ลดโทเคนที่ส่งทุก step)
  // ⚠️ รอบ #15: sub-agent แบบมอบงานใช้ prompt คู่งาน (SYSTEM_PROMPT + SUB_RULES)
  let system = workerSystem
    ? SUB_SYSTEM_PROMPT + "\nWRITE_SCOPE: " + JSON.stringify(scope || [])
    : depth === 0 && mode === "code"
      ? (trusted ? CODE_SYSTEM_PROMPT : MEMBER_CODE_SYSTEM_PROMPT)
      : SYSTEM_PROMPT;
  if (mainWork) system += "\nFor multi-tool work, include one user-facing line '🎯 <observable goal and acceptance criterion>' in the first tool-call message, in the user’s language. No extra turn. After edits, run relevant checks separately if allowed. Report gaps.";
  if (depth === 0 && delegate) {
    system += DELEGATE_RULES;
    ctx.log(C.dim, "🧩 delegation เปิด — main อาจแตกงานแล้วมอบให้ sub-agent ทำ");
  }
  if (sessionFocus) {
    system += SESSION_FOCUS_RULES;
    system += "\n\n" + sessionFocus;
    ctx.log(C.dim, "🧭 session focus injected (เป้าหมาย + งานค้างของแชท)");
  }
  if (projectBlockText) {
    system += "\n\n" + projectBlockText;
    ctx.log(C.dim, "📁 project context injected (ชื่อโปรเจกต์ + โฟลเดอร์)");
  }
  if (toneBlockText) {
    system += "\n\n" + toneBlockText;
    ctx.log(C.dim, "💬 ตรวจอารมณ์ผู้ใช้แล้ว — แยกอารมณ์ออกจากเนื้อหางาน");
  }
  if (skillCatalogText) {
    system += "\n\n" + skillCatalogText;
    ctx.log(C.dim, "🧱 skill catalog injected (progressive disclosure)");
  }
  if (depth === 0) system += trusted ? TOOL_RULES : "\n== CUSTOM TOOL ACCESS ==\nCustom tools can only be created or run by admins.\n";
  if (depth === 0) system += trusted ? SPARK_RULES : SPARK_RULES + " custom tools are admin-only.";
  if (depth === 0) {
    // ย้าย state แบบ global (เดิม) เข้า scope ของโปรเจคนี้ — ครั้งเดียวทั้งระบบ
    migrateLegacyScopeState(projectRoot);
    system += `\n\nCurrent date: ${new Date().toISOString().slice(0, 10)}.`;
    const keys = loadMemory(projectRoot).map((m) => m.key);
    if (keys.length) system += `\nKnown memory keys: ${keys.join(", ")}.`;
    const pb = loadPlaybookForTask(userTask, projectRoot);
    if (pb) {
      system += `\n\n${pb}`;
      ctx.log(C.dim, `📓 playbook injected (~${estTok(pb)} tok)`);
    }
    const ev = loadEvalsForTask(userTask, projectRoot); // วงจร 3 — checklist จากงานคล้ายที่ผ่านมา
    if (ev) {
      system += ev;
      ctx.log(C.dim, `🎯 eval hints injected (~${estTok(ev)} tok)`);
    }
    const ag = loadAgentsRules(projectRoot); // Tier 1 — กฎของผู้ใช้จาก AGENTS.md (เฉพาะโปรเจคนี้)
    if (ag) {
      system += `\n\n# Project rules (AGENTS.md — กฎของผู้ใช้ บังคับก่อนเสมอ)\n${ag}`;
      ctx.log(C.dim, `📝 AGENTS.md injected (~${estTok(ag)} tok)`);
    }
    if (planMode) {
      system += PLAN_RULES;
      ctx.log(C.dim, `📋 plan mode เปิด — วางแผนก่อน ห้ามลงมือแก้ไข`);
    }
    if (specMode) {
      system += SPEC_RULES;
      ctx.log(C.dim, `📐 spec mode เปิด — requirements → design → tasks ก่อนลงมือ`);
    }
    if (approvedPlan) {
      const steps = (approvedPlan.steps || [])
        .map((s, i) => `- [${s.done ? "x" : " "}] ${i + 1}. ${s.text}`)
        .join("\n");
      system += `\n\n# Approved plan (ผู้ใช้อนุมัติแล้ว) — ทำตามขั้นตอน ตามลำดับ\nและเรียก plan_done {step: N} ทันทีที่ขั้นใดเสร็จ เพื่อให้หน้าเว็บโชว์ progress สด\n${steps}`;
      ctx.log(C.dim, `📋 approved plan injected (${(approvedPlan.steps || []).length} steps)`);
    }
  }

  // messages = context ทั้งหมดที่โมเดลมองเห็น (system -> history -> user -> tool results -> ...)
  const messages = [
    { role: "system", content: system },
    ...sessionHistory,
    { role: "user", content: taskText },
  ];

  if (!noBanner) {
    ctx.log(C.cyan, `Task: ${userTask}`);
    ctx.log(C.cyan, `Model: ${CONFIG.model} | maxSteps: ${maxSteps}${temp != null ? ` | temp: ${temp}` : ""}${mode === "code" ? " | mode: 💻 code" : ""}`);
  }
  for (let step = 1; step <= maxSteps; step++) {
    trimToolResults(messages, ctx.budget.reached(60), CONFIG.trimOldToolChars);
    // Live skills can change the schema between steps.
    const estimate = estTok(JSON.stringify(tools2)) + estTok(JSON.stringify(messages));
    const reservation = await ctx.budget.reserve(estimate, signal);
    if (!reservation) return stopForBudget(ctx);
    let msg, usage;
    try {
      signal?.throwIfAborted();
      ctx.stepsUsed = step;
      ctx.log(C.dim, "\n" + tag + "── step " + step + " ───────────────────────────────");
      const body = { model: CONFIG.model, messages, tools: tools2 };
      if (temp != null) body.temperature = temp;
      if (reservation.maxTokens !== undefined) body.max_tokens = reservation.maxTokens;
      if (onDelta) {
        ({ msg, usage } = await callLLMStream(body, onDelta, { signal, logger: ctx.log }));
      } else {
        msg = await callLLM(body, { signal, logger: ctx.log, onUsage: value => { usage = value; } });
      }
      const { input, output, hasIn, hasOut, estimated } = usageFor(estimate, msg, usage);
      ctx.inputTok += input;
      ctx.outputTok += output;
      ctx.estimated ||= estimated;
      ctx.tok += input + output;
      reservation.settle(input + output);
      const prefix = "  " + tag + "⛁ ";
      ctx.log(C.dim, prefix + (hasIn ? "" : "~") + input + " tok in");
      ctx.log(C.dim, prefix + (hasOut ? "" : "~") + output + " tok out");
    } finally {
      reservation.settle(); // Return unused capacity on cancellation or error.
    }
    if (ctx.budget.stopped) {
      onDelta?.(null);
      return stopForBudget(ctx);
    }

    // สำคัญ: เก็บเฉพาะฟิลด์ที่ API ต้องการ (โมเดลบางตัวแอบแนบ field แปลกๆ มา)
    messages.push({
      role: "assistant",
      content: msg.content ?? "",
      ...(msg.tool_calls ? { tool_calls: msg.tool_calls } : {}),
    });

    //  กรณีที่ 1: โมเดลขอใช้ tool
    if (msg.tool_calls?.length) {
      if (onDelta) onDelta(null); // ล้างข้อความค้างที่ไหลออกไปแล้วก่อน — รอบนี้ไม่ใช่คำตอบสุดท้าย
      ctx.log(C.yellow, `  ${tag}Model requests: ${msg.tool_calls.map((t) => t.function.name).join(", ")}`);
      if (mainWork) {
        if (step === 1) {
          const goal = String(msg.content || "").trim().match(/^🎯 ([^\r\n]{1,160})$/u);
          if (goal) ctx.log(C.dim, "◈ goal " + scrubSecrets(goal[1]));
        }
        const phase = Object.keys(WORK_PHASES).find(name => msg.tool_calls.some(tc => tc.function.name === name));
        if (phase) ctx.log(C.dim, "◈ phase " + WORK_PHASES[phase]);
      }
      const results = await runToolCalls(msg.tool_calls, ctx);
      if (review) {
        const status = review.finishBatch();
        if (status) ctx.log(C.dim, "◈ check " + status);
      }
      if (ctx.budget.stopped) return stopForBudget(ctx);
      for (const r of results)
        messages.push({ role: "tool", tool_call_id: r.id, content: truncate(r.result, 8000) });

      // โหมดแผน/สเปก: บันทึกแผนเสร็จ → จบรอบที่นี้ รอผู้ใช้อนุมัติ
      // (ไม่ให้โมเดลกิน step ต่อจนชน maxSteps แล้วตอบว่า "Stopped: reached max steps")
      // ⚠️ parity: คู่กับ logic เดียวกันใน agent/mod.rs
      if (planMode || specMode) {
        const saved = msg.tool_calls.some(
          (tc) =>
            tc.function?.name === "save_plan" &&
            results.some((r) => r.id === tc.id && /saved/.test(r.result || "")),
        );
        if (saved) {
          ctx.log(C.green, `  ${tag}แผนบันทึกแล้ว — จบรอบรอผู้ใช้อนุมัติ`);
          ctx.outcome = ctx.errors.length ? "answered-with-errors" : "ok";
          ctx.log(C.dim, `${tag}⛁ session total ~${runStats(ctx).tok} tok`);
          return specMode
            ? "สเปกพร้อมอนุมัติแล้ว — กดปุ่มอนุมัติในแชตเพื่อให้ผมลงมือทำตามงาน"
            : "แผนพร้อมอนุมัติแล้ว — กดปุ่มอนุมัติในแชตเพื่อให้ผมลงมือทำตามแผน";
        }
      }
      continue; // กลับไปถามโมเดลขั้นตอนถัดไป
    }

    //  กรณีที่ 2: ไม่มี tool call อีกแล้ว = โมเดลพร้อมตอบ -> เสร็จ
    // ---- GATE (รอบ #15): ยังตรวจงานที่มอบหมดไม่ครบ → บังคับให้ตรวจก่อนจบรอบ ----
    // ⚠️ parity: คู่กับ gate ใน Rust (agent/mod.rs)
    const openTasks = ctx.delegated.filter(needsReview).map(d => d.id);
    if (openTasks.length) {
      if (ctx.gateHits < MAX_GATE_HITS) {
        ctx.gateHits += 1;
        ctx.log(C.yellow, `  🔎 gate: ยังตรวจงานที่มอบหมดไม่ครบ: ${openTasks.join(", ")}`);
        messages.push({
          role: "user",
          content: `ยังตรวจงานที่มอบหมดไม่ครบ: ${openTasks.join(", ")}\n- ตรวจงานที่ไม่ผ่านด้วย task_verify (pass | fail | escalate)\n- escalate เมื่อผ่านไม่ได้ใน 1 รอบ → ระบุว่าจะปรับแผนอย่างไร`,
        });
        continue; // ไม่จบรอบ — ต้องตรวจงานให้ครบก่อน
      }
      // เกิน cap → ปิดงานค้างเป็น escalate แล้วจบรอบ (กันวนไม่จบ)
      for (const d of ctx.delegated) if (needsReview(d)) transitionTask(ctx, d, "escalated");
      ctx.log(C.red, `  ⚠️ gate: ตรวจงานค้างเกิน ${MAX_GATE_HITS} ครั้ง → escalate แล้วจบรอบ: ${openTasks.join(", ")}`);
    }
    // ---- RE-PLAN GATE (รอบ #17): มีงานที่ escalate → บังคับให้ main ระบุแผนใหม่ก่อนจบรอบ ----
    // ⚠️ parity: คู่กับ re-plan gate ใน Rust (agent/mod.rs)
    const escalatedTasks = (ctx.delegated || []).filter((d) => d.status === "escalated").map((d) => d.id);
    if (escalatedTasks.length && ctx.replanHits < MAX_REPLAN_HITS) {
      ctx.replanHits += 1;
      ctx.log(C.yellow, `  🔁 re-plan: งานที่ escalate ต้องระบุแผนใหม่: ${escalatedTasks.join(", ")}`);
      messages.push({
        role: "user",
        content: `มีงานที่ไม่ผ่านและต้องปรับแผน: ${escalatedTasks.join(", ")}\n- [re-plan] ต้องระบุในคำตอบสุดท้ายว่าจะปรับแผนอย่างไร (หัวข้อ 'ต่างจากแผน:')`,
      });
      continue; // ไม่จบรอบ — ต้องระบุแผนใหม่ก่อน
    }
    const gap = review?.gap();
    if (gap && !review.prompted && step < maxSteps && trusted &&
        tools2.some(t => t.function.name === "run_command") && !signal?.aborted) {
      review.prompted = true;
      onDelta?.(null);
      ctx.log(C.dim, "◈ phase กำลังทบทวนผลตรวจและสิ่งที่ยังขาด");
      messages.push({ role: "user", content: "[verify-edits] ยังไม่มีผลรันหลังแก้ล่าสุดหรือมีคำสั่งที่ไม่ผ่าน ตรวจผลเดิม แก้สาเหตุในขอบเขตงานถ้าจำเป็น แล้วรันคำสั่งตรวจที่เกี่ยวข้องแยกจากการแก้ไฟล์ ตรวจซ้ำรายการที่ล้มเหลวถ้าปลอดภัย เคารพข้อห้ามของผู้ใช้ หากทำไม่ได้ให้บอกข้อจำกัด ห้ามอ้างว่าผ่าน" });
      continue;
    }
    if (gap) {
      ctx.log(C.yellow, "◈ check " + gap);
      ctx.outcome = "answered-with-errors";
      return "ข้อจำกัดในการตรวจงาน — " + gap + "\n\n" + (msg.content || "");
    }
    if (!noBanner) {
      ctx.log(C.green, "\n══════════ FINAL ANSWER ══════════\n");
    }
    ctx.outcome = ctx.errors.length ? "answered-with-errors" : "ok";
    ctx.log(C.dim, `${tag}⛁ session total ~${runStats(ctx).tok} tok`);
    return msg.content;
  }
  // ถ้าวนครบ maxSteps แล้วยังต้องการ tool อยู่ = ปลอดภัยกว่าหยุด
  const stopMsg = `Stopped: reached max steps (${maxSteps}).`;
  ctx.log(C.red, `\n${tag}Reached maxSteps (${maxSteps}) — stopping to avoid runaway loop.`);
  ctx.outcome = "maxsteps";
  ctx.log(C.dim, `${tag}⛁ session total ~${runStats(ctx).tok} tok`);
  return stopMsg;
}

// ปิดงาน Circuit 1: บันทึก event + (ถ้ามี error) สะท้อนแบบ 1 LLM call — fire-and-forget ไม่กระทบผู้ใช้
function newRun(parent = null, limit = 0) {
  return {
    runId: crypto.randomUUID(), parentRunId: parent?.runId ?? null,
    budget: parent?.budget ?? new TokenBudget(limit),
    inputTok: 0, outputTok: 0, estimated: false,
    tok: 0, errors: [], tools: {}, stepsUsed: 0, outcome: null, t0: Date.now(),
    children: [], checkpointIds: [], written: new Map(),
    // The main run owns pins until all its verification decisions are complete.
    pins: parent?.pins ?? new Set(),
    parent,
  };
}

function runStats(ctx) {
  const { tok: ownTok = 0, children = [] } = ctx;
  const childTok = children.reduce((sum, child) => sum + child.tok, 0);
  const inputTok = children.reduce((sum, child) => sum + child.inputTok, ctx.inputTok || 0);
  const outputTok = children.reduce((sum, child) => sum + child.outputTok, ctx.outputTok || 0);
  const estimated = !!ctx.estimated || children.some(child => child.estimated);
  return { ownTok, childTok, tok: ownTok + childTok, inputTok, outputTok,
    tokenBudget: ctx.budget?.limit || 0, estimated, children };

}

function finalizeLearning(ctx, userTask, depth) {
  ctx.outcome ||= ctx.signal?.aborted ? "stopped" : "crashed";
  if (ctx.parent) {
    ctx.parent.children.push({
      runId: ctx.runId, parentRunId: ctx.parentRunId, steps: ctx.stepsUsed,
      tools: ctx.tools, outcome: ctx.outcome, ...runStats(ctx),
    });
  }
  if (depth !== 0) return;
  const pending = Promise.allSettled([learnFromRun(ctx, userTask), learnEvalFromRun(ctx, userTask, depth)]);
  pendingLearning.add(pending);
  pending.then(() => pendingLearning.delete(pending));
}

// ===============================================================
// บีบอัดงาน (task) ก่อนส่งให้โมเดล — เหมือน compress.rs ฝั่ง Rust (ค่าเท่ากัน)
// ตัดสิ่งที่ไม่จำเป็นออกก่อน (ช่องว่างท้าย/บรรทัดว่างซ้ำ/บรรทัดซ้ำ/บรรทัดยาวผิดปกติ)
// แล้วค่อยตัดกลาง+ท้ายเฉพาะเมื่อยาวเกินจริง พร้อม marker กลาง (โมเดลไม่เข้าใจผิด)
// ===============================================================
const MAX_TASK_CHARS = 40000;
const LINE_MAX_CHARS = 700;
const DEDUPE_MIN_CHARS = 24;

function headTailTask(text, max) {
  const chars = [...text];
  const total = chars.length;
  const headBudget = Math.floor(max * 0.65);
  const tailBudget = max - headBudget;
  let headEnd = Math.min(headBudget, total);
  let cut = headEnd;
  while (cut > 0 && chars[cut - 1] !== "\n") cut--;
  if (cut > 0) headEnd = cut;
  const head = chars.slice(0, headEnd).join("");
  let tailStart = Math.max(0, total - tailBudget);
  let probe = tailStart;
  while (probe < total && chars[probe] !== "\n") probe++;
  tailStart = probe < total ? probe + 1 : Math.max(0, total - tailBudget);
  const tail = chars.slice(tailStart).join("");
  const removedChars = Math.max(0, total - head.length - tail.length);
  const removedLines = chars.slice(headEnd, tailStart).filter((c) => c === "\n").length;
  return `${head}\n… [ตัดกลางออก ${removedLines} บรรทัด / ${removedChars} ตัวอักษร — ถ้าต้องการส่วนที่ถูกตัดให้ถามเพิ่ม] …\n${tail}`;
}

function compressTask(task) {
  const originalChars = [...String(task ?? "")].length;
  let removedLines = 0;
  let truncated = false;

  const normalized = String(task ?? "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = [];
  let blankRun = false;
  for (const raw of normalized.split("\n")) {
    const line = raw.replace(/\s+$/, "");
    if (line.trim() === "") {
      if (blankRun) { removedLines++; continue; }
      blankRun = true;
      lines.push("");
      continue;
    }
    blankRun = false;
    lines.push(line);
  }
  while (lines.length && lines[lines.length - 1].trim() === "") lines.pop();

  // นับความถี่ของแต่ละบรรทัด (บรรทัดสั้นซ้ำ >= 3 ครั้งถือเป็นสัญญาณรบกวน)
  const occ = new Map();
  for (const l of lines) {
    const k = l.trim();
    if (!k) continue;
    occ.set(k, (occ.get(k) || 0) + 1);
  }
  const seen = new Set();
  const kept = [];
  for (const line of lines) {
    const key = line.trim();
    if (!key) { kept.push(line); continue; }
    const count = occ.get(key) || 1;
    const isDup = seen.has(key);
    seen.add(key);
    if (isDup && (key.length >= DEDUPE_MIN_CHARS || count >= 3)) { removedLines++; continue; }
    kept.push(line);
  }

  const out = [];
  for (const line of kept) {
    const chars = [...line];
    const n = chars.length;
    if (n > LINE_MAX_CHARS) {
      truncated = true;
      const head = chars.slice(0, Math.floor(LINE_MAX_CHARS * 0.6)).join("");
      const tail = chars.slice(n - Math.floor(LINE_MAX_CHARS * 0.3)).join("");
      out.push(`${head} …[ตัดกลางบรรทัด ${n} ตัวอักษร]… ${tail}`);
    } else {
      out.push(line);
    }
  }
  let text = out.join("\n");

  if ([...text].length > MAX_TASK_CHARS) {
    truncated = true;
    text = headTailTask(text, MAX_TASK_CHARS);
  }
  const newChars = [...text].length;
  const savedPct = originalChars ? Math.min(100, Math.floor(((originalChars - newChars) * 100) / originalChars)) : 0;
  let note = "";
  if (newChars < originalChars) {
    note = `📦 บีบอัดงาน ${originalChars} → ${newChars} ตัวอักษร (ลด ${savedPct}%)`;
    if (removedLines > 0) note += ` · ตัดบรรทัดเปล่า/ซ้ำ ${removedLines} บรรทัด`;
    if (truncated) note += " · ตัดกลางบางส่วน (มี marker บอกในข้อความ)";
  }
  return { text, note, originalChars, newChars, removedLines, truncated };
}

// agentLoop = agentLoopCore + Circuit 1 learn-hook ที่ห้ามพลาด (จับทั้ง return ปกติและ throw เช่น กด Stop)
async function agentLoop(userTask, opts = {}, ctx = newRun(null, opts.tokenBudget)) {
  const depth = opts.depth ?? 0;
  // ⚠️ parity กับ Rust: คู่กับ commands.rs → agent_loop
  //   - บีบอัดงานก่อน (ครั้งเดียว)
  //   - ตัดคำหยาบ/ตรวจอารมณ์/เตรียมบริบทแชท → ทำใน agentLoopCore (ครั้งเดียว)
  //   เดิม: cleanProjectContext ก่อน + prepareSessionHistory ซ้ำ 2 รอบ → anchor หาย
  // บีบอัดงาน (ไม่มีลิมิตความยาว — งานยาวได้ แต่ประหยัด token ด้วยการตัดสิ่งที่ไม่จำเป็น)
  const compressed = compressTask(userTask);
  if (compressed.note && typeof opts.onLog === "function") {
    try { opts.onLog(compressed.note); } catch { /* ห้ามพังเพราะ log */ }
  }
  try {
    return await agentLoopCore(compressed.text, opts, ctx);
  } finally {
    if (!ctx.parent) {
      for (const d of ctx.delegated || []) {
        if (needsReview(d)) transitionTask(ctx, d, "escalated");
      }
      releasePins(ctx.pins);
      const { ownTok, childTok, tok, tokenBudget } = runStats(ctx);
      ctx.log?.(C.dim, "⛁ usage main=" + ownTok + " sub=" + childTok + " total=" + tok + " budget=" + tokenBudget);
    }
    try { finalizeLearning(ctx, compressed.text, depth); } catch { /* ไม่มีข้อผิดพลาดจากการเรียนรู้ */ }
  }
}

function stopForBudget(ctx) {
  ctx.outcome = "budget";
  const pending = ctx.delegated.filter(t => t.status !== "passed").map(t => t.id + " (" + t.status + ")");
  const remaining = pending.length ? "งานที่ต้องตรวจต่อ " + pending.join(", ") : "ยังต้องตรวจผลงานหลัก";
  const note = "Stopped: token budget — หยุดตามงบโทเคนหลัง " + ctx.stepsUsed + " ขั้นตอน ใช้ " +
    ctx.budget.used + " จาก " + ctx.budget.limit + " โทเคน · " + remaining + " · เก็บไฟล์ที่แก้ไว้เพื่อให้ตรวจต่อ";
  ctx.log(C.yellow, note);
  return note;
}

// ---------------------------------------------------------------
// TOOL DISPATCH: เรียกขนานได้ (Promise.all) + dedupe cache ต่อ run
// เผื่อโมเดลถามซ้ำ query เดิม — cache เลย ไม่เสียค่าใช้จ่าย/เวลา
// ---------------------------------------------------------------
// รอบ #17: tool ที่ "อ่านอย่างเดียว" → cache ผลลัพธ์ได้ (ประหยัด token)
// ทุก tool อื่น (แก้ไฟล์/รันคำสั่ง/มอบงานย่อย/บันทึกแผน) = เปลี่ยน state
// → ไม่ cache และต้องล้าง cache เดิมทิ้ง (ไม่งั้น agent จะอ่านไฟล์เก่าแล้ววนแก้ผิดจนเตะ maxSteps)
// — คู่กับ READ_ONLY_TOOLS ใน desktop/src-tauri/src/agent/tools.rs
const READ_ONLY_TOOLS = ["file_read", "file_grep", "file_list", "web_search", "web_fetch", "calculator", "js_eval", "memory_recall"];
function isReadOnlyTool(name) { return READ_ONLY_TOOLS.includes(name); }

const WORK_PHASES = {
  "run_command": "กำลังรันคำสั่ง",
  "file_edit": "กำลังแก้ไขไฟล์",
  "file_write": "กำลังเขียนไฟล์",
  "task_verify": "กำลังตรวจงานย่อย",
  "research_subagent": "กำลังมอบหมายงานย่อย",
  "web_search": "กำลังค้นหาแหล่งข้อมูล",
  "web_fetch": "กำลังอ่านแหล่งข้อมูล",
  "file_grep": "กำลังค้นหาในโปรเจกต์",
  "file_read": "กำลังอ่านไฟล์",
  "save_plan": "กำลังบันทึกแผน"
};

// Parallel commands can observe the pre-edit file. Only subsequent batches count.
class EditReview {
  edited = false;
  changed = false;
  fresh = false;
  failed = new Set();
  batch = [];
  prompted = false;
  write() { this.changed = true; }
  record({ cmd, code }) {
    // Listing files / printing a value is not evidence of a check.
    if (/^(?:(?:echo|printf|pwd|ls|cat|head|tail|whoami|which|true|env|dir|cd)(?:\s|$)|git\s+(?:status|log|branch)(?:\s|$)|\S+\s+(?:--version|-v)$)/i.test(cmd.trim())) return;
    this.batch.push({ cmd, code });
  }
  gap() {
    if (!this.edited) return "";
    return this.failed.size ? "ยังมีคำสั่งที่ไม่ผ่านและยังไม่ได้รันซ้ำจนสำเร็จ" : !this.fresh ? "ยังไม่มีผลรันคำสั่งตรวจหลังแก้ไฟล์ล่าสุด" : "";
  }
  finishBatch() {
    if (!this.changed && !this.batch.length) return "";
    if (this.changed) {
      this.edited = true;
      this.fresh = false;
    } else {
      this.fresh = this.edited;
      for (const run of this.batch) if (run.code === 0) this.failed.delete(run.cmd);
    }
    for (const run of this.batch) if (run.code !== 0) this.failed.add(run.cmd);
    this.batch = [];
    this.changed = false;
    return this.edited ? this.gap() || "คำสั่งหลังแก้ไฟล์จบด้วย exit 0" : "";
  }
}

async function runToolCalls(toolCalls, ctx) {
  const parsed = toolCalls.map((tc) => {
    let args = {};
    try { args = JSON.parse(tc.function.arguments || "{}"); }
    catch { /* โมเดลบางทีเขียน JSON พัง — ให้ error กลับไปเอง */ }
    ctx.log(C.yellow, `  ${ctx.tag}→ ${tc.function.name}(${truncate(JSON.stringify(args), 120)})`);
    // ---- loop guard (รอบ #12): นับการเรียก (tool, path) เดิมในรอบนี้ ----
    // (เคยเกิด: ยิง file_read ไฟล์เดิม 20+ ครั้งด้วย offset ต่างๆ → ครบ max steps + กิน 230k token)
    const pathForCount = typeof args.path === "string" ? args.path : "";
    const countKey = tc.function.name + "::" + pathForCount;
    const count = (ctx.callCounts.get(countKey) || 0) + 1;
    ctx.callCounts.set(countKey, count);
    return { tc, args, key: tc.function.name + "::" + JSON.stringify(args), count, pathForCount, readOnly: isReadOnlyTool(tc.function.name) };
  });
  const outs = await Promise.all(parsed.map(async ({ tc, args, key, count, pathForCount, readOnly }) => {
    if (readOnly && ctx.cache.has(key)) {
      ctx.log(C.dim, `  ${ctx.tag}↻ cached (${tc.function.name}) — reused to save cost`);
      const hit = String(ctx.cache.get(key) ?? "");
      return { id: tc.id, result: hit + repeatWarning(tc.function.name, pathForCount, count) };
    }
    let result;
    try {
      if (!ctx.parent && tc.function.name === "run_command") checkpointBefore(tc.function.name, args, ctx);
      result = await runTool(tc.function.name, args, ctx);
      // ---- STREAMING TOOL-OUTPUT: ส่งผล tool ออกไปทีละตัวทันที ----
      // ผู้ใช้เห็นผลลัพธ์ของแต่ละ tool ขณะที่ยังรันอยู่ ไม่ต้องรอจนจบ
      if (String(result).trim()) {
        ctx.log(C.dim, `  ${ctx.tag}← ${tc.function.name}: ${affect.previewToolResult(result, 240)}`);
      }
    } catch (err) {
      // Error Handling: ไม่ crash — ห่อ error กลับเข้า context
      // ให้โมเดล "เห็นข้อผิดพลาดแล้ววางแผนแก้เอง" + Circuit 1 เก็บไปเรียนเป็นกฎ
      result = `Error: ${err.message}`;
      ctx.errors.push(scrubSecrets(err.message).slice(0, 200));
      if (ctx.errors.length > 8) ctx.errors.shift();
      ctx.log(C.red, `  ${ctx.tag}✗ ${result}`);
    }
    // รอบ #17: cache เฉพาะ tool ที่อ่านอย่างเดียว — tool ที่แก้ state ไม่ cache (และล้าง cache เดิม)
    if (readOnly) ctx.cache.set(key, result);
    ctx.tools[tc.function.name] = (ctx.tools[tc.function.name] || 0) + 1;
    return { id: tc.id, result: String(result) + repeatWarning(tc.function.name, pathForCount, count) };
  }));
  // รอบ #17: พอมีอะไรไปแก้ไฟล์/มอบงานย่อย → ผลลัพธ์ที่ cache ไว้อาจเก่า → ทิ้งให้อ่านใหม่
  if (parsed.some((p) => !p.readOnly)) ctx.cache.clear();
  return outs;
}

// ---------------------------------------------------------------
// ENTRY POINT — รับงานจากผู้ใช้ แล้วส่งให้ orchestrator
// ---------------------------------------------------------------
async function main() {
  // CLI: โชว์ playbook/evals ที่ agent เรียนไว้โดยไม่เสียค่า token (ไม่ต้องมี key)
  if (process.argv.includes("--evals")) return printEvals();
  if (process.argv.includes("--playbook")) return printPlaybook();
  const args = process.argv.slice(2);
  const pos = args.indexOf("--token-budget");
  if (pos >= 0 && args[pos + 1] == null) throw new Error("Missing --token-budget value");
  const tokenBudget = parseTokenBudget(pos >= 0 ? args.splice(pos, 2)[1] : process.env.AGENT_TOKEN_BUDGET);
  CONFIG.apiKey = await getApiKey();
  let task = args.join(" ");
  if (!task) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    task = await new Promise((r) => rl.question("Research topic: ", r));
    rl.close();
  }
  const answer = await agentLoop(task, { depth: 0, tokenBudget });
  console.log(answer);
  // A completed reflection must not keep the CLI alive for the timeout.
  let timer;
  try {
    await Promise.race([whenLearned(), new Promise(resolve => { timer = setTimeout(resolve, 15000); })]);
  } finally { clearTimeout(timer); }
}

// ----- รันโหมด CLI เฉพาะเมื่อถูกเรียกตรงๆ เช่น `node research-agent.js ...`
// (ถูก require โดย server.js จะไม่รัน เพื่อให้เรียก agentLoop เองได้)
if (require.main === module) {
  main().catch((e) => {
    console.error("FATAL:", e.message);
    process.exit(1);
  });
}

module.exports = { EditReview, CONFIG, agentLoop, compressTask, prepareSessionHistory, getApiKey, log, C, truncate, readSlice, toolFileRead, listRootEntries, projectBlock, repeatWarning, loadPlaybookForTask, addRule, loadPlaybook, loadPlaybookFor, playbookSummary, reflectOnRun, learnFromRun, getTools, CODE_TOOLS, SUBAGENT_TOOLS, loadSkills, loadEvalsForTask, addEval, loadEvals, loadEvalsFor, evalSummary, loadAgentsRules, agentsRulesFor, writeAgentsRulesFor, scopeKey, scopeDir, scopePath, SYSTEM_PROMPT, CODE_SYSTEM_PROMPT, MEMBER_CODE_SYSTEM_PROMPT, TOOL_SPECS, PROJECT_READ_TOOLS, AGENTS_FILE, PLAN_FILE, loadPlan, getToolsPlanSpec: PLAN_SPECS, loadCkpts, checkpointBefore, restoreCheckpoint, diffCheckpoint, diffText, whenLearned, affect, affectLlm, relevantSkillsForTask, skillCatalog, skillUsageText, SKILL_LOAD_SPEC, DELEGATE_RULES, SUB_RULES, SUB_SYSTEM_PROMPT, parseAccept, checkScope, runMachineCheck, buildReport, normalizeRel, revertCheckpoints, READ_ONLY_TOOLS, isReadOnlyTool };
