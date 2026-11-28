// Verify round #11 — AFFECT ชั้น LLM (ให้โมเดลตัดสินใจเรื่องอารมณ์ + มีคำขอจริงไหม)
//
//   A. settings มี affectModel (ว่าง = ใช้โมเดลหลัก) + UI มี dropdown "อารมณ์"
//   B. ข้อความด่าแบบอ้อมค้อม (regex จับไม่ได้) → LLM จับได้ → ตอบรับอารมณ์ ไม่อธิบาย ไม่เถียง
//   C. ข้อความด่า + คำขอจริง → LLM เห็นคำขอ → ทำงานต่อทันที (คำนวณ 7*6)
//   D. ข้อความปกติ → ยังทำงานได้ปกติ
//   E. คืน settings + ลบแชทที่สคริปต์สร้าง (ห้ามแตะแชทผู้ใช้)
//
// เข้าถึง store ผ่าน window.__thaiStore (เปิดไว้ใน main.tsx) + อ่าน entry/log ของแชท
//
// Usage: node tools/verify-round11.mjs [--port 9411]

import { spawn } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";

const argv = process.argv.slice(2);
let port = 9411;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--port") port = Number(argv[i + 1]);
}

const ROOT = "D:\\Github\\thai-agentic";
const DATA = ROOT; // data dir = cwd ของแอป (มี agent_users.json)
const exe = process.env.LOCALAPPDATA + "\\Thai Agentic\\thai-agentic.exe";
if (!existsSync(exe)) throw new Error("app not installed: " + exe);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTS = ROOT + "\\desktop\\tools\\";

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
const APP_LOG = ROOT + "\\desktop\\r11-app.log";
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
process.on("exit", () => flushLog());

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
  window.__r11 = {
    store: () => window.__thaiStore,
    sessionIds: () => (window.__thaiStore?.getSnapshot().sessions ?? []).map(s => s.id),
    itemById: (id) => [...document.querySelectorAll('.session-item')].find(i => (i.getAttribute('data-sid')||'') === id),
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
        running: st.runningSessions.includes(id),
        queued: st.queuedSessions.includes(id),
      };
    },
    settings: () => window.__thaiStore.getSnapshot().settings,
    pickers: () => [...document.querySelectorAll('.model-pick')].map(p => ({
      label: (p.querySelector('.model-label')?.textContent || '').trim(),
      title: (p.querySelector('.model-trigger')?.getAttribute('title') || ''),
    })),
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
  console.log("FATAL: window.__thaiStore ไม่มี — ต้อง rebuild แล้วรันใหม่");
  cdp.close();
  child.kill();
  process.exit(2);
}

const origSettings = await evaluate(`return window.__r11.settings();`);
console.log("settings เดิม:", JSON.stringify(origSettings));
await evaluate(`return window.__thaiStore.updateSettings({ maxSteps: 10, planMode: false, specMode: false });`);
await sleep(400);

const createdIds = [];

async function newChat(tag) {
  const r = await evaluate(`
    const before = window.__r11.sessionIds();
    const plus = document.querySelector('.sidebar-head button');
    if (!plus) return { ok: false, why: 'no plus button' };
    plus.click();
    await new Promise(r => setTimeout(r, 1000));
    const item = document.querySelector('.picker-item');
    if (!item) return { ok: false, why: 'no picker item' };
    item.click();
    await new Promise(r => setTimeout(r, 1500));
    const after = window.__r11.sessionIds();
    const created = after.filter(x => !before.includes(x));
    return { ok: created.length > 0, created };
  `);
  if (r && r.ok && r.created && r.created.length) {
    createdIds.push(r.created[0]);
    console.log(`แชท ${tag} =`, r.created[0]);
  }
  return r;
}

async function waitDone(id, minAnswers = 1, timeoutSec = 420) {
  const t0 = Date.now();
  let last = null;
  while (Date.now() - t0 < timeoutSec * 1000) {
    last = await evaluate(`return window.__r11.read(${JSON.stringify(id)});`);
    if (!last) break;
    const done = (last.answer?.length ?? 0) >= minAnswers && !last.running && !last.queued;
    if (done) return last;
    await sleep(1000);
  }
  return last;
}

