// Quick diagnostics: why is the project tree empty / model list empty?
// Usage: node tools/diag.mjs [--port 9338]

import { spawn } from "node:child_process";

const argv = process.argv.slice(2);
let port = 9338;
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
  if (r.exceptionDetails) return "ERR: " + (r.exceptionDetails.exception?.description ?? JSON.stringify(r.exceptionDetails));
  return r.result?.value ?? null;
}

await sleep(6000);

console.log("localStorage:", JSON.stringify(await evaluate(`
  const o = {};
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); o[k] = localStorage.getItem(k).slice(0, 300); }
  return o;
`), null, 2));

console.log("get_workspaces:", JSON.stringify(await evaluate(`
  try { return await window.__TAURI__.core.invoke('get_workspaces'); }
  catch (e) { return 'THREW: ' + e; }
`), null, 2));

console.log("get_models:", JSON.stringify(await evaluate(`
  try { const m = await window.__TAURI__.core.invoke('get_models'); return { count: m.length, first: m[0] }; }
  catch (e) { return 'THREW: ' + e; }
`), null, 2));

console.log("tree/file-row:", JSON.stringify(await evaluate(`
  document.querySelectorAll('.topbar button')[0].click();
  await new Promise(r => setTimeout(r, 2500));
  return {
    rows: document.querySelectorAll('.file-row').length,
    emptyNotes: [...document.querySelectorAll('.empty-note')].map(e => e.textContent.trim()),
    projectView: !!document.querySelector('.project-view'),
  };
`), null, 2));

cdp.close();
if (child) child.kill();
process.exit(0);
