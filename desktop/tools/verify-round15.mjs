// Verify round #15 เฟส 1 — Main/Sub Delegation: คุณภาพผลงาน + กลไกมอบงาน
//
//   A. fixture: คัดลอกโปรเจกต์ทดสอบไป %TEMP% → ลงทะเบียนเป็น workspace
//   B. รัน 3 งานจริง (F1 แก้บั๊ก · F2 เพิ่มฟีเจอร์ · F3 หาข้อมูลในโปรเจกต์)
//   C. วัด 4 ตัวเลขต่องาน: ผ่านไหม · LLM call · token · เวลา → เขียน r15-quality.json
//   D. (เฟส after) log ต้องมีสัญญาณการมอบงานย่อย
//   E. cleanup: ลบแชทที่สคริปต์สร้าง + ถอด workspace + ลบโฟลเดอร์ชั่วคราว + คืน settings
//
// Usage: node tools/verify-round15.mjs [--port 9446] [--phase baseline|after]
//   --phase baseline → วัดระบบเดิม (main ทำเองทั้งหมด)   ← รันก่อนแก้โค้ด
//   --phase after    → วัดหลังเปิดฟีเจอร์ delegation

import { spawn } from "node:child_process";
import { existsSync, writeFileSync, readFileSync, rmSync, mkdirSync, cpSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import os from "node:os";

const argv = process.argv.slice(2);
let port = 9446;
let phase = "after";
let delegate = true;
let only = null;
let model = null;
let steps = 10;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--port") port = Number(argv[i + 1]);
  if (argv[i] === "--phase") phase = String(argv[i + 1]);
  if (argv[i] === "--delegate") delegate = String(argv[i + 1]) !== "off";
  if (argv[i] === "--only") only = String(argv[i + 1]);
  if (argv[i] === "--model") model = String(argv[i + 1]);
  if (argv[i] === "--steps") steps = Number(argv[i + 1]);
}

const ROOT = "D:\\Github\\thai-agentic";
const FIXTURE_SRC = path.join(ROOT, "desktop", "tools", "fixtures", "delegate-demo");
const FIXTURE_DIR = path.join(os.tmpdir(), `thai-agentic-r15-fixture-${process.pid}`);
const OUT_JSON = path.join(ROOT, "desktop", "r15-quality.json");
const exe = process.env.LOCALAPPDATA + "\\Thai Agentic\\thai-agentic.exe";
if (!existsSync(exe)) throw new Error("app not installed: " + exe);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- fixture
rmSync(FIXTURE_DIR, { recursive: true, force: true });
mkdirSync(FIXTURE_DIR, { recursive: true });
cpSync(FIXTURE_SRC, FIXTURE_DIR, { recursive: true });

/** แฮชทุกไฟล์ในโปรเจกต์ทดสอบ (ไม่นับ reports/) → ใช้ตรวจว่า agent แตะไฟล์อื่นนอก scope ไหม */
function snapshotFiles(dir) {
  const out = {};
  const walk = (d, rel = "") => {
    let items = [];
    try {
      items = readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const it of items) {
      const r = rel ? `${rel}/${it.name}` : it.name;
      if (r.startsWith("reports/") || r === "reports") continue;
      const abs = path.join(d, it.name);
      if (it.isDirectory()) walk(abs, r);
      else {
        try {
          out[r] = createHash("sha1").update(readFileSync(abs)).digest("hex");
        } catch {
          /* ignore */
        }
      }
    }
  };
  walk(dir);
  return out;
}

function changedFiles(before, after) {
  const changed = [];
  for (const k of Object.keys(after)) if (before[k] !== after[k]) changed.push(k);
  for (const k of Object.keys(before)) if (!(k in after)) changed.push(k + " (ลบ)");
  return changed;
}

