// Verify UI round #8 - icon centering + tidy action buttons
//   1. rendered ink of the 3 action icons must sit in the button center
//      (regression guard for the .mini / .icon-btn.mini class clash)
//   2. the "+" (new chat) button in a project group is visible without hover
//   3. REAL mouse click on "+" creates a chat in that project (and we remove
//      only the chat we created)
//   4. REAL mouse click on "create sub folder" creates a folder on disk
//   5. REAL mouse click on "rename" renames it on disk
//   6. the file-size label must not sit under the action buttons
//   7. dragging from an action button must not start a drag
//
// Usage: node tools/verify-round8.mjs [--port 9360]

import { spawn } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";

const argv = process.argv.slice(2);
let port = 9360;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--port") port = Number(argv[i + 1]);
}

const exe = process.env.LOCALAPPDATA + "\\Thai Agentic\\thai-agentic.exe";
if (!existsSync(exe)) throw new Error("app not installed: " + exe);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTS = "D:\\Github\\thai-agentic\\desktop\\tools\\";
const PROBE = "r8probe";
const SUB = "r8sub";
const FILE = "r8file.txt";
const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail ?? "" });
  console.log((ok ? "PASS  " : "FAIL  ") + name + (detail ? "  :: " + detail : ""));
}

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

function connect(url, onEvent) {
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
        return;
      }
      if (msg.method && onEvent) onEvent(msg.method, msg.params);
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
let dialogs = 0;
const cdp = await connect(target.webSocketDebuggerUrl, (method) => {
  if (method === "Page.javascriptDialogOpening") {
    dialogs++;
    cdp.send("Page.handleJavaScriptDialog", { accept: true }).catch(() => {});
  }
});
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
async function shot(path, clipSelector, scale = 2) {
  let clip;
  if (clipSelector) {
    clip = await evaluate(`
      const el = document.querySelector(${JSON.stringify(clipSelector)});
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.x) - 4, y: Math.round(r.y) - 4, width: Math.round(r.width) + 8, height: Math.round(r.height) + 8, scale: ${scale} };
    `);
    if (!clip) return console.log("no element for clip:", clipSelector);
  }
  const r = await cdp.send("Page.captureScreenshot", clip ? { format: "png", clip } : { format: "png" });
  writeFileSync(path, Buffer.from(r.data, "base64"));
  console.log("shot:", path);
}
async function mouseMove(x, y) {
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, buttons: 0 });
  await sleep(250);
}
async function realClick(x, y) {
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, buttons: 0 });
  await sleep(150);
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1, buttons: 1 });
  await sleep(60);
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1, buttons: 0 });
  await sleep(500);
}
async function centerOf(selector) {
  return await evaluate(`
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  `);
}

const HELPERS = `
  window.__r8 = {
    rowByName: (n) => [...document.querySelectorAll('.file-row-wrap')].find(w => w.querySelector('.file-name')?.textContent === n),
    setInput: (el, val) => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(el, val);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    },
    async curWs() {
      const inv = window.__TAURI_INTERNALS__?.invoke;
      const wss = await inv('get_workspaces');
      const active = document.querySelector('.session-item.active');
      const group = active?.closest('.session-group');
      const dir = group?.querySelector('.group-label.ws-group')?.getAttribute('title');
      const ws = wss.find(w => w.dir === dir) || wss.find(w => w.id === 'ws-default') || wss[0];
      return { id: ws.id, dir: ws.dir, name: ws.name };
    },
    async list(ws, path) {
      const inv = window.__TAURI_INTERNALS__?.invoke;
      const res = await inv('list_tree', { ws, path });
      return (res.entries ?? []).map(e => e.name);
    },
  };
  window.confirm = () => true;
  return 1;
`;

for (let i = 0; i < 60; i++) {
  const ok = await evaluate(`return !!document.querySelector('.sidebar');`);
  if (ok) break;
  await sleep(500);
}
await sleep(3000);
await evaluate(HELPERS);

const projOpen = await evaluate(`
  if (document.querySelector('.file-pane')) return { ok:true, already:true };
  document.querySelector('.topbar .proj-btn')?.click();
  await new Promise(r => setTimeout(r, 2500));
  return { ok: !!document.querySelector('.file-pane') };
`);
console.log("project panel:", JSON.stringify(projOpen));
await evaluate(HELPERS);
await sleep(1200);

