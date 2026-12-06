// Verify round #14 — โมเดลเดียว (AFFECT ใช้โมเดลหลักเสมอ)
//
//   A. UI ไม่มีตัวเลือก "โมเดลอ่านอารมณ์" แล้ว (มีแค่ปุ่มโมเดลเดียว)
//   B. settings ไม่มีคีย์ affectModel เหลือ
//   C. รันจริง → log ต้องเป็น "🧠 affect จาก LLM" (ไม่ใช่ "ไม่สำเร็จ") = ใช้โมเดลหลักสำเร็จ
//   D. ยังมี SESSION FOCUS (goal ไม่หาย) + agent ทำงานจบ
//   E. คืน settings + ลบแชทที่สคริปต์สร้าง (ห้ามแตะแชทผู้ใช้)
//
// เข้าถึง store ผ่าน window.__thaiStore + เรียกคำสั่ง Tauri ผ่าน window.__TAURI_INTERNALS__.invoke
//
// Usage: node tools/verify-round14.mjs [--port 9445]

import { spawn } from "node:child_process";
import { existsSync, writeFileSync, rmSync, mkdirSync } from "node:fs";
import path from "node:path";
import os from "node:os";

const argv = process.argv.slice(2);
let port = 9445;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--port") port = Number(argv[i + 1]);
}

