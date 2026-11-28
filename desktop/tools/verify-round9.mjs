// Verify round #9 — งานยาวได้ (บีบอัด) + คิว/การรันแยกตามแชท
//
//   1. งานยาว (>8000 ตัวอักษร) ต้องไม่ถูกปฏิเสธ + ต้องมี log บอก % ที่ประหยัด
//   2. แชท A รันงานยาว → แชท B ส่งได้ทันที (ไม่ต้องรอ) → B ต้องตอบเสร็จก่อน A
//   3. เนื้อหาของแชทหนึ่งต้องไม่หลุดไปอีกแชท (และกลับกัน)
//   4. งานที่ 2 ของแชทเดียวกัน → เข้าคิวของแชทนั้น (ไม่กระทบแชทอื่น)
//
// ใช้ store จริงผ่าน window.__thaiStore (เปิดไว้ใน main.tsx) เพื่ออ่าน entry/log ของแต่ละแชท
//
// Usage: node tools/verify-round9.mjs [--port 9370]

import { spawn } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";

const argv = process.argv.slice(2);
let port = 9370;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--port") port = Number(argv[i + 1]);
}

const exe = process.env.LOCALAPPDATA + "\\Thai Agentic\\thai-agentic.exe";
if (!existsSync(exe)) throw new Error("app not installed: " + exe);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTS = "D:\\Github\\thai-agentic\\desktop\\tools\\";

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
  cwd: "D:\\Github\\thai-agentic",
  env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` },
  stdio: ["ignore", "pipe", "pipe"],
});
const APP_LOG = "D:\\Github\\thai-agentic\\desktop\\r9-app.log";
const appLog = [];
child.stdout.on("data", (d) => appLog.push(String(d)));
child.stderr.on("data", (d) => appLog.push(String(d)));
setTimeout(() => {
  try {
    writeFileSync(APP_LOG, appLog.join(""));
  } catch {
    /* ignore */
  }
}, 500);
process.on("exit", () => {
  try {
    writeFileSync(APP_LOG, appLog.join(""));
  } catch {
    /* ignore */
  }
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

async function shot(path, scale = 2) {
  const r = await cdp.send("Page.captureScreenshot", {
    format: "png",
    clip: { x: 0, y: 0, width: 1280, height: 800, scale },
  });
  writeFileSync(path, Buffer.from(r.data, "base64"));
  console.log("shot:", path);
}

// ---- helper ฝั่งหน้าเว็บ ----
const HELPERS = `
  window.__r9 = {
    store: () => window.__thaiStore,
    sessionIds: () => (window.__thaiStore?.getSnapshot().sessions ?? []).map(s => s.id),
    itemById: (id) => [...document.querySelectorAll('.session-item')].find(i => (i.getAttribute('data-sid')||'') === id),
    openChat: (id) => {
      const it = window.__r9.itemById(id);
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
    // อ่านเนื้อหาของแชทหนึ่งจาก store (ไม่ต้องสลับแชท)
    read: (id) => {
      const st = window.__thaiStore.getSnapshot();
      const s = st.sessions.find(x => x.id === id);
      if (!s) return null;
      const entries = s.entries ?? [];
      const user = entries.filter(e => e.kind === 'user').map(e => e.text);
      const answer = entries.filter(e => e.kind === 'answer').map(e => e.text);
      const error = entries.filter(e => e.kind === 'error').map(e => e.text);
      const logs = entries.filter(e => e.kind === 'activity').flatMap(e => e.logs ?? []);
      return {
        user, answer, error, logs,
        running: st.runningSessions.includes(id),
        queued: st.queuedSessions.includes(id),
        all: JSON.stringify(entries),
      };
    },
    badge: () => [...document.querySelectorAll('.session-item')].map(i => ({
      title: i.getAttribute('title') || '',
      running: !!i.querySelector('.sess-status.running'),
      queued: !!i.querySelector('.sess-status.queued'),
    })),
    queuedChip: () => !!document.querySelector('.queued-chip'),
    stopBtn: () => !!document.querySelector('.stop-btn'),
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
  process.exit(2);
}

const before = await evaluate(`return window.__r9.sessionIds();`);
console.log("sessions before:", before.length);

// ---- สร้างแชท A และ B ใหม่ ----
async function newChat() {
  return await evaluate(`
    const before = window.__r9.sessionIds();
    const plus = document.querySelector('.sidebar-head button');
    if (!plus) return { ok: false, why: 'no plus button' };
    plus.click();
    await new Promise(r => setTimeout(r, 1000));
    const item = document.querySelector('.picker-item');
    if (!item) return { ok: false, why: 'no picker item' };
    item.click();
    await new Promise(r => setTimeout(r, 1500));
    const after = window.__r9.sessionIds();
    const created = after.filter(x => !before.includes(x));
    return { ok: created.length > 0, created };
  `);
}

const a = await newChat();
check("สร้างแชท A ได้", a.ok, JSON.stringify(a));
await sleep(1200);
const b = await newChat();
check("สร้างแชท B ได้", b.ok, JSON.stringify(b));
await sleep(1200);

const idA = (a.created || [])[0];
const idB = (b.created || [])[0];
console.log("chatA =", idA, " chatB =", idB);

// ---- แชท A: ส่งงานยาว (~12,000 ตัวอักษร — เดิมต้องโดนปฏิเสธที่ 8000) ----
await evaluate(`return window.__r9.openChat(${JSON.stringify(idA)});`);
await sleep(1200);

const longTask = [
  "งานทดสอบแชท A - ต้องยาวมากเพื่อทดสอบการบีบอัด",
  ...Array.from({ length: 200 }, () => "บรรทัดข้อมูลที่ซ้ำกันหมด เพื่อให้ระบบบีบอัดตัดทิ้งได้และประหยัด token"),
  "บรรทัดสุดท้ายหมายเลข 999 สรุปสั้น ๆ ว่า A-OK",
].join("\n");
console.log("task A length:", longTask.length);

const sentA = await evaluate(`return await window.__r9.send(${JSON.stringify(longTask)});`);
check("ส่งงานยาวในแชท A ได้", sentA === "sent", String(sentA));
const tA0 = Date.now();

// ---- ทันทีที่ A ยังรันอยู่ → ส่งในแชท B (ต้องไม่ต้องรอ) ----
await sleep(2000);
const stateA = await evaluate(`return { badge: window.__r9.badge(), stop: window.__r9.stopBtn(), a: window.__r9.read(${JSON.stringify(idA)}) };`);
console.log("state while A runs:", JSON.stringify({ badge: stateA.badge, stop: stateA.stop, running: stateA.a?.running }));
check("แชท A แสดงสถานะกำลังรัน", stateA.a?.running === true, JSON.stringify(stateA.badge));

await evaluate(`return window.__r9.openChat(${JSON.stringify(idB)});`);
await sleep(1200);
const sentB = await evaluate(`return await window.__r9.send("ตอบว่า B-OK เท่านั้น");`);
check("ส่งในแชท B ได้ทันทีที่ A ยังรัน", sentB === "sent", String(sentB));
const tB0 = Date.now();

// ---- คิวภายในแชทเดียวกัน: ส่งงานที่ 2 ในแชท A "ตอนที่ A ยังรันอยู่" → ต้องเข้าคิวของแชท A ----
await evaluate(`return window.__r9.openChat(${JSON.stringify(idA)});`);
await sleep(900);
const stillRunning = await evaluate(`return window.__r9.read(${JSON.stringify(idA)});`);
check("แชท A ยังรันงานแรกอยู่ตอนส่งงานที่ 2", stillRunning?.running === true, JSON.stringify(stillRunning?.running));
const sentA2 = await evaluate(`return await window.__r9.send("งานที่สองของแชท A ตอบว่า A2-OK");`);
check("ส่งงานที่ 2 ของแชท A ได้", sentA2 === "sent", String(sentA2));
await sleep(1500);
const qState = await evaluate(`
  return {
    chip: window.__r9.queuedChip(),
    a: window.__r9.read(${JSON.stringify(idA)}),
    b: window.__r9.read(${JSON.stringify(idB)}),
    badge: window.__r9.badge(),
  };
`);
console.log("queue state:", JSON.stringify({ chip: qState.chip, aQueued: qState.a?.queued, aRunning: qState.a?.running, bQueued: qState.b?.queued }));
check("งานที่ 2 ของแชทเดียวกันเข้าคิวของแชทนั้น", qState.a?.queued === true, JSON.stringify(qState.badge));
check("แชทอื่นไม่ถูกรอ/ไม่โดนคิว", qState.b?.queued !== true, JSON.stringify(qState.badge));

// ---- รอจนกว่าทั้งสองแชทตอบเสร็จ ----
let tA1 = 0;
let tB1 = 0;
for (let i = 0; i < 240; i++) {
  const snap = await evaluate(`
    return { a: window.__r9.read(${JSON.stringify(idA)}), b: window.__r9.read(${JSON.stringify(idB)}) };
  `);
  if (!tA1 && snap.a?.answer?.length) tA1 = Date.now();
  if (!tB1 && snap.b?.answer?.length) tB1 = Date.now();
  if (tA1 && tB1) break;
  await sleep(1000);
}

// รอคำตอบงานที่ 2 ของแชท A (งานที่เข้าคิว → ต้องรันต่อหลังงานแรกจบ)
for (let i = 0; i < 180; i++) {
  const snap2 = await evaluate(`return window.__r9.read(${JSON.stringify(idA)});`);
  if ((snap2?.answer?.length ?? 0) >= 2) break;
  await sleep(1000);
}

console.log("timing:", JSON.stringify({ tA0, tB0, tA1, tB1 }));
check("แชท B ตอบเสร็จก่อนแชท A (รันพร้อมกันจริง)", !!tB1 && !!tA1 && tB1 < tA1, `B=${tB1} A=${tA1}`);

const snap = await evaluate(`
  return { a: window.__r9.read(${JSON.stringify(idA)}), b: window.__r9.read(${JSON.stringify(idB)}) };
`);
const aAll = snap.a ? snap.a.all + snap.a.logs.join("\n") + snap.a.error.join("\n") : "";
const bAll = snap.b ? snap.b.all + snap.b.logs.join("\n") + snap.b.error.join("\n") : "";

await shot(SHOTS + "r9-parallel.png");

check("แชท A ตอบได้", (snap.a?.answer?.length ?? 0) > 0, (snap.a?.answer ?? []).join(" ").slice(0, 100));
check("แชท B ตอบได้", (snap.b?.answer?.length ?? 0) > 0, (snap.b?.answer ?? []).join(" ").slice(0, 100));
check("ไม่มี error 'งานยาวเกินไป' (ลิมิต 8000 ถูกถอดแล้ว)", !aAll.includes("งานยาวเกินไป"), aAll.slice(0, 160));
check("มี log บอกว่าบีบอัดงาน", aAll.includes("บีบอัดงาน"), snap.a?.logs?.slice(0, 3).join(" | ") ?? "");
check("แชท A ไม่มีเนื้อหาของแชท B", !aAll.includes("B-OK"), aAll.slice(0, 160));
check("แชท B ไม่มีเนื้อหาของแชท A", !bAll.includes("A-OK"), bAll.slice(0, 160));
check("แชท B ตอบตรงประเด็น", bAll.includes("B-OK"), bAll.slice(0, 140));
check("แชท A ตอบตรงประเด็น", aAll.includes("A-OK"), aAll.slice(-220));
// งานที่ 2 ของแชท A ต้องรันต่อหลังงานแรกจบ (คิวของแชทเดียวกันทำงานจริง)
check("งานที่ 2 ของแชท A รันต่อแล้ว (คิวแยกตามแชท)", (snap.a?.answer?.length ?? 0) >= 2, `answers=${snap.a?.answer?.length ?? 0}`);

// ---- ล้างแชทที่สคริปต์สร้างเท่านั้น ----
const cleaned = await evaluate(`
  window.confirm = () => true;
  const ids = ${JSON.stringify([idA, idB])};
  for (const id of ids) {
    const it = window.__r9.itemById(id);
    if (!it) continue;
    it.querySelector('.icon[title="ลบ"]')?.click();
    await new Promise(r => setTimeout(r, 900));
  }
  return window.__r9.sessionIds();
`);
console.log("sessions after cleanup:", JSON.stringify(cleaned));
check("ลบแชทที่สคริปต์สร้างหมดแล้ว", !cleaned.includes(idA) && !cleaned.includes(idB), JSON.stringify(cleaned));

cdp.close();
if (child) child.kill();
const failed = results.filter((r) => !r.ok);
console.log(`\nผ่าน ${results.length - failed.length} · ไม่ผ่าน ${failed.length}`);
process.exit(failed.length ? 1 : 0);