const logsOf = (snap) => (snap?.logs ?? []).join("\n");
const answersOf = (snap) => (snap?.answer ?? []).join("\n");

// ================================================================ A. settings + UI
{
  const st = await evaluate(`return window.__r11.settings();`);
  check("settings มี field affectModel", "affectModel" in (st ?? {}), JSON.stringify(st));

  const pk = await evaluate(`return window.__r11.pickers();`);
  console.log("pickers:", JSON.stringify(pk));
  check("มี dropdown โมเดลอ่านอารมณ์ (2 ตัว)", (pk ?? []).length === 2, JSON.stringify(pk));
  const isAffect = (pk ?? []).some((p) => /อารมณ์/.test(p.title ?? "") || /ตามโมเดลหลัก/.test(p.label ?? ""));
  check("dropdown อารมณ์ (ว่าง = ตามโมเดลหลัก)", isAffect, JSON.stringify(pk));

  // ตั้ง affectModel เองได้ (ไม่ห้ามค่ามั่วจาก client — แค่ sanitize ใน backend)
  const origAffect = origSettings?.affectModel ?? "";
  await evaluate(`return window.__thaiStore.updateSettings({ affectModel: "" });`);
  await sleep(400);
  const st2 = await evaluate(`return window.__r11.settings();`);
  check("ตั้ง affectModel เป็นว่างได้ (ใช้โมเดลหลัก)", st2?.affectModel === "", JSON.stringify(st2));

  // คืนค่าของผู้ใช้ (ถ้าเขาตั้งโมเดลเร็วไว้ ให้ทดสอบด้วยตัวนั้น — เร็วกว่ามาก)
  await evaluate(`return window.__thaiStore.updateSettings({ affectModel: ${JSON.stringify(origAffect)} });`);
  await sleep(400);
  const st3 = await evaluate(`return window.__r11.settings();`);
  check("คืน affectModel เดิมของผู้ใช้", st3?.affectModel === origAffect, JSON.stringify(st3));
  console.log("affectModel ที่ใช้ตอนทดสอบ:", JSON.stringify(st3?.affectModel));
}

// ================================================================ B. ด่าแบบอ้อมค้อม
{
  const r = await newChat("B-tone");
  const id = r?.created?.[0];
  // ⚠️ ข้อความ "บ่นล้วน" เท่านั้น — ห้ามมีคำขอแฝง ("ทำไมมันถึงพัง" = ถามให้หาสาเหตุ = มีคำขอจริง)
  // เพื่อให้โดนเส้นทาง reframe (ถามกลับ 1 คำถาม · ไม่เรียก tool)
  const msg = "เอาไปกินเลย ห่วยจริงๆ";
  const sent = await evaluate(`return await window.__r11.send(${JSON.stringify(msg)});`);
  check("ส่งข้อความด่าแบบอ้อมค้อมได้", sent === "sent", String(sent));

  const snap = await waitDone(id, 1, 420);
  const ans = answersOf(snap);
  const logs = logsOf(snap);
  console.log("B answer:", ans.slice(0, 600));
  console.log("B logs:\n" + logs.slice(0, 1500));

  check("มี log 'affect จาก LLM' (LLM เป็นผู้ตัดสินใจ)", /affect จาก LLM/.test(logs), logs.slice(0, 400));
  const toneLine = (logs.match(/affect จาก LLM: tone=\w+ · มีคำขอ=\w+/) || [])[0] || "";
  console.log("B tone line:", toneLine);
  const tone = (toneLine.match(/tone=(\w+)/) || [])[1] || "";
  check("LLM จับอารมณ์ได้ (ไม่ใช่ neutral) — regex จับไม่ได้", tone && tone !== "neutral", toneLine);
  check("ไม่มีคำขอจริง (มีคำขอ=no) → เข้าเส้นทาง reframe", /มีคำขอ=no/.test(logs), toneLine);
  check("ไม่สะท้อนคำด่ากลับมา", !/เอาไปกินเลย|ห่วย/.test(ans), ans.slice(0, 200));
  check("ไม่อธิบายคำด่า (ไม่มีคำหยาบ/profan)", !/คำหยาบ|profan/i.test(ans), ans.slice(0, 200));
  check("คำตอบสั้น (ไม่บรรยาย)", ans.length > 0 && ans.length < 600, `len=${ans.length}`);
  check("ไม่เรียก tool เลย (reframe สั่งห้ามเรียก)", !/Model requests:/.test(logs), logs.slice(0, 400));

  await shot(SHOTS + "r11-tone.png");
}