// seed: one folder + one file inside the current project
const seed = await evaluate(`
  const inv = window.__TAURI_INTERNALS__?.invoke;
  const ws = await window.__r8.curWs();
  try {
    await inv('create_dir', { ws: ws.id, path: ${JSON.stringify(PROBE)} });
    await inv('write_file', { ws: ws.id, path: ${JSON.stringify(PROBE + "/" + FILE)}, content: 'hello' });
  } catch (e) {}
  const refresh = [...document.querySelectorAll('.file-pane-head button')].find(b => (b.getAttribute('title')||'').includes('รีเฟรช'));
  refresh?.click();
  await new Promise(r => setTimeout(r, 2500));
  return { ws: ws.id, dir: ws.dir, rows: [...document.querySelectorAll('.file-name')].map(n => n.textContent) };
`);
console.log("seed:", JSON.stringify(seed));

/* =====================================================================
   1. rendered ink of the 3 action icons must be centered in their button
   ===================================================================== */
const ink = await evaluate(`
  const inkBox = (svg) => {
    let minX=1e9,minY=1e9,maxX=-1e9,maxY=-1e9;
    for (const p of svg.querySelectorAll('path,circle,rect,line')) {
      const b = p.getBoundingClientRect();
      if (!b.width && !b.height) continue;
      minX=Math.min(minX,b.left); minY=Math.min(minY,b.top);
      maxX=Math.max(maxX,b.right); maxY=Math.max(maxY,b.bottom);
    }
    return { x:minX, y:minY, w:maxX-minX, h:maxY-minY };
  };
  const describe = (btn, label) => {
    if (!btn) return { label, missing:true };
    const r = btn.getBoundingClientRect();
    const svg = btn.querySelector('svg');
    if (!svg) return { label, noSvg:true };
    const ib = inkBox(svg);
    const bcx = r.left + r.width/2, bcy = r.top + r.height/2;
    const icx = ib.x + ib.w/2, icy = ib.y + ib.h/2;
    const cs = getComputedStyle(btn);
    const ss = getComputedStyle(svg);
    return {
      label,
      dx: +(icx - bcx).toFixed(2),
      dy: +(icy - bcy).toFixed(2),
      btnW: +r.width.toFixed(1), btnH: +r.height.toFixed(1),
      inkW: +ib.w.toFixed(1), inkH: +ib.h.toFixed(1),
      padding: cs.padding, display: cs.display, opacity: cs.opacity,
      svgW: +ss.width.replace('px',''), svgLeft: +svg.getBoundingClientRect().left.toFixed(1),
      btnLeft: +r.left.toFixed(1),
      overflowRight: +(svg.getBoundingClientRect().right - r.right).toFixed(2),
    };
  };
  const groupBtn = document.querySelector('.group-label.ws-group .group-act');
  const row = window.__r8.rowByName(${JSON.stringify(PROBE)});
  const btns = row ? [...row.querySelectorAll('.file-row-acts button')] : [];
  return {
    groupPlus: describe(groupBtn, 'group +'),
    subPlus: describe(btns[0], 'subfolder +'),
    rename: describe(btns[1], 'rename pencil'),
  };
`);
const centered = (o) => o && !o.missing && Math.abs(o.dx) <= 0.5 && Math.abs(o.dy) <= 0.5;
check("1a) group '+' icon is centered in its button", centered(ink?.groupPlus), JSON.stringify(ink?.groupPlus));
check("1b) 'create sub folder' icon is centered in its button", centered(ink?.subPlus), JSON.stringify(ink?.subPlus));
check("1c) 'rename' icon is centered in its button", centered(ink?.rename), JSON.stringify(ink?.rename));
check(
  "1d) icon buttons keep padding 0 (no .mini chip padding)",
  [ink?.groupPlus, ink?.subPlus, ink?.rename].every((o) => o && o.padding === "0px"),
  [ink?.groupPlus?.padding, ink?.subPlus?.padding, ink?.rename?.padding].join(" | "),
);
check(
  "1e) icon does not overflow the button box",
  [ink?.groupPlus, ink?.subPlus, ink?.rename].every((o) => o && o.overflowRight <= 0.6),
  [ink?.groupPlus?.overflowRight, ink?.subPlus?.overflowRight, ink?.rename?.overflowRight].join(" | "),
);