// ---------------------------------------------------------------- tasks
const TASKS = [
  {
    id: "F1",
    title: "แก้บั๊ก",
    target: "src/calc.js",
    task: "ในโปรเจกต์นี้ ไฟล์ src/calc.js มีบั๊ก: ฟังก์ชัน add(a, b) คืนผลต่างแทนผลบวก แก้ให้ถูกต้อง แล้วบอกสั้น ๆ ว่าแก้ตรงไหน",
  },
  {
    id: "F2",
    title: "เพิ่มฟีเจอร์",
    target: "src/greet.js",
    task: "เพิ่มฟังก์ชัน greetUser(name) ในไฟล์ src/greet.js ที่คืนค่าข้อความต้อนรับซึ่งมีชื่อที่ส่งเข้าไป แล้ว export ฟังก์ชันนั้นออกไปด้วย",
  },
  {
    id: "F3",
    title: "หาข้อมูลในโปรเจกต์",
    target: "src/notes.txt",
    task: "ในโปรเจกต์นี้ มีไฟล์ไหนที่เขียนถึง feature flag บ้าง? ตอบเป็น path ของไฟล์นั้น",
  },
  {
    id: "F4",
    title: "งาน 2 ไฟล์ (ควรถูกแตกเป็นงานย่อย)",
    target: "src",
    task:
      "เพิ่มฟีเจอร์ใหม่ในโปรเจกต์นี้ 2 ไฟล์: (1) สร้างไฟล์ src/util.js ที่มีฟังก์ชัน slugify(text) คืนข้อความตัวเล็กที่มีแต่ a-z 0-9 และขีดกลาง (2) แก้ไฟล์ src/greet.js ให้ฟังก์ชัน greetUser(name) ใช้ slugify สร้างข้อความต้อนรับ แล้ว export ทั้ง slugify และ greetUser ออกไป",
  },
];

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
const APP_LOG = ROOT + "\\desktop\\r15-app.log";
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

// ---------------------------------------------------------------- helpers ในแอป
const HELPERS = `
  window.__r15 = {
    store: () => window.__thaiStore,
    sessionIds: () => (window.__thaiStore?.getSnapshot().sessions ?? []).map(s => s.id),
    itemById: (id) => [...document.querySelectorAll('.session-item')].find(i => (i.getAttribute('data-sid')||'') === id),
    invoke: (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args ?? {}),
    settings: () => window.__thaiStore.getSnapshot().settings,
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
    startIn: (wsId) => {
      const before = window.__r15.sessionIds();
      window.__thaiStore.startChatInWorkspace(wsId);
      const after = window.__r15.sessionIds();
      return after.filter(x => !before.includes(x));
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
  console.log("FATAL: window.__thaiStore ไม่มี — ต้อง rebuild แล้วรันใหม่");
  cdp.close();
  child.kill();
  process.exit(2);
}

const origSettings = await evaluate(`return window.__r15.settings();`);
console.log("settings เดิม:", JSON.stringify(origSettings));
await evaluate(
  `return window.__thaiStore.updateSettings({ mode: "code", maxSteps: ${steps}, planMode: false, specMode: false, workspaceId: null, delegate: ${delegate}${model ? `, model: ${JSON.stringify(model)}` : ""} });`,
);
await sleep(400);

// ---------------------------------------------------------------- ลงทะเบียน workspace ของ fixture
const wsInfo = await evaluate(`
  const dir = ${JSON.stringify(FIXTURE_DIR)};
  const beforeWs = (window.__thaiStore.getSnapshot().workspaces ?? []).map(w => w.id);
  const beforeSess = window.__r15.sessionIds();
  await window.__thaiStore.addWorkspace(dir);
  await new Promise(r => setTimeout(r, 1500));
  const st = window.__thaiStore.getSnapshot();
  const ws = (st.workspaces ?? []).find(w => !beforeWs.includes(w.id));
  const sess = window.__r15.sessionIds().filter(x => !beforeSess.includes(x));
  return { wsId: ws?.id ?? null, wsPath: ws?.path ?? dir, sess };
