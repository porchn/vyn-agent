// Verify round #6 part 2: chats grouped under MULTIPLE projects
//   1. new chat in project "thai-agentic" via the picker
//   2. sidebar shows 2 groups ("ทั่วไป" + "thai-agentic") with the right icons
//   3. project panel + footer follow the NEW chat's project
//   4. the "+" button creates a folder inside THAT project's dir
//   5. cleanup (delete folder + delete the test chat)
//
// Usage: node tools/verify-round6b.mjs [--port 9345]

import { spawn } from "node:child_process";
import { existsSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";

const argv = process.argv.slice(2);
let port = 9345;
for (let i = 0; i < argv.length; i++) if (argv[i] === "--port") port = Number(argv[++i]);

const exe = process.env.LOCALAPPDATA + "\\Thai Agentic\\thai-agentic.exe";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PROBE = "__r6_probe_b";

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
    if (!clip) return console.log("no clip");
  }
  const r = await cdp.send("Page.captureScreenshot", clip ? { format: "png", clip } : { format: "png" });
  writeFileSync(path, Buffer.from(r.data, "base64"));
  console.log("shot:", path);
}

for (let i = 0; i < 40; i++) {
  const ok = await evaluate(`return !!document.querySelector('.sidebar');`);
  if (ok) break;
  await sleep(500);
}
await sleep(2500);

const before = await evaluate(`
  return [...document.querySelectorAll('.group-label.ws-group')].map(g => g.querySelector('.gname')?.textContent);
`);
console.log("GROUPS before:", JSON.stringify(before));

// ---- new chat in project "thai-agentic" ----
const picked = await evaluate(`
  document.querySelector('.sidebar-head button')?.click();
  await new Promise(r => setTimeout(r, 700));
  const items = [...document.querySelectorAll('.picker-item')];
  // เทียบชื่อโปรเจกต์จาก <b> เท่านั้น (dir ของ "ทั่วไป" ก็มีคำว่า thai-agentic อยู่)
  const target = items.find(i => i.querySelector('.txt b')?.textContent?.trim() === 'thai-agentic');
  if (!target) return { ok: false, items: items.map(i => i.querySelector('.txt b')?.textContent) };
  target.click();
  await new Promise(r => setTimeout(r, 1200));
  return { ok: true };
`);
console.log("PICK PROJECT:", JSON.stringify(picked));
await sleep(1500);

const after = await evaluate(`
  const foot = document.querySelector('.ws-chip');
  const groups = [...document.querySelectorAll('.group-label.ws-group')].map(g => ({
    name: g.querySelector('.gname')?.textContent,
    count: g.querySelector('.gcount')?.textContent,
    iconPath: g.querySelector('svg path')?.getAttribute('d')?.slice(0, 20),
  }));
  return {
    groups,
    footName: foot?.querySelector('b')?.textContent,
    footDir: foot?.querySelector('.txt span')?.textContent,
    topbarName: document.querySelector('.ws-pill b')?.textContent,
    metaLines: (() => { const m = document.querySelector('.ws-chip .meta'); return m ? Math.round(m.getBoundingClientRect().height) : null; })(),
  };
`);
console.log("AFTER NEW CHAT:", JSON.stringify(after, null, 2));

await shot("D:\\Github\\thai-agentic\\desktop\\tools\\r6b-sidebar.png", ".sidebar");

// ---- the "+" must create inside THIS chat's project dir ----
await evaluate(`document.querySelectorAll('.topbar button')[0]?.click(); return 1;`);
for (let i = 0; i < 30; i++) {
  const n = await evaluate(`return document.querySelectorAll('.file-row').length;`);
  if (n > 0) break;
  await sleep(500);
}
await sleep(1200);

const made = await evaluate(`
  const b = [...document.querySelectorAll('.file-pane-head button')].find(x => (x.getAttribute('title')||'').includes('สร้างโฟลเดอร์'));
  if (!b) return { ok: false };
  b.click();
  await new Promise(r => setTimeout(r, 400));
  const inp = document.querySelector('.new-folder-row input');
  if (!inp) return { ok: false, noInput: true };
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(inp, ${JSON.stringify(PROBE)});
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  await new Promise(r => setTimeout(r, 200));
  inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await new Promise(r => setTimeout(r, 1800));
  const names = [...document.querySelectorAll('.file-name')].map(n => n.textContent);
  return { ok: true, inTree: names.includes(${JSON.stringify(PROBE)}), rows: names.slice(0, 8) };
`);
console.log("CREATE IN PROJECT:", JSON.stringify(made));

const dir = after?.footDir;
if (dir && existsSync(join(dir, PROBE))) {
  console.log("  -> สร้างจริงใน", join(dir, PROBE));
  rmSync(join(dir, PROBE), { recursive: true, force: true });
  console.log("  -> ลบตัวทดสอบแล้ว");
} else {
  console.log("  -> !! ไม่พบโฟลเดอร์ที่สร้างใน", dir);
}
await shot("D:\\Github\\thai-agentic\\desktop\\tools\\r6b-project.png");

// ---- cleanup: delete the test chat we just created ----
const cleaned = await evaluate(`
  const items = [...document.querySelectorAll('.session-item')];
  const t = items.find(i => i.querySelector('.title')?.textContent === 'แชทใหม่');
  if (!t) return { ok: false };
  const del = t.querySelector('.icon[title="ลบ"]');
  window.confirm = () => true;
  del.click();
  await new Promise(r => setTimeout(r, 800));
  return { ok: true, groups: [...document.querySelectorAll('.group-label.ws-group .gname')].map(g => g.textContent) };
`);
console.log("CLEANUP CHAT:", JSON.stringify(cleaned));

cdp.close();
if (child) child.kill();
console.log("done");
process.exit(0);
