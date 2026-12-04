// Verify round #13 — Per-project isolation + token diet
//
//   A. default workspace root = <data_dir>/general (ไม่เห็นไฟล์ของ data dir)
//   B. AGENTS.md แยกต่อ scope: เขียนกฎใน scope A → scope B ต้องไม่เห็น
//      + scope B เห็นกฎจริงของตัวเอง (<root>/AGENTS.md) แยกส่วน
//   C. scope dir บนดิสก์แยกกันจริง (projects/<scope_key>/)
//   D. step-1 input ≤ ~2,000 tok (log "⛁ ~N tok in" ของ step แรก)
//   E. file_read คืน 8,000 ตัวอักษร/หน้า ("chars 0-8000 of N")
//   F. รันจริงในโปรเจกต์ B → อ่านไฟล์ของ B ได้ แต่ไม่เห็นกฎของ A
//   G. คืน settings + registry + ลบแชทที่สคริปต์สร้าง (ห้ามแตะแชทผู้ใช้)
//
// เข้าถึง store ผ่าน window.__thaiStore + เรียกคำสั่ง Tauri ผ่าน window.__TAURI_INTERNALS__.invoke
//
// Usage: node tools/verify-round13.mjs [--port 9443]

import { spawn } from "node:child_process";
import {
  existsSync,
  writeFileSync,
  rmSync,
  mkdirSync,
  readFileSync,
  readdirSync,
} from "node:fs";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";

const argv = process.argv.slice(2);
let port = 9443;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--port") port = Number(argv[i + 1]);
}

const ROOT = "D:\\Github\\thai-agentic";
const DATA = ROOT; // data dir = cwd ของแอป (มี .openrouter_key → ใช้ cwd)
const WORKSPACE = path.join(DATA, "general"); // ws-default = <data_dir>/general
const PROJECTS = path.join(DATA, "projects"); // scope dir
const BIG = path.join(WORKSPACE, "big.txt");
const REGISTRY = path.join(DATA, "agent_workspaces.json");
const MARKER_A = "R13-SCOPE-MARKER-AAA";
const PROJ_B = path.join(os.tmpdir(), "thai-agentic-r13-projB");
const MARKER_B_RULE = "R13-PROJB-RULE-CCC";
const MARKER_B_SCOPE = "R13-PROJB-SCOPE-EEE";
const MARKER_B_FILE = "R13-PROJB-FILE-DDD";
const exe = process.env.LOCALAPPDATA + "\\Thai Agentic\\thai-agentic.exe";
if (!existsSync(exe)) throw new Error("app not installed: " + exe);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTS = ROOT + "\\desktop\\tools\\";

/** คำนวณ scope key แบบเดียวกับ Rust (state.rs scope_key) — ใช้ตรวจ path บนดิสก์ */
function scopeKeyOf(root) {
  const norm = root.replace(/\\/g, "/").replace(/\/+$/, "");
  const raw = norm.split("/").pop() ?? "project";
  let base = raw
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!base) base = "project";
  const digest = createHash("md5").update(norm, "utf8").digest("hex");
  return base + "-" + digest.slice(0, 8);
}

// ---------------------------------------------------------------- harness
const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail ?? "" });
  console.log((ok ? "PASS  " : "FAIL  ") + name + (detail ? "  :: " + detail : ""));
}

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

function connect(url, onEvent) {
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
        return;
      }
      if (msg.method && onEvent) onEvent(msg.method, msg.params);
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
        close() {
          ws.close();
        },
      }),
    );
  });
}

