// Capture every main view of the Thai Agentic desktop app.
//
// The app is a Tauri v2 app: its UI is a WebView2, so we start it with
//   WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=<port>"
// and then drive the real DOM over the Chrome DevTools Protocol. Synthetic
// Windows mouse events were unreliable inside a WebView2 that was not the
// foreground window (clicks landed on the browser instead), so DOM driving
// over CDP is the reliable path.
//
// Usage: node tools/shots-cdp.mjs [--port 9333] [--out <dir>] [--answer-wait 120]
//
// NOTE: keep this file ASCII-only - Thai literals are written as \uXXXX escapes.

import { spawn } from "node:child_process";
import { writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const argv = process.argv.slice(2);
let port = 9333;
let outDir = "D:\\Github\\thai-agentic\\desktop\\tools";
let exe = process.env.LOCALAPPDATA + "\\Thai Agentic\\thai-agentic.exe";
let answerWait = 120;

for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === "--port") port = Number(argv[++i]);
  else if (a === "--out") outDir = argv[++i];
  else if (a === "--exe") exe = argv[++i];
  else if (a === "--answer-wait") answerWait = Number(argv[++i]);
  else throw new Error("unknown arg: " + a);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let child = null;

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

if (!existsSync(exe)) throw new Error("app not installed: " + exe);
child = spawn(exe, [], {
  env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` },
  detached: false,
  stdio: "ignore",
});
console.log("launched pid=" + child.pid);

const target = await cdpTarget();
console.log("target:", target.title, target.url);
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

async function shot(name) {
  const path = join(outDir, name);
  const r = await cdp.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(path, Buffer.from(r.data, "base64"));
  console.log("shot:", path);
}

// ---------------------------------------------------------------- 0) prepare
await sleep(4000);
// deterministic split (50%) + dark theme, then reload so the app picks them up
await evaluate(`localStorage.setItem('ra_split','50'); localStorage.setItem('ra_theme','dark'); return 1;`);
await cdp.send("Page.reload", { ignoreCache: false });
await sleep(6000);

const state = await evaluate(`return { w: innerWidth, h: innerHeight, split: localStorage.getItem('ra_split'), theme: localStorage.getItem('ra_theme') };`);
console.log("state:", JSON.stringify(state));

// ---------------------------------------------------------------- 1) chat only
await shot("ui-1-chat.png");

// ---------------------------------------------------------------- 2) project pane = half
await evaluate(`document.querySelectorAll('.topbar button')[0].click(); return 1;`);
await sleep(1500);
await shot("ui-2-split.png");

// ---------------------------------------------------------------- 3) drag the splitter
// The splitter listens to pointer events and grabs the pointer with
// setPointerCapture(). A dispatched (synthetic) pointer id cannot be captured,
// so the capture throws and pointermove would stop following the cursor.
// Dispatching the pointer events straight onto the splitter element keeps the
// splitter as the event target, which is what React needs.
const sp = await evaluate(`
  const el = document.querySelector('.splitter');
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, chat: document.querySelector('.pane-chat').getBoundingClientRect().width };
`);
console.log("splitter:", JSON.stringify(sp));
if (sp) {
  await evaluate(`
    const el = document.querySelector('.splitter');
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const mk = (t, x, y) => el.dispatchEvent(new PointerEvent(t, {
      bubbles: true, cancelable: true, clientX: x, clientY: y,
      pointerId: 1, pointerType: 'mouse', isPrimary: true,
      buttons: t === 'pointerup' ? 0 : 1,
    }));
    mk('pointerdown', cx, cy);
    for (let i = 1; i <= 24; i++) mk('pointermove', cx - (620 * i) / 24, cy);
    mk('pointerup', cx - 620, cy);
    return 1;
  `);
  await sleep(1200);
  const after = await evaluate(`return document.querySelector('.pane-chat').getBoundingClientRect().width;`);
  console.log("chat pane width: before =", sp.chat, " after drag =", after);
  await shot("ui-3-split-resized.png");
}

// close project pane again
await evaluate(`document.querySelectorAll('.topbar button')[0].click(); return 1;`);
await sleep(1200);

// ---------------------------------------------------------------- 4) project picker modal
// Thai labels are avoided on purpose: matching on button text is brittle.
const pick = await evaluate(`
  const b = document.querySelector('.sidebar-head button');
  if (b) { b.click(); return 'clicked'; }
  return 'not found';
`);
console.log("picker:", pick);
await sleep(1500);
await shot("ui-0-picker.png");
await evaluate(`const m = document.querySelector('.modal-backdrop'); if (m) m.click(); return 1;`);
await sleep(800);

// ---------------------------------------------------------------- 5) account modal
await evaluate(`document.querySelectorAll('.topbar button')[2].click(); return 1;`);
await sleep(1500);
await shot("ui-4-account.png");
await evaluate(`const m = document.querySelector('.modal-backdrop'); if (m) m.click(); return 1;`);
await sleep(800);

// ---------------------------------------------------------------- 7) light theme
await evaluate(`document.querySelectorAll('.topbar button')[1].click(); return 1;`);
await sleep(1200);
await shot("ui-5-light.png");
await evaluate(`document.querySelectorAll('.topbar button')[1].click(); return 1;`);
await sleep(1200);

// ---------------------------------------------------------------- 8) live answer
const sent = await evaluate(`
  const ta = document.querySelector('.composer textarea');
  if (!ta) return 'no textarea';
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
  setter.call(ta, 'สรุปไฟล์ในโปรเจกต์นี้สั้นๆ แล้วบอกว่ามีกี่ไฟล์');
  ta.dispatchEvent(new Event('input', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 400));
  const btn = document.querySelector('.send-btn');
  if (btn && !btn.disabled) { btn.click(); return 'sent'; }
  return 'send disabled';
`);
console.log("live answer:", sent);
if (sent === "sent") {
  await sleep(8000);
  await shot("ui-8-running.png");
  await sleep(Math.max(0, answerWait * 1000 - 8000));
  await shot("ui-6-answer.png");

  // ------------------------------------------------- 9) inline details (not a popup)
  // The details button only exists on an answer row, so it must be opened
  // AFTER the answer arrived. The panel renders inline under the message.
  const detail = await evaluate(`
    const btns = [...document.querySelectorAll('.answer-actions .mini')];
    const b = btns[2];
    if (b) { b.scrollIntoView({ block: 'center' }); b.click(); return 'clicked (' + btns.length + ' action buttons)'; }
    return 'not found';
  `);
  console.log("details button:", detail);
  await sleep(1500);
  const inline = await evaluate(`
    const p = document.querySelector('.answer-detail');
    if (!p) return { inline: false };
    const r = p.getBoundingClientRect();
    return { inline: true, modal: !!document.querySelector('.modal-backdrop'), top: Math.round(r.top), h: Math.round(r.height) };
  `);
  console.log("details inline:", JSON.stringify(inline));
  await shot("ui-7-details.png");
}

// ------------------------------------------------ 10) second chat stays separate
// The + button opens the project picker; picking a workspace starts a chat
// bound to it. The new chat must be empty while the first one keeps its answer.
const split = await evaluate(`
  const plus = document.querySelector('.sidebar-head button');
  if (plus) { plus.click(); return 'picker opened'; }
  return 'no plus';
`);
console.log("picker:", split);
await sleep(1200);
const made = await evaluate(`
  const item = document.querySelector('.picker-item');
  if (item) { item.click(); return 'chat created'; }
  return 'no picker item';
`);
console.log("new chat:", made);
await sleep(2000);
const sep = await evaluate(`
  const items = [...document.querySelectorAll('.session-item')];
  return {
    sessions: items.length,
    titles: items.map((i) => (i.querySelector('.title') || {}).textContent),
    entriesInChat: document.querySelectorAll('.msg, .bubble').length,
    modelPicker: !!document.querySelector('.model-pick'),
    modelInTopbar: !!document.querySelector('.topbar select'),
  };
`);
console.log("separation:", JSON.stringify(sep));
await shot("ui-9-chats-separated.png");

// switch back to the first chat -> its answer must still be there
const back = await evaluate(`
  const items = [...document.querySelectorAll('.session-item')];
  if (items.length > 1) { items[1].click(); return 'switched'; }
  return 'only one';
`);
console.log("switch back:", back);
await sleep(1500);
const restored = await evaluate(`return document.querySelectorAll('.msg, .bubble').length;`);
console.log("entries after switching back:", restored);
await shot("ui-10-chat-back.png");

cdp.close();
if (child) child.kill();
console.log("done");
process.exit(0);