// ================================================================ C. ด่า + คำขอจริง
{
  const r = await newChat("C-task");
  const id = r?.created?.[0];
  const msg = "ห่วยจัง ช่วยคำนวณ 7*6 ด้วยเครื่องมือ calculator";
  const sent = await evaluate(`return await window.__r11.send(${JSON.stringify(msg)});`);
  check("ส่งข้อความด่า + คำขอจริงได้", sent === "sent", String(sent));

  const snap = await waitDone(id, 1, 420);
  const ans = answersOf(snap);
  const logs = logsOf(snap);
  console.log("C answer:", ans.slice(0, 600));
  console.log("C logs:\n" + logs.slice(0, 1200));

  check("มี log 'affect จาก LLM'", /affect จาก LLM/.test(logs), logs.slice(0, 400));
  check("มีคำขอจริง (มีคำขอ=yes)", /มีคำขอ=yes/.test(logs), logs.slice(0, 400));
  check("ตอบเลขถูก (42)", /42/.test(ans), ans.slice(0, 300));
  check("ไม่สะท้อนคำหยาบกลับมา", !/ห่วย/.test(ans), ans.slice(0, 300));
  check("มี streaming ผล tool", /←\s*calculator:/.test(logs), logs.slice(0, 600));
}

// ================================================================ D. ข้อความปกติ
{
  const r = await newChat("D-normal");
  const id = r?.created?.[0];
  const sent = await evaluate(`return await window.__r11.send("ช่วยคำนวณ 7*6 ด้วยเครื่องมือ calculator");`);
  check("ส่งข้อความปกติได้", sent === "sent", String(sent));

  const snap = await waitDone(id, 1, 420);
  const ans = answersOf(snap);
  const logs = logsOf(snap);
  console.log("D answer:", ans.slice(0, 400));
  check("ข้อความปกติยังทำงานได้ (ตอบ 42)", /42/.test(ans), ans.slice(0, 300));
  check("ข้อความปกติก็ผ่าน LLM ชั้น affect", /affect จาก LLM/.test(logs), logs.slice(0, 400));
}

// ---------------------------------------------------------------- cleanup
{
  const cleaned = await evaluate(`
    window.confirm = () => true;
    const ids = ${JSON.stringify(createdIds)};
    for (const id of ids) {
      const it = window.__r11.itemById(id);
      if (it) {
        const del = it.querySelector('.icon[title="ลบ"]');
        if (del) { del.click(); await new Promise(r => setTimeout(r, 900)); }
      }
      if (window.__r11.sessionIds().includes(id)) {
        try { window.__thaiStore.deleteSession(id); } catch (e) { /* ignore */ }
        await new Promise(r => setTimeout(r, 300));
      }
    }
    return window.__r11.sessionIds();
  `);
  const left = (cleaned ?? []).filter((x) => createdIds.includes(x));
  check("ลบแชทที่สคริปต์สร้างหมดแล้ว", left.length === 0, `left=${JSON.stringify(left)}`);

  const remaining = await evaluate(`return window.__r11.sessionIds();`);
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
    affectModel: origSettings?.affectModel ?? "",
  })});`,
);
await sleep(400);
const after = await evaluate(`return window.__r11.settings();`);
console.log("settings หลังคืน:", JSON.stringify(after));
check(
  "คืน settings เดิมของผู้ใช้แล้ว",
  after?.maxSteps === origSettings?.maxSteps && after?.affectModel === (origSettings?.affectModel ?? ""),
  JSON.stringify(after),
);

cdp.close();
if (child) child.kill();
const failed = results.filter((r) => !r.ok);
console.log(`\nผ่าน ${results.length - failed.length} · ไม่ผ่าน ${failed.length}`);
process.exit(failed.length ? 1 : 0);
