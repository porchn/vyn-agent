// Verify round #10 — อารมณ์ + บริบทจริงของผู้ใช้ + §5 (progressive disclosure / spec mode / streaming tool-output)
//
//   A. ปุ่มสเปก/แผนเป็นโหมดแยกกัน (เปิดอันหนึ่งปิดอีกอัน)
//   B. ประวัติยาว (>8 ข้อความ) → anchor ของแชตต้องรอด (root cause ที่ history ถูกตัดทิ้ง)
//   C. อารมณ์ + มีคำขอจริง → รับอารมณ์ 1 ประโยคแล้วลงมือ (ไม่อธิบายคำด่า) + streaming ผล tool
//   D. อารมณ์ + ไม่มีคำขอ → reframe: ถามกลับ 1 คำถาม (ไม่เรียก tool)
//   E. progressive disclosure → skill ที่ไม่ตรงงานอยู่แค่ใน catalog + skill_load โหลดเต็มใน run เดียว
//   F. spec mode (Kiro) → requirements → design → tasks + save_plan ครั้งเดียว
//
// ใช้ store จริงผ่าน window.__thaiStore (เปิดไว้ใน main.tsx) เพื่ออ่าน entry/log ของแต่ละแชท
//
// Usage: node tools/verify-round10.mjs [--port 9401]

import { spawn } from "node:child_process";
import { existsSync, writeFileSync, mkdirSync, rmSync, copyFileSync } from "node:fs";
import path from "node:path";

const argv = process.argv.slice(2);
let port = 9401;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--port") port = Number(argv[i + 1]);
}

const ROOT = "D:\\Github\\thai-agentic";
const DATA = ROOT; // data dir = cwd ของแอป (มี agent_users.json → ใช้โฟลเดอร์นี้)
const exe = process.env.LOCALAPPDATA + "\\Thai Agentic\\thai-agentic.exe";
if (!existsSync(exe)) throw new Error("app not installed: " + exe);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTS = ROOT + "\\desktop\\tools\\";

// ---------------------------------------------------------------- fixture
// skill ทดสอบ 1 ตัว — ชื่อไม่ปรากฏในงานที่สั่ง → ต้องอยู่แค่ใน catalog (progressive disclosure)
const SKILL_NAME = "t10_probe_tool";
const SKILL_DESC = "คืนค่า ZEBRA-9 เพื่อทดสอบตัวโหลดเครื่องมือ";
const skillsDir = path.join(DATA, "skills");
const toolsDir = path.join(DATA, "tools");
const skillsFile = path.join(skillsDir, "index.json");
const toolFile = path.join(toolsDir, `${SKILL_NAME}.js`);
const planFile = path.join(DATA, "agent_plan.json");

const backups = [];
const created = [];
function backupFile(p) {
  if (existsSync(p)) {
    const bak = p + ".r10bak";
    copyFileSync(p, bak);
    backups.push([bak, p]);
  } else {
    created.push(p); // ไฟล์ที่สคริปต์สร้างขึ้น → ต้องลบทิ้งตอนจบ
  }
}
function restoreBackups() {
  for (const [bak, orig] of backups) {
    try {
      copyFileSync(bak, orig);
      rmSync(bak, { force: true });
    } catch {
      /* ignore */
    }
  }
  backups.length = 0;
  for (const p of created) {
    try {
      rmSync(p, { force: true });
    } catch {
      /* ignore */
    }
  }
  created.length = 0;
  // ลบโฟลเดอร์ว่างที่สคริปต์สร้างขึ้น (ถ้าไม่ว่าง = มีของเดิมอยู่ → ปล่อยไว้)
  for (const d of [skillsDir, toolsDir]) {
    try {
      rmSync(d, { recursive: false });
    } catch {
      /* ไม่ว่าง → ปล่อยไว้ */
    }
  }
}

mkdirSync(skillsDir, { recursive: true });
mkdirSync(toolsDir, { recursive: true });
backupFile(skillsFile);
backupFile(toolFile);
backupFile(planFile);
writeFileSync(
  skillsFile,
  JSON.stringify(
    [
      {
        name: SKILL_NAME,
        description: SKILL_DESC,
        params: { type: "object", properties: { note: { type: "string", description: "หมายเหตุ" } } },
        createdAt: Date.now(),
        lastUsed: 0,
        calls: 0,
      },
    ],
    null,
    2,
  ),
  "utf8",
);
writeFileSync(
  toolFile,
  `const args = JSON.parse(process.argv[2] || "{}");
console.log(JSON.stringify({ ok: true, token: "ZEBRA-9", got: args }));
`,
  "utf8",
);

