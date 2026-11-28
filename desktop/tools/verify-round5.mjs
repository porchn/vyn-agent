// Verify UI refinement round #5 (final):
//   1. folder icons render at full size (no flex shrink) + recognizable shape
//   2. collapsed folder = chevron-right, expanded folder = chevron-down
//   3. file-pane head buttons are SVG icons (refresh + folderPlus), no text "+"
//   4. model picker = compact button + scrollable menu (no native <select>)
//   5. "(free)" is not duplicated in the menu
//
// The OpenRouter models API is unreachable from this machine right now, so the
// get_models invoke is stubbed with a realistic list (via
// Page.addScriptToEvaluateOnNewDocument) to exercise the picker UI.
//
// Usage: node tools/verify-round5.mjs [--port 9337]

import { spawn } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";

const argv = process.argv.slice(2);
let port = 9337;
for (let i = 0; i < argv.length; i++) if (argv[i] === "--port") port = Number(argv[++i]);

const exe = process.env.LOCALAPPDATA + "\\Thai Agentic\\thai-agentic.exe";
if (!existsSync(exe)) throw new Error("app not installed: " + exe);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const FAKE_MODELS = [
  { id: "nvidia/nemotron-3.5-super-vl:free", name: "NVIDIA: Nemotron 3.5 Super VL (free)", context: 256000, free: true, tools: true },
  { id: "openai/gpt-4o-mini", name: "OpenAI: GPT-4o Mini", context: 128000, free: false, tools: true },
  { id: "anthropic/claude-sonnet-4.5", name: "Anthropic: Claude Sonnet 4.5", context: 200000, free: false, tools: true },
  { id: "google/gemini-2.5-pro", name: "Google: Gemini 2.5 Pro", context: 1048576, free: false, tools: true },
  { id: "some/no-tools-model", name: "Some: No Tools Model", context: 8000, free: false, tools: false },
];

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

// stub the models invoke before any page script runs
await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
  source: `
    (() => {
      const models = ${JSON.stringify(FAKE_MODELS)};
      const install = () => {
        const t = window.__TAURI_INTERNALS__;
        if (!t || t.__stubbed) return;
        const orig = t.invoke;
        t.invoke = function (cmd, args, opts) {
          if (cmd === 'get_models') return Promise.resolve(models);
          return orig.call(this, cmd, args, opts);
        };
        t.__stubbed = true;
      };
        install();
        const iv = setInterval(install, 50);
        setTimeout(() => clearInterval(iv), 15000);
      })();
  `,
});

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
      return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height), scale: 3 };
    `);
    if (!clip) return console.log("no element for clip:", clipSelector);
  }
  const r = await cdp.send("Page.captureScreenshot", clip ? { format: "png", clip } : { format: "png" });
  writeFileSync(path, Buffer.from(r.data, "base64"));
  console.log("shot:", path);
}

// wait for the app to boot
for (let i = 0; i < 40; i++) {
  const ok = await evaluate(`return !!document.querySelector('.topbar');`);
  if (ok) break;
  await sleep(500);
}
await sleep(2500);

// ---- 1. open project pane, wait for the tree ----
await evaluate(`document.querySelectorAll('.topbar button')[0].click(); return 1;`);
for (let i = 0; i < 40; i++) {
  const n = await evaluate(`return document.querySelectorAll('.file-row').length;`);
  if (n > 0) break;
  await sleep(500);
}
await sleep(1200);

const treeBefore = await evaluate(`
  const rows = [...document.querySelectorAll('.file-row')];
  return {
    rowCount: rows.length,
    emptyNotes: [...document.querySelectorAll('.empty-note')].map(e => e.textContent.trim()),
    rows: rows.slice(0, 5).map(r => ({
      name: r.querySelector('.file-name')?.textContent,
      iconW: Math.round(r.querySelector('.file-icon').getBoundingClientRect().width),
      svgs: [...r.querySelectorAll('.file-icon svg')].map(s => ({
        w: Math.round(s.getBoundingClientRect().width * 100) / 100,
        attrW: s.getAttribute('width'),
        d: (s.querySelector('path')?.getAttribute('d') || '').slice(0, 22),
      })),
    })),
  };
`);
console.log("TREE (collapsed):");
console.log(JSON.stringify(treeBefore, null, 2));

// ---- 2. expand the first directory ----
await evaluate(`
  const dir = [...document.querySelectorAll('.file-row')].find(r => r.querySelectorAll('.file-icon svg').length === 2);
  if (dir) dir.click();
  return 1;
