// Verify requirement #2: chats must be fully independent.
//  - chat A starts a run
//  - chat B (created while A runs) must stay usable: send button enabled,
//    no status badge of its own, and its own entries
//  - A's status badge must appear on A only
//
// Usage: node tools/verify-chat-isolation.mjs [--port 9334]

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";

const argv = process.argv.slice(2);
let port = 9334;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--port") port = Number(argv[++i]);
}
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
  throw new Error("CDP target never appeared on port " + port);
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
console.log("launched pid=" + child.pid);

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

// start a run in the current chat
const sent = await evaluate(`
  const ta = document.querySelector('.composer textarea');
  if (!ta) return 'no textarea';
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
  setter.call(ta, 'นับไฟล์ทั้งหมดในโปรเจกต์นี้');
  ta.dispatchEvent(new Event('input', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 400));
  const btn = document.querySelector('.send-btn');
  if (btn && !btn.disabled) { btn.click(); return 'sent'; }
  return 'send disabled';
`);
console.log("chat A send:", sent);
await sleep(3000);

// while A runs, create chat B through the project picker
const created = await evaluate(`
  const plus = document.querySelector('.sidebar-head button');
  if (plus) plus.click();
  await new Promise((r) => setTimeout(r, 900));
  const item = document.querySelector('.picker-item');
  if (item) { item.click(); return 'chat B created'; }
  return 'no picker item';
`);
console.log("chat B:", created);
await sleep(2000);

const stateB = await evaluate(`
  const items = [...document.querySelectorAll('.session-item')];
  const badges = items.map((i) => ({
    title: (i.querySelector('.title') || {}).textContent,
    running: !!i.querySelector('.sess-status.running'),
    queued: !!i.querySelector('.sess-status.queued'),
    active: i.classList.contains('active'),
  }));
  const ta = document.querySelector('.composer textarea');
  const btn = document.querySelector('.send-btn');
  return {
    sessions: items.length,
    badges,
    chatBHasMessages: document.querySelectorAll('.msg-user, .msg-answer').length,
    chatBSendEnabled: !!btn && !btn.disabled,
    chatBComposerEnabled: !!ta && !ta.disabled,
    modelPicker: !!document.querySelector('.model-pick'),
  };
`);
console.log("state of chat B while A runs:", JSON.stringify(stateB, null, 2));

// send in chat B while A is still running
const sentB = await evaluate(`
  const ta = document.querySelector('.composer textarea');
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
  setter.call(ta, 'แชทที่สอง ถามเรื่องอื่น');
  ta.dispatchEvent(new Event('input', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 400));
  const btn = document.querySelector('.send-btn');
  if (btn && !btn.disabled) { btn.click(); return 'B sent'; }
  return 'B send disabled';
`);
console.log("chat B send:", sentB);
await sleep(2500);

const afterB = await evaluate(`
  const items = [...document.querySelectorAll('.session-item')];
  const badges = items.map((i) => ({
    title: (i.querySelector('.title') || {}).textContent,
    running: !!i.querySelector('.sess-status.running'),
    queued: !!i.querySelector('.sess-status.queued'),
  }));
  return {
    badges,
    chatBUserMsgs: document.querySelectorAll('.msg-user').length,
    chatBAnswerMsgs: document.querySelectorAll('.msg-answer').length,
  };
`);
console.log("after sending in B:", JSON.stringify(afterB, null, 2));

cdp.close();
if (child) child.kill();
console.log("done");
process.exit(0);