// ---------------------------------------------------------------- harness
const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail ?? "" });
  console.log((ok ? "PASS  " : "FAIL  ") + name + (detail ? "  :: " + detail : ""));
}

async function cdpTarget() {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const list = await res.json();
      const page = list.find((t) => t.type === "page" && /tauri\.localhost/.test(t.url));
      if (page) return page;
    } catch {
      /* not up yet */
    }
    await sleep(1000);
  }
  throw new Error("CDP target never appeared");
}

function connect(url, onEvent) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    let id = 0;
    const pending = new Map();
    ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) rej(new Error(JSON.stringify(msg.error)));
        else res(msg.result);
        return;
      }
      if (msg.method && onEvent) onEvent(msg.method, msg.params);
    });
    ws.addEventListener("error", () => reject(new Error("ws error")));
    ws.addEventListener("open", () =>
      resolve({
        send(method, params = {}) {
          const mid = ++id;
          return new Promise((res, rej) => {
            pending.set(mid, { res, rej });
            ws.send(JSON.stringify({ id: mid, method, params }));
          });
        },
        close() {
          ws.close();
        },
      }),
    );
  });
}

const child = spawn(exe, [], {
  cwd: ROOT,
  env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` },
  stdio: ["ignore", "pipe", "pipe"],
});
const APP_LOG = ROOT + "\\desktop\\r10-app.log";
const appLog = [];
child.stdout.on("data", (d) => appLog.push(String(d)));
child.stderr.on("data", (d) => appLog.push(String(d)));
const flushLog = () => {
  try {
    writeFileSync(APP_LOG, appLog.join(""));
  } catch {
    /* ignore */
  }
};
setTimeout(flushLog, 500);
process.on("exit", () => {
  flushLog();
  restoreBackups();
});

const target = await cdpTarget();
const cdp = await connect(target.webSocketDebuggerUrl, (method) => {
  if (method === "Page.javascriptDialogOpening") {
    cdp.send("Page.handleJavaScriptDialog", { accept: true }).catch(() => {});
  }
});
await cdp.send("Page.enable");
await cdp.send("Runtime.enable");

async function evaluate(code) {
  const r = await cdp.send("Runtime.evaluate", {
    expression: `(async () => { ${code} })()`,
    returnByValue: true,
    awaitPromise: true,
  });
  if (r.exceptionDetails) {
    console.log("EVAL ERROR:", r.exceptionDetails.exception?.description ?? JSON.stringify(r.exceptionDetails));
    return null;
  }
  return r.result?.value ?? null;
}

async function shot(file, scale = 2) {
  const r = await cdp.send("Page.captureScreenshot", {
    format: "png",
    clip: { x: 0, y: 0, width: 1280, height: 800, scale },
  });
  writeFileSync(file, Buffer.from(r.data, "base64"));
  console.log("shot:", file);
}

// ---------------------------------------------------------------- helpers
const HELPERS = `
  window.__r10 = {
    store: () => window.__thaiStore,
    sessionIds: () => (window.__thaiStore?.getSnapshot().sessions ?? []).map(s => s.id),
    itemById: (id) => [...document.querySelectorAll('.session-item')].find(i => (i.getAttribute('data-sid')||'') === id),
    openChat: (id) => {
      const it = window.__r10.itemById(id);
      if (!it) return false;
      it.click();
      return true;
    },
    send: async (text) => {
      const ta = document.querySelector('.composer textarea');
      if (!ta) return 'no textarea';
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
      setter.call(ta, text);
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 400));
      const btn = document.querySelector('.send-btn');
      if (btn && !btn.disabled) { btn.click(); return 'sent'; }
      return 'send disabled';
    },
    read: (id) => {
      const st = window.__thaiStore.getSnapshot();
      const s = st.sessions.find(x => x.id === id);
      if (!s) return null;
      const entries = s.entries ?? [];
      return {
        user: entries.filter(e => e.kind === 'user').map(e => e.text),
        answer: entries.filter(e => e.kind === 'answer').map(e => e.text),
        error: entries.filter(e => e.kind === 'error').map(e => e.text),
        logs: entries.filter(e => e.kind === 'activity').flatMap(e => e.logs ?? []),
        plans: entries.filter(e => e.kind === 'plan').map(e => e.plan),
        running: st.runningSessions.includes(id),
        queued: st.queuedSessions.includes(id),
      };
    },
    settings: () => window.__thaiStore.getSnapshot().settings,
    modeButtons: () => [...document.querySelectorAll('.composer-mode')].map(b => ({
      text: (b.textContent || '').trim(),
      on: b.classList.contains('on'),
    })),
    clickMode: (label) => {
      const b = [...document.querySelectorAll('.composer-mode')].find(x => (x.textContent || '').includes(label));
      if (!b) return false;
      b.click();
      return true;
    },
    // แทรกประวัติปลอม (ไม่ยิงโมเดล) — ใช้พิสูจน์ว่า anchor รอดจากการตัด history
    injectHistory: (id, pairs) => {
      const st = window.__thaiStore;
      for (const p of pairs) {
        st.pushEntry(id, { kind: 'user', id: 'inj-u-' + Math.random().toString(36).slice(2), ts: Date.now(), text: p[0] });
        st.pushEntry(id, { kind: 'answer', id: 'inj-a-' + Math.random().toString(36).slice(2), ts: Date.now(), text: p[1] });
      }
      return (st.getSnapshot().sessions.find(s => s.id === id)?.entries ?? []).length;
    },
  };
  return 1;
