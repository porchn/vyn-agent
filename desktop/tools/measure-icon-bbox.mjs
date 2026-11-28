// Measure the geometric bbox (getBBox) of icon paths in the running app,
// and optionally test candidate path strings for a replacement icon.
//
// Usage:
//   node tools/measure-icon-bbox.mjs --port 9350
//   node tools/measure-icon-bbox.mjs --port 9350 --candidate "<svg inner markup>"
//
// Why getBBox: the <svg> element is always 14x14, so measuring the element
// box tells us nothing. getBBox() returns the real ink extent of the path
// geometry -- that is what makes the icon look "squat" (เตี้ย).

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";

const argv = process.argv.slice(2);
let port = 9350;
let candidate = null;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--port") port = Number(argv[++i]);
  else if (argv[i] === "--candidate") candidate = argv[++i];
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

await sleep(6000);

// --- measure every icon path currently rendered in the DOM ---
const live = await evaluate(`
  const out = [];
  const seen = new Set();
  for (const s of document.querySelectorAll('svg')) {
    for (const p of s.querySelectorAll('path, circle, rect')) {
      const d = p.getAttribute('d') || ('<' + p.tagName + '>');
      if (seen.has(d)) continue;
      seen.add(d);
      let bb = null;
      try { bb = p.getBBox(); } catch (e) {}
      if (!bb) continue;
      out.push({
        tag: p.tagName,
        d: d.slice(0, 46),
        x: Math.round(bb.x * 100) / 100,
        y: Math.round(bb.y * 100) / 100,
        w: Math.round(bb.width * 100) / 100,
        h: Math.round(bb.height * 100) / 100,
      });
    }
  }
  return out;
`);
console.log("LIVE ICON INK BBOX (viewBox 24x24):");
console.log(JSON.stringify(live, null, 2));

// --- measure a candidate (injected into a scratch svg) ---
if (candidate) {
  const res = await evaluate(`
    const NS = 'http://www.w3.org/2000/svg';
    const doc = new DOMParser().parseFromString(
      '<svg xmlns="' + NS + '" viewBox="0 0 24 24">' + ${JSON.stringify(candidate)} + '</svg>',
      'image/svg+xml');
    const g = doc.documentElement;
    if (doc.querySelector('parsererror')) return { err: 'bad svg markup' };
    document.body.appendChild(g);
    const parts = [];
    let minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9;
    for (const p of g.querySelectorAll('path, circle, rect')) {
      const bb = p.getBBox();
      parts.push({ tag: p.tagName, d: (p.getAttribute('d')||'').slice(0,46),
        x: Math.round(bb.x*100)/100, y: Math.round(bb.y*100)/100,
        w: Math.round(bb.width*100)/100, h: Math.round(bb.height*100)/100 });
      minX = Math.min(minX, bb.x); minY = Math.min(minY, bb.y);
      maxX = Math.max(maxX, bb.x + bb.width); maxY = Math.max(maxY, bb.y + bb.height);
    }
    const union = { x: Math.round(minX*100)/100, y: Math.round(minY*100)/100,
      w: Math.round((maxX-minX)*100)/100, h: Math.round((maxY-minY)*100)/100 };
    g.remove();
    return { parts, union };
  `);
  console.log("CANDIDATE:");
  console.log(JSON.stringify(res, null, 2));
}

cdp.close();
if (child) child.kill();
console.log("done");
process.exit(0);
