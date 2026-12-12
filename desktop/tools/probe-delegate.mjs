// โปรบกลไกมอบงานย่อยบนแอปจริง (รอบ 15) — ส่งงานที่ขอให้โมเดลแตกเป็นงานย่อย
// แล้วดู log ทั้งหมด: 🧩 delegated · spawning d1 · ชั้นเครื่องตรวจ · task_verify · gate
//
// ใช้: node tools/probe-delegate.mjs [--port 9446] [--model <id>] [--steps N] [--task "..."]
import { spawn } from "node:child_process";
import { existsSync, rmSync, mkdirSync, cpSync, writeFileSync, readFileSync } from "node:fs";
import path from "node:path";
import os from "node:os";

const argv = process.argv.slice(2);
let port = 9446;
let model = null;
let steps = 10;
let task =
  "งานนี้แตะ 2 ไฟล์: (1) แก้บั๊กใน src/calc.js ให้ add(a,b) คืนผลบวก (2) สร้างไฟล์ src/util.js ที่มีฟังก์ชัน slugify(text) คืนข้อความตัวเล็ก a-z 0-9 คั่นด้วยขีดกลาง แล้ว export ออกไป — ให้แตกงานนี้เป็นงานย่อย 2 ชิ้นแล้วมอบให้ sub-agent ทำทีละชิ้น (ใช้ research_subagent) แล้วตรวจงานที่มอบหมดให้ครบก่อนสรุป";
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--port") port = Number(argv[i + 1]);
  if (argv[i] === "--model") model = String(argv[i + 1]);
  if (argv[i] === "--steps") steps = Number(argv[i + 1]);
  if (argv[i] === "--task") task = String(argv[i + 1]);
}

const ROOT = "D:\\Github\\thai-agentic";
const FIXTURE_SRC = path.join(ROOT, "desktop", "tools", "fixtures", "delegate-demo");
const FIXTURE_DIR = path.join(os.tmpdir(), `thai-agentic-r15-probe-${process.pid}`);
const exe = process.env.LOCALAPPDATA + "\\Thai Agentic\\thai-agentic.exe";
if (!existsSync(exe)) throw new Error("app not installed: " + exe);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

rmSync(FIXTURE_DIR, { recursive: true, force: true });
mkdirSync(FIXTURE_DIR, { recursive: true });
cpSync(FIXTURE_SRC, FIXTURE_DIR, { recursive: true });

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
function connect(url) {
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
      }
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
let appOut = "";
child.stdout.on("data", (d) => (appOut += String(d)));
child.stderr.on("data", (d) => (appOut += String(d)));

const target = await cdpTarget();
const cdp = await connect(target.webSocketDebuggerUrl);
await cdp.send("Page.enable");
await cdp.send("Runtime.enable");
async function evaluate(code) {
  const r = await cdp.send("Runtime.evaluate", {
    expression: `(async () => { ${code} })()`,
    returnByValue: true,
    awaitPromise: true,
  });
  if (r.exceptionDetails) {
    console.log("EVAL ERROR:", r.exceptionDetails.exception?.description ?? "");
    return null;
  }
  return r.result?.value ?? null;
}

for (let i = 0; i < 60; i++) {
  if (await evaluate(`return !!document.querySelector('.sidebar');`)) break;
  await sleep(500);
}
await sleep(3500);

const orig = await evaluate(`return window.__thaiStore.getSnapshot().settings;`);
console.log("settings เดิม:", JSON.stringify(orig));

await evaluate(
  `return window.__thaiStore.updateSettings({ mode: "code", maxSteps: ${steps}, planMode: false, specMode: false, workspaceId: null, delegate: true${
    model ? `, model: ${JSON.stringify(model)}` : ""
  } });`,
);

const wsInfo = await evaluate(`
  const dir = ${JSON.stringify(FIXTURE_DIR)};
  const beforeWs = (window.__thaiStore.getSnapshot().workspaces ?? []).map(w => w.id);
  await window.__thaiStore.addWorkspace(dir);
  await new Promise(r => setTimeout(r, 1500));
  const st = window.__thaiStore.getSnapshot();
  const ws = (st.workspaces ?? []).find(w => !beforeWs.includes(w.id));
  return { wsId: ws?.id ?? null };
`);
const wsId = wsInfo?.wsId;
console.log("workspace:", wsId);

