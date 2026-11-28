// Verify UI refinement round #7 (5 asks)
//   1. project dir management: create (nested) / rename / delete / drag-move
//   2. folder icon: open state must have the same ink height as closed
//   3. chat management: hide / show / add in project / delete + AI auto title
//   4. syntax highlighting in the file viewer
//   5. the "pick project dir" button at the sidebar bottom must be gone
//
// Usage: node tools/verify-round7.mjs [--port 9344]
//
// NOTE: keep this file ASCII-only (Thai strings only inside --eval arguments).

import { spawn } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";

const argv = process.argv.slice(2);
let port = 9344;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--port") port = Number(argv[i + 1]);
}

const exe = process.env.LOCALAPPDATA + "\\Thai Agentic\\thai-agentic.exe";
if (!existsSync(exe)) throw new Error("app not installed: " + exe);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTS = "D:\\Github\\thai-agentic\\desktop\\tools\\";
const PROBE = "r7probe";
const PROBE2 = "r7probe2";
const SUB = "r7sub";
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
  cwd: "D:\\Github\\thai-agentic",
  env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` },
  detached: false,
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

async function shot(path, clipSelector) {
  let clip;
  if (clipSelector) {
    clip = await evaluate(`
      const el = document.querySelector(${JSON.stringify(clipSelector)});
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height), scale: 2 };
    `);
    if (!clip) return console.log("no element for clip:", clipSelector);
  }
  const r = await cdp.send("Page.captureScreenshot", clip ? { format: "png", clip } : { format: "png" });
  writeFileSync(path, Buffer.from(r.data, "base64"));
  console.log("shot:", path);
}

// page-side helpers (installed into the app window)
const HELPERS = `
  window.__r7 = {
    tree: () => [...document.querySelectorAll('.file-row-wrap')],
    nameOf: (w) => w.querySelector('.file-name')?.textContent ?? null,
    rootRows: () => [...document.querySelectorAll('.file-row-wrap')].filter(w => {
      const b = w.querySelector('.file-row');
      return b && b.style.paddingLeft === '8px';
    }),
    setInput: (el, val) => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(el, val);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    },
    rowByName: (n) => [...document.querySelectorAll('.file-row-wrap')].find(w => w.querySelector('.file-name')?.textContent === n),
    // workspace ที่แผงไฟล์กำลังแสดง = โปรเจกต์ของแชทที่เปิดอยู่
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

// wait for the app shell
for (let i = 0; i < 60; i++) {
  const ok = await evaluate(`return !!document.querySelector('.sidebar');`);
  if (ok) break;
  await sleep(500);
}
await sleep(3000);
await evaluate(HELPERS);

// open the project panel (file tree) if it is closed
const projOpen = await evaluate(`
  if (document.querySelector('.file-pane')) return { ok:true, already:true };
  const btn = document.querySelector('.topbar .proj-btn');
  if (!btn) return { ok:false, reason:'no proj toggle' };
  btn.click();
  await new Promise(r => setTimeout(r, 2500));
  return { ok: !!document.querySelector('.file-pane') };
`);
console.log("project panel:", JSON.stringify(projOpen));
await evaluate(HELPERS);
await sleep(1500);
const CUR = await evaluate(`return await window.__r7.curWs();`);
console.log("current workspace:", JSON.stringify(CUR));

/* =====================================================================
   5. the sidebar-bottom "pick project dir" button must be gone
   ===================================================================== */
const foot = await evaluate(`
  return {
    foot: !!document.querySelector('.sidebar-foot'),
    chip: !!document.querySelector('.ws-chip'),
    lastChild: document.querySelector('.sidebar')?.lastElementChild?.className || null,
  };
`);
check("5) sidebar has no project-dir picker at the bottom", !foot.foot && !foot.chip, JSON.stringify(foot));

/* =====================================================================
   1a. create a folder in the current project (UI)
   ===================================================================== */
const created = await evaluate(`
  const btn = [...document.querySelectorAll('.file-pane-head button')].find(b => (b.getAttribute('title')||'').includes('สร้างโฟลเดอร์'));
  if (!btn) return { ok:false, reason:'no create button' };
  btn.click();
  await new Promise(r => setTimeout(r, 400));
  const inp = document.querySelector('.name-row input');
  if (!inp) return { ok:false, reason:'no input' };
  window.__r7.setInput(inp, ${JSON.stringify(PROBE)});
  await new Promise(r => setTimeout(r, 200));
  inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await new Promise(r => setTimeout(r, 2000));
  const ws = await window.__r7.curWs();
  const onDisk = await window.__r7.list(ws.id, '');
  return { ok: onDisk.includes(${JSON.stringify(PROBE)}), onDisk };
`);
check("1a) create folder in project (UI)", created?.ok === true, JSON.stringify(created));

