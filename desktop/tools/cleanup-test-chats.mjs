// Clean up leftover test chats (group = thai-agentic) via CDP
import { spawn } from "node:child_process";

const port = 9347;
const exe = process.env.LOCALAPPDATA + "\\Thai Agentic\\thai-agentic.exe";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function cdpTarget() {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const list = await res.json();
      const page = list.find((t) => t.type === "page" && /tauri\.localhost/.test(t.url));
      if (page) return page;
    } catch {}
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
    ws.addEventListener("error", (e) => reject(new Error("ws error: " + e.message)));
    ws.addEventListener("open", () =>
      resolve({
        send(method, params = {}) {
          const mid = ++id;
          return new Promise((res, rej) => {
            pending.set(mid, { res, rej });
            ws.send(JSON.stringify({ id: mid, method, params }));
          });
        },
        close() { ws.close(); },
      }),
    );
  });
}

const child = spawn(exe, [], {
  cwd: process.cwd(),
  env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` },
  detached: false,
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
  if (r.exceptionDetails) return "ERR " + (r.exceptionDetails.exception?.description ?? "");
  return r.result?.value ?? null;
}

for (let i = 0; i < 40; i++) {
  const ok = await evaluate(`return !!document.querySelector('.sidebar');`);
  if (ok) break;
  await sleep(500);
}
await sleep(2500);

const out = await evaluate(`
  window.confirm = () => true;
  const groups = [...document.querySelectorAll('.session-group')];
  const before = groups.map(g => ({
    name: g.querySelector('.gname')?.textContent,
    items: [...g.querySelectorAll('.session-item .title')].map(t => t.textContent),
  }));
  // ลบแชทเปล่า "แชทใหม่" ในทุกกลุ่ม (เฉพาะแชทที่ยังไม่มีข้อความ)
  let removed = 0;
  for (const g of groups) {
    for (const item of [...g.querySelectorAll('.session-item')]) {
      const title = item.querySelector('.title')?.textContent;
      const isEmpty = title === 'แชทใหม่';
      if (isEmpty) {
        item.querySelector('.icon[title="ลบ"]')?.click();
        removed++;
        await new Promise(r => setTimeout(r, 600));
      }
    }
  }
  await new Promise(r => setTimeout(r, 800));
  return {
    before,
    removed,
    after: [...document.querySelectorAll('.session-group')].map(g => ({
      name: g.querySelector('.gname')?.textContent,
      count: g.querySelector('.gcount')?.textContent,
      items: [...g.querySelectorAll('.session-item .title')].map(t => t.textContent),
    })),
  };
`);
console.log(JSON.stringify(out, null, 2));

cdp.close();
if (child) child.kill();
console.log("done");
process.exit(0);