const child = spawn(exe, [], {
  cwd: ROOT,
  env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` },
  stdio: ["ignore", "pipe", "pipe"],
});
const APP_LOG = ROOT + "\\desktop\\r13-app.log";
const appLog = [];
child.stdout.on("data", (d) => appLog.push(String(d)));
child.stderr.on("data", (d) => appLog.push(String(d)));
const flushLog = () => {
  try {
    writeFileSync(APP_LOG, appLog.join(""));
  } catch {
    /* ignore */
  }
};
setTimeout(flushLog, 500);
process.on("exit", () => flushLog());

const target = await cdpTarget();
const cdp = await connect(target.webSocketDebuggerUrl, (method) => {
  if (method === "Page.javascriptDialogOpening") {
    cdp.send("Page.handleJavaScriptDialog", { accept: true }).catch(() => {});
  }
});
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

async function shot(file, scale = 2) {
  const r = await cdp.send("Page.captureScreenshot", {
    format: "png",
    clip: { x: 0, y: 0, width: 1280, height: 800, scale },
  });
  writeFileSync(file, Buffer.from(r.data, "base64"));
  console.log("shot:", file);
}

// ---------------------------------------------------------------- helpers
const HELPERS = `
  window.__r13 = {
    store: () => window.__thaiStore,
    sessionIds: () => (window.__thaiStore?.getSnapshot().sessions ?? []).map(s => s.id),
    itemById: (id) => [...document.querySelectorAll('.session-item')].find(i => (i.getAttribute('data-sid')||'') === id),
    invoke: (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args ?? {}),
    send: async (text) => {
      const ta = document.querySelector('.composer textarea');
      if (!ta) return 'no textarea';
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
      setter.call(ta, text);
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 400));
      const btn = document.querySelector('.send-btn');
      if (btn && !btn.disabled) { btn.click(); return 'sent'; }
      return 'send disabled';
    },
    read: (id) => {
      const st = window.__thaiStore.getSnapshot();
      const s = st.sessions.find(x => x.id === id);
      if (!s) return null;
      const entries = s.entries ?? [];
      return {
        ws: s.workspaceId,
        user: entries.filter(e => e.kind === 'user').map(e => e.text),
        answer: entries.filter(e => e.kind === 'answer').map(e => e.text),
        error: entries.filter(e => e.kind === 'error').map(e => e.text),
        logs: entries.filter(e => e.kind === 'activity').flatMap(e => e.logs ?? []),
        running: st.runningSessions.includes(id),
        queued: st.queuedSessions.includes(id),
      };
    },
    settings: () => window.__thaiStore.getSnapshot().settings,
  };
  return 1;
`;

for (let i = 0; i < 60; i++) {
  const ok = await evaluate(`return !!document.querySelector('.sidebar');`);
  if (ok) break;
  await sleep(500);
}
await sleep(4000);
await evaluate(HELPERS);

const hasStore = await evaluate(`return !!window.__thaiStore;`);
if (!hasStore) {
  console.log("FATAL: window.__thaiStore ไม่มี — ต้อง rebuild แล้วรันใหม่");
  cdp.close();
  child.kill();
  process.exit(2);
}
const hasTauri = await evaluate(`return !!window.__TAURI_INTERNALS__;`);
check("มี window.__TAURI_INTERNALS__ (เรียกคำสั่ง Rust ได้)", hasTauri === true, String(hasTauri));

const origSettings = await evaluate(`return window.__r13.settings();`);
console.log("settings เดิม:", JSON.stringify(origSettings));
await evaluate(
  `return window.__thaiStore.updateSettings({ maxSteps: 8, planMode: false, specMode: false, workspaceId: null });`,
);
await sleep(400);

const createdIds = [];

/** สร้างแชทใหม่ผูกกับโปรเจคที่ระบุ (สร้างหลังสลับ workspace เสมอ — แชทผูกตอนสร้าง) */
async function newChatIn(wsId, tag) {
  const r = await evaluate(`
    const before = window.__r13.sessionIds();
    window.__thaiStore.startChatInWorkspace(${JSON.stringify(wsId)});
    await new Promise(r => setTimeout(r, 1200));
    const after = window.__r13.sessionIds();
    const created = after.filter(x => !before.includes(x));
    return { ok: created.length > 0, created, ws: window.__r13.read(created[0])?.ws ?? null };
  `);
  if (r && r.ok && r.created && r.created.length) {
    createdIds.push(r.created[0]);
    console.log(`แชท ${tag} =`, r.created[0], "ws =", r.ws);
  } else {
    console.log(`แชท ${tag} สร้างไม่สำเร็จ:`, JSON.stringify(r));
  }
  return r;
}

async function waitDone(id, minAnswers = 1, timeoutSec = 420) {
  const t0 = Date.now();
  let last = null;
  while (Date.now() - t0 < timeoutSec * 1000) {
    last = await evaluate(`return window.__r13.read(${JSON.stringify(id)});`);
    if (!last) break;
    const done = (last.answer?.length ?? 0) >= minAnswers && !last.running && !last.queued;
    if (done) return last;
    await sleep(1000);
  }
  return last;
}

const logsOf = (snap) => (snap?.logs ?? []).join("\n");
const answersOf = (snap) => (snap?.answer ?? []).join("\n");

// ---------------------------------------------------------------- fixture
// โปรเจค B จำลองใน %TEMP% — แยกจาก data dir จริง 100% (ไม่แตะโปรเจคจริงของผู้ใช้)
const registryBackup = existsSync(REGISTRY) ? readFileSync(REGISTRY) : null;
rmSync(PROJ_B, { recursive: true, force: true });
mkdirSync(PROJ_B, { recursive: true });
writeFileSync(
  path.join(PROJ_B, "AGENTS.md"),
  `# ${MARKER_B_RULE}\n- กฎเฉพาะโปรเจค B (ห้ามหลุดไปโปรเจคอื่น)\n`,
  "utf8",
);
writeFileSync(path.join(PROJ_B, "hello-b.txt"), `${MARKER_B_FILE}\n`, "utf8");
console.log("โปรเจค B จำลอง:", PROJ_B);

