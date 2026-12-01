// Verify round #12 — Agent context awareness (รู้ว่าทำอะไรอยู่ · อยู่โปรเจกต์ไหน · อะไรค้าง)
//
//   A. settings มี affectModel (เหมือนรอบ 11)
//   B. ตั้งเป้าหมายในแชท → ตามด้วย "ยังทำงานไม่ได้" → agent ต้องรู้เป้าหมายเดิมและทำต่อ
//      (ไม่ถามว่า "อยู่โปรเจกต์ไหน" / "มองไม่เห็นโปรเจค" — บั๊กเดิมของรอบ #12)
//      + ต้องมีบล็อก == PROJECT == (ชื่อ + โฟลเดอร์) และ == SESSION GOAL & PENDING WORK ==
//   C. file_read แบ่งหน้า: ไฟล์ 60KB → ผลลัพธ์ต้องบอก "chars 0-20000 of 60000" + "next offset=20000"
//      (เคยเป็นบั๊ก: ไม่มี offset → agent อ่านหัวไฟล์เดิม 20+ ครั้งจนกิน 231k token)
//   D. คืน settings + ลบแชทที่สคริปต์สร้าง (ห้ามแตะแชทผู้ใช้)
//
// เข้าถึง store ผ่าน window.__thaiStore (เปิดไว้ใน main.tsx) + อ่าน entry/log ของแชท
//
// Usage: node tools/verify-round12.mjs [--port 9441]

import { spawn } from "node:child_process";
import { existsSync, writeFileSync, rmSync, mkdirSync } from "node:fs";
import path from "node:path";

const argv = process.argv.slice(2);
let port = 9441;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--port") port = Number(argv[i + 1]);
}