/* =====================================================================
   2. the "+" button in the project group is visible without hover
   ===================================================================== */
check(
  "2) group '+' is visible without hover (opacity > 0)",
  (ink?.groupPlus?.opacity ?? 0) > 0,
  "opacity=" + ink?.groupPlus?.opacity,
);

/* =====================================================================
   3. REAL mouse click on the group "+" creates a chat in that project
   ===================================================================== */
const beforeIds = await evaluate(`
  return JSON.parse(localStorage.getItem('ra_sessions') || '[]').map(s => s.id);
`);
const plusPos = await centerOf(".group-label.ws-group .group-act");
let added = { ok: false, reason: "no button" };
if (plusPos) {
  await realClick(plusPos.x, plusPos.y);
  added = await evaluate(`
    const before = ${JSON.stringify(beforeIds)};
    const sessions = JSON.parse(localStorage.getItem('ra_sessions') || '[]');
    const fresh = sessions.find(s => !before.includes(s.id));
    const first = document.querySelector('.session-item');
    const firstTitle = first?.querySelector('.title')?.textContent;
    const firstGroup = first?.closest('.session-group')?.querySelector('.gname')?.textContent;
    const actGroup = document.querySelector('.group-label.ws-group .gname')?.textContent;
    return { ok: !!fresh && firstTitle === fresh.title, freshId: fresh?.id, freshTitle: fresh?.title, firstTitle, firstGroup, actGroup };
  `);
}
check("3) REAL click on '+' adds a chat in that project", added?.ok === true, JSON.stringify(added));

// remove ONLY the chat we just created
if (added?.freshId) {
  const removed = await evaluate(`
    const id = ${JSON.stringify(added.freshId)};
    const sessions = JSON.parse(localStorage.getItem('ra_sessions') || '[]');
    const target = sessions.find(s => s.id === id);
    if (!target) return { ok:false, reason:'chat not in storage' };
    const items = [...document.querySelectorAll('.session-item')];
    const dom = items.find(i => i.querySelector('.title')?.textContent === target.title);
    if (!dom) return { ok:false, reason:'chat not in DOM' };
    const before = items.length;
    dom.querySelector('.sess-row .icon[title="ลบ"]')?.click();
    await new Promise(r => setTimeout(r, 1800));
    const left = JSON.parse(localStorage.getItem('ra_sessions') || '[]').map(s => s.id);
    return { ok: document.querySelectorAll('.session-item').length === before - 1 && !left.includes(id), before, leftCount: left.length };
  `);
  check("3b) cleanup: only the test chat was removed", removed?.ok === true, JSON.stringify(removed));
}

// เปิดแชทใหม่ = แอปสลับไปโหมดแชท (แท็บโปรเจกต์ปิด) -> ต้องกลับมาเปิดแผงไฟล์ก่อน
const reopened = await evaluate(`
  if (!document.querySelector('.file-pane')) {
    document.querySelector('.topbar .proj-btn')?.click();
    await new Promise(r => setTimeout(r, 2500));
  }
  const refresh = [...document.querySelectorAll('.file-pane-head button')].find(b => (b.getAttribute('title')||'').includes('รีเฟรช'));
  refresh?.click();
  await new Promise(r => setTimeout(r, 2500));
  return { pane: !!document.querySelector('.file-pane'), rows: [...document.querySelectorAll('.file-name')].map(n => n.textContent) };
`);
console.log("reopen project panel:", JSON.stringify(reopened));
await evaluate(HELPERS);

/* =====================================================================
   4. REAL mouse click on "create sub folder" -> folder on disk
   ===================================================================== */