/* =====================================================================
   1b. create a NESTED folder (UI) -> ต้องอยู่ใต้โฟลเดอร์แม่จริง
   ===================================================================== */
const nested = await evaluate(`
  const wrap = window.__r7.rowByName(${JSON.stringify(PROBE)});
  if (!wrap) return { ok:false, reason:'probe row not found' };
  const btn = wrap.querySelector('.file-row-acts button[title*="สร้างโฟลเดอร์ย่อย"]');
  if (!btn) return { ok:false, reason:'no sub-folder button' };
  btn.click();
  await new Promise(r => setTimeout(r, 500));
  const inp = document.querySelector('.name-row input');
  if (!inp) return { ok:false, reason:'no input' };
  window.__r7.setInput(inp, ${JSON.stringify(SUB)});
  await new Promise(r => setTimeout(r, 200));
  inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await new Promise(r => setTimeout(r, 2200));
  const ws = await window.__r7.curWs();
  const kids = await window.__r7.list(ws.id, ${JSON.stringify(PROBE)});
  const root = await window.__r7.list(ws.id, '');
  return { ok: kids.includes(${JSON.stringify(SUB)}) && !root.includes(${JSON.stringify(SUB)}), kids, root };
`);
check("1b) create nested folder (child under parent)", nested?.ok === true, JSON.stringify(nested));

/* =====================================================================
   2. folder icon: open state must keep the same ink box as closed
   ===================================================================== */
const iconBox = await evaluate(`
  const bboxOf = (svg) => {
    let minX=1e9,minY=1e9,maxX=-1e9,maxY=-1e9;
    for (const p of svg.querySelectorAll('path,circle,rect')) {
      const bb = p.getBBox();
      minX=Math.min(minX,bb.x); minY=Math.min(minY,bb.y);
      maxX=Math.max(maxX,bb.x+bb.width); maxY=Math.max(maxY,bb.y+bb.height);
    }
    const r=(n)=>Math.round(n*100)/100;
    return { x:r(minX), y:r(minY), w:r(maxX-minX), h:r(maxY-minY) };
  };
  const classify = () => {
    const out = { closed: null, open: null };
    for (const svg of document.querySelectorAll('.file-icon svg')) {
      const ds = [...svg.querySelectorAll('path')].map(p => p.getAttribute('d') || '');
      const isClosed = ds.length === 1 && ds[0].startsWith('M2.9 19.6V6.4') && ds[0].includes('H4.8');
      const isOpen = ds.length === 2 && ds[0].startsWith('M2.9 19.6V6.4') && ds[1].startsWith('M3.3 19.6h15.1');
      if (isClosed && !out.closed) out.closed = bboxOf(svg);
      if (isOpen && !out.open) out.open = bboxOf(svg);
    }
    return out;
  };
  // ขยายโฟลเดอร์ที่มีลูก (คลิกครั้งแรกต้องขยายเลย)
  const wrap = window.__r7.rowByName(${JSON.stringify(PROBE)});
  if (!wrap) return { reason:'no probe row' };
  wrap.querySelector('.file-row').click();
  await new Promise(r => setTimeout(r, 2000));
  const after = classify();
  const names = window.__r7.tree().map(window.__r7.nameOf);
  return { after, names };
`);
const cBox = iconBox?.after?.closed;
const oBox = iconBox?.after?.open;
check(
  "2) folderOpen icon has the same ink box as folder (no squatting)",
  !!cBox && !!oBox && cBox.h === oBox.h && cBox.w === oBox.w && cBox.y === oBox.y,
  "closed=" + JSON.stringify(cBox) + " open=" + JSON.stringify(oBox) + " rows=" + JSON.stringify(iconBox?.names),
);

/* =====================================================================
   1c. rename via the right-click menu
   ===================================================================== */
