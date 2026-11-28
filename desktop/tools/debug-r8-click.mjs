// Debug: why does a REAL click on the row action buttons sometimes fail?
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";

const port = 9363;
const exe = process.env.LOCALAPPDATA + "\\Thai Agentic\\thai-agentic.exe";
if (!existsSync(exe)) throw new Error("app not installed");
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
const mouseMove = async (x, y) => {
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, buttons: 0 });
  await sleep(250);
};

for (let i = 0; i < 60; i++) {
  if (await evaluate(`return !!document.querySelector('.sidebar');`)) break;
  await sleep(500);
}
await sleep(3000);

await evaluate(`
  const inv = window.__TAURI_INTERNALS__?.invoke;
  try { await inv('create_dir', { ws: 'ws-default', path: 'r8dbg' }); } catch (e) {}
  if (!document.querySelector('.file-pane')) {
    document.querySelector('.topbar .proj-btn')?.click();
    await new Promise(r => setTimeout(r, 2500));
  }
  const refresh = [...document.querySelectorAll('.file-pane-head button')].find(b => (b.getAttribute('title')||'').includes('รีเฟรช'));
  refresh?.click();
  await new Promise(r => setTimeout(r, 2500));
  return 1;
`);

for (let round = 1; round <= 6; round++) {
  const info = await evaluate(`
    const row = [...document.querySelectorAll('.file-row-wrap')].find(w => w.querySelector('.file-name')?.textContent === 'r8dbg');
    if (!row) return { reason:'no row' };
    const btn = row.querySelector('.file-row-acts button[title*="ย่อย"]');
    if (!btn) return { reason:'no button' };
    const rr = row.getBoundingClientRect();
    const br = btn.getBoundingClientRect();
    const x = Math.round(br.left + br.width/2), y = Math.round(br.top + br.height/2);
    const el = document.elementFromPoint(x, y);
    return {
      rowRect: { x: Math.round(rr.x), y: Math.round(rr.y), w: Math.round(rr.width), h: Math.round(rr.height) },
      btnRect: { x: Math.round(br.x), y: Math.round(br.y), w: Math.round(br.width), h: Math.round(br.height) },
      hit: el ? (el.tagName + '.' + (el.className.baseVal ?? el.className ?? '') + '|' + (el.getAttribute('title')||'')) : null,
      hitClosestBtn: !!(el && el.closest && el.closest('.file-row-acts button')),
      actsPE: getComputedStyle(row.querySelector('.file-row-acts')).pointerEvents,
      actsOpacity: getComputedStyle(row.querySelector('.file-row-acts')).opacity,
    };
  `);
  if (info.reason) { console.log(`round ${round}:`, JSON.stringify(info)); continue; }
  const x = Math.round(info.btnRect.x + info.btnRect.w / 2);
  const y = Math.round(info.btnRect.y + info.btnRect.h / 2);
  // hover the row first (acts need pointer-events)
  await mouseMove(Math.round(info.rowRect.x + 60), Math.round(info.rowRect.y + info.rowRect.h / 2));
  const after = await evaluate(`
    const row = [...document.querySelectorAll('.file-row-wrap')].find(w => w.querySelector('.file-name')?.textContent === 'r8dbg');
    const btn = row?.querySelector('.file-row-acts button[title*="ย่อย"]');
    if (!btn) return { reason:'no button' };
    const br = btn.getBoundingClientRect();
    const x = Math.round(br.left + br.width/2), y = Math.round(br.top + br.height/2);
    const el = document.elementFromPoint(x, y);
    return {
      btnRect: { x: Math.round(br.x), y: Math.round(br.y), w: Math.round(br.width), h: Math.round(br.height) },
      hit: el ? (el.tagName + '.' + (el.className.baseVal ?? el.className ?? '') + '|' + (el.getAttribute('title')||'')) : null,
      hitClosestBtn: !!(el && el.closest && el.closest('.file-row-acts button')),
      actsPE: getComputedStyle(row.querySelector('.file-row-acts')).pointerEvents,
      rowHover: row.matches(':hover'),
    };
  `);
  const bx = Math.round(after.btnRect.x + after.btnRect.w / 2);
  const by = Math.round(after.btnRect.y + after.btnRect.h / 2);
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: bx, y: by, buttons: 0 });
  await sleep(150);
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: bx, y: by, button: "left", clickCount: 1, buttons: 1 });
  await sleep(60);
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: bx, y: by, button: "left", clickCount: 1, buttons: 0 });
  await sleep(500);
  const res = await evaluate(`
    const inp = document.querySelector('.name-row input');
    const act = document.activeElement;
    return {
      opened: !!inp,
      active: act ? act.tagName + '.' + (act.className||'') : null,
      nameRows: document.querySelectorAll('.name-row').length,
    };
  `);
  console.log(`round ${round}:`, JSON.stringify({ before: info, after, clickAt: [bx, by], res }));
  await evaluate(`
    document.querySelector('.name-row input')?.blur();
    const cancel = [...document.querySelectorAll('.name-row button')].find(b => (b.getAttribute('title')||'').includes('ยกเลิก'));
    cancel?.click();
    await new Promise(r => setTimeout(r, 300));
    return 1;
  `);
  await sleep(500);
}

await evaluate(`
  const inv = window.__TAURI_INTERNALS__?.invoke;
  try { await inv('delete_path', { ws: 'ws-default', path: 'r8dbg' }); } catch (e) {}
  return 1;
`);
cdp.close();
child.kill();
process.exit(0);
