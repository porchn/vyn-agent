// Deep diagnostics for get_workspaces failure
import { spawn } from "node:child_process";

const argv = process.argv.slice(2);
let port = 9339;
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
    const events = [];
    ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.method) { events.push(msg); return; }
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
        events,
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
await cdp.send("Log.enable");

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

console.log("globals:", JSON.stringify(await evaluate(`
  return { hasInternals: typeof window.__TAURI_INTERNALS__, hasTauri: typeof window.__TAURI__, keys: Object.keys(window).filter(k => k.startsWith('__TAURI')) };
`), null, 2));

console.log("invoke get_workspaces:", JSON.stringify(await evaluate(`
  const inv = window.__TAURI_INTERNALS__?.invoke;
  if (!inv) return 'no invoke';
  try { const w = await inv('get_workspaces'); return { count: w.length, first: w[0] }; }
  catch (e) { return 'THREW: ' + (e && e.message ? e.message : JSON.stringify(e)); }
`), null, 2));

console.log("invoke get_models:", JSON.stringify(await evaluate(`
  const inv = window.__TAURI_INTERNALS__?.invoke;
  if (!inv) return 'no invoke';
  try { const m = await inv('get_models'); return { count: m.length, first: m[0] }; }
  catch (e) { return 'THREW: ' + (e && e.message ? e.message : JSON.stringify(e)); }
`), null, 2));

console.log("invoke get_settings:", JSON.stringify(await evaluate(`
  const inv = window.__TAURI_INTERNALS__?.invoke;
  if (!inv) return 'no invoke';
  try { return await inv('get_settings'); } catch (e) { return 'THREW: ' + (e && e.message ? e.message : JSON.stringify(e)); }
`), null, 2));

// console / log messages
await sleep(1000);
const logs = cdp.events
  .filter((e) => e.method === "Runtime.consoleAPICalled" || e.method === "Log.entryAdded")
  .map((e) => {
    if (e.method === "Log.entryAdded") return `[log:${e.params.entry.level}] ${e.params.entry.text}`;
    return `[console:${e.params.type}] ${e.params.args.map((a) => a.value ?? a.description ?? JSON.stringify(a.preview ?? {})).join(" ")}`;
  });
console.log("console/log:", JSON.stringify(logs.slice(0, 40), null, 2));

cdp.close();
if (child) child.kill();
process.exit(0);