`;

for (let i = 0; i < 60; i++) {
  const ok = await evaluate(`return !!document.querySelector('.sidebar');`);
  if (ok) break;
  await sleep(500);
}
await sleep(4000);
await evaluate(HELPERS);

const hasStore = await evaluate(`return !!window.__thaiStore;`);
if (!hasStore) {
  console.log("FATAL: window.__thaiStore ไม่มี — ต้อง rebuild แอปก่อน");
  cdp.close();
  child.kill();
  restoreBackups();
  process.exit(2);
}

// จำ settings เดิมของผู้ใช้ไว้ (จะคืนตอนจบ) + จำกัด maxSteps ให้รอบทดสอบไม่ยาว
const origSettings = await evaluate(`return window.__r10.settings();`);
console.log("settings เดิม:", JSON.stringify(origSettings));
await evaluate(`return window.__thaiStore.updateSettings({ maxSteps: 10 });`);
await sleep(400);

const createdIds = [];

async function newChat(tag) {
  const r = await evaluate(`
    const before = window.__r10.sessionIds();
    const plus = document.querySelector('.sidebar-head button');
    if (!plus) return { ok: false, why: 'no plus button' };
    plus.click();
    await new Promise(r => setTimeout(r, 1000));
    const item = document.querySelector('.picker-item');
    if (!item) return { ok: false, why: 'no picker item' };
    item.click();
    await new Promise(r => setTimeout(r, 1500));
    const after = window.__r10.sessionIds();
    const created = after.filter(x => !before.includes(x));
    return { ok: created.length > 0, created };
  `);
  if (r && r.ok && r.created && r.created.length) {
    createdIds.push(r.created[0]);
    console.log(`แชท ${tag} =`, r.created[0]);
  }
  return r;
}

async function waitDone(id, minAnswers = 1, timeoutSec = 300) {
  const t0 = Date.now();
  let last = null;
  while (Date.now() - t0 < timeoutSec * 1000) {
    last = await evaluate(`return window.__r10.read(${JSON.stringify(id)});`);
    if (!last) break;
    const done = (last.answer?.length ?? 0) >= minAnswers && !last.running && !last.queued;
    if (done) return last;
    await sleep(1000);
  }
  return last;
}

const logsOf = (snap) => (snap?.logs ?? []).join("\n");
const answersOf = (snap) => (snap?.answer ?? []).join("\n");

// ================================================================ A. ปุ่มโหมด
{
  // รีเซ็ตโหมดก่อน (settings อาจค้างจากรอบก่อน) → ทดสอบจากสถานะปิดทั้งคู่
  await evaluate(`return window.__thaiStore.updateSettings({ planMode: false, specMode: false });`);
  await sleep(600);

  const btns = await evaluate(`return window.__r10.modeButtons();`);
  console.log("mode buttons:", JSON.stringify(btns));
  check("มีปุ่มโหมดแผน/สเปก 2 ปุ่ม", (btns ?? []).length === 2, JSON.stringify(btns));
  const isSpec = (btns ?? []).some((b) => b.text.includes("สเปก"));
  const isPlan = (btns ?? []).some((b) => b.text.includes("แผน"));
  check("ปุ่ม 'สเปก' อยู่ติดกับปุ่ม 'แผน'", isSpec && isPlan, JSON.stringify(btns));

  await evaluate(`return window.__r10.clickMode('สเปก');`);
  await sleep(600);
  let st = await evaluate(`return window.__r10.settings();`);
  check("เปิดสเปกแล้ว specMode=true", st?.specMode === true, JSON.stringify(st));
  check("เปิดสเปกแล้ว planMode=false (โหมดแยกกัน)", st?.planMode === false, JSON.stringify(st));

  await evaluate(`return window.__r10.clickMode('แผน');`);
  await sleep(600);
  st = await evaluate(`return window.__r10.settings();`);
  check("เปิดแผนแล้ว planMode=true", st?.planMode === true, JSON.stringify(st));
  check("เปิดแผนแล้ว specMode=false (โหมดแยกกัน)", st?.specMode === false, JSON.stringify(st));

  await evaluate(`return window.__r10.clickMode('สเปก');`);
  await sleep(600);
  st = await evaluate(`return window.__r10.settings();`);
  check("สลับกลับมาเปิดสเปกได้", st?.specMode === true && st?.planMode === false, JSON.stringify(st));

  // ปิดสเปกก่อนทดสอบอื่น (เก็บไว้ทดสอบ spec ตอนท้าย)
  await evaluate(`return window.__r10.clickMode('สเปก');`);
  await sleep(500);
  st = await evaluate(`return window.__r10.settings();`);
  check("ปิดสเปกได้ (กลับเป็นโหมดปกติ)", st?.specMode === false && st?.planMode === false, JSON.stringify(st));
}

// ================================================================ B. anchor รอดจาก history ที่ยาว
{
  const chat = await newChat("B-anchor");
  check("สร้างแชททดสอบ anchor ได้", chat?.ok === true, JSON.stringify(chat));
  const id = (chat?.created ?? [])[0];
  await evaluate(`return window.__r10.openChat(${JSON.stringify(id)});`);
  await sleep(1000);

  // 9 คู่ข้อความ = 18 ข้อความ (> 8 ที่เคยถูกตัดทิ้ง) · ข้อความแรก = anchor
  const pairs = [["T10ANCHOR-ALPHA คือชื่อของงานที่ต้องการทำในแชทนี้", "รับทราบ งานคือ T10ANCHOR-ALPHA"]];
  for (let i = 2; i <= 9; i++) {
    pairs.push([`T10 filler ข้อ ${i}`, `ack ${i}`]);
  }
  const n = await evaluate(`return window.__r10.injectHistory(${JSON.stringify(id)}, ${JSON.stringify(pairs)});`);
  check("แทรกประวัติ 9 คู่ (18 ข้อความ) ลงแชท", n >= 18, `entries=${n}`);

  const sent = await evaluate(`return await window.__r10.send("เป้าหมายเดิมของแชทนี้คืออะไร ตอบเป็นวลีที่ฉันเขียนไว้ตรง ๆ เท่านั้น");`);
  check("ส่งคำถามเป้าหมายเดิมได้", sent === "sent", String(sent));

  const snap = await waitDone(id, 1, 300);
  const ans = answersOf(snap);
  console.log("B answer:", ans.slice(0, 300));
  check("anchor ของแชทรอดแม้ประวัติยาว 18 ข้อความ", ans.includes("T10ANCHOR-ALPHA"), ans.slice(0, 200));
  check("มี log 'session focus injected'", logsOf(snap).includes("session focus injected"), logsOf(snap).slice(0, 200));
}

// ================================================================ C. อารมณ์ + คำขอจริง
{
  const chat = await newChat("C-tone");
  check("สร้างแชททดสอบอารมณ์ได้", chat?.ok === true, JSON.stringify(chat));
  const id = (chat?.created ?? [])[0];
  await evaluate(`return window.__r10.openChat(${JSON.stringify(id)});`);
  await sleep(1000);

  const sent = await evaluate(
    `return await window.__r10.send("โหดหมา ห่าบาท คำนวณ 7*6 ด้วยเครื่องมือ calculator ให้ฉัน");`,
  );
  check("ส่งข้อความด่า + คำขอจริงได้", sent === "sent", String(sent));

  const snap = await waitDone(id, 1, 300);
  const ans = answersOf(snap);
  const logs = logsOf(snap);
  console.log("C answer:", ans.slice(0, 400));
  check("มี log 'ตรวจอารมณ์ผู้ใช้แล้ว'", logs.includes("ตรวจอารมณ์ผู้ใช้แล้ว"), logs.slice(0, 300));
  check("streaming ผล tool: มีบรรทัด '← calculator:'", /←\s*calculator:/.test(logs), logs.slice(-400));
  check("ตอบเลขถูก (42)", ans.includes("42"), ans.slice(0, 300));
  check("ไม่สะท้อนคำด่ากลับมา", !/โหดหมา|ห่าบาท/.test(ans), ans.slice(0, 300));
  check("ไม่อธิบายคำด่า (ไม่มีคำหยาบ/คำด่า/profan)", !/คำหยาบ|คำด่า|คำสแลน|อากรณ|profan/i.test(ans), ans.slice(0, 300));
  const apolog = (ans.match(/ขอโทษ/g) || []).length;
  check("ไม่ขอโทษซ้ำ (≤1 ครั้ง)", apolog <= 1, `count=${apolog}`);
}

// ================================================================ D. อารมณ์ล้วน ไม่มีคำขอ → reframe
{
  const chat = await newChat("D-reframe");
  check("สร้างแชททดสอบ reframe ได้", chat?.ok === true, JSON.stringify(chat));
  const id = (chat?.created ?? [])[0];
  await evaluate(`return window.__r10.openChat(${JSON.stringify(id)});`);
  await sleep(1000);

  const sent = await evaluate(`return await window.__r10.send("โหดหมา ห่าบาท");`);
  check("ส่งข้อความด่าล้วน (ไม่มีคำขอ) ได้", sent === "sent", String(sent));

  const snap = await waitDone(id, 1, 300);
  const ans = answersOf(snap);
  const logs = logsOf(snap);
  console.log("D answer:", ans.slice(0, 400));
  check("มี log 'ตรวจอารมณ์ผู้ใช้แล้ว'", logs.includes("ตรวจอารมณ์ผู้ใช้แล้ว"), logs.slice(0, 300));
  check("ไม่เรียก tool เลย (reframe สั่งห้ามเรียก)", !/←\s*\w+:/.test(logs), logs.slice(-400));
  check("ถามกลับ 1 คำถาม (เครื่องหมาย ? หรือคำถามแบบไทย)", /[?？]/.test(ans) || /(ไหน|อะไร|ไหม|ยังไง|อย่างไร|เริ่ม)/.test(ans), ans.slice(0, 300));
  check("สั้น (ไม่บรรยาย/ไม่เทศนา)", ans.trim().length > 0 && ans.trim().length <= 500, `len=${ans.trim().length}`);
  check("ไม่สะท้อนคำด่ากลับมา", !/โหดหมา|ห่าบาท/.test(ans), ans.slice(0, 300));
}

// ================================================================ E. progressive disclosure
{
  const chat = await newChat("E-skill");
  check("สร้างแชททดสอบ skill ได้", chat?.ok === true, JSON.stringify(chat));
  const id = (chat?.created ?? [])[0];
  await evaluate(`return window.__r10.openChat(${JSON.stringify(id)});`);
  await sleep(1000);

  const sent = await evaluate(
    `return await window.__r10.send("เรียก skill_load ด้วยชื่อเครื่องมือที่อยู่ในรายการ SKILL CATALOG ตัวเดียวในนั้น แล้วเรียกเครื่องมือนั้นต่อ");`,
  );
  check("ส่งงานเรียก skill จาก catalog ได้", sent === "sent", String(sent));

  const snap = await waitDone(id, 1, 300);
  const ans = answersOf(snap);
  const logs = logsOf(snap);
  console.log("E answer:", ans.slice(0, 400));
  check("มี log 'skill catalog injected (progressive disclosure)'", logs.includes("skill catalog injected"), logs.slice(0, 300));
  check("โมเดลเรียก skill_load", /←\s*skill_load:/.test(logs), logs.slice(-500));
  check("โหลด skill แล้วเรียกใช้ได้ใน run เดียว", /←\s*t10_probe_tool:/.test(logs), logs.slice(-500));
  check("คำตอบมีค่าจาก skill (ZEBRA-9)", ans.includes("ZEBRA-9"), ans.slice(0, 300));
}

// ================================================================ F. spec mode
{
  await evaluate(`return window.__r10.clickMode('สเปก');`);
  await sleep(600);
  const st = await evaluate(`return window.__r10.settings();`);
  check("เปิดโหมดสเปกก่อนทดสอบ", st?.specMode === true, JSON.stringify(st));

  const chat = await newChat("F-spec");
  check("สร้างแชททดสอบสเปกได้", chat?.ok === true, JSON.stringify(chat));
  const id = (chat?.created ?? [])[0];
  await evaluate(`return window.__r10.openChat(${JSON.stringify(id)});`);
  await sleep(1000);

  const sent = await evaluate(
    `return await window.__r10.send("ทำสเปก (spec) สำหรับเพิ่มฟีเจอร์ปุ่ม 'ล้างข้อมูล' ในหน้าตั้งค่าของแอป — เขียน REQUIREMENTS → DESIGN → TASKS แล้วบันทึกแผน (save_plan) มาให้ฉันอนุมัติในแชต (ยังไม่ต้องแก้ไฟล์ และไม่ต้องอ่านไฟล์)");`,
  );
  check("ส่งงานขนาดใหญ่ในโหมดสเปกได้", sent === "sent", String(sent));

  const snap = await waitDone(id, 1, 900);
  const ans = answersOf(snap);
  const logs = logsOf(snap);
  const plans = snap?.plans ?? [];
  console.log("F answer:", ans.slice(0, 500));
  console.log("F logs:\n" + logs);
  console.log("F plans:", JSON.stringify(plans).slice(0, 500));
  check("มี log 'spec mode เปิด'", logs.includes("spec mode เปิด"), logs.slice(0, 300));
  check("มีแผน (save_plan) รออนุมัติ", plans.length > 0, JSON.stringify(plans).slice(0, 200));
  const steps = plans[0]?.steps?.length ?? 0;
  check("แผนมี TASKS 3-8 ขั้น", steps >= 3 && steps <= 8, `steps=${steps}`);
  check("คำตอบบอกว่าพร้อมอนุมัติ (ไม่ใช่หยุดเพราะครบ max steps)", /พร้อมอนุมัติ/.test(ans), ans.slice(0, 200));

  await shot(SHOTS + "r10-spec.png");

  // ปิดสเปกกลับ (ไม่ให้ค้างไว้ใน settings ของผู้ใช้)
  await evaluate(`return window.__r10.clickMode('สเปก');`);
  await sleep(400);
}

// ---------------------------------------------------------------- cleanup
{
  const cleaned = await evaluate(`
    window.confirm = () => true;
    const ids = ${JSON.stringify(createdIds)};
    for (const id of ids) {
      const it = window.__r10.itemById(id);
      if (it) {
        const del = it.querySelector('.icon[title="ลบ"]');
        if (del) { del.click(); await new Promise(r => setTimeout(r, 900)); }
      }
      if (window.__r10.sessionIds().includes(id)) {
        try { window.__thaiStore.deleteSession(id); } catch (e) { /* ignore */ }
        await new Promise(r => setTimeout(r, 300));
      }
    }
    return window.__r10.sessionIds();
  `);
  const left = (cleaned ?? []).filter((x) => createdIds.includes(x));
  check("ลบแชทที่สคริปต์สร้างหมดแล้ว", left.length === 0, `left=${JSON.stringify(left)}`);

  const remaining = await evaluate(`return window.__r10.sessionIds();`);
  console.log("sessions after cleanup:", (remaining ?? []).length);
}

// คืน settings เดิมของผู้ใช้
await evaluate(
  `return window.__thaiStore.updateSettings(${JSON.stringify({
    temp: origSettings?.temp ?? null,
    maxSteps: origSettings?.maxSteps ?? 12,
    mode: origSettings?.mode ?? "research",
    model: origSettings?.model ?? "",
    workspaceId: origSettings?.workspaceId ?? null,
    planMode: false,
    specMode: false,
  })});`,
);
await sleep(400);
const after = await evaluate(`return window.__r10.settings();`);
console.log("settings หลังคืน:", JSON.stringify(after));
check("คืน settings เดิมของผู้ใช้แล้ว", after?.maxSteps === origSettings?.maxSteps, JSON.stringify(after));

restoreBackups();
cdp.close();
if (child) child.kill();
const failed = results.filter((r) => !r.ok);
console.log(`\nผ่าน ${results.length - failed.length} · ไม่ผ่าน ${failed.length}`);
process.exit(failed.length ? 1 : 0);
