// Round #8 evidence shots: zoom on the 3 action buttons (real app).
import { spawn } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";

const port = 9367;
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
async function shot(path, sel, scale = 4) {
  let clip;
  if (sel) {
    clip = await evaluate(`
      const el = document.querySelector(${JSON.stringify(sel)});
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.x) - 6, y: Math.round(r.y) - 6, width: Math.round(r.width) + 12, height: Math.round(r.height) + 12, scale: ${scale} };
    `);
    if (!clip) return console.log("no element:", sel);
  }
  const r = await cdp.send("Page.captureScreenshot", clip ? { format: "png", clip } : { format: "png" });
  writeFileSync(path, Buffer.from(r.data, "base64"));
  console.log("shot:", path);
}
const hover = async (x, y) => {
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, buttons: 0 });
  await sleep(400);
};

for (let i = 0; i < 60; i++) {
  if (await evaluate(`return !!document.querySelector('.sidebar');`)) break;
  await sleep(500);
}
await sleep(3000);

// seed demo content
const seed = await evaluate(`
  const inv = window.__TAURI_INTERNALS__?.invoke;
  try {
    await inv('create_dir', { ws: 'ws-default', path: 'r8demo' });
    await inv('create_dir', { ws: 'ws-default', path: 'r8demo/src' });
    await inv('write_file', { ws: 'ws-default', path: 'r8demo/README.md', content: '# demo' });
    await inv('write_file', { ws: 'ws-default', path: 'r8demo/app.js', content: 'const x = 1;' });
  } catch (e) {}
  if (!document.querySelector('.file-pane')) {
    document.querySelector('.topbar .proj-btn')?.click();
    await new Promise(r => setTimeout(r, 2500));
  }
  const refresh = [...document.querySelectorAll('.file-pane-head button')].find(b => (b.getAttribute('title')||'').includes('รีเฟรช'));
  refresh?.click();
  await new Promise(r => setTimeout(r, 2500));
  // expand the demo folder so file rows are visible
  const row = [...document.querySelectorAll('.file-row-wrap')].find(w => w.querySelector('.file-name')?.textContent === 'r8demo');
  row?.querySelector('.file-row')?.click();
  await new Promise(r => setTimeout(r, 2000));
  return [...document.querySelectorAll('.file-name')].map(n => n.textContent);
`);
console.log("seed rows:", JSON.stringify(seed));

// 1) group header with the "+" button (normal + hover)
await shot(SHOTS + "r8-group.png", ".group-label.ws-group", 4);
const gp = await evaluate(`
  const b = document.querySelector('.group-label.ws-group .group-act');
  const r = b.getBoundingClientRect();
  return { x: Math.round(r.left + r.width/2), y: Math.round(r.top + r.height/2) };
`);
await hover(gp.x, gp.y);
await shot(SHOTS + "r8-group-hover.png", ".group-label.ws-group", 4);

// 2) tree rows with the two action buttons
const rowInfo = await evaluate(`
  const row = [...document.querySelectorAll('.file-row-wrap')].find(w => w.querySelector('.file-name')?.textContent === 'r8demo');
  const r = row.getBoundingClientRect();
  return { x: Math.round(r.left + 60), y: Math.round(r.top + r.height/2) };
`);
await hover(rowInfo.x, rowInfo.y);
await shot(SHOTS + "r8-row.png", ".file-row-wrap", 4);

// 3) file row (with size) — size must sit left of the buttons
const fileInfo = await evaluate(`
  const row = [...document.querySelectorAll('.file-row-wrap')].find(w => w.querySelector('.file-name')?.textContent === 'app.js');
  if (!row) return null;
  const r = row.getBoundingClientRect();
  return { x: Math.round(r.left + 60), y: Math.round(r.top + r.height/2), rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } };
`);
if (fileInfo) {
  await hover(fileInfo.x, fileInfo.y);
  const clip = {
    x: fileInfo.rect.x - 6,
    y: fileInfo.rect.y - 6,
    width: fileInfo.rect.w + 12,
    height: fileInfo.rect.h + 12,
    scale: 4,
  };
  const r = await cdp.send("Page.captureScreenshot", { format: "png", clip });
  writeFileSync(SHOTS + "r8-file-row.png", Buffer.from(r.data, "base64"));
  console.log("shot:", SHOTS + "r8-file-row.png");
}

// 4) full app
await shot(SHOTS + "r8-full.png", null, 1);
await shot(SHOTS + "r8-sidebar.png", ".sidebar", 2);
await shot(SHOTS + "r8-pane.png", ".file-pane", 2);

// cleanup
await evaluate(`
  const inv = window.__TAURI_INTERNALS__?.invoke;
  try { await inv('delete_path', { ws: 'ws-default', path: 'r8demo' }); } catch (e) {}
  return 1;
`);

cdp.close();
child.kill();
console.log("done");
process.exit(0);