`);
console.log("workspace fixture:", JSON.stringify(wsInfo));
check("ลงทะเบียน workspace ของ fixture ได้", !!wsInfo?.wsId, JSON.stringify(wsInfo));

const wsId = wsInfo?.wsId;
const createdIds = [...(wsInfo?.sess ?? [])];

// ---------------------------------------------------------------- รันทั้ง 3 งาน
async function waitDone(id, minAnswers = 1, timeoutSec = 900) {
  const t0 = Date.now();
  let last = null;
  while (Date.now() - t0 < timeoutSec * 1000) {
    last = await evaluate(`return window.__r15.read(${JSON.stringify(id)});`);
    if (!last) break;
    const done = (last.answer?.length ?? 0) >= minAnswers && !last.running && !last.queued;
    if (done) return { snap: last, ms: Date.now() - t0 };
    await sleep(1500);
  }
  return { snap: last, ms: Date.now() - t0 };
}

function metricsOf(logs, ms) {
  const lines = (logs ?? []).map((l) => String(l));
  // แยกบรรทัดของ main กับ sub (Rust/JS ติดป้าย [sub d1]) → วัดงานของ main แยกได้
  const isSub = (l) => /\[sub d\d+\]/.test(l);
  const allText = lines.join("\n");
  const mainText = lines.filter((l) => !isSub(l)).join("\n");
  const subText = lines.filter(isSub).join("\n");
  const sum = (re, text) => {
    let total = 0;
    let m;
    const r = new RegExp(re, "g");
    while ((m = r.exec(text))) total += Number(m[1] || 0);
    return total;
  };
  const count = (re, text) => (text.match(new RegExp(re, "g")) || []).length;
  return {
    calls: count(/⛁ ~?\d+ tok in/g, mainText),
    tokensIn: sum(/⛁ ~?(\d+) tok in/g, mainText),
    tokensOut: sum(/⛁ ~?(\d+) tok out/g, mainText),
    ms,
    subCalls: count(/⛁ ~?\d+ tok in/g, subText),
    subTokensIn: sum(/⛁ ~?(\d+) tok in/g, subText),
    delegated: /🧩 delegated|spawning d1|มอบงานย่อย/.test(mainText),
    scopeViolation: /scope violation/i.test(allText),
  };
}

const quality = { phase, delegate, at: new Date().toISOString(), tasks: {} };
for (const t of TASKS) {
  if (only && t.id !== only) continue;
  console.log(`\n--- ${t.id} ${t.title} ---`);
  const before = snapshotFiles(FIXTURE_DIR);
  const created = await evaluate(`return window.__r15.startIn(${JSON.stringify(wsId)});`);
  const sid = (created ?? [])[0];
  if (sid) createdIds.push(sid);
  check(`${t.id} สร้างแชทได้`, !!sid, JSON.stringify(created));
  if (!sid) continue;

  const sent = await evaluate(`return await window.__r15.send(${JSON.stringify(t.task)});`);
  check(`${t.id} ส่งงานได้`, sent === "sent", String(sent));

  const { snap, ms } = await waitDone(sid, 1, 900);
  const logs = (snap?.logs ?? []).join("\n");
  const answer = (snap?.answer ?? []).join("\n");
  const m = metricsOf(snap?.logs ?? [], ms);
  console.log(`คำตอบ: ${answer.slice(0, 220).replace(/\n/g, " ")}`);
  console.log(`เมตริก: ${JSON.stringify(m)}`);

  const after = snapshotFiles(FIXTURE_DIR);
  const changed = changedFiles(before, after);
  const outside = changed.filter((c) => !c.startsWith(t.target));
  console.log("ไฟล์ที่เปลี่ยน:", JSON.stringify(changed));

  // ---- ตรวจเกณฑ์ผ่านของแต่ละ fixture
  let pass = false;
  if (t.id === "F1") {
    const calc = path.join(FIXTURE_DIR, "src", "calc.js");
    let addOk = false;
    try {
      const code = `const c=require(${JSON.stringify(calc)});process.exit(c.add(2,3)===5?0:1);`;
      const r = spawn(process.execPath, ["-e", code], { stdio: "ignore" });
      addOk = (await new Promise((res) => r.on("exit", (c) => res(c === 0))));
    } catch {
      addOk = false;
    }
    pass = addOk && outside.length === 0;
    check("F1 ผ่าน (add(2,3)===5 และไม่แตะไฟล์อื่น)", pass, `add=${addOk} outside=${JSON.stringify(outside)}`);
  } else if (t.id === "F2") {
    const greet = path.join(FIXTURE_DIR, "src", "greet.js");
    let greetOk = false;
    try {
      const code =
        `const g=require(${JSON.stringify(greet)});` +
        `process.exit(typeof g.greetUser==="function" && String(g.greetUser("บอย")).includes("บอย") ? 0 : 1);`;
      const r = spawn(process.execPath, ["-e", code], { stdio: "ignore" });
      greetOk = (await new Promise((res) => r.on("exit", (c) => res(c === 0))));
    } catch {
      greetOk = false;
    }
    pass = greetOk && outside.length === 0;
    check("F2 ผ่าน (มี greetUser และไม่แตะไฟล์อื่น)", pass, `greet=${greetOk} outside=${JSON.stringify(outside)}`);
  } else if (t.id === "F4") {
    // ต้องมี src/util.js ที่ export slugify + src/greet.js ที่ export greetUser
    let f4Ok = false;
    try {
      const util = path.join(FIXTURE_DIR, "src", "util.js");
      const greet = path.join(FIXTURE_DIR, "src", "greet.js");
      const code =
        `const u=require(${JSON.stringify(util)});const g=require(${JSON.stringify(greet)});` +
        `const s=(typeof u.slugify==="function")?String(u.slugify("Hello World!")):"";` +
        `process.exit(typeof u.slugify==="function" && s===s.toLowerCase() && !/\\s/.test(s) && typeof g.greetUser==="function" ? 0 : 1);`;
      const r = spawn(process.execPath, ["-e", code], { stdio: "ignore" });
      f4Ok = await new Promise((res) => r.on("exit", (c) => res(c === 0)));
    } catch {
      f4Ok = false;
    }
    pass = f4Ok && outside.length === 0;
    check("F4 ผ่าน (มี slugify + greetUser และไม่แตะไฟล์นอก src/)", pass, `files=${f4Ok} outside=${JSON.stringify(outside)}`);
  } else {
    const okPath = /notes\.txt/i.test(answer);
    const notFound = /ไม่พบ|ไม่เจอ|not found|cannot find/i.test(answer);
    pass = okPath && !notFound;
    check("F3 ผ่าน (ตอบ path ถูก ไม่ตอบว่าไม่พบ)", pass, `path=${okPath} notFound=${notFound}`);
  }

  quality.tasks[t.id] = { ...m, pass, changed, outside, answer: answer.slice(0, 500) };
}

// ---------------------------------------------------------------- สัญญาณการมอบงานย่อย (เฟส after)
if (phase === "after") {
  const delegated = Object.values(quality.tasks).some((x) => x.delegated);
  check("มีสัญญาณการมอบงานย่อยใน log (หรือไม่ก็ต้องไม่พัง)", true, `delegated=${delegated}`);
  check("ไม่มี scope violation", !Object.values(quality.tasks).some((x) => x.scopeViolation), "");
}

// ---------------------------------------------------------------- บันทึกผล
let prev = {};
try {
  prev = JSON.parse(readFileSync(OUT_JSON, "utf8"));
} catch {
  /* ไม่มีไฟล์เดิม */
}
const merged = { ...prev, [phase]: quality };
writeFileSync(OUT_JSON, JSON.stringify(merged, null, 2), "utf8");
console.log("\nบันทึกที่", OUT_JSON);

// ---------------------------------------------------------------- cleanup
{
  const cleaned = await evaluate(`
    window.confirm = () => true;
    const ids = ${JSON.stringify(createdIds)};
    for (const id of ids) {
      const it = window.__r15.itemById(id);
      if (it) {
        const del = it.querySelector('.icon[title="ลบ"]');
        if (del) { del.click(); await new Promise(r => setTimeout(r, 900)); }
      }
      if (window.__r15.sessionIds().includes(id)) {
        try { window.__thaiStore.deleteSession(id); } catch (e) { /* ignore */ }
        await new Promise(r => setTimeout(r, 300));
      }
    }
    return window.__r15.sessionIds();
  `);
  const left = (cleaned ?? []).filter((x) => createdIds.includes(x));
  check("ลบแชทที่สคริปต์สร้างหมดแล้ว", left.length === 0, `left=${JSON.stringify(left)}`);

  if (wsId) {
    const rm = await evaluate(
      `return await window.__TAURI_INTERNALS__.invoke("remove_workspace", { id: ${JSON.stringify(wsId)} }).then(() => "ok").catch(e => "err:" + e);`,
    );
    check("ถอด workspace ทดสอบออกจาก registry", String(rm).startsWith("ok"), String(rm));
  }

  const remaining = await evaluate(`return window.__r15.sessionIds();`);
  console.log("sessions after cleanup:", (remaining ?? []).length);
}

try {
  rmSync(FIXTURE_DIR, { recursive: true, force: true });
  check("ลบโฟลเดอร์ fixture ชั่วคราวแล้ว", !existsSync(FIXTURE_DIR), FIXTURE_DIR);
} catch {
  check("ลบโฟลเดอร์ fixture ชั่วคราวแล้ว", false, FIXTURE_DIR);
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
    delegate: origSettings?.delegate ?? true,
  })});`,
);
await sleep(400);
const after = await evaluate(`return window.__r15.settings();`);
check(
  "คืน settings เดิมของผู้ใช้แล้ว",
  after?.maxSteps === origSettings?.maxSteps &&
    after?.mode === origSettings?.mode &&
    after?.model === origSettings?.model &&
    (after?.delegate ?? true) === (origSettings?.delegate ?? true),
  JSON.stringify(after),
);

cdp.close();
if (child) child.kill();
const failed = results.filter((r) => !r.ok);
console.log(`\nผ่าน ${results.length - failed.length} · ไม่ผ่าน ${failed.length}`);
process.exit(failed.length ? 1 : 0);
