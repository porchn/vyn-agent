// ดูสถานะแชทล่าสุดของแอปผ่าน CDP (อ่านอย่างเดียว · ไม่แตะแชทผู้ใช้)
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const port = Number(process.argv[2] || 9446);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ROOT = "D:\\Github\\thai-agentic";

// ถ้าแอปยังไม่เปิด → เปิดเอง (โหมดอ่านอย่างเดียว)
async function targetList() {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/list`);
    return await res.json();
  } catch {
    return null;
  }
}
let list = await targetList();
let child = null;
if (!list || !list.find((t) => t.type === "page" && /tauri\.localhost/.test(t.url))) {
  const { spawn } = await import("node:child_process");
  const exe = process.env.LOCALAPPDATA + "\\Thai Agentic\\thai-agentic.exe";
  child = spawn(exe, [], {
    cwd: ROOT,
    env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` },
    stdio: ["ignore", "pipe", "pipe"],
  });
  for (let i = 0; i < 60; i++) {
    await sleep(1000);
    list = await targetList();
    if (list && list.find((t) => t.type === "page" && /tauri\.localhost/.test(t.url))) break;
  }
}
const page = (list ?? []).find((t) => t.type === "page" && /tauri\.localhost/.test(t.url));
if (!page) {
  console.log("no page target");
  process.exit(1);
}

const ws = new WebSocket(page.webSocketDebuggerUrl);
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
await new Promise((r) => ws.addEventListener("open", r));
function send(method, params = {}) {
  const mid = ++id;
  return new Promise((res, rej) => {
    pending.set(mid, { res, rej });
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
}
async function evaluate(code) {
  const r = await send("Runtime.evaluate", {
    expression: `(async () => { ${code} })()`,
    returnByValue: true,
    awaitPromise: true,
  });
  if (r.exceptionDetails) return null;
  return r.result?.value ?? null;
}

const out = await evaluate(`
  const st = window.__thaiStore.getSnapshot();
  const want = ${JSON.stringify(process.argv[3] || "")};
  const list = (st.sessions ?? []).filter((x) => !want || x.id === want || x.workspaceId === want);
  const s = list.map((x) => ({
    id: x.id,
    ws: x.workspaceId,
    title: x.title ?? x.name ?? "",
    running: st.runningSessions.includes(x.id),
    answers: (x.entries ?? []).filter(e => e.kind === 'answer').map(e => e.text),
    errors: (x.entries ?? []).filter(e => e.kind === 'error').map(e => e.text),
    logs: (x.entries ?? []).filter(e => e.kind === 'activity').flatMap(e => e.logs ?? []),
  }));
  const ws = (st.workspaces ?? []).map(w => ({ id: w.id, name: w.name, path: w.path, dir: w.dir }));
  return { sessions: s, workspaces: ws };
`);
for (const s of out?.sessions ?? []) {
  console.log("=== session", s.id, "ws=", s.ws, "running=", s.running, "title=", String(s.title).slice(0, 60));
  for (const l of s.logs) console.log("  |", String(l).slice(0, 220));
  for (const a of s.answers) console.log("  A>", String(a).slice(0, 400));
  for (const e of s.errors) console.log("  E>", String(e).slice(0, 300));
}
console.log("=== workspaces ===");
for (const w of out?.workspaces ?? []) console.log(" ", w.id, "|", w.name, "|", w.path ?? w.dir);
ws.close();
if (child) child.kill();
process.exit(0);