const renamed = await evaluate(`
  const wrap = window.__r7.rowByName(${JSON.stringify(SUB)});
  if (!wrap) return { ok:false, reason:'sub row not found' };
  const btn = wrap.querySelector('.file-row');
  const r = btn.getBoundingClientRect();
  btn.dispatchEvent(new MouseEvent('contextmenu', { bubbles:true, cancelable:true, clientX:r.left+20, clientY:r.top+8 }));
  await new Promise(r2 => setTimeout(r2, 500));
  const menu = document.querySelector('.ctx-menu');
  if (!menu) return { ok:false, reason:'no ctx menu' };
  const items = [...menu.querySelectorAll('button')].map(b => b.textContent.trim());
  const target = [...menu.querySelectorAll('button')].find(b => b.textContent.includes('เปลี่ยนชื่อ'));
  if (!target) return { ok:false, reason:'no rename item', items };
  target.click();
  await new Promise(r2 => setTimeout(r2, 500));
  const inp = document.querySelector('.name-row input');
  if (!inp) return { ok:false, reason:'no rename input', items };
  window.__r7.setInput(inp, ${JSON.stringify(SUB + "-renamed")});
  await new Promise(r2 => setTimeout(r2, 200));
  inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await new Promise(r2 => setTimeout(r2, 2200));
  const ws = await window.__r7.curWs();
  const kids = await window.__r7.list(ws.id, ${JSON.stringify(PROBE)});
  return { ok: kids.includes(${JSON.stringify(SUB + "-renamed")}), items, kids };
`);
check("1c) rename folder via right-click menu", renamed?.ok === true, JSON.stringify(renamed));

/* =====================================================================
   1d. drag & drop move
   ===================================================================== */
const moved = await evaluate(`
  // สร้างโฟลเดอร์ที่ 2 ที่ราก (ผ่าน UI) แล้วลากเข้าโฟลเดอร์แม่
  const btn = [...document.querySelectorAll('.file-pane-head button')].find(b => (b.getAttribute('title')||'').includes('สร้างโฟลเดอร์'));
  btn.click();
  await new Promise(r => setTimeout(r, 400));
  let inp = document.querySelector('.name-row input');
  window.__r7.setInput(inp, ${JSON.stringify(PROBE2)});
  await new Promise(r => setTimeout(r, 200));
  inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await new Promise(r => setTimeout(r, 2000));
  const src = window.__r7.rowByName(${JSON.stringify(PROBE2)});
  const dst = window.__r7.rowByName(${JSON.stringify(PROBE)});
  if (!src || !dst) return { ok:false, reason:'rows not found', names: window.__r7.tree().map(window.__r7.nameOf) };
  const dt = new DataTransfer();
  src.dispatchEvent(new DragEvent('dragstart', { bubbles:true, cancelable:true, dataTransfer: dt }));
  await new Promise(r => setTimeout(r, 300));
  dst.dispatchEvent(new DragEvent('dragover', { bubbles:true, cancelable:true, dataTransfer: dt }));
  await new Promise(r => setTimeout(r, 300));
  dst.dispatchEvent(new DragEvent('drop', { bubbles:true, cancelable:true, dataTransfer: dt }));
  await new Promise(r => setTimeout(r, 2500));
  const ws = await window.__r7.curWs();
  const kids = await window.__r7.list(ws.id, ${JSON.stringify(PROBE)});
  const root = await window.__r7.list(ws.id, '');
  return { ok: kids.includes(${JSON.stringify(PROBE2)}) && !root.includes(${JSON.stringify(PROBE2)}), kids, root };
`);
check("1d) drag & drop move folder into another folder", moved?.ok === true, JSON.stringify(moved));

/* =====================================================================
   1e. delete (confirm dialog)
   ===================================================================== */
const deleted = await evaluate(`
  const wrap = window.__r7.rowByName(${JSON.stringify(SUB + "-renamed")});
  if (!wrap) return { ok:false, reason:'row not found', names: window.__r7.tree().map(window.__r7.nameOf) };
  const btn = wrap.querySelector('.file-row');
  const r = btn.getBoundingClientRect();
  btn.dispatchEvent(new MouseEvent('contextmenu', { bubbles:true, cancelable:true, clientX:r.left+20, clientY:r.top+8 }));
  await new Promise(r2 => setTimeout(r2, 500));
  const menu = document.querySelector('.ctx-menu');
  const target = menu && [...menu.querySelectorAll('button')].find(b => b.textContent.includes('ลบ'));
  if (!target) return { ok:false, reason:'no delete item' };
  target.click();
  await new Promise(r2 => setTimeout(r2, 2500));
  const ws = await window.__r7.curWs();
  const kids = await window.__r7.list(ws.id, ${JSON.stringify(PROBE)});
  return { ok: !kids.includes(${JSON.stringify(SUB + "-renamed")}), kids };
`);
check("1e) delete folder via right-click menu", deleted?.ok === true, JSON.stringify(deleted));

/* =====================================================================
   1f. cleanup probe folders (Rust level)
   ===================================================================== */
