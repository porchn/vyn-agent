// Measure the project file-tree icons (folder shape / chevron direction).
// Usage: node tools/measure-tree.mjs [--port 9336]

import { spawn } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";

const argv = process.argv.slice(2);
let port = 9336;
for (let i = 0; i < argv.length; i++) if (argv[i] === "--port") port = Number(argv[++i]);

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
    } catch {}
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
  env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` },
  detached: false,
  stdio: "ignore",
});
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
    console.log("EVAL ERROR:", r.exceptionDetails.exception?.description ?? JSON.stringify(r.exceptionDetails));
    return null;
  }
  return r.result?.value ?? null;
}

await sleep(5000);
// open project pane
await evaluate(`document.querySelectorAll('.topbar button')[0].click(); return 1;`);
await sleep(3000);

const before = await evaluate(`
  const rows = [...document.querySelectorAll('.file-row')];
  const out = [];
  for (const r of rows.slice(0, 6)) {
    const icon = r.querySelector('.file-icon');
    const svgs = [...icon.querySelectorAll('svg')].map(s => {
      const b = s.getBoundingClientRect();
      const cs = getComputedStyle(s);
      return {
        w: Math.round(b.width * 100) / 100,
        h: Math.round(b.height * 100) / 100,
        attrW: s.getAttribute('width'),
        attrH: s.getAttribute('height'),
        strokeWidth: cs.strokeWidth,
        color: cs.color,
        d: (s.querySelector('path')?.getAttribute('d') || '').slice(0, 40),
      };
    });
    const ib = icon.getBoundingClientRect();
    out.push({
      name: r.querySelector('.file-name')?.textContent,
      iconBox: { w: Math.round(ib.width * 100) / 100, h: Math.round(ib.height * 100) / 100 },
      svgs,
    });
  }
  return out;
`);
console.log("BEFORE EXPAND:");
console.log(JSON.stringify(before, null, 2));

// expand the first directory row
await evaluate(`
  const rows = [...document.querySelectorAll('.file-row')];
  const dir = rows.find(r => r.querySelectorAll('.file-icon svg').length === 2);
  if (dir) dir.click();
  return dir ? dir.textContent.trim() : 'none';
`);
await sleep(2000);

const after = await evaluate(`
  const rows = [...document.querySelectorAll('.file-row')];
  const out = [];
  for (const r of rows.slice(0, 8)) {
    const icon = r.querySelector('.file-icon');
    const svgs = [...icon.querySelectorAll('svg')].map(s => {
      const b = s.getBoundingClientRect();
      return {
        w: Math.round(b.width * 100) / 100,
        h: Math.round(b.height * 100) / 100,
        d: (s.querySelector('path')?.getAttribute('d') || '').slice(0, 40),
      };
    });
    out.push({ name: r.querySelector('.file-name')?.textContent, svgs });
  }
  return out;
`);
console.log("AFTER EXPAND:");
console.log(JSON.stringify(after, null, 2));

// crop the file pane for visual proof
const box = await evaluate(`
  const el = document.querySelector('.file-pane');
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) };
`);
if (box) {
  const shot = await cdp.send("Page.captureScreenshot", {
    format: "png",
    clip: { x: box.x, y: box.y, width: box.width, height: Math.min(box.height, 420), scale: 3 },
  });
  writeFileSync("D:\\Github\\thai-agentic\\desktop\\tools\\tree-icons.png", Buffer.from(shot.data, "base64"));
  console.log("shot: tree-icons.png");
}

cdp.close();
if (child) child.kill();
console.log("done");
process.exit(0);