const projB = await evaluate(`
  // ลบของค้างจากรอบก่อน (ถ้ามี) แล้วลงทะเบียนใหม่ผ่าน store → UI รู้จัก workspace ทันที
  const st0 = window.__thaiStore.getSnapshot();
  const stale = (st0.workspaces ?? []).find(w => (w.dir || '').toLowerCase().includes('thai-agentic-r13-projb'));
  if (stale) { try { await window.__r13.invoke("remove_workspace", { id: stale.id }); } catch (e) {} }
  const before = window.__r13.sessionIds();
  await window.__thaiStore.addWorkspace(${JSON.stringify(PROJ_B)});
  await new Promise(r => setTimeout(r, 1500));
  const st = window.__thaiStore.getSnapshot();
  const created = st.sessions.map(s => s.id).filter(x => !before.includes(x));
  const w = (st.workspaces ?? []).find(w => (w.dir || '').toLowerCase().includes('thai-agentic-r13-projb'));
  return { id: w?.id ?? null, created };
`);
const projBId = projB?.id ?? null;
const projBChatId = projB?.created?.[0] ?? null;
if (projBChatId) createdIds.push(projBChatId);
check("ลงทะเบียนโปรเจค B (จำลอง) ได้", !!projBId, JSON.stringify(projB));
check(
  "UI รู้จักโปรเจค B (แชทผูก scope B ได้จริง)",
  projBChatId
    ? (await evaluate(`return window.__thaiStore.sessionWorkspaceId(${JSON.stringify(projBChatId)});`)) ===
      projBId
    : false,
  `chat=${projBChatId} ws=${projBId}`,
);

// ================================================================ A. root ของ default workspace
{
  const tree = await evaluate(
    `return await window.__r13.invoke("list_tree", { ws: "ws-default", path: "" });`,
  );
  const entries = (tree?.entries ?? []).map((e) => e.name ?? e.path ?? String(e));
  console.log("A list_tree(ws-default):", JSON.stringify(entries));
  check(
    "default workspace root = <data_dir>/general (ไม่เห็นไฟล์ data dir)",
    !entries.some((e) => /agent_workspaces|agent_playbook|agent-events|\.agent_memory|AGENTS\.md/i.test(String(e))),
    JSON.stringify(entries),
  );
}