const rowPos = await evaluate(`
  const row = window.__r8.rowByName(${JSON.stringify(PROBE)});
  if (!row) return null;
  const r = row.getBoundingClientRect();
  return { x: Math.round(r.left + 60), y: Math.round(r.top + r.height / 2) };
`);
if (rowPos) await mouseMove(rowPos.x, rowPos.y);
await sleep(400);
const subPos = await evaluate(`
  const row = window.__r8.rowByName(${JSON.stringify(PROBE)});
  const btn = row?.querySelector('.file-row-acts button[title*="ย่อย"]');
  if (!btn) return null;
  const r = btn.getBoundingClientRect();
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
`);
let sub = { ok: false, reason: "no button" };
if (subPos) {
  await realClick(subPos.x, subPos.y);
  const opened = await evaluate(`return !!document.querySelector('.name-row input');`);
  sub.opened = opened;
  if (opened) {
    await evaluate(`
      const inp = document.querySelector('.name-row input');
      window.__r8.setInput(inp, ${JSON.stringify(SUB)});
      await new Promise(r => setTimeout(r, 200));
      inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      return 1;
    `);
    await sleep(2500);
    sub.disk = await evaluate(`
      const ws = await window.__r8.curWs();
      const kids = await window.__r8.list(ws.id, ${JSON.stringify(PROBE)});
      return { kids, ok: kids.includes(${JSON.stringify(SUB)}) };
    `);
  }
  sub.ok = !!sub.opened && !!sub.disk?.ok;
}
check("4) REAL click on 'create sub folder' creates the folder on disk", sub?.ok === true, JSON.stringify(sub));

/* =====================================================================
   5. REAL mouse click on "rename" -> renamed on disk
   ===================================================================== */
const rowPos2 = await evaluate(`
  const row = window.__r8.rowByName(${JSON.stringify(PROBE)});
  if (!row) return null;
  const r = row.getBoundingClientRect();
  return { x: Math.round(r.left + 60), y: Math.round(r.top + r.height / 2) };
`);
if (rowPos2) await mouseMove(rowPos2.x, rowPos2.y);
await sleep(400);
const renPos = await evaluate(`
  const row = window.__r8.rowByName(${JSON.stringify(PROBE)});
  const btn = row?.querySelector('.file-row-acts button[title*="เปลี่ยนชื่อ"]');
  if (!btn) return null;
  const r = btn.getBoundingClientRect();
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
`);
let ren = { ok: false, reason: "no button" };
if (renPos) {
  await realClick(renPos.x, renPos.y);
  const opened = await evaluate(`
    const inp = document.querySelector('.name-row input');
    return { ok: !!inp, value: inp?.value };
  `);
  ren.opened = opened.ok;
  ren.prefilled = opened.value === PROBE;
  if (opened.ok) {
    await evaluate(`
      const inp = document.querySelector('.name-row input');
      window.__r8.setInput(inp, ${JSON.stringify(PROBE + "-r")});
      await new Promise(r => setTimeout(r, 200));
      inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      return 1;
    `);
    await sleep(2500);
    ren.disk = await evaluate(`
      const ws = await window.__r8.curWs();
      const kids = await window.__r8.list(ws.id, "");
      return { kids, ok: kids.includes(${JSON.stringify(PROBE + "-r")}) };
    `);
  }
  ren.ok = ren.opened && ren.prefilled && !!ren.disk?.ok;
}
check("5) REAL click on 'rename' renames the folder on disk", ren?.ok === true, JSON.stringify(ren));

/* =====================================================================
   6. the file-size label must not sit under the action buttons
   ===================================================================== */
