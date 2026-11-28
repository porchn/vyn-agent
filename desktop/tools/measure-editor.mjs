// Measure the project editor area to confirm the "code only 2 lines" bug.
// Usage: node tools/measure-editor.mjs [--port 9335]

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";

const argv = process.argv.slice(2);
let port = 9335;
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
// open the project pane and pick a file so the editor renders
await evaluate(`document.querySelectorAll('.topbar button')[0].click(); return 1;`);
await sleep(2500);
await evaluate(`
  const rows = [...document.querySelectorAll('.file-row')].filter(r => !r.querySelector('.file-icon svg path[d^="M3 7"]'));
  const f = rows.find(r => r.textContent.includes('.js')) || rows[0];
  if (f) f.click();
  return f ? f.textContent.trim().slice(0, 40) : 'no file row';
`);
await sleep(2500);

const m = await evaluate(`
  const pick = (sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return { sel, w: Math.round(r.width), h: Math.round(r.height), flex: cs.flex, display: cs.display, minH: cs.minHeight };
  };
  const ta = document.querySelector('.code-editor');
  let lines = null;
  if (ta) {
    const cs = getComputedStyle(ta);
    const lh = parseFloat(cs.lineHeight) || 0;
    lines = lh ? Math.round(ta.getBoundingClientRect().height / lh) : null;
  }
  return {
    workArea: pick('.work-area'),
    editorPane: pick('.editor-pane'),
    codeEditor: pick('.code-editor'),
    wsTabs: pick('.ws-tabs'),
    projectView: pick('.project-view'),
    visibleLines: lines,
    textareaRowsAttr: ta ? ta.getAttribute('rows') : null,
    totalLines: ta ? ta.value.split('\\n').length : null,
  };
`);
console.log(JSON.stringify(m, null, 2));

// visual proof
const shot = await cdp.send("Page.captureScreenshot", { format: "png" });
const { writeFileSync } = await import("node:fs");
const out = "D:\\Github\\thai-agentic\\desktop\\tools\\ui-11-code-area.png";
writeFileSync(out, Buffer.from(shot.data, "base64"));
console.log("shot:", out);

cdp.close();
if (child) child.kill();
console.log("done");
process.exit(0);
