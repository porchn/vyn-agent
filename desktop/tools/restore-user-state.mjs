// คืนสถานะผู้ใช้หลังรันเทสต์รอบ 15 — ลบแชท/workspace ที่สคริปต์สร้าง + คืนค่า settings
// ใช้: node tools/restore-user-state.mjs [--port 9446]
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";

const argv = process.argv.slice(2);
let port = 9446;
for (let i = 0; i < argv.length; i++) if (argv[i] === "--port") port = Number(argv[i + 1]);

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

// ลบแชทที่ผูกกับ workspace ทดสอบของรอบ 15 (ชื่อโฟลเดอร์มี r15-/r15-probe-)
const removed = await evaluate(`
  window.confirm = () => true;
  const st = window.__thaiStore.getSnapshot();
  const wss = (st.workspaces ?? []).map(w => w.id + "|" + (w.path || w.dir || ""));
  const testWs = wss.filter(x => /r15-|thai-agentic-r15/i.test(x)).map(x => x.split("|")[0]);
  const ids = [];
  for (const s of (st.sessions ?? [])) {
    if (testWs.includes(s.workspaceId)) ids.push(s.id);
  }
  for (const id of ids) {
    const it = [...document.querySelectorAll('.session-item')].find(i => (i.getAttribute('data-sid')||'') === id);
    if (it) { const del = it.querySelector('.icon[title="ลบ"]'); if (del) { del.click(); await new Promise(r => setTimeout(r, 700)); } }
    if ((window.__thaiStore.getSnapshot().sessions ?? []).some(x => x.id === id)) {
      try { window.__thaiStore.deleteSession(id); } catch {}
    }
  }
  for (const ws of testWs) {
    try { await window.__TAURI_INTERNALS__.invoke("remove_workspace", { id: ws }); } catch {}
  }
  return { testWs, ids, left: (window.__thaiStore.getSnapshot().sessions ?? []).map(s => s.id) };
`);
console.log("ลบแชท/workspace ทดสอบ:", JSON.stringify(removed?.testWs), JSON.stringify(removed?.ids));
console.log("เหลือแชท:", (removed?.left ?? []).length);

// คืน settings ของผู้ใช้
const restored = await evaluate(`
  return window.__thaiStore.updateSettings({
    temp: 0.2,
    maxSteps: 100,
    mode: "code",
    model: "stealth/tinsel-alpha",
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