const cleaned = await evaluate(`
  const inv = window.__TAURI_INTERNALS__?.invoke;
  const wss = await inv('get_workspaces');
  for (const w of wss) {
    for (const p of [${JSON.stringify(PROBE2)}, ${JSON.stringify(PROBE)}, ${JSON.stringify(PROBE + "/" + SUB)}, ${JSON.stringify(PROBE + "/" + SUB + "-renamed")}, ${JSON.stringify(PROBE + "/" + PROBE2)}]) {
      try { await inv('delete_path', { ws: w.id, path: p }); } catch (e) {}
    }
  }
  return { ok:true };
`);
console.log("cleanup:", JSON.stringify(cleaned));

/* =====================================================================
   3. chat management
   ===================================================================== */
const chatState0 = await evaluate(`
  return {
    groups: [...document.querySelectorAll('.group-label.ws-group')].map(g => ({
      name: g.querySelector('.gname')?.textContent,
      count: g.querySelector('.gcount')?.textContent,
      hasAdd: !!g.querySelector('.group-act'),
    })),
    sessions: document.querySelectorAll('.session-item').length,
  };
`);
console.log("chat groups:", JSON.stringify(chatState0));
check("3a) every project group has an add-chat button", (chatState0?.groups || []).every((g) => g.hasAdd), JSON.stringify(chatState0?.groups));

const added = await evaluate(`
  const g = document.querySelector('.group-label.ws-group');
  const btn = g?.querySelector('.group-act');
  if (!btn) return { ok:false };
  const before = document.querySelectorAll('.session-item').length;
  const beforeIds = JSON.parse(localStorage.getItem('ra_sessions') || '[]').map(s => s.id);
  btn.click();
  await new Promise(r => setTimeout(r, 1500));
  const after = document.querySelectorAll('.session-item').length;
  const sessions = JSON.parse(localStorage.getItem('ra_sessions') || '[]');
  const fresh = sessions.find(s => !beforeIds.includes(s.id));
  // แชทใหม่ถูก unshift ไว้หน้าสุด → ตัวแรกใน DOM คือแชทที่เราเพิ่งสร้าง
  const first = document.querySelector('.session-item');
  const firstTitle = first?.querySelector('.title')?.textContent;
  return {
    ok: after === before + 1 && !!fresh && firstTitle === fresh.title,
    before, after, freshId: fresh?.id, freshTitle: fresh?.title, firstTitle,
  };
`);
check("3b) add chat inside a project group", added?.ok === true, JSON.stringify(added));

const hidden = await evaluate(`
  const items = [...document.querySelectorAll('.session-item')];
  const target = items[0];
  const btn = target.querySelector('.sess-row .icon[title*="ซ่อนแชท"]');
  if (!btn) return { ok:false, reason:'no hide button', titles: items.map(i=>i.querySelector('.title')?.textContent) };
  const title = target.querySelector('.title')?.textContent;
  btn.click();
  await new Promise(r => setTimeout(r, 1500));
  const toggle = document.querySelector('.hidden-toggle');
  const badge = toggle?.querySelector('.gcount')?.textContent;
  return { ok: !!toggle && badge === '1', title, toggle: !!toggle, badge };
`);
check("3c) hide chat -> moves into the hidden group", hidden?.ok === true, JSON.stringify(hidden));

const shown = await evaluate(`
  const toggle = document.querySelector('.hidden-toggle');
  if (!toggle) return { ok:false, reason:'no hidden toggle' };
  toggle.click();
  await new Promise(r => setTimeout(r, 800));
  const target = [...document.querySelectorAll('.session-item')].find(i => i.classList.contains('is-hidden'));
  if (!target) return { ok:false, reason:'no hidden item after expand' };
  const btn = target.querySelector('.sess-row .icon[title*="แสดงแชท"]');
  if (!btn) return { ok:false, reason:'no show button' };
  btn.click();
  await new Promise(r => setTimeout(r, 1500));
  const stillHidden = document.querySelectorAll('.session-item.is-hidden').length;
  const toggleGone = !document.querySelector('.hidden-toggle');
  return { ok: stillHidden === 0 && toggleGone, stillHidden, toggleGone };
`);
check("3d) show chat again", shown?.ok === true, JSON.stringify(shown));

const delChat = await evaluate(`
  const items = [...document.querySelectorAll('.session-item')];
  const before = items.length;
  const target = items[0];
  const btn = target.querySelector('.sess-row .icon[title="ลบ"]');
  if (!btn) return { ok:false, reason:'no delete button' };
  const deletedTitle = target.querySelector('.title')?.textContent;
  btn.click();
  await new Promise(r => setTimeout(r, 1800));
  const after = document.querySelectorAll('.session-item').length;
  const left = [...document.querySelectorAll('.session-item .title')].map(t => t.textContent);
  return { ok: after === before - 1, before, after, deleted: deletedTitle, left };
`);
check("3e) delete chat", delChat?.ok === true, JSON.stringify(delChat));

