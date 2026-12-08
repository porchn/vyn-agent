/**
 * วัด "โมเดลคู่งาน" (worker model) — รอบ #15
 *
 * จำลองการรัน sub-agent จริง (depth=1):
 *   system = SYSTEM_PROMPT (research)   ·   tools = SUBAGENT_TOOLS (อ่านอย่างเดียว)
 *   call 1 → คาดหวัง tool_call (อ่านไฟล์/ค้นหา)
 *   call 2 → ป้อนผล tool (มี marker) แล้วขอรายงานสรุป
 * วัด: เวลาจริง · token เข้า/ออก · เรียก tool ถูกไหม · รายงานถูกไหม (เจอ marker)
 *       + คิดเงินจริงจากราคาของ OpenRouter (ดึงจาก /models)
 *
 * รัน: node desktop/tools/measure-worker-model.mjs
 * (ห้ามพิมพ์ค่า key — อ่านจากไฟล์ .openrouter_key แล้วใช้เฉย ๆ)
 */
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const agent = require(path.join(ROOT, "research-agent.js"));

const BASE = process.env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1";
const keyFile = path.join(ROOT, ".openrouter_key");
let apiKey = process.env.OPENROUTER_API_KEY || "";
if (!apiKey) {
  try {
    apiKey = readFileSync(keyFile, "utf8").trim();
  } catch {
    /* ไม่มีไฟล์ key */
  }
}
if (!apiKey) {
  console.log("ไม่พบ API key — ข้ามการวัด");
  process.exit(2);
}

const MAIN = process.env.WORKER_MAIN_MODEL || "nvidia/nemotron-3.5-super-vl:free";
const CANDIDATES = (
  process.env.WORKER_CANDIDATES ||
  [
    "nvidia/nemotron-3.5-lightning:free",
    "nvidia/nemotron-3.5-lightning",
    "deepseek/deepseek-v4-flash",
    "qwen/qwen3.7-flash",
  ].join(",")
)
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const BRIEF =
  "สำรวจโปรเจกต์นี้ว่าส่วน AFFECT (ผู้อ่านอารมณ์ผู้ใช้) อยู่ที่ไฟล์ไหน " +
  "แล้วสรุปขั้นตอนการทำงานสั้น ๆ พร้อม path ของไฟล์ที่เกี่ยวข้อง";

const WORKER_STEPS = Number(process.env.WORKER_STEPS || 5);

const MARKER = "MARKER_WORKER_7F3A";
/** ผล tool จำลอง — ต่างกันตามชนิด tool (ใกล้เคียงของจริง) */
const TOOL_RESULTS = {
  file_list:
    "affect.rs\naffect_llm.rs\nagent/mod.rs\nREADME.md\nprompt.rs\nevals.rs\nplaybook.rs",
  file_read: [
    `affect.rs — ${MARKER}`,
    "pub fn analyze(user_task: &str) -> UserState { ... }",
    "pub fn fallback_goal(prepared: &[Msg], current: &str) -> String { ... }",
    "// แยกอารมณ์ + goal + pending + done ออกจากข้อความผู้ใช้",
  ].join("\n"),
  file_grep: "affect.rs:588: pub fn fallback_goal(prepared, current) -> String",
  web_search: "ผลค้นหา: AFFECT = ชั้นอ่านอารมณ์ผู้ใช้ก่อนเข้าลูปหลัก",
};
const DEFAULT_TOOL_RESULT = "ไม่มีข้อมูล";

const SYSTEM = agent.SYSTEM_PROMPT;
const TOOLS = agent.SUBAGENT_TOOLS;

/**
 * prompt สำหรับ worker: บอกให้ "จบงาน" เพราะโมเดลถูกเรียกแบบเดียวกัน
 * (ผลวัดรอบแรก: โมเดลถูกเรียก tool ซ้ำจนครบ max_steps แล้วไม่มีรายงานให้ orchestrator)
 */
const WORKER_SYSTEM = `${SYSTEM}

== SUB-AGENT RULES (you are a worker) ==
- You have at most ${WORKER_STEPS} tool steps. Do not waste them.
- Never repeat a tool call with the same arguments — the result will be identical.
- You have ONE job: read what you need, then STOP and write the final report.
- The report is all the orchestrator sees — include concrete file paths and facts.
- If you are running out of steps, write the report NOW with what you already have.`;

/**
 * variant C: บังคับรูปแบบรายงานให้ชัด (JSON) + จำกัด step เข้ม
 * ตั้งใจแก้อาการ "วนไม่จบ" — โมเดลที่วนจะถูกบังคับให้จบด้วยรูปแบบ
 */
