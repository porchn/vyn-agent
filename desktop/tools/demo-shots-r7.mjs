// Demo screenshots for round #7: expanded tree (folderOpen icon) + hidden chat group
import { spawn } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";

const port = 9351;
const exe = process.env.LOCALAPPDATA + "\\Thai Agentic\\thai-agentic.exe";
if (!existsSync(exe)) throw new Error("app not installed");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTS = "D:\\Github\\thai-agentic\\desktop\\tools\\";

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
  throw new Error("no target");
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
    ws.addEventListener("error", (e) => reject(new Error("ws error")));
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
  cwd: "D:\\Github\\thai-agentic",
  env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` },
  stdio: "ignore",
});
const target = await cdpTarget();
const cdp = await connect(target.webSocketDebuggerUrl);
await cdp.send("Page.enable");
await cdp.send("Runtime.enable");
const evaluate = async (code) => {
  const r = await cdp.send("Runtime.evaluate", {
    expression: `(async () => { ${code} })()`,
    returnByValue: true,
    awaitPromise: true,
  });
  if (r.exceptionDetails) return { err: r.exceptionDetails.exception?.description };
  return r.result?.value ?? null;
};
async function shot(path, sel) {
  let clip;
  if (sel) {
    clip = await evaluate(`
      const el = document.querySelector(${JSON.stringify(sel)});
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height), scale: 2 };
    `);
    if (!clip) return console.log("no element:", sel);
  }
  const r = await cdp.send("Page.captureScreenshot", clip ? { format: "png", clip } : { format: "png" });
  writeFileSync(path, Buffer.from(r.data, "base64"));
  console.log("shot:", path);
}

for (let i = 0; i < 60; i++) {
  const ok = await evaluate(`return !!document.querySelector('.sidebar');`);
  if (ok) break;
  await sleep(500);
}
await sleep(3000);

// เตรียมข้อมูลตัวอย่าง: โฟลเดอร์ซ้อนกัน + ไฟล์โค้ด
const DEMO_TS = [
  "// ไฟล์ตัวอย่างสำหรับ syntax highlighting",
  'import { useState } from "react";',
  "",
  "type Item = { id: number; name: string; done: boolean };",
  "",
  "export function useItems(seed: Item[]): Item[] {",
  "  const [items, setItems] = useState<Item[]>(seed);",
  "  const done = items.filter((i) => i.done).length;",
  "  console.log('done=' + done + ' of ' + items.length);",
  "  return items;",
  "}",
].join("\n");
const DEMO_MD = ["# demo", "", "โฟลเดอร์ตัวอย่างสำหรับเดโม", ""].join("\n");

console.log(
  "seed:",
  JSON.stringify(
    await evaluate(`
    const inv = window.__TAURI_INTERNALS__?.invoke;
    const ws = 'ws-default';
    try {
      await inv('create_dir', { ws, path: 'demo/src/components' });
      await inv('write_file', { ws, path: 'demo/src/demo.ts', content: ${JSON.stringify(DEMO_TS)} });
      await inv('write_file', { ws, path: 'demo/README.md', content: ${JSON.stringify(DEMO_MD)} });
      return { ok: true };
    } catch (e) { return { ok: false, err: String(e) }; }
  `),
  ),
);

// เปิดแท็บโปรเจกต์ + รีเฟรช + ขยายโฟลเดอร์
await evaluate(`
  if (!document.querySelector('.file-pane')) {
    document.querySelector('.topbar .proj-btn')?.click();
    await new Promise(r => setTimeout(r, 2000));
  }
  const refresh = [...document.querySelectorAll('.file-pane-head button')].find(b => (b.getAttribute('title')||'').includes('รีเฟรช'));
  refresh?.click();
  await new Promise(r => setTimeout(r, 2000));
  const demo = [...document.querySelectorAll('.file-row-wrap')].find(w => w.querySelector('.file-name')?.textContent === 'demo');
  demo?.querySelector('.file-row').click();
  await new Promise(r => setTimeout(r, 2000));
  const src = [...document.querySelectorAll('.file-row-wrap')].find(w => w.querySelector('.file-name')?.textContent === 'src');
  src?.querySelector('.file-row').click();
  await new Promise(r => setTimeout(r, 2000));
  return 1;
`);
await sleep(800);
await shot(SHOTS + "r7-tree-expanded.png", ".file-pane");

// เปิดไฟล์โค้ดเพื่อดู syntax highlighting
await evaluate(`
  const row = [...document.querySelectorAll('.file-row-wrap')].find(w => w.querySelector('.file-name')?.textContent === 'demo.ts');
  row?.querySelector('.file-row').click();
  await new Promise(r => setTimeout(r, 2500));
  return 1;
`);
await sleep(800);
await shot(SHOTS + "r7-highlight.png", ".work-area");
await shot(SHOTS + "r7-app.png");

// ซ่อนแชทเพื่อโชว์กลุ่ม "ซ่อนไว้"
console.log(
  "hide:",
  JSON.stringify(
    await evaluate(`
    const items = [...document.querySelectorAll('.session-item')];
    if (items.length < 1) return { skipped: true };
    const target = items[0];
    const title = target.querySelector('.title')?.textContent;
    target.querySelector('.sess-row .icon[title*="ซ่อนแชท"]')?.click();
    await new Promise(r => setTimeout(r, 1200));
    const toggle = document.querySelector('.hidden-toggle');
    toggle?.click();
    await new Promise(r => setTimeout(r, 800));
    return { hidden: title, toggles: document.querySelectorAll('.hidden-toggle').length };
  `),
  ),
);
await sleep(600);
await shot(SHOTS + "r7-sidebar-hidden.png", ".sidebar");

// เก็บกวาด
await evaluate(`
  const inv = window.__TAURI_INTERNALS__?.invoke;
  for (const p of ['demo/src/demo.ts','demo/src/components','demo/src','demo/README.md','demo']) {
    try { await inv('delete_path', { ws: 'ws-default', path: p }); } catch (e) {}
  }
  return 1;
`);

cdp.close();
child.kill();
console.log("done");
process.exit(0);