/* =====================================================================
   3f. AI sets the chat title from the conversation context
   ===================================================================== */
const titleCmd = await evaluate(`
  const inv = window.__TAURI_INTERNALS__?.invoke;
  try {
    const t = await inv('suggest_title', {
      task: 'อธิบายวิธีตั้งค่า Docker sandbox ให้ปลอดภัยสั้น ๆ',
      context: 'ผู้ใช้ถามเรื่องการรันคำสั่งใน Docker sandbox และอยากรู้ว่าต้องเตรียมอะไรบ้าง',
      project: 'thai-agentic',
      model: null,
      sid: null,
    });
    return { ok:true, title: t };
  } catch (e) { return { ok:false, err: String(e) }; }
`);
check("3f) Rust suggest_title returns an AI title", titleCmd?.ok === true && !!titleCmd?.title, JSON.stringify(titleCmd));

/* =====================================================================
   4. syntax highlighting in the file viewer
   ===================================================================== */
const hl = await evaluate(`
  const inv = window.__TAURI_INTERNALS__?.invoke;
  // เปิดแชทใหม่ = แอปกลับมาโหมดแชท (แท็บโปรเจกต์ปิด) → เปิดกลับก่อน
  if (!document.querySelector('.file-pane')) {
    document.querySelector('.topbar .proj-btn')?.click();
    await new Promise(r => setTimeout(r, 2500));
  }
  const ws = await window.__r7.curWs();
  const fname = ${JSON.stringify(PROBE + ".js")};
  const content = 'const x = 1;\\nfunction hi(a) { return "hello " + a; }\\n// a comment\\n';
  try { await inv('write_file', { ws: ws.id, path: fname, content }); }
  catch (e) { return { ok:false, reason:'write_file failed: ' + String(e), ws: ws.id, dir: ws.dir }; }
  const refresh = [...document.querySelectorAll('.file-pane-head button')].find(b => (b.getAttribute('title')||'').includes('รีเฟรช'));
  if (refresh) refresh.click();
  await new Promise(r => setTimeout(r, 2500));
  const rows = window.__r7.rootRows().map(window.__r7.nameOf);
  const allRows = window.__r7.tree().map(window.__r7.nameOf);
  const rustTree = await window.__r7.list(ws.id, '');
  const active = document.querySelector('.session-item.active');
  const activeGroup = active?.closest('.session-group')?.querySelector('.group-label.ws-group')?.getAttribute('title');
  const diag = { refreshFound: !!refresh, rows, allRows, rustTree, activeTitle: active?.querySelector('.title')?.textContent, activeGroup, ws: ws.id, dir: ws.dir };
  const wrap = window.__r7.rowByName(fname);
  if (!wrap) return { ok:false, reason:'probe file not in tree', diag };
  wrap.querySelector('.file-row').click();
  await new Promise(r => setTimeout(r, 2200));
  const pre = document.querySelector('.code-editor-hl');
  if (!pre) return { ok:false, reason:'no highlight overlay', diag };
  const spans = [...pre.querySelectorAll('span')];
  const kinds = [...new Set(spans.map(s => s.className.replace(/^tok-/, '')))];
  const colors = [...new Set(spans.map(s => getComputedStyle(s).color))];
  return {
    ok: spans.length >= 4 && colors.length >= 3,
    tokens: spans.length, kinds, colors: colors.slice(0, 8),
    html: pre.innerHTML.slice(0, 260),
  };
`);
check("4) file viewer shows syntax-highlighted tokens", hl?.ok === true, JSON.stringify(hl));

// cleanup the probe file
await evaluate(`
  const inv = window.__TAURI_INTERNALS__?.invoke;
  const ws = await window.__r7.curWs();
  try { await inv('delete_path', { ws: ws.id, path: ${JSON.stringify(PROBE + ".js")} }); } catch (e) {}
  return 1;
`);

await shot(SHOTS + "r7-sidebar.png", ".sidebar");
await shot(SHOTS + "r7-project.png", ".file-pane");
await shot(SHOTS + "r7-full.png");

console.log("\n===== SUMMARY =====");
const failed = results.filter((r) => !r.ok);
console.log("native dialogs handled: " + dialogs);
console.log(`passed ${results.length - failed.length}/${results.length}`);
for (const f of failed) console.log("  FAILED: " + f.name + " :: " + f.detail);

cdp.close();
if (child) child.kill();
console.log("done");
process.exit(failed.length ? 1 : 0);