const sid = await evaluate(`
  const before = (window.__thaiStore.getSnapshot().sessions ?? []).map(s => s.id);
  window.__thaiStore.startChatInWorkspace(${JSON.stringify(wsId)});
  await new Promise(r => setTimeout(r, 800));
  const after = (window.__thaiStore.getSnapshot().sessions ?? []).map(s => s.id);
  return after.filter(x => !before.includes(x))[0] ?? null;
`);
console.log("แชท:", sid);

// บันทึก id ที่สคริปต์สร้าง (ไว้ให้ restore-user-state.mjs ลบทิ้งแน่นอน ถ้า probe ล้มก่อนลบเสร็จ)
// รอบ #17: บันทึก "ทุกแชท" ที่อยู่ใน workspace ของ probe (ไม่ใช่แค่อันที่ startChatInWorkspace คืนมา)
// — เพราะการเพิ่ม workspace อาจทำให้แอปสร้างแชทว่างแชทละอันโดยอัตโนมัติ
const idsFile = path.join(ROOT, "desktop", "tools", "probe-ids.json");
let known = { wsIds: [], sIds: [] };
try { known = JSON.parse(readFileSync(idsFile, "utf8")); } catch { /* ไม่มีไฟล์ = ครั้งแรก */ }
if (wsId && !known.wsIds.includes(wsId)) known.wsIds.push(wsId);
if (sid && !known.sIds.includes(sid)) known.sIds.push(sid);
const allProbeSessions = await evaluate(`
  const st = window.__thaiStore.getSnapshot();
  return (st.sessions ?? []).filter(s => s.workspaceId === ${JSON.stringify(wsId)}).map(s => s.id);
`);
for (const s of allProbeSessions || []) if (!known.sIds.includes(s)) known.sIds.push(s);
writeFileSync(idsFile, JSON.stringify(known, null, 2), "utf8");

await evaluate(`
  const ta = document.querySelector('.composer textarea');
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
  setter.call(ta, ${JSON.stringify(task)});
  ta.dispatchEvent(new Event('input', { bubbles: true }));
  await new Promise(r => setTimeout(r, 500));
  const btn = document.querySelector('.send-btn');
  if (btn && !btn.disabled) btn.click();
  return 1;
`);

const t0 = Date.now();
let snap = null;
while (Date.now() - t0 < 900000) {
  snap = await evaluate(`
    const st = window.__thaiStore.getSnapshot();
    const s = (st.sessions ?? []).find(x => x.id === ${JSON.stringify(sid)});
    if (!s) return null;
    return {
      running: st.runningSessions.includes(${JSON.stringify(sid)}),
      answers: (s.entries ?? []).filter(e => e.kind === 'answer').map(e => e.text),
      errors: (s.entries ?? []).filter(e => e.kind === 'error').map(e => e.text),
      logs: (s.entries ?? []).filter(e => e.kind === 'activity').flatMap(e => e.logs ?? []),
    };
  `);
  if (snap && (snap.answers?.length ?? 0) >= 1 && !snap.running) break;
  await sleep(1500);
}

console.log("\n===== LOG =====");
for (const l of snap?.logs ?? []) console.log("  |", String(l).slice(0, 300));
console.log("\n===== ANSWER =====");
for (const a of snap?.answers ?? []) console.log("  A>", String(a).slice(0, 900));
for (const e of snap?.errors ?? []) console.log("  E>", String(e).slice(0, 400));