// ================================================================ B. AGENTS.md แยกต่อ scope
{
  const setA = await evaluate(
    `return await window.__r13.invoke("set_agents_rules", { ws: "ws-default", content: ${JSON.stringify("# " + MARKER_A + "\n- กฎเฉพาะโปรเจค A")} });`,
  );
  check("เขียนกฎลง scope ของโปรเจค A ได้", setA?.content?.includes(MARKER_A), JSON.stringify(setA));

  const gotA = await evaluate(`return await window.__r13.invoke("get_agents_rules", { ws: "ws-default" });`);
  check("อ่านกฎของ scope A ได้ (เห็น marker)", gotA?.content?.includes(MARKER_A), JSON.stringify(gotA));
  check(
    "scope A ไม่มีกฎจริงของโปรเจคอื่นหลุดเข้ามา",
    String(gotA?.project ?? "") === "" || !String(gotA.project).includes(MARKER_A),
    JSON.stringify(gotA),
  );

  const gotB = await evaluate(
    `return await window.__r13.invoke("get_agents_rules", { ws: ${JSON.stringify(projBId ?? "ws-root")} });`,
  );
  check(
    "scope B ไม่เห็นกฎของ scope A (ไม่รั่วข้ามโปรเจค)",
    !String(gotB?.content ?? "").includes(MARKER_A),
    JSON.stringify(gotB),
  );
  check(
    "scope B เห็นกฎจริงของโปรเจคตัวเอง (<root>/AGENTS.md) แยกส่วน",
    typeof gotB?.project === "string" && gotB.project.includes(MARKER_B_RULE),
    JSON.stringify(gotB),
  );

  // เขียน scope rule ของ B เอง (ต้องไม่มี marker ของ A ปน)
  const setB = await evaluate(
    `return await window.__r13.invoke("set_agents_rules", { ws: ${JSON.stringify(projBId ?? "ws-root")}, content: ${JSON.stringify("# " + MARKER_B_SCOPE + "\n- scope rule ของ B")} });`,
  );
  check(
    "เขียน scope rule ของ B ได้ (ไม่มี marker ของ A ปน)",
    setB?.content?.includes(MARKER_B_SCOPE) && !setB?.content?.includes(MARKER_A),
    JSON.stringify(setB),
  );
}

// ================================================================ C. scope dir บนดิสก์
{
  const scopeA = scopeKeyOf(WORKSPACE);
  const scopeB = scopeKeyOf(PROJ_B);
  const scopes = existsSync(PROJECTS) ? readdirSync(PROJECTS) : [];
  console.log("C scope dirs:", JSON.stringify(scopes), "A =", scopeA, "B =", scopeB);
  const withMarker = scopes.filter((s) => {
    try {
      return readFileSync(path.join(PROJECTS, s, "AGENTS.md"), "utf8").includes(MARKER_A);
    } catch {
      return false;
    }
  });
  check(
    "scope dir แยกกันจริงบนดิสก์ (marker อยู่แค่ scope เดียว)",
    withMarker.length === 1 && withMarker[0] === scopeA,
    JSON.stringify({ scopes, withMarker, scopeA }),
  );
  check(
    "scope key ของ A และ B ต่างกัน (แยก state คนละโฟลเดอร์)",
    scopeA !== scopeB,
    JSON.stringify({ scopeA, scopeB, scopes }),
  );
  // scope dir ของ B ต้องมีไฟล์ของตัวเอง และห้ามมี marker ของ A
  const bAgents = (() => {
    try {
      return readFileSync(path.join(PROJECTS, scopeB, "AGENTS.md"), "utf8");
    } catch {
      return "";
    }
  })();
  check(
    "scope dir ของ B อยู่บนดิสก์แยกจาก A และไม่มี marker ของ A",
    bAgents.includes(MARKER_B_SCOPE) && !bAgents.includes(MARKER_A),
    JSON.stringify({ scopeB, file: bAgents.slice(0, 200) }),
  );
}

