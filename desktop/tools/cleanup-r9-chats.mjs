// ล้างแชททดสอบที่ค้างจากรอบทดสอบ (เฉพาะแชทที่สคริปต์สร้าง)
//
// กติกา: ลบเฉพาะแชทที่
//   - สร้างภายใน N ชั่วโมงที่ผ่านมา (ts ใหม่) และ
//   - ชื่อขึ้นต้นด้วย "งานทดสอบแชท" หรือเป็น "แชทใหม่" ที่ว่างเปล่า
// แชทของผู้ใช้ (เช่น "สวดมนต์ test001") และแชทเก่าที่ว่าง → ไม่แตะ
//
// Usage: node tools/cleanup-r9-chats.mjs [--port 9380] [--hours 6]

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";

const argv = process.argv.slice(2);
let port = 9380;
let hours = 6;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--port") port = Number(argv[++i]);
  if (argv[i] === "--hours") hours = Number(argv[++i]);
}

const exe = process.env.LOCALAPPDATA + "\\Thai Agentic\\thai-agentic.exe";
if (!existsSync(exe)) throw new Error("app not installed: " + exe);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
  throw new Error("no CDP target");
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
  cwd: "D:\\Github\\thai-agentic",
  env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` },
  stdio: "ignore",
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
    console.log("EVAL ERROR:", r.exceptionDetails.exception?.description ?? JSON.stringify(r.exceptionDetails));
    return null;
  }
  return r.result?.value ?? null;
}

for (let i = 0; i < 60; i++) {
  const ok = await evaluate(`return !!document.querySelector('.sidebar');`);
  if (ok) break;
  await sleep(500);
}
await sleep(3500);

const out = await evaluate(`
  window.confirm = () => true;
  const store = window.__thaiStore;
  if (!store) return { fatal: 'no store' };
  const cutoff = Date.now() - ${hours} * 3600 * 1000;
  const sessions = store.getSnapshot().sessions ?? [];
  const before = sessions.map(s => ({ id: s.id, title: s.title, ts: s.ts, n: (s.entries ?? []).length }));
  const targets = sessions.filter(s =>
    s.ts >= cutoff &&
    ((s.title ?? '').startsWith('งานทดสอบแชท') ||
     ((s.title ?? '') === 'แชทใหม่' && (s.entries ?? []).length === 0))
  );
  for (const s of targets) {
    // ลบผ่าน store ตรง ๆ (DOM อาจไม่มีปุ่มลบถ้าแชทอยู่ในกลุ่มที่ซ่อนไว้)
    try { store.deleteSession(s.id); } catch (e) { /* ignore */ }
    await new Promise(r => setTimeout(r, 400));
  }
  await new Promise(r => setTimeout(r, 800));
  const after = (store.getSnapshot().sessions ?? []).map(s => ({ id: s.id, title: s.title, ts: s.ts }));
  return { now: Date.now(), cutoff, before, removed: targets.map(s => s.id), after };
`);

console.log(JSON.stringify(out, null, 2));

cdp.close();
if (child) child.kill();
console.log("done");
process.exit(0);
