// Verify UI refinement round #6 (chat <-> project structure + create-folder button)
//   1. sidebar groups chats BY PROJECT (default "ทั่วไป" first)
//   2. default workspace ws-default exists on the Rust side (data_dir/general)
//   3. "+" in the project panel creates a folder INSIDE the current project's dir
//   4. workspace dialog / project picker use flat icons (no text glyphs)
//
// Usage: node tools/verify-round6.mjs [--port 9344]

import { spawn } from "node:child_process";
import { existsSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";

const argv = process.argv.slice(2);
let port = 9344;
for (let i = 0; i < argv.length; i++) if (argv[i] === "--port") port = Number(argv[++i]);

const exe = process.env.LOCALAPPDATA + "\\Thai Agentic\\thai-agentic.exe";
if (!existsSync(exe)) throw new Error("app not installed: " + exe);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PROBE = "__r6_probe_folder";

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
  cwd: process.cwd(),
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

// wait for the app
for (let i = 0; i < 40; i++) {
  const ok = await evaluate(`return !!document.querySelector('.sidebar');`);
  if (ok) break;
  await sleep(500);
}
await sleep(2500);

// ---- 1. sidebar grouped by project ----
const groups = await evaluate(`
  const gs = [...document.querySelectorAll('.group-label.ws-group')].map(g => ({
    name: g.querySelector('.gname')?.textContent,
    count: g.querySelector('.gcount')?.textContent,
    icon: g.querySelector('svg path')?.getAttribute('d')?.slice(0, 18),
  }));
  const foot = document.querySelector('.ws-chip');
  return {
    groups: gs,
    footName: foot?.querySelector('b')?.textContent,
    footDir: foot?.querySelector('.txt span')?.textContent,
    footIcon: foot?.querySelector('svg path')?.getAttribute('d')?.slice(0, 18),
  };
`);
console.log("SIDEBAR GROUPS:");
console.log(JSON.stringify(groups, null, 2));

// ---- 2. default workspace on the Rust side ----
const rust = await evaluate(`
  const inv = window.__TAURI_INTERNALS__?.invoke;
  if (!inv) return { err: 'no invoke' };
  const ws = await inv('get_workspaces');
  const def = ws.find(w => w.id === 'ws-default');
  let tree = null, err = null;
  try { tree = await inv('list_tree', { ws: 'ws-default', path: '' }); } catch (e) { err = String(e); }
  return { total: ws.length, def, defTree: tree, defTreeErr: err };
`);
console.log("RUST DEFAULT WORKSPACE:");
console.log(JSON.stringify(rust, null, 2));

// ---- 3. create_dir command on the default workspace ----
const created = await evaluate(`
  const inv = window.__TAURI_INTERNALS__?.invoke;
  try {
    const r = await inv('create_dir', { ws: 'ws-default', path: ${JSON.stringify(PROBE)} });
    return { ok: true, r };
  } catch (e) { return { ok: false, err: String(e) }; }
`);
console.log("CREATE_DIR (ws-default):", JSON.stringify(created));
const defDir = rust?.def?.dir;
if (defDir && existsSync(join(defDir, PROBE))) {
  console.log("  -> สร้างจริงที่", join(defDir, PROBE));
  rmSync(join(defDir, PROBE), { recursive: true, force: true });
  console.log("  -> ลบตัวทดสอบแล้ว");
} else {
  console.log("  -> !! ไม่พบโฟลเดอร์ที่สร้างไว้ที่", defDir);
}

// ---- 4. "+" button in the project panel creates a folder in the CURRENT project ----
await evaluate(`document.querySelectorAll('.topbar button')[0]?.click(); return 1;`);
for (let i = 0; i < 30; i++) {
  const n = await evaluate(`return document.querySelectorAll('.file-row').length;`);
  if (n > 0) break;
  await sleep(500);
}
await sleep(1000);

const beforeRows = await evaluate(`return document.querySelectorAll('.file-row').length;`);
const curProject = await evaluate(`
  const foot = document.querySelector('.ws-chip');
  return { name: foot?.querySelector('b')?.textContent, dir: foot?.querySelector('.txt span')?.textContent };
`);

// click the create-folder button (the one whose title mentions creating a folder)
const clicked = await evaluate(`
  const btns = [...document.querySelectorAll('.file-pane-head button')];
  const b = btns.find(x => (x.getAttribute('title')||'').includes('สร้างโฟลเดอร์'));
  if (!b) return { ok: false, titles: btns.map(x => x.getAttribute('title')) };
  b.click();
  await new Promise(r => setTimeout(r, 400));
  return { ok: true, inputAppeared: !!document.querySelector('.new-folder-row input') };
`);
console.log("CREATE BUTTON:", JSON.stringify(clicked));

const typed = await evaluate(`
  const inp = document.querySelector('.new-folder-row input');
  if (!inp) return { ok: false };
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(inp, ${JSON.stringify(PROBE)});
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  await new Promise(r => setTimeout(r, 200));
  inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await new Promise(r => setTimeout(r, 1500));
  const names = [...document.querySelectorAll('.file-name')].map(n => n.textContent);
  return { ok: true, inTree: names.includes(${JSON.stringify(PROBE)}), rowCount: names.length };
`);
console.log("CREATE VIA UI:", JSON.stringify(typed));
console.log("  current project:", JSON.stringify(curProject));
if (curProject?.dir && existsSync(join(curProject.dir, PROBE))) {
  console.log("  -> สร้างจริงใน dir ของโปรเจกต์ที่ทำงานอยู่:", join(curProject.dir, PROBE));
  rmSync(join(curProject.dir, PROBE), { recursive: true, force: true });
  console.log("  -> ลบตัวทดสอบแล้ว");
} else {
  console.log("  -> !! ไม่พบโฟลเดอร์ที่สร้างใน", curProject?.dir);
}

await shot("D:\\Github\\thai-agentic\\desktop\\tools\\r6-sidebar.png", ".sidebar");
await shot("D:\\Github\\thai-agentic\\desktop\\tools\\r6-project.png");

// ---- 5. flat icons in the dialogs (no text glyphs) ----
await evaluate(`document.querySelector('.ws-chip')?.click(); await new Promise(r=>setTimeout(r,600)); return 1;`);
const wsDialog = await evaluate(`
  const b = [...document.querySelectorAll('.modal button')].find(x => x.textContent.includes('เลือกจากเครื่อง'));
  return { text: b?.textContent.trim(), hasSvg: !!b?.querySelector('svg'), hasGlyph: /[▣＋⟳▶×]/.test(b?.textContent||'') };
`);
console.log("WORKSPACE DIALOG BROWSE BUTTON:", JSON.stringify(wsDialog));
await shot("D:\\Github\\thai-agentic\\desktop\\tools\\r6-workspace-dialog.png");
await evaluate(`document.querySelector('.modal-backdrop')?.click(); await new Promise(r=>setTimeout(r,400)); return 1;`);

await evaluate(`document.querySelector('.sidebar-head button')?.click(); await new Promise(r=>setTimeout(r,600)); return 1;`);
const picker = await evaluate(`
  const b = [...document.querySelectorAll('.modal button')].find(x => x.textContent.includes('เพิ่มโฟลเดอร์โปรเจกต์'));
  const items = [...document.querySelectorAll('.picker-item .txt b')].map(x => x.textContent);
  return { text: b?.textContent.trim(), hasSvg: !!b?.querySelector('svg'), hasGlyph: /[▣＋⟳▶×]/.test(b?.textContent||''), items };
`);
console.log("PROJECT PICKER:", JSON.stringify(picker, null, 2));
await shot("D:\\Github\\thai-agentic\\desktop\\tools\\r6-picker.png");

cdp.close();
if (child) child.kill();
console.log("done");
process.exit(0);