// ================================================================ D+E. run จริงใน scope A: token + file_read 8,000/หน้า
{
  mkdirSync(WORKSPACE, { recursive: true });
  const body = Array.from({ length: 1200 }, (_, i) => `line${i} ${"x".repeat(40)}`).join("\n");
  writeFileSync(BIG, body, "utf8");
  console.log("ไฟล์ทดสอบ:", BIG, "chars=", body.length);

  const r = await newChatIn("ws-default", "D-token");
  const id = r?.created?.[0];
  const sent = await evaluate(
    `return await window.__r13.send("อ่านไฟล์ big.txt ให้หน่อย แล้วบอกว่ามีกี่บรรทัด");`,
  );
  check("ส่งคำขออ่านไฟล์ใหญ่ได้", sent === "sent", String(sent));

  const snap = await waitDone(id, 1, 420);
  const ans = answersOf(snap);
  const logs = logsOf(snap);
  console.log("D answer:", ans.slice(0, 300));
  console.log("D logs:\n" + logs.slice(0, 2500));

  // step-1 token
  const tokMatch = [...logs.matchAll(/⛁ ~(\d+) tok in/g)].map((m) => Number(m[1]));
  console.log("D tok in ทุก step:", JSON.stringify(tokMatch));
  const step1 = tokMatch[0] ?? null;
  check(
    "step-1 input ≤ 2,200 tok (เดิม ~3,951 · รวม SESSION FOCUS ~260 tok ที่ AFFECT LLM สั่งใส่)",
    step1 !== null && step1 <= 2200,
    "step1=" + step1,
  );

  // file_read หน้า 8,000
  check("อ่านไฟล์ big.txt ได้", /file_read/.test(logs), logs.slice(0, 600));
  check(
    "file_read คืนหน้า ๆ (บอก chars x-y of N)",
    /chars \d+-\d+ of \d+/.test(logs),
    logs.slice(0, 800),
  );
  check(
    "หน้าแรก = 8,000 ตัวอักษร (ไม่ใช่ 20,000)",
    /chars 0-8000 of/.test(logs),
    logs.slice(0, 800),
  );
  check("ไม่มีการอ่าน 20,000 ตัวอักษรต่อหน้าแล้ว", !/chars 0-20000 of/.test(logs), logs.slice(0, 800));
  check(
    "inject บล็อกโปรเจกต์ (อยู่ที่ไหน)",
    /project context injected/.test(logs),
    logs.slice(0, 600),
  );
  check(
    "กฎของ scope A (ที่เขียนไว้) ถูก inject ในโปรเจค A",
    /AGENTS\.md injected/.test(logs),
    logs.slice(0, 600),
  );
  check(
    "agent ไม่หลุดไปหาไฟล์ของ data dir",
    !/agent_workspaces\.json/.test(logs),
    logs.slice(0, 1200),
  );

  await shot(SHOTS + "r13-token.png");
}

// ================================================================ F. รันจริงใน scope B (ไม่เห็นของ A)
{
  const id = projBChatId;
  if (id) {
    await evaluate(
      `window.__thaiStore.selectSession(${JSON.stringify(id)}); await new Promise(r => setTimeout(r, 800)); return 1;`,
    );
    const wsOfChat = await evaluate(
      `return window.__thaiStore.sessionWorkspaceId(${JSON.stringify(id)});`,
    );
    check("แชทของโปรเจค B ผูกกับ scope B จริง", wsOfChat === projBId, `ws=${wsOfChat} expect=${projBId}`);
    const sent = await evaluate(
      `return await window.__r13.send("อ่านไฟล์ hello-b.txt ในโปรเจกต์นี้ แล้วพิมพ์เนื้อหาที่อ่านได้ทั้งหมดออกมา");`,
    );
    check("ส่งคำถามในโปรเจค B ได้", sent === "sent", String(sent));
    const snap = await waitDone(id, 1, 420);
    const ans = answersOf(snap);
    const logs = logsOf(snap);
    console.log("F answer:", ans.slice(0, 500));
    check(
      "โปรเจค B อ่านไฟล์ของตัวเองได้",
      ans.includes(MARKER_B_FILE),
      ans.slice(0, 300),
    );
    check(
      "โปรเจค B ไม่เห็น marker ของโปรเจค A",
      !ans.includes(MARKER_A) && !logs.includes(MARKER_A),
      ans.slice(0, 300),
    );
    check(
      "กฎของ scope B ถูก inject (ของตัวเอง ไม่ใช่ของ A)",
      /AGENTS\.md injected/.test(logs),
      logs.slice(0, 600),
    );
    // หลังรันจริงใน B → ไฟล์ state ของ B ต้องอยู่แค่ scope ของ B (ไม่มี marker ของ A)
    const scopeBDir = path.join(PROJECTS, scopeKeyOf(PROJ_B));
    const bFiles = existsSync(scopeBDir) ? readdirSync(scopeBDir) : [];
    check(
      "หลังรันในโปรเจค B มี scope dir ของ B บนดิสก์ (แยกจาก A)",
      existsSync(scopeBDir),
      scopeBDir,
    );
    check(
      "ไฟล์ใน scope ของ B ไม่มี marker ของ A",
      !bFiles.some((f) => {
        try {
          return readFileSync(path.join(scopeBDir, f), "utf8").includes(MARKER_A);
        } catch {
          return false;
        }
      }),
      JSON.stringify(bFiles),
    );
    await shot(SHOTS + "r13-isolation.png");
  }
}