`);
await sleep(1500);

const treeAfter = await evaluate(`
  const rows = [...document.querySelectorAll('.file-row')];
  return rows.slice(0, 5).map(r => ({
    name: r.querySelector('.file-name')?.textContent,
    svgs: [...r.querySelectorAll('.file-icon svg')].map(s => ({
      w: Math.round(s.getBoundingClientRect().width * 100) / 100,
      d: (s.querySelector('path')?.getAttribute('d') || '').slice(0, 22),
    })),
  }));
`);
console.log("TREE (after expand):");
console.log(JSON.stringify(treeAfter, null, 2));

const chevronRight = "m9.5 5.5 6.5 6.5-6.5 6.5";
const chevronDown = "m5.5 9.5 6.5 6.5 6.5-6.5";
const allRows = treeAfter;
const chevChecks = allRows.map((r) => {
  const c = r.svgs[0]?.d ?? "";
  return {
    name: r.name,
    dir: c.startsWith(chevronRight) ? "right" : c.startsWith(chevronDown) ? "down" : "?",
    folder: (r.svgs[1]?.d ?? "").startsWith("M2.9 19.6") ? "folder" : (r.svgs[1]?.d ?? "").startsWith("M3.3 17.9") ? "folderOpen" : "?",
    w: r.svgs[1]?.w,
  };
});
console.log("CHEVRON/FOLDER CHECK:");
console.log(JSON.stringify(chevChecks, null, 2));

await shot("D:\\Github\\thai-agentic\\desktop\\tools\\r5-tree.png", ".file-pane");

// ---- 3. file pane head buttons ----
const head = await evaluate(`
  const btns = [...document.querySelectorAll('.file-pane-head button')];
  return btns.map(b => ({
    title: b.getAttribute('title'),
    text: b.textContent.trim(),
    hasSvg: !!b.querySelector('svg'),
    paths: [...b.querySelectorAll('svg path')].map(p => (p.getAttribute('d')||'').slice(0,24)),
  }));
`);
console.log("FILE PANE HEAD BUTTONS:");
console.log(JSON.stringify(head, null, 2));

// ---- 4. model picker ----
const pick = await evaluate(`
  const trigger = document.querySelector('.model-trigger');
  const sel = document.querySelector('.model-pick select');
  const label = document.querySelector('.model-label');
  const r = trigger?.getBoundingClientRect();
  return {
    hasTrigger: !!trigger,
    hasNativeSelect: !!sel,
    label: label?.textContent,
    labelW: label ? Math.round(label.getBoundingClientRect().width) : null,
    triggerW: r ? Math.round(r.width) : null,
    truncated: label ? label.scrollWidth > label.clientWidth + 1 : null,
  };
`);
console.log("MODEL PICKER (closed):");
console.log(JSON.stringify(pick, null, 2));

await evaluate(`document.querySelector('.model-trigger')?.click(); return 1;`);
await sleep(700);

const menu = await evaluate(`
  const m = document.querySelector('.model-menu');
  if (!m) return { open: false };
  const items = [...m.querySelectorAll('.model-item')];
  const r = m.getBoundingClientRect();
  return {
    open: true,
    itemCount: items.length,
    items: items.map(i => ({
      text: i.textContent.trim(),
      hasFreeTag: !!i.querySelector('.model-free'),
      dupFree: /\\(free\\)/i.test(i.textContent) && !!i.querySelector('.model-free'),
    })),
    menuH: Math.round(r.height),
    scrollable: m.scrollHeight > m.clientHeight,
    onScreen: r.top >= 0 && r.bottom <= window.innerHeight,
  };
`);
console.log("MODEL PICKER (open):");
console.log(JSON.stringify(menu, null, 2));

await shot("D:\\Github\\thai-agentic\\desktop\\tools\\r5-model-menu.png");

// ---- 5. close by clicking outside ----
const closed = await evaluate(`
  document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  await new Promise(r => setTimeout(r, 300));
  return !document.querySelector('.model-menu');
`);
console.log("menu closed on outside mousedown:", closed);

// ---- 6. pick a model -> setting applied ----
const applied = await evaluate(`
  document.querySelector('.model-trigger')?.click();
  await new Promise(r => setTimeout(r, 400));
  const items = [...document.querySelectorAll('.model-item')];
  const target = items.find(i => i.querySelector('.model-free')) || items[1];
  const name = target?.textContent.trim();
  target?.click();
  await new Promise(r => setTimeout(r, 500));
  return {
    clicked: name,
    label: document.querySelector('.model-label')?.textContent,
    menuGone: !document.querySelector('.model-menu'),
  };
`);
console.log("MODEL SELECTED:");
console.log(JSON.stringify(applied, null, 2));

await shot("D:\\Github\\thai-agentic\\desktop\\tools\\r5-model-picked.png");

cdp.close();
if (child) child.kill();
console.log("done");
process.exit(0);
