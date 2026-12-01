// Dump chat transcripts from the Tauri app (WebView2 localStorage `ra_sessions`).
//
// Usage: node tools/dump-chats.mjs [--port 9433] [--only <substring>] [--full]
//
// Prints, per chat: id / title / workspace / every user message + the first
// 300 chars of each answer (or the whole answer with --full).
// Read-only: it only reads localStorage, never creates or deletes a chat.

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";

const argv = process.argv.slice(2);
let port = 9433;
let only = "";
let full = false;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--port") port = Number(argv[++i]);
  else if (argv[i] === "--only") only = argv[++i];
  else if (argv[i] === "--full") full = true;
}

const ROOT = "D:\\Github\\thai-agentic";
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
    } catch {
      /* not up yet */
    }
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
  cwd: ROOT,
  env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` },
  stdio: ["ignore", "pipe", "pipe"],
});

const target = await cdpTarget();
const cdp = await connect(target.webSocketDebuggerUrl);
await cdp.send("Page.enable");
await cdp.send("Runtime.enable");
await sleep(4000);

const r = await cdp.send("Runtime.evaluate", {
  expression: `(async () => {
    const raw = localStorage.getItem('ra_sessions');
    if (!raw) return { error: 'no ra_sessions in localStorage' };
    const list = JSON.parse(raw);
    return { count: list.length, list };
  })()`,
  returnByValue: true,
  awaitPromise: true,
});

if (r.exceptionDetails) {
  console.log("EVAL ERROR:", r.exceptionDetails.exception?.description ?? JSON.stringify(r.exceptionDetails));
} else {
  const data = r.result?.value;
  if (!data || data.error) {
    console.log("dump failed:", JSON.stringify(data));
  } else {
    console.log("chats in localStorage:", data.count);
    for (const s of data.list) {
      const title = s.title ?? s.name ?? "(no title)";
      const entries = s.entries ?? [];
      const blob = JSON.stringify(s);
      if (only && !blob.includes(only)) continue;
      console.log("\n================================================");
      console.log("id        :", s.id);
      console.log("title     :", title);
      console.log("workspace :", s.workspaceId ?? s.workspace ?? "(none)");
      console.log("updated   :", s.updatedAt ?? s.updated ?? "(none)");
      console.log("entries   :", entries.length);
      for (const e of entries) {
        const kind = e.kind ?? "?";
        const text = String(e.text ?? "");
        const shown = full ? text : text.slice(0, 300);
        console.log(`  [${kind}] ${shown}`);
        if (!full && text.length > 300) console.log(`        ...(+${text.length - 300} chars)`);
        if (e.logs?.length) {
          for (const l of e.logs) console.log(`        | ${String(l)}`);
        }
      }
    }
  }
}

cdp.close();
child.kill();
process.exit(0);