const WORKER_SYSTEM_STRICT = `${WORKER_SYSTEM}

== OUTPUT FORMAT (strict) ==
Reply with ONE JSON object and nothing else:
{"files": ["path/one", "path/two"], "findings": ["finding 1", "finding 2"], "answer": "one-paragraph answer"}
- "answer" must be non-empty even if you found nothing (say so).
- Do NOT call any tool after you can write the JSON.`;

async function call(model, messages, temperature = 0.2) {
  const t0 = Date.now();
  const res = await fetch(`${BASE}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages,
      tools: TOOLS,
      tool_choice: "auto",
      temperature,
      max_tokens: 1200,
    }),
  });
  const ms = Date.now() - t0;
  if (!res.ok) {
    const txt = await res.text();
    return { ok: false, ms, error: `HTTP ${res.status} · ${txt.slice(0, 180)}` };
  }
  const j = await res.json();
  const choice = j.choices?.[0]?.message || {};
  return {
    ok: true,
    ms,
    content: choice.content || "",
    reasoning: choice.reasoning || choice.reasoning_content || "",
    toolCalls: choice.tool_calls || [],
    usage: j.usage || { prompt_tokens: 0, completion_tokens: 0 },
    finish: j.choices?.[0]?.finish_reason,
  };
}

/**
 * รัน 1 sub-agent จำลอง — วนแบบเดียวกับ agent loop จริง (สูงสุด 6 step):
 *   โมเดลเรียก tool → ให้ผล tool ปลอม (มี marker) → เรียกต่อจนกว่าโมเดลตอบเป็นข้อความ
 */
async function runSubagent(model, { system = SYSTEM, steps = 6 } = {}) {
  const msgs = [
    { role: "system", content: system },
    { role: "user", content: BRIEF },
  ];
  let inTok = 0;
  let outTok = 0;
  let ms = 0;
  let calls = 0;
  const toolNames = [];
  const callCounts = new Map();
  const cache = new Map();
  let final = "";
  let firstArgs = "";

  for (let step = 1; step <= steps; step++) {
    const r = await call(model, msgs);
    if (!r.ok) return { ok: false, error: r.error, ms };
    ms += r.ms;
    calls++;
    inTok += r.usage.prompt_tokens || 0;
    outTok += r.usage.completion_tokens || 0;

    const tcs = r.toolCalls || [];
    if (!tcs.length) {
      final = r.content || r.reasoning || "";
      break;
    }
    toolNames.push(tcs[0]?.function?.name || "?");
    if (step === 1) firstArgs = String(tcs[0]?.function?.arguments || "{}").slice(0, 90);

    msgs.push({
      role: "assistant",
      content: r.content || "",
      tool_calls: tcs,
    });
    for (const tc of tcs) {
      const name = tc.function?.name || "";
      let args = {};
      try {
        args = JSON.parse(tc.function?.arguments || "{}");
      } catch {
        /* args พัง → ใช้ค่าว่าง */
      }
      // ---- loop guard + dedupe เหมือนของจริง (JS: runToolCalls / Rust: run_tool_calls) ----
      const pathForCount = typeof args.path === "string" ? args.path : "";
      const countKey = name + "::" + pathForCount;
      const count = (callCounts.get(countKey) || 0) + 1;
      callCounts.set(countKey, count);
      const cacheKey = name + "::" + JSON.stringify(args);
      let result = cache.get(cacheKey);
      if (result === undefined) {
        result = TOOL_RESULTS[name] || DEFAULT_TOOL_RESULT;
        cache.set(cacheKey, result);
      }
      if (count >= 3 && pathForCount) {
        result +=
          `\n[LOOP GUARD] You called ${name} on "${pathForCount}" ${count} times in this run and the result did not change.\n` +
          `-> Change your approach: use file_grep to find a line number, then file_read with offset, or edit the file directly.`;
      }
      msgs.push({
        role: "tool",
        tool_call_id: tc.id || "call_1",
        content: result,
      });
    }
  }

  return {
    ok: true,
    ms,
    calls,
    toolName: toolNames.join(" → ") || "(ไม่เรียก tool)",
    toolArgs: firstArgs,
    inTok,
    outTok,
    len: final.length,
    found: final.includes(MARKER),
    usedTool: /fallback_goal|analyze\(/.test(final),
    mentionsFile: /affect\.rs/.test(final),
    preview: final.replace(/\s+/g, " ").slice(0, 150),
  };
}

// ---- ราคาจริงจาก OpenRouter ----
const priceMap = new Map();
try {
  const r = await fetch(`${BASE}/models`);
  const j = await r.json();
  for (const m of j.data || []) {
    priceMap.set(m.id, {
      in: Number(m.pricing?.prompt || 0),
      out: Number(m.pricing?.completion || 0),
      free: !Number(m.pricing?.prompt || 0),
    });
  }
} catch {
  /* ไม่มีราคา = คิดเงินไม่ได้ */
}

const VARIANTS = (process.env.WORKER_VARIANTS || "A,B,C").split(",").map((s) => s.trim());
const SKIP_MAIN = process.env.SKIP_MAIN === "1";
const MODELS = SKIP_MAIN ? CANDIDATES : [MAIN, ...CANDIDATES];
const VARIANT_OPTS = {
  A: { system: SYSTEM, steps: 6 },
  B: { system: WORKER_SYSTEM, steps: WORKER_STEPS },
  C: { system: WORKER_SYSTEM_STRICT, steps: Number(process.env.WORKER_STEPS_C || 3) },
};

console.log(`โมเดลหลัก (เทียบ): ${MAIN}`);
console.log(`ผู้สมัคร worker: ${CANDIDATES.join(", ")}`);
console.log(`เครื่องมือที่ส่งให้ sub-agent: ${TOOLS.length} ตัว`);
console.log(
  `variant A = prompt เดิม 6 steps | B = prompt คู่งาน ${WORKER_STEPS} steps | C = คู่งาน+JSON ${VARIANT_OPTS.C.steps} steps\n`,
);

const rows = [];
for (const m of MODELS) {
  for (const variant of VARIANTS) {
    const isMain = m === MAIN;
    const r = await runSubagent(m, VARIANT_OPTS[variant]);
    const p = priceMap.get(m);
    const cost = r.ok && p ? (r.inTok * p.in + r.outTok * p.out) : null;
    rows.push({ model: m, variant, isMain, ...r, cost, price: p });
    if (!r.ok) {
      console.log(`❌ ${m} [${variant}] — ${r.error}`);
    } else {
      console.log(`✅ ${m} [${variant}]`);
      console.log(
        `   เวลา ${r.ms} ms · ${r.calls} call · token ${r.inTok} in / ${r.outTok} out`,
      );
      console.log(`   tool: ${r.toolName} ${r.toolArgs}`);
      console.log(
        `   รายงาน: ${r.len} ตัวอักษร · ใช้ข้อมูลจาก tool=${r.usedTool ? "yes" : "NO"} · พูดถึงไฟล์=${r.mentionsFile ? "yes" : "NO"}`,
      );
      console.log(`   ค่าใช้จ่าย: ${cost === null ? "?" : "$" + cost.toFixed(6)}`);
      console.log(`   ตัวอย่าง: ${r.preview}`);
    }
    console.log("");
  }
}

console.log("สรุป (ต้นทุนต่อ sub-agent 1 รอบ)");
const mainRow = rows.find((r) => r.isMain && r.variant === "A");
console.log(
  "โมเดล".padEnd(40) +
    "var".padEnd(6) +
    "เวลา(ms)".padEnd(12) +
    "call".padEnd(8) +
    "tok in".padEnd(10) +
    "tok out".padEnd(10) +
    "ค่าใช้จ่าย".padEnd(12) +
    "ใช้ข้อมูล tool",
);
for (const r of rows) {
  if (!r.ok) {
    console.log(r.model.padEnd(40) + r.variant.padEnd(6) + "ERROR");
    continue;
  }
  const cost = r.cost === null ? "?" : "$" + r.cost.toFixed(6);
  console.log(
    r.model.padEnd(40) +
      r.variant.padEnd(6) +
      String(r.ms).padEnd(12) +
      String(r.calls).padEnd(8) +
      String(r.inTok).padEnd(10) +
      String(r.outTok).padEnd(10) +
      cost.padEnd(12) +
      (r.usedTool ? "ครบ" : "ไม่ครบ"),
  );
}
if (mainRow?.ok) {
  console.log("\nเทียบกับโมเดลหลัก (variant A):");
  for (const r of rows.filter((x) => x.ok && !x.isMain)) {
    console.log(
      `  ${r.model} [${r.variant}] → เวลา ${r.ms < mainRow.ms ? "เร็วกว่า" : "ช้ากว่า"} ${Math.abs(Math.round((1 - r.ms / mainRow.ms) * 100))}%` +
        ` · tok in ${r.inTok < mainRow.inTok ? "น้อยกว่า" : "มากกว่า"} ${Math.abs(Math.round((1 - r.inTok / mainRow.inTok) * 100))}%` +
        ` · รายงาน${r.usedTool ? "ครบ" : "ไม่ครบ"}`,
    );
  }
}