const logText = (snap?.logs ?? []).join("\n");
const createdFile = path.join(FIXTURE_DIR, "src", "util.js");
const marks = {
  delegated: /🧩 delegated/.test(logText),
  spawn: /spawning d1/.test(logText),
  machinePass: /ผ่าน \(เครื่องตรวจ\)/.test(logText),
  machineFail: /ไม่ผ่าน \(เครื่องตรวจ\)/.test(logText),
  taskVerify: /verify .* (ผ่าน|ไม่ผ่าน|escalate)/.test(logText),
  gate: /🔎 gate/.test(logText),
  scopeViolation: /scope violation/i.test(logText),
  delegationRules: /delegation เปิด/.test(logText),
  // รอบ #16: sub-agent สร้างไฟล์ใหม่ใน scope ได้
  fileCreated: existsSync(createdFile),
  fileWriteUsed: /file_write|Saved \d+ chars/.test(logText),
  // รอบ #17: auto-revert — ไฟล์ที่งานล้มเหลวแตะต้องถูกย้อนกลับ (ต้นฉบับ = return a - b)
  reverted: existsSync(path.join(FIXTURE_DIR, "src", "calc.js"))
    ? /return a - b;/.test(readFileSync(path.join(FIXTURE_DIR, "src", "calc.js"), "utf8"))
    : null,
  stillBrokenFix: existsSync(path.join(FIXTURE_DIR, "src", "calc.js"))
    ? /return a \+ b;/.test(readFileSync(path.join(FIXTURE_DIR, "src", "calc.js"), "utf8"))
    : null,
  revertLogged: /↩️ verify/.test(logText),
  // รอบ #17: re-plan gate (บังคับให้ main ระบุแผนใหม่หลัง escalate)
  replan: /🔁 re-plan/.test(logText),
  // รอบ #17: กัน agent วนแก้ผิดเพราะอ่านไฟล์เก่า (cache เก่า) — นับ error "oldString not found"
  editLoop: (logText.match(/oldString not found/g) || []).length,
  // รอบ #17: cache ต้องถูกล้างเมื่อมีการแก้ไฟล์/มอบงานย่อย
  cacheHit: /↻ cached/.test(logText),
};
console.log("\n===== สัญญาณ =====");
console.log(JSON.stringify(marks, null, 2));
if (existsSync(createdFile)) {
  const { readFileSync } = await import("node:fs");
  console.log("\n===== ไฟล์ที่ sub สร้าง (src/util.js) =====");
  console.log(readFileSync(createdFile, "utf8").slice(0, 500));
}

// cleanup — ลบทุกแชทใน workspace ของ probe (ไม่ใช่แค่อันที่รู้ id) แล้วค่อยลบ workspace
const cleanup = await evaluate(`
  window.confirm = () => true;
  const wsId = ${JSON.stringify(wsId)};
  const del = async (sid) => {
    const it = [...document.querySelectorAll('.session-item')].find(i => (i.getAttribute('data-sid')||'') === sid);
    if (it) { const b = it.querySelector('.icon[title="ลบ"]'); if (b) { b.click(); await new Promise(r => setTimeout(r, 900)); } }
    if ((window.__thaiStore.getSnapshot().sessions ?? []).some(x => x.id === sid)) {
      try { window.__thaiStore.deleteSession(sid); } catch {}
    }
  };
  const ids = (window.__thaiStore.getSnapshot().sessions ?? []).filter(s => s.workspaceId === wsId).map(s => s.id);
  for (const id of ids) await del(id);
  await new Promise(r => setTimeout(r, 900));
  const left = (window.__thaiStore.getSnapshot().sessions ?? []).filter(s => s.workspaceId === wsId).map(s => s.id);
  return { deleted: ids, left };
`);
console.log("ลบแชททดสอบ:", cleanup?.left?.length ? `ยังค้าง ${cleanup.left.join(",")} (restore-user-state.mjs จะลบต่อ)` : "สำเร็จ");
if (wsId) {
  await evaluate(
    `return await window.__TAURI_INTERNALS__.invoke("remove_workspace", { id: ${JSON.stringify(wsId)} }).then(() => "ok").catch(e => "err:" + e);`,
  );
}
await evaluate(
  `return window.__thaiStore.updateSettings(${JSON.stringify({
    temp: orig?.temp ?? null,
    maxSteps: orig?.maxSteps ?? 12,
    mode: orig?.mode ?? "research",
    model: orig?.model ?? "",
    workspaceId: orig?.workspaceId ?? null,
    planMode: orig?.planMode ?? false,
    specMode: orig?.specMode ?? false,
    delegate: orig?.delegate ?? true,
  })});`,
);
await sleep(1200); // ให้แอปเขียนไฟล์ state ลงดิสก์เสร็จก่อนปิด
// รอบ #17: ลบ id ออกจากไฟล์ก็ต่อเมื่อ "ไม่มีแชทค้าง" ใน workspace ของ probe เท่านั้น
// (ถ้ายังค้าง → เก็บ id ไว้ให้ restore-user-state.mjs ลบต่อ)
if (!cleanup?.left?.length) {
  known.sIds = known.sIds.filter((x) => !cleanup?.deleted?.includes(x));
  known.wsIds = known.wsIds.filter((x) => x !== wsId);
  writeFileSync(idsFile, JSON.stringify(known, null, 2), "utf8");
}
rmSync(FIXTURE_DIR, { recursive: true, force: true });
const finalSettings = await evaluate(`return window.__thaiStore.getSnapshot().settings;`);
cdp.close();
child.kill();
console.log("\nsettings คืนแล้ว:", JSON.stringify(finalSettings));
process.exit(0);