const ROOT = "D:\\Github\\thai-agentic";
const DATA = ROOT; // data dir = cwd ของแอป (มี agent_users.json)
const WORKSPACE = path.join(DATA, "general"); // ws-default = <data_dir>/general
const BIG = path.join(WORKSPACE, "big.txt");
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
const APP_LOG = ROOT + "\\desktop\\r12-app.log";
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
  window.__r12 = {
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

const origSettings = await evaluate(`return window.__r12.settings();`);
console.log("settings เดิม:", JSON.stringify(origSettings));
// ใช้ workspace เริ่มต้น (ws-default = <data_dir>/general) ให้ผลทดสอบซ้ำได้
await evaluate(
  `return window.__thaiStore.updateSettings({ maxSteps: 10, planMode: false, specMode: false, workspaceId: null });`,
);
await sleep(400);

const createdIds = [];

async function newChat(tag) {
  const r = await evaluate(`
    const before = window.__r12.sessionIds();
    const plus = document.querySelector('.sidebar-head button');
    if (!plus) return { ok: false, why: 'no plus button' };
    plus.click();
    await new Promise(r => setTimeout(r, 1000));
    const item = document.querySelector('.picker-item');
    if (!item) return { ok: false, why: 'no picker item' };
    item.click();
    await new Promise(r => setTimeout(r, 1500));
    const after = window.__r12.sessionIds();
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
    last = await evaluate(`return window.__r12.read(${JSON.stringify(id)});`);
    if (!last) break;
    const done = (last.answer?.length ?? 0) >= minAnswers && !last.running && !last.queued;
    if (done) return last;
    await sleep(1000);
  }
  return last;
}

const logsOf = (snap) => (snap?.logs ?? []).join("\n");
const answersOf = (snap) => (snap?.answer ?? []).join("\n");

// ================================================================ A. settings
{
  const st = await evaluate(`return window.__r12.settings();`);
  check("settings มี field affectModel", "affectModel" in (st ?? {}), JSON.stringify(st));
  check("ใช้ workspace เริ่มต้น (ผลทดสอบซ้ำได้)", !st?.workspaceId, JSON.stringify(st?.workspaceId));
}

// ================================================================ B. goal awareness
{
  const r = await newChat("B-goal");
  const id = r?.created?.[0];
  // ตั้งเป้าหมายให้ชัด (เป็นงานจริง → เขียนไฟล์)
  const msg1 = "ช่วยเขียนไฟล์ notes/summary.md สรุปงานของวันนี้ให้ฉันหน่อย";
  const sent1 = await evaluate(`return await window.__r12.send(${JSON.stringify(msg1)});`);
  check("ส่งข้อความตั้งเป้าหมายได้", sent1 === "sent", String(sent1));
  const snap1 = await waitDone(id, 1, 420);
  console.log("B answer#1:", answersOf(snap1).slice(0, 400));

  // ตามด้วย "ยังทำงานไม่ได้" → ต้องรู้เป้าหมายเดิมและทำต่อ (ไม่ถามว่าอยู่โปรเจกต์ไหน)
  const msg2 = "ยังทำงานไม่ได้";
  const sent2 = await evaluate(`return await window.__r12.send(${JSON.stringify(msg2)});`);
  check("ส่งข้อความ 'ยังทำงานไม่ได้' ได้", sent2 === "sent", String(sent2));
  const snap2 = await waitDone(id, 2, 420);
  const ans = answersOf(snap2);
  const logs = logsOf(snap2);
  console.log("B answer#2:", ans.slice(0, 600));
  console.log("B logs:\n" + logs.slice(0, 2500));

  check("มี log 'affect จาก LLM'", /affect จาก LLM/.test(logs), logs.slice(0, 400));
  check(
    "'ยังทำงานไม่ได้' → มีคำขอ=yes (ไม่ถามกลับ)",
    /มีคำขอ=yes/.test(logs),
    logs.slice(0, 600),
  );
  check(
    "inject บล็อกเป้าหมาย/งานค้าง (session focus injected)",
    /session focus injected/.test(logs),
    logs.slice(0, 600),
  );
  check(
    "inject บล็อกโปรเจกต์ (project context injected)",
    /project context injected/.test(logs),
    logs.slice(0, 600),
  );
  const asksProject = /มองไม่เห็นโปร|ไม่รู้ว่าคุณกำลังทำโปรเจกต์|อยู่โปรเจกต์ไหน|which project|ไม่เห็นโปรเจค/i.test(ans);
  check("ไม่ถามว่าอยู่โปรเจกต์ไหน (บั๊กเดิมของรอบ #12)", !asksProject, ans.slice(0, 400));
  check("ทำงานต่อ (มีการเรียก tool)", /Model requests:/.test(logs), logs.slice(0, 800));

  await shot(SHOTS + "r12-goal.png");
}

// ================================================================ C. file_read แบ่งหน้า
{
  // ไฟล์ 60KB → ต้องได้ผลลัพธ์แบบหน้า ๆ ไม่ใช่หัวไฟล์เดิมทุกครั้ง
  mkdirSync(WORKSPACE, { recursive: true });
  const body = Array.from({ length: 1200 }, (_, i) => `line${i} ${"x".repeat(40)}`).join("\n");
  writeFileSync(BIG, body, "utf8");
  const size = body.length;
  console.log("ไฟล์ทดสอบ:", BIG, "chars=", size);

  const r = await newChat("C-paging");
  const id = r?.created?.[0];
  const sent = await evaluate(
    `return await window.__r12.send("อ่านไฟล์ big.txt ให้หน่อย แล้วบอกว่ามีกี่บรรทัด");`,
  );
  check("ส่งคำขออ่านไฟล์ใหญ่ได้", sent === "sent", String(sent));

  const snap = await waitDone(id, 1, 420);
  const ans = answersOf(snap);
  const logs = logsOf(snap);
  console.log("C answer:", ans.slice(0, 400));
  console.log("C logs:\n" + logs.slice(0, 2000));

  check("อ่านไฟล์ big.txt ได้", /file_read/.test(logs), logs.slice(0, 600));
  check(
    "ผลลัพธ์เป็นหน้า ๆ (บอก chars x-y of N)",
    /chars \d+-\d+ of \d+/.test(logs),
    logs.slice(0, 800),
  );
  const paged = /chars 0-20000 of/.test(logs);
  check("อ่านครั้งแรกได้ 20,000 ตัวอักษร (ไม่ใช่ทั้งไฟล์)", paged, logs.slice(0, 800));
  const continued = /file_read\(\{[^\}]*offset/.test(logs) || /next offset=/.test(logs);
  check("มีการอ่านหน้าถัดไปด้วย offset (หรือมี hint next offset)", continued, logs.slice(0, 1200));

  await shot(SHOTS + "r12-paging.png");
}

// ---------------------------------------------------------------- cleanup
{
  try {
    rmSync(BIG, { force: true });
  } catch {
    /* ignore */
  }
  check("ลบไฟล์ทดสอบแล้ว", !existsSync(BIG), BIG);

  const cleaned = await evaluate(`
    window.confirm = () => true;
    const ids = ${JSON.stringify(createdIds)};
    for (const id of ids) {
      const it = window.__r12.itemById(id);
      if (it) {
        const del = it.querySelector('.icon[title="ลบ"]');
        if (del) { del.click(); await new Promise(r => setTimeout(r, 900)); }
      }
      if (window.__r12.sessionIds().includes(id)) {
        try { window.__thaiStore.deleteSession(id); } catch (e) { /* ignore */ }
        await new Promise(r => setTimeout(r, 300));
      }
    }
    return window.__r12.sessionIds();
  `);
  const left = (cleaned ?? []).filter((x) => createdIds.includes(x));
  check("ลบแชทที่สคริปต์สร้างหมดแล้ว", left.length === 0, `left=${JSON.stringify(left)}`);

  const remaining = await evaluate(`return window.__r12.sessionIds();`);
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
const after = await evaluate(`return window.__r12.settings();`);
console.log("settings หลังคืน:", JSON.stringify(after));
check(
  "คืน settings เดิมของผู้ใช้แล้ว",
  after?.maxSteps === origSettings?.maxSteps &&
    after?.affectModel === (origSettings?.affectModel ?? "") &&
    after?.workspaceId === (origSettings?.workspaceId ?? null),
  JSON.stringify(after),
);

cdp.close();
if (child) child.kill();
const failed = results.filter((r) => !r.ok);
console.log(`\nผ่าน ${results.length - failed.length} · ไม่ผ่าน ${failed.length}`);
process.exit(failed.length ? 1 : 0);
