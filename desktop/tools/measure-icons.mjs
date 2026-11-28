// Find SVG icons that render squeezed/distorted (rendered box != attribute size)
// Usage: node tools/measure-icons.mjs [--port 9342]

import { spawn } from "node:child_process";

const argv = process.argv.slice(2);
let port = 9342;
for (let i = 0; i < argv.length; i++) if (argv[i] === "--port") port = Number(argv[++i]);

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

const SCAN = `
  const bad = [];
  for (const s of document.querySelectorAll('svg')) {
    const b = s.getBoundingClientRect();
    const aw = parseFloat(s.getAttribute('width') || '0');
    const ah = parseFloat(s.getAttribute('height') || '0');
    const par = s.getAttribute('preserveAspectRatio');
    const cs = getComputedStyle(s);
    const stretched = (aw && Math.abs(b.width - aw) > 0.6) || (ah && Math.abs(b.height - ah) > 0.6);
    const ratio = b.height ? b.width / b.height : 0;
    const notSquare = aw === ah && Math.abs(ratio - 1) > 0.08;
    if (stretched || notSquare) {
      const host = s.closest('button,span,a,div');
      bad.push({
        attr: aw + 'x' + ah,
        rendered: Math.round(b.width * 100) / 100 + 'x' + Math.round(b.height * 100) / 100,
        ratio: Math.round(ratio * 100) / 100,
        par,
        cssW: cs.width, cssH: cs.height,
        cls: host ? host.className : null,
        hostTag: host ? host.tagName : null,
        text: host ? (host.textContent || '').trim().slice(0, 30) : null,
      });
    }
  }
  return bad;
`;

await sleep(7000);
console.log("MAIN SCREEN:", JSON.stringify(await evaluate(SCAN), null, 2));

// open workspace dialog
await evaluate(`document.querySelector('.ws-chip')?.click(); await new Promise(r=>setTimeout(r,600)); return 1;`);
console.log("WORKSPACE DIALOG:", JSON.stringify(await evaluate(SCAN), null, 2));
console.log(
  "browse button:",
  JSON.stringify(
    await evaluate(`
      const btns = [...document.querySelectorAll('.modal-foot button, .modal button')];
      return btns.map(b => {
        const r = b.getBoundingClientRect();
        const cs = getComputedStyle(b);
        return { text: b.textContent.trim().slice(0,30), w: Math.round(r.width), h: Math.round(r.height), lineHeight: cs.lineHeight, fontSize: cs.fontSize, display: cs.display, alignItems: cs.alignItems };
      });
    `),
    null,
    2,
  ),
);

await evaluate(`document.querySelector('.modal-backdrop')?.click(); await new Promise(r=>setTimeout(r,400)); return 1;`);

// open project picker
await evaluate(`document.querySelector('.sidebar-head button')?.click(); await new Promise(r=>setTimeout(r,600)); return 1;`);
console.log("PROJECT PICKER:", JSON.stringify(await evaluate(SCAN), null, 2));

await evaluate(`document.querySelector('.modal-backdrop')?.click(); await new Promise(r=>setTimeout(r,400)); return 1;`);

// open project view (topbar project button)
await evaluate(`document.querySelectorAll('.topbar button')[0]?.click(); await new Promise(r=>setTimeout(r,1200)); return 1;`);
console.log("PROJECT VIEW:", JSON.stringify(await evaluate(SCAN), null, 2));
console.log(
  "proj-btn:",
  JSON.stringify(
    await evaluate(`
      const b = document.querySelector('.proj-btn');
      if (!b) return null;
      const r = b.getBoundingClientRect();
      const svg = b.querySelector('svg');
      const sb = svg ? svg.getBoundingClientRect() : null;
      return { btn: Math.round(r.width)+'x'+Math.round(r.height), svg: sb ? Math.round(sb.width*100)/100+'x'+Math.round(sb.height*100)/100 : null, attr: svg ? svg.getAttribute('width')+'x'+svg.getAttribute('height') : null };
    `),
  ),
);

cdp.close();
if (child) child.kill();
process.exit(0);