const ROOT = "D:\\Github\\thai-agentic";
const DATA = ROOT; // data dir = cwd ของแอป
const WORKSPACE = path.join(DATA, "general"); // ws-default = <data_dir>/general
const NOTE = path.join(WORKSPACE, "note.txt");
const MARKER = "R14-NOTE-OK";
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
const APP_LOG = ROOT + "\\desktop\\r14-app.log";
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
  window.__r14 = {
    store: () => window.__thaiStore,
    sessionIds: () => (window.__thaiStore?.getSnapshot().sessions ?? []).map(s => s.id),
    itemById: (id) => [...document.querySelectorAll('.session-item')].find(i => (i.getAttribute('data-sid')||'') === id),
    invoke: (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args ?? {}),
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
        ws: s.workspaceId,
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

const origSettings = await evaluate(`return window.__r14.settings();`);
console.log("settings เดิม:", JSON.stringify(origSettings));
await evaluate(
  `return window.__thaiStore.updateSettings({ maxSteps: 6, planMode: false, specMode: false, workspaceId: null });`,
);
await sleep(400);

const createdIds = [];

async function newChatIn(wsId, tag) {
  const r = await evaluate(`
    const before = window.__r14.sessionIds();
    window.__thaiStore.startChatInWorkspace(${JSON.stringify(wsId)});
    await new Promise(r => setTimeout(r, 1200));
    const after = window.__r14.sessionIds();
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
    last = await evaluate(`return window.__r14.read(${JSON.stringify(id)});`);
    if (!last) break;
    const done = (last.answer?.length ?? 0) >= minAnswers && !last.running && !last.queued;
    if (done) return last;
    await sleep(1000);
  }
  return last;
}

const logsOf = (snap) => (snap?.logs ?? []).join("\n");
const answersOf = (snap) => (snap?.answer ?? []).join("\n");

// ================================================================ A. UI ไม่มีตัวเลือกโมเดลที่ 2
{
  const ui = await evaluate(`
    const aff = document.querySelector('[aria-label="เลือกโมเดลอ่านอารมณ์"]');
    const triggers = [...document.querySelectorAll('.model-trigger')].map(b => b.getAttribute('aria-label'));
    return { aff: !!aff, triggers };
  `);
  console.log("A ปุ่มโมเดลในแถบเครื่องมือ:", JSON.stringify(ui));
  check(
    "UI ไม่มีปุ่มเลือก 'โมเดลอ่านอารมณ์'",
    ui?.aff === false,
    JSON.stringify(ui),
  );
  check(
    "แถบเครื่องมือมีปุ่มโมเดลแค่ปุ่มเดียว",
    Array.isArray(ui?.triggers) && ui.triggers.length === 1,
    JSON.stringify(ui?.triggers),
  );
}

// ================================================================ B. settings ไม่มี affectModel
{
  const s = await evaluate(`return window.__r14.settings();`);
  check(
    "settings ไม่มีคีย์ affectModel เหลือ",
    s && typeof s === "object" && !("affectModel" in s),
    JSON.stringify(s),
  );
}

// ================================================================ C+D. รันจริง: AFFECT ใช้โมเดลหลัก + goal ยังอยู่
{
  mkdirSync(WORKSPACE, { recursive: true });
  writeFileSync(NOTE, `${MARKER}\n`, "utf8");

  const r = await newChatIn("ws-default", "run");
  const id = r?.created?.[0];
  const sent = await evaluate(
    `return await window.__r14.send("อ่านไฟล์ note.txt ในโปรเจกต์นี้ แล้วบอกว่าในไฟล์มีอะไรบ้าง");`,
  );
  check("ส่งข้อความได้", sent === "sent", String(sent));

  const snap = await waitDone(id, 1, 420);
  const ans = answersOf(snap);
  const logs = logsOf(snap);
  console.log("answer:", ans.slice(0, 300));
  console.log("logs:\n" + logs.slice(0, 2000));

  check(
    "AFFECT ยิง LLM สำเร็จ (ใช้โมเดลหลัก ไม่ใช่ regex fallback)",
    /🧠 affect จาก LLM/.test(logs),
    logs.slice(0, 500),
  );
  check(
    "ไม่มีคำว่า 'affect LLM ไม่สำเร็จ'",
    !/affect LLM ไม่สำเร็จ/.test(logs),
    logs.slice(0, 500),
  );
  check(
    "ยังมี SESSION FOCUS (goal ไม่หาย)",
    /🧭 session focus injected/.test(logs),
    logs.slice(0, 500),
  );
  check("agent อ่านไฟล์ได้", ans.includes(MARKER), ans.slice(0, 300));
  await shot(SHOTS + "r14-single-model.png");
}

// ---------------------------------------------------------------- cleanup
{
  try {
    rmSync(NOTE, { force: true });
  } catch {
    /* ignore */
  }
  check("ลบไฟล์ทดสอบแล้ว", !existsSync(NOTE), NOTE);

  const cleaned = await evaluate(`
    window.confirm = () => true;
    const ids = ${JSON.stringify(createdIds)};
    for (const id of ids) {
      const it = window.__r14.itemById(id);
      if (it) {
        const del = it.querySelector('.icon[title="ลบ"]');
        if (del) { del.click(); await new Promise(r => setTimeout(r, 900)); }
      }
      if (window.__r14.sessionIds().includes(id)) {
        try { window.__thaiStore.deleteSession(id); } catch (e) { /* ignore */ }
        await new Promise(r => setTimeout(r, 300));
      }
    }
    return window.__r14.sessionIds();
  `);
  const left = (cleaned ?? []).filter((x) => createdIds.includes(x));
  check("ลบแชทที่สคริปต์สร้างหมดแล้ว", left.length === 0, `left=${JSON.stringify(left)}`);
  const remaining = await evaluate(`return window.__r14.sessionIds();`);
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
const after = await evaluate(`return window.__r14.settings();`);
console.log("settings หลังคืน:", JSON.stringify(after));
check(
  "คืน settings เดิมของผู้ใช้แล้ว",
  after?.maxSteps === origSettings?.maxSteps &&
    after?.mode === origSettings?.mode &&
    after?.model === origSettings?.model,
  JSON.stringify(after),
);

cdp.close();
if (child) child.kill();
const failed = results.filter((r) => !r.ok);
console.log(`\nผ่าน ${results.length - failed.length} · ไม่ผ่าน ${failed.length}`);
process.exit(failed.length ? 1 : 0);
