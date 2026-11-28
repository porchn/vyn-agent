// Drive the Tauri app's WebView2 through the Chrome DevTools Protocol.
// WebView2 exposes CDP when the app is started with
//   WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=9222"
// which gives us a reliable way to click real DOM buttons and take screenshots
// (synthetic mouse events are unreliable inside a WebView2 that is not focused).
//
// Usage:
//   node tools/cdp.mjs --port 9222 --eval "<js>" --wait 800 --shot "out.png" ...
//
// NOTE: keep this file ASCII-only (Thai strings only inside --eval arguments).

import { writeFileSync } from "node:fs";

const argv = process.argv.slice(2);
let port = 9222;
const steps = [];

for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === "--port") { port = Number(argv[++i]); continue; }
  if (a === "--eval") { steps.push({ kind: "eval", code: argv[++i] }); continue; }
  if (a === "--wait") { steps.push({ kind: "wait", ms: Number(argv[++i]) }); continue; }
  if (a === "--shot") { steps.push({ kind: "shot", path: argv[++i] }); continue; }
  if (a === "--text") { steps.push({ kind: "text", sel: argv[++i] }); continue; }
  throw new Error("unknown arg: " + a);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function findTarget() {
  const res = await fetch(`http://127.0.0.1:${port}/json/list`);
  const list = await res.json();
  const page = list.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
  if (!page) throw new Error("no CDP page target found: " + JSON.stringify(list));
  return page;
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

const target = await findTarget();
console.log("target:", target.title, target.url);
const cdp = await connect(target.webSocketDebuggerUrl);

await cdp.send("Page.enable");
await cdp.send("Runtime.enable");

for (const step of steps) {
  try {
    if (step.kind === "wait") {
      await sleep(step.ms);
      console.log(`wait ${step.ms}ms`);
    } else if (step.kind === "eval") {
      const r = await cdp.send("Runtime.evaluate", {
        expression: step.code,
        returnByValue: true,
        awaitPromise: true,
      });
      if (r.exceptionDetails) {
        console.log("EVAL ERROR:", JSON.stringify(r.exceptionDetails.exception?.description ?? r.exceptionDetails));
      } else {
        console.log("eval:", JSON.stringify(r.result?.value ?? null));
      }
    } else if (step.kind === "text") {
      const r = await cdp.send("Runtime.evaluate", {
        expression: `(() => { const el = document.querySelector(${JSON.stringify(step.sel)}); return el ? el.innerText : null; })()`,
        returnByValue: true,
      });
      console.log("text:", JSON.stringify(r.result?.value ?? null));
    } else if (step.kind === "shot") {
      const r = await cdp.send("Page.captureScreenshot", { format: "png" });
      writeFileSync(step.path, Buffer.from(r.data, "base64"));
      console.log("shot:", step.path);
    }
  } catch (e) {
    console.log("STEP FAILED:", step.kind, String(e));
  }
}

cdp.close();
