// คืนสถานะผู้ใช้หลังรันเทสต์ — ลบแชท/workspace ที่สคริปต์สร้าง + คืนค่า settings
// ใช้: node tools/restore-user-state.mjs [--port 9446] [--model <id>]
// หมายเหตุ: ถ้า probe ล้ม (crash) แชททดสอบอาจค้างใน workspace ที่ถูกลบแล้ว → "แชทกำพร้า" (orphan)
//         → สคริปต์นี้ลบทิ้งให้ด้วย (เฉพาะแชทที่ workspaceId ไม่มีในรายการ workspace)
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const argv = process.argv.slice(2);
let port = 9446;
let model = "nvidia/nemotron-3.5-lightning:free";
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--port") port = Number(argv[i + 1]);
  if (argv[i] === "--model") model = String(argv[i + 1]);
}

const ROOT = "D:\\Github\\thai-agentic";
const exe = process.env.LOCALAPPDATA + "\\Thai Agentic\\thai-agentic.exe";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (!existsSync(exe)) throw new Error("app not installed");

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
const target = await cdpTarget();
const cdp = await connect(target.webSocketDebuggerUrl);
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
await sleep(3000);

// ลบแชท/workspace ที่สคริปต์ทดสอบสร้าง
//  - workspace ที่ยังอยู่และ path มี r15-/r16-/thai-agentic-r1x  (เผื่อ probe ล้มก่อนลบ)
//  - workspace/session ที่บันทึกไว้ในไฟล์ ids (probe เขียนไว้ก่อนทำงาน → แม้ workspace ถูกลบแล้วก็ลบแชทได้)
// ⚠️ ห้ามลบ "แชทกำพร้า" ทั้งหมด — ผู้ใช้มีแชทเก่าที่ workspace ถูกลบไปแล้ว (ต้องลบเฉพาะ id ที่สคริปต์สร้าง)
const idsFile = path.join(ROOT, "desktop", "tools", "probe-ids.json");
let known = { wsIds: [], sIds: [] };
try {
  known = JSON.parse(readFileSync(idsFile, "utf8"));
} catch {
  /* ไม่มีไฟล์ = ไม่ต้องลบอะไร */
}
const removed = await evaluate(`
  window.confirm = () => true;
  const known = ${JSON.stringify(known)};
  const st = window.__thaiStore.getSnapshot();
  const wss = (st.workspaces ?? []).map(w => w.id + "|" + (w.path || w.dir || ""));
  const testWs = wss.filter(x => /r1[56]-|thai-agentic-r1[56]/i.test(x)).map(x => x.split("|")[0]);
  for (const id of (known.wsIds ?? [])) if (!testWs.includes(id)) testWs.push(id);
  const ids = [...(known.sIds ?? [])];
  for (const s of (st.sessions ?? [])) {
    if (testWs.includes(s.workspaceId) && !ids.includes(s.id)) ids.push(s.id);
  }
  for (const id of ids) {
    const it = [...document.querySelectorAll('.session-item')].find(i => (i.getAttribute('data-sid')||'') === id);
    if (it) { const del = it.querySelector('.icon[title="ลบ"]'); if (del) { del.click(); await new Promise(r => setTimeout(r, 900)); } }
    if ((window.__thaiStore.getSnapshot().sessions ?? []).some(x => x.id === id)) {
      try { window.__thaiStore.deleteSession(id); } catch {}
    }
  }
  await new Promise(r => setTimeout(r, 800));
  for (const ws of testWs) {
    try { await window.__TAURI_INTERNALS__.invoke("remove_workspace", { id: ws }); } catch {}
  }
  await new Promise(r => setTimeout(r, 800));
  const left = window.__thaiStore.getSnapshot().sessions ?? [];
  return { testWs, ids, left: left.map(s => s.id), leftStill: ids.filter(id => left.some(s => s.id === id)) };
`);
console.log("ลบแชท/workspace ทดสอบ:", JSON.stringify(removed?.testWs), JSON.stringify(removed?.ids));
console.log("เหลือแชท:", (removed?.left ?? []).length);
if ((removed?.leftStill ?? []).length) console.log("⚠️ ยังลบไม่ได้:", JSON.stringify(removed.leftStill));

// อัปเดตไฟล์ ids — เก็บเฉพาะที่ยังไม่ถูกลบ (กันไฟล์บวม)
try {
  const leftIds = new Set(removed?.left ?? []);
  known.sIds = (known.sIds ?? []).filter((x) => leftIds.has(x));
  known.wsIds = (known.wsIds ?? []).filter((x) => !(removed?.testWs ?? []).includes(x));
  writeFileSync(idsFile, JSON.stringify(known, null, 2), "utf8");
} catch {
  /* เขียนไฟล์ไม่ได้ = ไม่เป็นไร */
}

// คืน settings ของผู้ใช้
const restored = await evaluate(`
  return window.__thaiStore.updateSettings({
    temp: 0.2,
    maxSteps: 100,
    mode: "code",
    model: ${JSON.stringify(model)},
    workspaceId: "ws-default",
    planMode: false,
    specMode: true,
    delegate: true,
  });
`);
await sleep(500);
const now = await evaluate(`return window.__thaiStore.getSnapshot().settings;`);
console.log("settings คืนแล้ว:", JSON.stringify(now));

cdp.close();
child.kill();
process.exit(0);
