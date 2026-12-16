/**
 * test-smoke.js — smoke test ฝั่ง server (HTTP surface จริง, ไม่ต้องใช้เครดิต)
 *
 * ตรวจ:
 *   1) GET /            → 200 + หน้า UI
 *   2) GET /api/models  → 200 + JSON ที่มีรายการโมเดล
 *   3) GET /ไม่รู้จัก    → 404 (กัน handler รั่วลงไปเจอ 404 ตอน POST ทำงาน)
 *   4) POST /api/ask ที่ไม่มี task → 400 (guard ของ input ทำงาน)
 *   5) ทุก route ที่ไม่รู้จักต้องเป็น 404 ไม่ใช่ 500/หลุด
 *
 * หมายเหตุ: ใส่ key ปลอมเป็น env เพราะ /api/models เป็น public endpoint ของ OpenRouter
 *           → ไม่ต้องใช้เครดิตจริง และไม่ยิง LLM ใน test นี้เลย
 *
 * exit code: 0 = ผ่าน / 1 = ไม่ผ่าน
 */

require("./test-env.js");
process.env.AGENT_NO_AUTH = "1"; // v16: smoke ไม่ทำ login — ปิด auth ให้ /api/* เดินเลย

const { fork } = require("node:child_process");
const path = require("node:path");

const offline = process.argv.includes("--offline");
const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok });
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
}

// A child reports its own assigned port, so this test cannot hit another server.
const child = fork(path.join(__dirname, "smoke-server.js"), offline ? ["--offline"] : [], {
  cwd: path.resolve(__dirname, ".."), windowsHide: true,
});
process.once("exit", () => child.kill());
const finish = code => process.exit(code);

(async () => {
  const BASE = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("server startup timeout")), 20000);
    child.once("error", reject);
    child.once("exit", code => reject(new Error("server exited: " + code)));
    child.once("message", url => { clearTimeout(timeout); resolve(url); });
  });
  console.log("  server boot: OK", offline ? "(offline model fixture)" : "(live model list)");

  // 1) หน้า UI
  const page = await fetch(`${BASE}/`);
  const html = await page.text();
  check("1 GET / → 200 + หน้า UI", page.status === 200 && html.includes("<title>Vyn Agent</title>") && html.includes('href="/agent.svg"'),
    "status=" + page.status);

  const logo = await fetch(BASE + "/agent.svg");
  check("1b GET /agent.svg", logo.ok && logo.headers.get("content-type") === "image/svg+xml" && (await logo.text()).includes("<svg"));

  // 2) รายการโมเดล
  const mr = await fetch(`${BASE}/api/models`);
  const mj = await mr.json();
  check("2 GET /api/models → 200 + มีโมเดล", mr.status === 200 && Array.isArray(mj.models) && mj.models.length > 0 &&
    (!offline || (mj.models[0].id === "fixture/model" && mj.models[0].tools && mj.models[0].free)),
    `status=${mr.status} models=${mj.models ? mj.models.length : "?"}`);

  // 3) route ที่ไม่รู้จัก
  const nr = await fetch(`${BASE}/definitely-not-a-route`);
  check("3 route ไม่รู้จัก → 404", nr.status === 404, "status=" + nr.status);

  // 4) POST /api/ask ที่ไม่มี task → 400
  const ar = await fetch(`${BASE}/api/ask`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}),
  });
  check("4 POST /api/ask ไม่มี task → 400", ar.status === 400, "status=" + ar.status);

  // 5) POST /api/ask ที่ body มั่ว → ต้องไม่ 500
  const br = await fetch(`${BASE}/api/ask`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: "{not json",
  });
  check("5 POST /api/ask body มั่ว → 400 (ไม่ใช่ 500)", br.status === 400, "status=" + br.status);

  const failed = results.filter((r) => !r.ok);
  console.log("\n===== สรุป =====");
  console.log(`ผ่าน ${results.length - failed.length}/${results.length}`);
  if (failed.length) {
    console.log("FAIL:");
    failed.forEach((f) => console.log("  - " + f.name));
    finish(1);
  }
  console.log("ทุกข้อผ่าน ✓");
  finish(0);
})().catch((e) => {
  console.error("FATAL ใน smoke test:", e && e.stack ? e.stack : e);
  process.exit(1);
});
