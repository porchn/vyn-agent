// Icon lab -- render icon variants, measure real ink extent (getBBox), save PNG.
//
// Usage:
//   node tools/icon-lab.mjs
//
// Why: the <svg> box is always 14x14, so the element box tells us nothing.
// getBBox() returns the ink extent of the path geometry -- that is what makes
// an icon look "squat" (short) when the state changes (folder -> folderOpen).
//
// It parses src/components/icons.tsx for the live paths, adds candidate
// variants, renders them in headless Edge and reports bbox + a PNG preview.
//
// NOTE: keep this file ASCII-only.

import { spawn } from "node:child_process";
import { readFileSync, writeFileSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const ICONS_FILE = path.join(ROOT, "src", "components", "icons.tsx");
const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const PORT = 9400 + (process.pid % 400);
const OUT_PNG = path.join(HERE, "icon-lab.png");
const TMP_DIR = path.join(HERE, ".icon-lab-" + process.pid);
const HTML_FILE = path.join(TMP_DIR, "lab.html");

if (!existsSync(EDGE)) throw new Error("Edge not found: " + EDGE);

/* ---------- 1. pull live icon paths out of icons.tsx ---------- */
function extractIcons(src) {
  const out = {};
  const paren = /^\s{2}([A-Za-z0-9_]+):\s*\(([\s\S]*?)^\s{2}\),/gm;
  let m;
  while ((m = paren.exec(src))) {
    const body = m[2];
    const ds = [...body.matchAll(/d="([^"]+)"/g)].map((x) => x[1]);
    const shapes = [...body.matchAll(/<(circle|rect|ellipse|line|polyline|polygon)\b[^>]*\/>/g)].map(
      (x) => x[0],
    );
    if (ds.length || shapes.length) out[m[1]] = { ds, shapes };
  }
  const single = /^\s{2}([A-Za-z0-9_]+):\s*(<[^>]*\/>),$/gm;
  while ((m = single.exec(src))) {
    const body = m[2];
    const ds = [...body.matchAll(/d="([^"]+)"/g)].map((x) => x[1]);
    const shapes = [...body.matchAll(/<(circle|rect|ellipse|line|polyline|polygon)\b[^>]*\/>/g)].map(
      (x) => x[0],
    );
    if (ds.length || shapes.length) out[m[1]] = { ds, shapes };
  }
  return out;
}

const icons = extractIcons(readFileSync(ICONS_FILE, "utf8"));
if (!icons.folder) throw new Error("folder icon not found in icons.tsx");

/* ---------- 2. variants ---------- */
const FOLDER_DS = icons.folder.ds;
const svg = (v, cls) =>
  `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" ` +
  `stroke-linecap="round" stroke-linejoin="round">` +
  v.ds.map((d) => `<path d="${d}"/>`).join("") +
  v.shapes.join("") +
  `</svg>`;

const variants = [
  { name: "folder (ref)", note: "closed - target bbox", ds: FOLDER_DS, shapes: [] },
  {
    name: "folderOpen (cur)",
    note: "current implementation",
    ds: icons.folderOpen ? icons.folderOpen.ds : [],
    shapes: icons.folderOpen ? icons.folderOpen.shapes : [],
  },
  {
    name: "design D4",
    note: "mouth y=12.4, slant to x=8.0",
    ds: [...FOLDER_DS, "M2.9 17.7 8 12.4H20.3"],
    shapes: [],
  },
  {
    name: "design F1",
    note: "3d flap, mouth y=11.5, flush right",
    ds: [
      "M2.9 19.6V6.4a1.9 1.9 0 0 1 1.9-1.9h4.1c.72 0 1.4.36 1.81.96l1.2 1.72c.4.6 1.08.96 1.81.96H18.4a1.9 1.9 0 0 1 1.9 1.9v1.46",
      "M3.3 19.6h15.1a1.9 1.9 0 0 0 1.9-1.9V11.5H8.1a1.9 1.9 0 0 0-1.81 1.27L4.6 17.6A1.9 1.9 0 0 0 3.3 19.6Z",
    ],
    shapes: [],
  },
  {
    name: "design F2",
    note: "3d flap, mouth y=12.2, flush right",
    ds: [
      "M2.9 19.6V6.4a1.9 1.9 0 0 1 1.9-1.9h4.1c.72 0 1.4.36 1.81.96l1.2 1.72c.4.6 1.08.96 1.81.96H18.4a1.9 1.9 0 0 1 1.9 1.9v2.16",
      "M3.3 19.6h15.1a1.9 1.9 0 0 0 1.9-1.9V12.2H8.1a1.9 1.9 0 0 0-1.81 1.27L4.6 17.6A1.9 1.9 0 0 0 3.3 19.6Z",
    ],
    shapes: [],
  },
];

/* ---------- 3. html ---------- */
mkdirSync(TMP_DIR, { recursive: true });
const rows = variants
  .map(
    (v) =>
      `<div class="row" data-name="${v.name}">` +
      `<span class="name">${v.name}</span>` +
      `<span class="note">${v.note}</span>` +
      svg(v, "small") +
      `<canvas class="px" width="14" height="14"></canvas>` +
      svg(v, "big") +
      `<span class="info">?</span>` +
      `</div>`,
  )
  .join("\n");

const html = `<!doctype html>
<html><head><meta charset="utf-8"><style>
  body { background:#12151a; color:#dfe4ea; font:13px "Segoe UI",system-ui,sans-serif; margin:0; padding:14px 16px; }
  .row { display:flex; align-items:center; gap:14px; padding:7px 0; border-bottom:1px solid #222831; }
  .name { width:150px; font-weight:600; }
  .note { width:200px; color:#8b949e; font-size:12px; }
  .small { width:14px; height:14px; color:#a9b4c0; }
  .px { width:84px; height:84px; image-rendering:pixelated; background:#12151a; }
  .big { width:120px; height:120px; color:#dfe4ea; }
  .info { font-family:ui-monospace,Consolas,monospace; font-size:12px; color:#7ee787; }
</style></head><body>
${rows}
<script>
  for (const row of document.querySelectorAll('.row')) {
    const s = row.querySelector('svg');
    let minX=1e9,minY=1e9,maxX=-1e9,maxY=-1e9;
    for (const p of s.querySelectorAll('path,circle,rect,ellipse,line,polyline,polygon')) {
      const bb = p.getBBox();
      minX=Math.min(minX,bb.x); minY=Math.min(minY,bb.y);
      maxX=Math.max(maxX,bb.x+bb.width); maxY=Math.max(maxY,bb.y+bb.height);
    }
    const r = (n)=>Math.round(n*100)/100;
    row.querySelector('.info').textContent =
      'x ' + r(minX) + ' y ' + r(minY) + ' w ' + r(maxX-minX) + ' h ' + r(maxY-minY);
    // true pixel preview: rasterise the 14px svg, then blow it up unfiltered
    const cv = row.querySelector('.px');
    const ctx = cv.getContext('2d');
    ctx.clearRect(0,0,14,14);
    const blob = new XMLSerializer().serializeToString(s);
    const img = new Image();
    img.onload = () => { ctx.drawImage(img, 0, 0, 14, 14); };
    img.src = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(blob)));
  }
  document.title = 'lab-ready';
</script>
</body></html>`;
writeFileSync(HTML_FILE, html, "utf8");

/* ---------- 4. headless edge + cdp ---------- */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const child = spawn(
  EDGE,
  [
    "--headless=new",
    "--disable-gpu",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--remote-debugging-port=" + PORT,
    "--user-data-dir=" + path.join(TMP_DIR, "profile"),
    "--window-size=940,520",
    "file:///" + HTML_FILE.replace(/\\/g, "/"),
  ],
  { stdio: "ignore", detached: false },
);

async function findTarget() {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const list = await res.json();
      const page = list.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
      if (page) return page;
    } catch {}
    await sleep(500);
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

try {
  const target = await findTarget();
  console.log("target:", target.url);
  const cdp = await connect(target.webSocketDebuggerUrl);
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");

  // wait until the lab page finished its own script
  let ready = false;
  for (let i = 0; i < 30; i++) {
    const t = await cdp.send("Runtime.evaluate", {
      expression: "document.title + '|' + document.querySelectorAll('.row').length",
      returnByValue: true,
    });
    const v = t.result?.value ?? "";
    if (v.startsWith("lab-ready|")) {
      ready = true;
      break;
    }
    await sleep(400);
  }
  if (!ready) throw new Error("lab page never became ready");
  await sleep(600);

  const res = await cdp.send("Runtime.evaluate", {
    expression: `(() => {
      const out = [];
      for (const row of document.querySelectorAll('.row')) {
        out.push({ name: row.dataset.name, bbox: row.querySelector('.info').textContent });
      }
      return out;
    })()`,
    returnByValue: true,
  });
  console.log("INK BBOX (viewBox 24x24):");
  for (const r of res.result?.value ?? []) {
    console.log("  " + r.name.padEnd(20) + " " + r.bbox);
  }

  const shot = await cdp.send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: true,
  });
  writeFileSync(OUT_PNG, Buffer.from(shot.data, "base64"));
  console.log("PNG:", OUT_PNG);
  cdp.close();
} catch (e) {
  console.log("LAB FAILED:", String(e));
} finally {
  try { child.kill(); } catch {}
  try { rmSync(TMP_DIR, { recursive: true, force: true }); } catch {}
}
process.exit(0);