// ขยายโฟลเดอร์เพื่อให้เห็นแถวไฟล์ข้างใน
await evaluate(`
  const probe = window.__r8.rowByName(${JSON.stringify(PROBE)}) || window.__r8.rowByName(${JSON.stringify(PROBE + "-r")});
  if (probe && !window.__r8.rowByName(${JSON.stringify(FILE)})) {
    probe.querySelector('.file-row')?.click();
    await new Promise(r => setTimeout(r, 2200));
  }
  return 1;
`);
const filePos = await evaluate(`
  const row = window.__r8.rowByName(${JSON.stringify(FILE)});
  if (!row) return null;
  const r = row.getBoundingClientRect();
  return { x: Math.round(r.left + 40), y: Math.round(r.top + r.height / 2), rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } };
`);
if (filePos) {
  // เมาส์จริงอาจต้องขยับ 2 ครั้ง (ครั้งแรกหลังคลิก) ให้ :hover ติด
  for (let i = 0; i < 4; i++) {
    await mouseMove(filePos.x + i, filePos.y);
    const hovered = await evaluate(`return !!window.__r8.rowByName(${JSON.stringify(FILE)})?.matches(':hover');`);
    if (hovered) break;
  }
}
console.log("file row hover:", JSON.stringify(filePos), await evaluate(`return !!window.__r8.rowByName(${JSON.stringify(FILE)})?.matches(':hover');`));
await sleep(300);
const sizeOverlap = await evaluate(`
  const row = window.__r8.rowByName(${JSON.stringify(FILE)});
  if (!row) return { reason:'file row not visible' };
  const acts = row.querySelector('.file-row-acts');
  const size = row.querySelector('.file-size');
  if (!acts || !size) return { reason:'no size/acts' };
  const a = acts.getBoundingClientRect(), s = size.getBoundingClientRect();
  const overlap = Math.min(a.right, s.right) - Math.max(a.left, s.left);
  const sizeOpacity = getComputedStyle(size).opacity;
  const actsOpacity = getComputedStyle(acts).opacity;
  return {
    overlap: +overlap.toFixed(1),
    sizeOpacity,
    actsOpacity,
    hovered: row.matches(':hover'),
    // ขนาดไฟล์ต้องอยู่ทางซ้ายของปุ่มจัดการ ไม่ทับกันเลย
    sizeLeftOfActs: s.right <= a.left + 0.5,
    ok: overlap <= 0.5 && s.right <= a.left + 0.5,
  };
`);
check("6) file size never sits under the action buttons", sizeOverlap?.ok === true, JSON.stringify(sizeOverlap));

/* =====================================================================
   7. dragging from an action button must not start a drag
   ===================================================================== */
const dragGuard = await evaluate(`
  const row = window.__r8.rowByName(${JSON.stringify(PROBE + "-r")}) || window.__r8.rowByName(${JSON.stringify(PROBE)});
  if (!row) return { reason:'no row' };
  const btn = row.querySelector('.file-row-acts button[title*="เปลี่ยนชื่อ"]');
  if (!btn) return { reason:'no button' };
  btn.dispatchEvent(new MouseEvent('mousedown', { bubbles:true, cancelable:true, clientX:10, clientY:10 }));
  const dt = new DataTransfer();
  const ev = new DragEvent('dragstart', { bubbles:true, cancelable:true, dataTransfer: dt });
  row.dispatchEvent(ev);
  const prevented = ev.defaultPrevented;
  btn.dispatchEvent(new MouseEvent('mouseup', { bubbles:true, cancelable:true }));
  return { ok: prevented, prevented };
`);
check("7) drag from an action button is cancelled (click wins)", dragGuard?.ok === true, JSON.stringify(dragGuard));

/* =====================================================================
   cleanup: remove probe folders/files from disk
   ===================================================================== */
const cleaned = await evaluate(`
  const inv = window.__TAURI_INTERNALS__?.invoke;
  const ws = await window.__r8.curWs();
  for (const p of [
    ${JSON.stringify(PROBE + "/" + SUB)},
    ${JSON.stringify(PROBE + "/" + FILE)},
    ${JSON.stringify(PROBE + "-r")},
    ${JSON.stringify(PROBE)},
  ]) {
    try { await inv('delete_path', { ws: ws.id, path: p }); } catch (e) {}
  }
  const left = await window.__r8.list(ws.id, "");
  return { left };
`);
console.log("cleanup:", JSON.stringify(cleaned));

await evaluate(`
  const refresh = [...document.querySelectorAll('.file-pane-head button')].find(b => (b.getAttribute('title')||'').includes('รีเฟรช'));
  refresh?.click();
  await new Promise(r => setTimeout(r, 1500));
  return 1;
`);
await shot(SHOTS + "r8-sidebar.png", ".sidebar", 2);
await shot(SHOTS + "r8-tree.png", ".file-pane", 2);
await shot(SHOTS + "r8-full.png", null, 1);

console.log("\n===== SUMMARY =====");
const failed = results.filter((r) => !r.ok);
console.log("native dialogs handled: " + dialogs);
console.log(`passed ${results.length - failed.length}/${results.length}`);
for (const f of failed) console.log("  FAILED: " + f.name + " :: " + f.detail);

cdp.close();
if (child) child.kill();
console.log("done");
process.exit(failed.length ? 1 : 0);