// ---------------------------------------------------------------- cleanup
{
  // ลบ marker ออกจาก scope A (คืนสภาพเดิม)
  await evaluate(`return await window.__r13.invoke("set_agents_rules", { ws: "ws-default", content: "" });`);

  try {
    rmSync(BIG, { force: true });
  } catch {
    /* ignore */
  }
  check("ลบไฟล์ทดสอบแล้ว", !existsSync(BIG), BIG);

  const cleaned = await evaluate(`
    window.confirm = () => true;
    const ids = ${JSON.stringify(createdIds)};
    for (const id of ids) {
      const it = window.__r13.itemById(id);
      if (it) {
        const del = it.querySelector('.icon[title="ลบ"]');
        if (del) { del.click(); await new Promise(r => setTimeout(r, 900)); }
      }
      if (window.__r13.sessionIds().includes(id)) {
        try { window.__thaiStore.deleteSession(id); } catch (e) { /* ignore */ }
        await new Promise(r => setTimeout(r, 300));
      }
    }
    return window.__r13.sessionIds();
  `);
  const left = (cleaned ?? []).filter((x) => createdIds.includes(x));
  check("ลบแชทที่สคริปต์สร้างหมดแล้ว", left.length === 0, `left=${JSON.stringify(left)}`);

  const remaining = await evaluate(`return window.__r13.sessionIds();`);
  console.log("sessions after cleanup:", (remaining ?? []).length);
}

// คืน settings เดิมของผู้ใช้
await evaluate(
  `return window.__thaiStore.updateSettings(${JSON.stringify({
    temp: origSettings?.temp ?? null,
    maxSteps: origSettings?.maxSteps ?? 12,
    mode: origSettings?.mode ?? "research",
    model: origSettings?.model ?? "",
    workspaceId: origSettings?.workspaceId ?? null,
    planMode: false,
    specMode: false,
    affectModel: origSettings?.affectModel ?? "",
  })});`,
);
await sleep(400);
const after = await evaluate(`return window.__r13.settings();`);
console.log("settings หลังคืน:", JSON.stringify(after));
check(
  "คืน settings เดิมของผู้ใช้แล้ว",
  after?.maxSteps === origSettings?.maxSteps &&
    after?.affectModel === (origSettings?.affectModel ?? "") &&
    after?.workspaceId === (origSettings?.workspaceId ?? null),
  JSON.stringify(after),
);

// คืน registry เดิม + ลบโปรเจค B จำลอง + scope dir ของ B
try {
  if (registryBackup) writeFileSync(REGISTRY, registryBackup);
} catch {
  /* ignore */
}
rmSync(PROJ_B, { recursive: true, force: true });
rmSync(path.join(PROJECTS, scopeKeyOf(PROJ_B)), { recursive: true, force: true });
check("ลบโปรเจค B จำลอง + scope dir ของ B แล้ว", !existsSync(PROJ_B), PROJ_B);
check(
  "คืน registry โปรเจคเดิมแล้ว",
  registryBackup ? readFileSync(REGISTRY).equals(registryBackup) : !existsSync(REGISTRY),
  REGISTRY,
);

cdp.close();
if (child) child.kill();
const failed = results.filter((r) => !r.ok);
console.log(`\nผ่าน ${results.length - failed.length} · ไม่ผ่าน ${failed.length}`);
process.exit(failed.length ? 1 : 0);
