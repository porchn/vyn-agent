# 🗺️ AGENT-ROADMAP.md — สิ่งที่มี / จะทำ / ต้องระวัง (กันลืม)

> อัพเดต: 2026-10-25 · สถานะ: Engine v2 พร้อมใช้ · เป้าหมาย: "Compounding Agent" — ความฉลาดสะสมอยู่ใน **harness** ไม่ใช่โมเดล
> หลักคิดเดิมของโปรเจ็คต์: zero-dependency Node.js (ไม่มี npm install) · token thrift (⛁) · model-agnostic (เปลี่ยนโมเดลจาก dropdown)

### Security hardening (2026-10-25)
- Server bind เฉพาะ `127.0.0.1`; workspace membership ตรวจทุก route และสมาชิกถูกจำกัดไว้ใต้โฟลเดอร์ส่วนตัว
- File tools ปฏิเสธ symlink; `web_fetch` ตรวจ IP ทุก redirect และ pin DNS address ตอนเชื่อมต่อ
- `run_command`/custom tools admin-only; คำสั่งยังทำงานด้วยสิทธิ์ OS ของ server จึงไม่ใช่ sandbox
- `check-key.js` ไม่เขียนทับ `.openrouter_key` เว้นแต่เรียกด้วย `--write`

---

## 1. สิ่งที่ทำแล้ว (ปัจจุบัน — Engine v2)

| ส่วน | รายละเอียด |
|---|---|
| `research-agent.js` | agentLoop เดียวทั้ง orchestrator/sub-agent · retry 4 ครั้ง (401/403/402 = Fatal ไม่ retry) · streaming SSE (`callLLMStream` + `makeSSEAccumulator`, onDelta(null) = ล้างข้อความค้าง) · tool calls ขนาน (Promise.all) + dedupe cache ต่อ run (`↻ cached`) · trimToolResults (เก็บเต็ม 2 ชุดล่าสุด เก่าหั่น 300 chars) · token log ⛁ in/out/total (ใช้ usage จริงจาก stream ถ้าได้) |
| Tools (11 ตัว) | web_search (OpenRouter `:online`) · web_fetch (http/https, stripHtml, fetchMaxChars) · get_datetime · calculator · js_eval (child_process sandbox 5s, tempdir ล้างตัวเอง) · file_read (โปรเจ็คต์เท่านั้น, แบน .openrouter_key/node_modules/.git) · file_write (เฉพาะ `reports/`) · memory_save/recall (`.agent_memory.json`, key≤50) · research_subagent (depth limit 1, งบ fetch 2600) |
| `server.js` | loopback 127.0.0.1:8787 · key โหลดก่อน listen · auth + workspace owner checks ทุก route · POST /api/ask SSE · validate {model,temp,maxSteps,history} · body history ≤8 ข้อความ × 1200 chars |
| `ui.html` | sessions sidebar (30 อัน, ค้นหา/ลบ✕/rename dblclick/export .md) · streaming bubble + Stop ⏹ + copy · chips activity: ⚡steps 🔍 🌐 👥 ⛁tok ⚠errors · settings temp/maxSteps (persist localStorage `ra_set`) |
| Memory | `.agent_memory.json` + preload "Known memory keys" ใน system prompt (orchestrator เท่านั้น) |
| Tests | test-mock.js (multi-agent + error self-recovery) · test-server-mock.js (SSE stream mock + 200/429 guard) — ผ่านทั้งคู่ |

## 2. ปัญหาที่รู้ตัวตอนนี้ (ต้องจำ!)

- 🔴 **HTTP 402 Insufficient credits** — แพ็ค `:online` ของ OpenRouter (web_search) **มีค่าใช้จ่าย**: key free-tier ของ user ยิง search ไม่ได้ (web_fetch ยังทำงานปกติ — raw.githubusercontent.com จ่ายใช้ต่าง ๆ แทนได้)
- 🟡 Free provider (Nvidia) พลิก **502 transient** — retry ทนอยู่แล้ว (1s/2s/4s/8s)
- 🟡 **Agent ไล่ 404 repo-name 45 ครั้ง** (ทดสอบค้น "Alita" จริง ใช้ 77k tok 12 steps) — ไม่มีกฎ "ห้ามเดา URL ซ้ำ/เดาชื่อ repo อึกครั้ง"

## 3. Main Idea: "Compounding Agent" — 3 วงจรสะสม

**หลัก:** Failures → กฎ, ความต้องการ → tool ถาวร, งาน → checklist. โมเดลเปลี่ยนได้ ของสะสมไม่หาย

> 🎯 **ตัวกระตุ้น (SPARK)** ถูกฝังใน agent แล้ว (v12): `SPARK_RULES` ต่อท้าย system prompt ทุก run (orchestrator เท่านั้น) พูดถึง "ทุก run ต้องทำให้ run ถัดไปดีกว่า" + แนว 3 วงจร (อ่านกฎ playbook ก่อน / ของที่จะเจอซ้ำสร้างเป็น tool_create / pattern สำเร็จบันทึก memory_save) + จูงใจจ่ายโทเค็นต่ำ เพื่อวงจรคุ้มทุน — ดู project-history.md เวอร์ชัน 12

### วงจร 1: Failure → Rule (Playbook) — ✅ เสร็จแล้ว (2026-10-25, version 9)
Implementation (ตามแผนที่ user อนุมัติ "ทำเลย"):
- [x] `agent-events.jsonl` — append-only event log ต่อ run: {runId, ts, task, steps, tools, outcome, errors[], tok, model}. cap 500 บรรทัด (ใน agentLoopCore + learnFromRun)
- [x] `agent_playbook.json` — {id, rule, tag, usageCount, lastSeen} cap 50 — รองรับ 3 กลไก: bump/dedupe/drop น้อยสุด-เก่าสุด
- [x] Reflector (1 LLM call เท่านั้น, เฉพาะ run ที่มี error): reflectOnRun → "TAG: กฎ 1 บรรทัด" → scrub ทุกจุด (sk-or-***)
- [x] Curator (โค้ดเท่านั้น ไม่ใช้ LLM): dedupe ด้วย Jaccard ≥0.6 + bump usageCount ถ้าซ้ำ — กัน playbook บวม
- [x] `loadPlaybookForTask(task)` — คัด 5 กฎหัวสุดเกี่ยว (overlap × usage × freshness) inject ≤400 tok เฉพาะ system prompt orchestrator
- [x] Seed rules: (a) 402 `:online` → เปลี่ยน web_fetch raw.githubusercontent/wiki แทน (b) 404 URL เดา → stop guessing ใช้ web_search หาก่อน (c) 502/429 → 3 รอบติดให้เสนอเปลี่ยนโมเดล
- [x] UI: chip “📓 playbook N rules.” คลิกเห็น popover กฎรายตัว + refresh หลังทุก run + GET /api/playbook
- [x] CLI: `node research-agent.js --playbook`
- [x] Tests: test-playbook.js 15 asserts — event/กฎใหม่/dedupe-bump/system prompt รับกฎครั้งถัดไป/scrub secret (mock world, isolation ผ่าน env; แก้ addRule bug และแล้ว)

### วงจร 2: Need → Tool (Self-extending tools) — ✅ เสร็จแล้ว (2026-10-25, version 11) ต้นแบบ: Alita + Voyager
- [x] Agent ขาด tool → เรียก `tool_create` (name/description/code/test_args/params) → เขียน `tools/<ชื่อ>.js` + **ทดสอบรันจริงก่อนลงทะเบียน** (timeout 10s, ต้อง print JSON ตาม contract ไม่งั้น reject ทั้งชิ้น; ล้มเหลว = ลบไฟล์ + ส่ง error กลับให้ลองใหม่)
- [x] `skills/index.json` (cap 30, evict lowest-calls) + `GET /api/skills` + badge 🧱 ใน UI; โหลดเป็น spec ปกติเข้า getTools() ทั้ง research/code และ **live-spec injection** — register แล้วใช้ได้ทันทีใน run เดียวกัน (ctx.toolsRef)
- [x] กันรั่ว: ชื่อ regex ^[a-z][a-z0-9_]{2,29}$ + ห้ามชน built-in + code ≤10k + ห้ามพูดถึงไฟล์ key/playbook/events
- [x] Test: test-tools.js 13 asserts (GOOD=register+live+persist+calls, BAD=reject+rm+playbook เรียนกฎ [tools], BUILTIN ถูก block) — suite รวม 6 ไฟล์ 74 asserts ผ่านหมด

### วงจร 3: Task → Eval (Checklist ต่อชิ้นงาน) — ✅ เสร็จแล้ว (2026-10-25, version 14) ต้นแบบ: กระบวนการ mini-SWE-agent + SWE-bench
- [x] งานสำเร็จ (outcome ok + **≥3 steps** + ใช้ tool) → Eval curator 1 LLM call → format `PATTERN: keywords | CHECK: step1; step2; step3` → บันทึก `agent_evals.json` (cap 20, evict usage ต่ำสุด)
- [x] Dedupe code-only (Jaccard keywords ≥0.5 → bump usageCount ไม่สร้าง entry ใหม่) + keywords แยก regex รองรับไทย `[a-zA-Z0-9\u0E00-\u0E7F]{2,}`
- [x] Inject งานคล้ายกันถัดไป: intersection คำ ×10 + usageCount → top ≤3 ในงบ ~300 tok ต่อท้าย playbook injection (orchestrator เท่านั้น) + log `🎯 eval hints injected`
- [x] Off switch สด ๆ: `AGENT_NO_EVALS=1` (อ่าน process.env ทุกครั้ง → toggle runtime ได้ ใช้ใน mock tests เดิมทั้ง 5 ไฟล์) + CLI `--evals` + `GET /api/evals` + badge 🎯 ใน UI
- [x] KPI เริ่มได้จริง: `evalSummary()` สรุป ok runs + avgTok/run (ต่อยอด KPI 📉 tokens/งานสำเร็จ — ให้วัดผลของ eval ว่าลด token ลงจริง); test-evals.js 8 asserts (สร้าง eval/reflector แม่นยำ 1 ครั้ง/inject hints/dedupe bump/งานสั้นข้าม/off switch ปิดจริง)
- [x] คิวงาน: task queue ลึก 1 ใน server.js แทนการ 429 ทันที (SSE event `queued` + chip ⏳ ใน UI + guard `if (!res.headersSent)` กัน ERR_HTTP_HEADERS_SENT เมื่อ runTask ซ้อนกัน); คิวเต็ม (2 ชิ้น) ยัง 429 พร้อมข้อความ

### Code Mode (ทำ Agent เขียนโค้ดเล็มงบ — ไม่พึ่งพาโมเดลแพง — SWE-agent ACI philosophy)
- [ ] `run_command` (cwd โปรเจ็คต์, timeout 15s, sandbox จะแชร์จาก js_eval)
- [ ] `file_read(path, offset, limit)` แบบมีบรรทัดเลข + `grep(pattern, path, include)` (ใช้ Node fs เดินไฟล์เอง)
- [ ] `edit(path, oldString, newString)` exact-match (match ไม่พบ = fail อย่าเขียนทั้งไฟล์ เหมือน ACI ของ SWE-agent)
- [ ] Rule: “แก้แล้วต้องรันจริง — ห้ามบอก “เสร็จ” โดยไม่มี evidence”(verification gate) + critic pass (LLM รอบ 2 ว่าเป็น reviewer)
- [ ] อ่าน/guard AGENTS.md ของโปรเจ็คห้ามิ่งชิง (project rule injection)

## 4. ⚙️ กติการันตีของทุกวงจร (กันตัวเองพัง)
1. playbook inject **≤5 กฎ × ~80 tok** — เกินให้ unique usageCount นำ (never添 open-end)
2. Reflector เพิ่ง 1 call/task (give up power) — ห้ามวนๆ reflective loop กิน token เปลา
3. Curator ต้อง **โค้ด string-match** — ไม่ใช้ LLM (กัน cost บวม)
4. event log = **append-only** + ตัดเก่าตาม cap — ห้ามโหลดทั้งไฟล์เข้า context ทุก run
5. Rule ที่ไม่นำไปใช้ ≥2 run → ติด flag อบตาด (เข้าไม่ แสดงผลเียขนิด)
6. ห้ามบันทึก key/secret/password ลง event/playbook (sanitize ก่อนเขียน)
7. ทุกไฟล์ state ใหม่ต้องเข้า `\.gitignore` (agent-events.jsonl, agent_playbook.json, .agent_memory.json, .openrouter_key, reports/*)

## 5. ขั้นตอนต่อต้องลอง features เพิ่ม (idea bank, ทำทีหลังได้)
- [x] Progressive disclosure: **skills โหลดรายละเอียดเมื่อถูก trigger** (มาจาก Anthropic Skills / OpenHands) — ✅ รอบ 10 (2026-11-22): skill ที่ตรงงานโหลด schema เต็ม · ที่เหลืออยู่ใน `SKILL CATALOG` (1 บรรทัด/skill) + tool `skill_load` ที่โหลดเต็มแล้ว**ใช้ต่อใน run เดียวกัน** (live-spec) — คู่ Rust `skills.rs` ↔ JS `research-agent.js`
- [x] Spec-driven task แบบ Kiro (requirements → design → tasks) สำหรับงานเขียนโปรแกรมใหญ่ — ✅ รอบ 10: ปุ่ม `📐 สเปก` + `SPEC_RULES` (REQUIREMENTS 2-5 → DESIGN 2-5 → TASKS 3-8 → `save_plan` ครั้งเดียว → รออนุมัติ) · ใช้ event `plan` เดิม ไม่เพิ่ม event type
- [x] Streaming tool-output (เราแสดงแค่ answer ล่าว) — ✅ รอบ 10: ทุก tool ที่จบจะ emit log `  ← {tool}: {preview}` (1 บรรทัด ≤240 ตัวอักษร) ผ่าน event `log` เดิม
- [ ] DOM/perplexity อยากซื้อ/หาประกาย code search API อิสระ (ตอนติ้งจาก credits หมด) — **ยังไม่ทำ** (ต้องซื้อบริการ)
- [x] **AFFECT ชั้น LLM**: ให้โมเดลตัดสินใจเรื่องอารมณ์/คำขอแทน regex — ✅ รอบ 11 (2026-11-26): จับคำด่าแบบอ้อมค้อมที่ word list จับไม่ได้ · แยก "บ่น" ออกจาก "ขอแก้บั๊กนี้" ได้ · fallback เป็น regex อัตโนมัติเมื่อ LLM พัง/ช้า · cache SHA-256 ในเครื่อง · ตั้ง `affectModel` แยกได้ (ว่าง = โมเดลหลัก) — คู่ Rust `affect_llm.rs` ↔ JS `affect-llm.js`
- [x] **Agent context awareness (รอบ 12 — 2026-11-28)**: agent รู้ว่า **ทำอะไรอยู่ · อยู่โปรเจกต์ไหน · อะไรค้าง** — บล็อก `== PROJECT ==` (ชื่อ/โฟลเดอร์/ไฟล์ระดับบน) + `== SESSION GOAL & PENDING WORK ==` (เป้าหมาย + งานค้าง + สถานะ) แทรก system prompt ทุกรอบ → บ่นว่า *"ยังทำงานไม่ได้"* แล้ว **ทำต่อ** ไม่ถามว่าอยู่โปรเจกต์ไหนอีกต่อไป · AFFECT v2 คืน `goal`/`pending`/`done` (อ่านจากประวัติแชทหัว 3 + ท้าย 12 · ไม่มี ledger) · `file_read` แบ่งหน้าได้ (`offset`/`limit`) · loop guard เตือนเมื่อยิง tool+path เดิมซ้ำเกิน 3 ครั้ง — คู่ Rust (`affect.rs`/`affect_llm.rs`/`exec.rs`/`prompt.rs`) ↔ JS (`affect.js`/`affect-llm.js`/`research-agent.js`)
- [ ] **วัดความฉลาดจริง**: รัน benchmark งานจริง 20 งานในโปรเจกต์นี้ + วัด (ผ่าน/ครั้ง, token, เวลา, จำนวนครั้งที่ต้องแก้มือ) — ต่อจากรอบ 11 (ตอนนี้รู้แค่ว่า "กรอบฉลาดพอแล้ว แต่ความฉลาดยังติดที่โมเดล")

## 6. ทดสอบเมื่อทำวงจร (ยังต้องทำเมื่อ implement แต่ละอัน)
- mock: (a) push event → jsonl เพิ่มถูกบรรทัด (b) run มี error → regen shot playbook ใหม่จริง: (b2) rule 402 ถูกแทรก tag provider/402 (c) run ซ้ำใน system prompt มี rule จริง (d) dedupe: run เดิมไม่สร้าง rule ซ้ำ (e) UI แสดง playbook chips
- จริง: (ให้ user เทสไอ้มันเมื่อ key กลับมาเส้น :online ทำงานได้ / ทดสอบเฉพาะ file tools กับ run_command โดยไม่ต้อง network)

## 7. ข้อมูลอ้างอิง (หลักการที่ฉุดมาใช้)
| โปรเจ็คต์ | หลักการ | ลิงก์ |
|---|---|---|
| Alita (Princeton 2025) | minimal agent + สร้าง MCP tools เอง + distill ใช้ซ้ำ | arxiv.org/abs/2508.08636 |
| ACE (Stanford 2025) | playbook + Generator/Reflector/Curator + delta update ไม่ทำ fine-tune | arxiv.org/abs/2510.04618 |
| Voyager (2023) | automatic curriculum + skill library + iterative prompting | arxiv.org/abs/2305.16291 |
| SWE-agent (2024) | ACI design: ปิดทางทำพลาดใน tool + compress view | arxiv.org/abs/2405.15793 |
| OpenHands | event stream + condenser + microagents (keyword-trigger) | github.com/OpenHands/OpenHands |
| Letta/MemGPT | แยก main context/external memory, self-editing | github.com/letta-ai/letta |
| Claude Code/Cursor/Cline (2026 survey) | checkpoint/rollback, plan mode + approve, AGENTS.md rules, cost badge — มาตรฐานของ agent ที่ "ใช้งานจริงจูงใจ" | (web research v15) |

## 8. ความสะดวกในการใช้งาน (Tier 1) — ✅ เสร็จรอบเดียวกับ v15 (2026-10-25)
- [x] 🖥 Desktop shell: **เวอร์ชัน Rust (Tauri v2)** ใน `desktop/` แทน shell แบบ VBS/Edge เดิม (ลบ `agent-app.vbs` แล้ว) — native window, IPC แทน SSE, UI เขียนใหม่ React+TS
- [x] 🔒 Checkpoints + diff review: snapshot อัตโนมัติก่อน file_edit/file_write/run_command → UI 🔒 ดู diff แยกสี + ย้อนกลับ (30 ก้อนล่าสุด, `AGENT_NO_CHECKPOINTS=1` ปิด)
- [x] 📋 Plan mode: ปุ่ม 📋 → research-only → SSE การ์ดแผน → ปุ่มอนุมัติใน UI → `plan_done` ทีละขั้น
- [x] 📝 AGENTS.md: กฎผู้ใช้บังคับก่อน อ่านทุก run — UI แก้ได้ผ่านปุ่ม 📝 (ไม่ต้องแตะไฟล์)
- [x] ⛁ cost/context badge: token ที่ใช้ vs % context window ของโมเดลที่เลือก
- [x] Crash guard: `uncaughtException`/`unhandledRejection` + double-end guard — LLM timeout/บั๊กเล็กไม่ปิด server อีก

**เหลือใน idea bank (Tier 2):** auto-compaction ใกล้ context limit · hooks (ตรวจแบบ deterministic หลัง edit) · permission matrix allow/ask/deny · git auto-commit boundary · `-p` headless one-shot JSON mode · MCP client (stdio JSON-RPC)

## 9. ระบบสมาชิก + พื้นที่ทำงาน + worktrees (v16) — ✅ (2026-10-25)
- [x] 🧑‍💼 ระบบสมาชิก: scrypt hash + session cookie HttpOnly 7 วัน + setup ครั้งแรก + login rate-limit (5→30s) + admin จัดการสมาชิกผ่านปุ่ม 👤 (`AGENT_NO_AUTH=1` ปิด)
- [x] 📦 Workspaces: 📁 เลือกโฟลเดอร์โปรเจค → tool ทั้งหมด + checkpoint ทำงานตามพื้นที่ที่เลือก (registry `agent_workspaces.json`, ws-root seed)
- [x] 🌿 Git worktrees: สร้าง/ลบ worktree (กิ่งแยกทดลอง) จากปุ่ม 🌿 + auto-ลงทะเบียนเป็น workspace
- [x] 🗂 Tree/file explorer: ต้นไม้ไฟล์ lazy-load + preview ไฟล์ (≤120KB) + path escape guard
- [x] 🧪 Run panel: ผล run_command (cmd/exit/ms/output) ไหลผ่าน SSE event `run` → <details> ใน activity card
- [x] per-run root ใน agent: ctx.root + rootOf() + tools รับ ctx + checkpoint rec.root (เทส test-workspace ยืนยันแก้ไฟล์ลง workspace จริง)

## 10. ระบบสมาชิกจริง (v17) — ✅ (2026-10-25)
- [x] 🧑‍💼 สมัครสมาชิกเอง: หน้าเดียวกับ login (3 โหมด setup/login/register) — บัญชีใหม่เป็น member, admin จัดการต่อที่ 👤
- [x] เข้าสู่ระบบด้วยชื่อ **หรืออีเมล** + session persistent (`agent_sessions.json`) — restart server แล้วยังล็อกอินอยู่
- [x] 👤 โปรไฟล์: แก้ชื่อ/อีเมล (session ตามทันที) + เปลี่ยนรหัสผ่าน (verify รหัสเดิมก่อน, scrypt re-hash)
- [x] 🔑 key ส่วนตัวต่อสมาชิก: นำเข้า OpenRouter key ของตัวเองผ่าน UI (เก็บฝั่ง server ไม่เด้งกลับ — โชว์แค่ `…last4`); run ของใครใช้ key ของคนนั้น ไม่มี key → ใช้ key หลักของเครื่อง
- [x] 📦 โปรเจคต่อสมาชิก: workspace มี `owner` — สมาชิกเห็น/ลบได้แค่ของตัวเอง (+ws-root ใช้ร่วม), admin เห็นทั้งหมด
- [x] เทส: test-member.js 26 asserts (register/dup/profile/password/key mask/ownership filter/run ใช้ key ของตัวเอง)

**เหลือใน idea bank:** 🔑 ลืมรหัสผ่าน (reset code / อีเมล — ผู้ใช้เลือกข้ามไว้ก่อน) · auto-compaction · hooks · permission matrix · git auto-commit boundary · `-p` headless · MCP client

## 11. 🔒 แยก state ต่อโปรเจค + 🪙 token diet (รอบ 13) — ✅ (2026-11-29)
- [x] 🔒 scope ต่อโปรเจค: `scope_key(root) = basename + md5(path)[0..8]` → `<data_dir>/projects/<scope>/` — AGENTS.md · memory · playbook (กฎที่เรียนรู้) · eval checklist **แยกกันจริง** (seed rule ยังอยู่ทุก scope)
- [x] 📝 AGENTS.md 2 แหล่ง: ไฟล์จริงของโปรเจค (`<root>/AGENTS.md`) + ไฟล์ที่แอปเขียนผ่านปุ่ม 📝 (แยกต่อ scope · ไม่แตะ repo ผู้ใช้) + migration แบบครั้งเดียวทั้งระบบ (ของเดิมไม่หาย แต่ไม่รั่วข้ามโปรเจค)
- [x] 📁 root ของ default workspace = `<data_dir>/general` (เดิม root = data dir ทั้งก้อน → agent เห็นไฟล์ทุกโปรเจค)
- [x] 🪙 token diet: tool schema 2,262 → **1,016 tok** (ตัด `get_datetime` · ย่อ description) · system prompt แยก research/code · ตัด `Active project workspace` · `== PROJECT ==` 40→20 ไฟล์ · `file_read` 20,000→**8,000**/หน้า · trim tool 300→200 · หน้าต่าง AFFECT ท้าย 12→8
- [x] 🧪 เทส: cargo 159 · JS 13 ชุด · parity-check (tool description ทุกตัว + ค่าคงที่ + scope) · verify-round13 บนแอปจริง **ผ่าน 34/34**
- [x] 📊 วัดจริงบนแอป: step-1 input **1,902 tok** (ไม่มี session focus) / **2,157 tok** (มี) เทียบเดิม ~3,951 · `file_read` หน้าแรก 8,000 ตัวอักษร · รันจริงในโปรเจค B อ่านไฟล์ของ B ได้และไม่เห็นกฎของ A

**เหลือใน idea bank:** benchmark 20 งานจริง · SQLite hybrid DB · multi-user auth เต็มรูปแบบ · CI + code signing · ติดตั้ง Docker sandbox ให้ `run_command` ใช้ได้จริง

## 12. 🔗 โมเดลเดียว — AFFECT ใช้โมเดลหลักเสมอ (รอบ 14) — ✅ (2026-12-06)
- [x] ❌ ตัด dropdown "โมเดลอ่านอารมณ์" ออกจาก UI ทั้งแอปเดสก์ท็อป + `ui.html` — ผู้ใช้ไม่ต้องเลือกโมเดลที่สอง (ตรรกะเดิม: งาน AFFECT ยังแยกเป็น 1 call แยก เหมือนเดิม)
- [x] 🔗 AFFECT ใช้โมเดลของ run นั้นเสมอ (Rust `cfg.model` / JS `CONFIG.model`) · ตัด `Config.affect_model` · `QueuedRun.affect_model` · พารามิเตอร์ `ask(affect_model)` · `warn_main_model_once`
- [x] 🧠 goal ไม่หายแล้ว: `fallback_goal(prepared, current)` ดู **ข้อความล่าสุด** ด้วย (แชทใหม่ไม่มีประวัติ → เดิม goal ว่าง → ไม่มี `SESSION FOCUS`) · ประวัติที่มี anchor เก่ายังชนะข้อความล่าสุด
- [x] 📊 วัดจริง (`desktop/tools/measure-affect-main-model.mjs`): โมเดล reasoning `nemotron` ตอบ JSON ครบทั้ง 3 เคส ใช้เวลา **7.3–13.4 วิ/ข้อความ** → รวมโมเดลได้จริง
- [x] 🧪 เทส: cargo **162** · JS 13 ชุด · `tsc --noEmit` exit 0 · parity-check +20 จุด (ไม่มี `affectModel` ที่ไหนเลย · โมเดลเดียวทั้ง 2 ฝั่ง) · verify-round14 บนแอปจริง

**ทางเลือกที่ยังไม่ทำ (รออนุมัติ):** ข้ามการยิง AFFECT เมื่อ regex มั่นใจว่าเป็นคำขอชัดเจน → เร็วขึ้นอีก (แต่เปลี่ยน "วิธีทำงาน" ที่ผู้ใช้เลือกไว้)

**เหลือใน idea bank:** benchmark 20 งานจริง · SQLite hybrid DB · multi-user auth เต็มรูปแบบ · CI + code signing · ติดตั้ง Docker sandbox ให้ `run_command` ใช้ได้จริง

---

## 13. 🧩 มอบงานย่อย — main แตกงาน → sub ทำ → main ตรวจ (รอบ 15 เฟส 1) — ✅ (2026-12-08)
- [x] 📐 สเปก v2 + แผน: `docs/superpowers/specs/2026-12-08-main-sub-delegation-design.md` · `docs/superpowers/plans/2026-12-08-main-sub-delegation.md`
- [x] 🧪 วัดก่อนแก้: fixture 3 งาน (F1 แก้บั๊ก · F2 เพิ่มฟีเจอร์ · F3 หาไฟล์) + `desktop/tools/verify-round15.mjs` (CDP) → **baseline ผ่าน 14/14** (F1 15,511 in / F2 26,444 in / F3 4,457 in · รวม ~46.4k tok)
- [x] 🧱 โมดูลใหม่ `agent/delegate.rs`: `parse_accept` · `check_scope` · `run_machine_check` · `SubTask` (cap scope 5 / accept 4) · `Delegated` + `VerifyStatus` · `build_report` (8 เทสต์)
- [x] 🧠 prompt 2 ชุด (`DELEGATE_RULES` · `SUB_RULES`) + system prompt คู่งานของ sub (วัดจริง: ลด token 62% · จบใน 3 step)
- [x] 🛠 tool spec: `research_subagent` รับ `goal/brief/scope/accept` + `task_verify` ใหม่ · **sub ได้ `file_edit`** (แต่ไม่ได้ `run_command`/`file_write`) → code 15 / research 13 / sub 7 tools
- [x] 🔒 scope enforcement: `ToolCtx.scope` → `file_edit` นอก scope = error ("scope violation: … is outside the delegated scope")
- [x] ⚙️ dispatch ฝั่ง Rust (ที่ยังไม่มีมาก่อน — `run_subagent` เคยไม่มีที่ไหนเรียก) → ชั้นเครื่องตรวจก่อน → `task_verify` → **gate**: ยังมีงานค้าง main จบรอบไม่ได้
- [x] 🔀 parity ฝั่ง JS (`research-agent.js` + `server.js` + `ui.html` + React) — prompt ตรงทุกตัวอักษร, ข้อความ log/ข้อความ error ตรงกัน
- [x] 🧪 เทส: cargo **175** · JS 13 ชุด (เพิ่มเคส delegation ใน test-tools/test-mock) · `tsc --noEmit` exit 0 · parity +55 จุด
- [x] 🔘 สวิตช์ 🧩 "มอบงาน" (React + ui.html) · `AGENT_NO_DELEGATION=1` ปิดบังคับ
- [x] 🔬 โปรบกลไกบนแอปจริง (`desktop/tools/probe-delegate.mjs`): โมเดลเรียก `research_subagent` พร้อม goal/scope/accept ถูกต้อง → sub spawn ได้ (context สะอาด · log ติดป้าย `[sub d1]`) → **ชั้นเครื่องตรวจทำงานจริง** (`⚠️ verify ไม่ผ่าน (เครื่องตรวจ) → main ต้องตรวจเอง`)
- [x] ⚠️ **ข้อจำกัดที่เจอ:** sub-agent **สร้างไฟล์ใหม่ไม่ได้** (`file_edit` ต้องมีไฟล์อยู่แล้ว · `file_write` ถูกตัดจากชุด tool ของ sub) → งานที่ต้อง "สร้างไฟล์" ต้องทำเอง (เฟส 2 ต้องแก้)
- [x] 📉 คุณภาพไม่ตก (วัดจริง): baseline 3/3 → after **3/3 ✅** (token +10% = กฎ delegation ที่ inject) · 0 scope violation · งานเล็ก 3 งานแรกโมเดลเลือก "ทำเอง" ตามกฎ (ไม่มอบงานที่ไม่จำเป็น)
- [x] 🧹 คืนสถานะผู้ใช้หลังเทสต์ (`desktop/tools/restore-user-state.mjs`): ลบแชท/workspace ที่สคริปต์สร้าง + คืนค่า settings เดิม

**เฟส 2 (รออนุมัติ):** มอบงานขนานจริง · auto-revert เมื่อไม่ผ่าน (ใช้ checkpoint ที่บันทึกไว้) · `delegate_tasks` เต็มรูปแบบ · retry cap 2 · โมเดลคู่งานแยกเป็น dropdown · เกณฑ์วัดคุณภาพ F1–F3 เป็นเกณฑ์ CI

## 14. 🧩 เฟส 2 — sub-agent สร้างไฟล์ใหม่ได้ (รอบ 16) — ✅ (2026-12-08)
- [x] 🩹 แก้ข้อจำกัดรอบ 15: `file_write` ถูกตัดจากชุด tool ของ sub → **เอาออกจาก `SUBAGENT_EXCLUDE`** (sub tools 7 → **8**) + บังคับ scope ใน `file_write` (Rust `check_write_target` / JS `toolFileWrite`) → นอก scope = `scope violation: … is outside the delegated scope (…)`
- [x] 📄 `file_write` 2 โหมด: **main agent** → `reports/` เท่านั้น (เหมือนเดิม) · **sub-agent** → เฉพาะใน `scope` (สร้างไฟล์ใหม่ + โฟลเดอร์แม่ได้)
- [x] 🧠 prompt บอกโมเดล: `DELEGATE_RULES` ("scope รวมถึงไฟล์ใหม่ที่ต้องสร้าง") + `SUB_RULES` ("แก้หรือสร้างไฟล์ได้เฉพาะใน scope · ไฟล์ใหม่ใช้ file_write") — คัดตรงกันทุกตัวอักษรทั้ง 2 ฝั่ง
- [x] 🔒 หลักฐานไฟล์ใหม่: checkpoint เพิ่มฟิลด์ `created` (ไฟล์ที่ยังไม่มีตอนถ่าย snapshot) → diff = บรรทัดที่เพิ่มทั้งหมด · ย้อนกลับ = **ลบไฟล์** (Rust + JS เหมือนกัน)
- [x] 🧪 เทส: cargo **177** (+2 เคสใหม่ `write_target_rules_match_js` · `created_file_is_recorded_as_created`) · JS 13 ชุด (test-codemode เคส G: สร้างไฟล์ใหม่ใน scope + นอก scope = บล็อก · test-tier1 เคส 5b–5d: checkpoint created) · parity +6 จุด · `tsc --noEmit` exit 0
- [x] 🔬 โปรบจริงบนแอป (`desktop/tools/probe-delegate.mjs`): sub สร้าง `src/util.js` สำเร็จ (`file_write: Saved 147 chars to src/util.js`) → ชั้นเครื่องตรวจผ่าน (`✅ verify d1 ผ่าน (เครื่องตรวจ): file:src/util.js exists`) → งานปิดอัตโนมัติ (main ไม่ต้องตรวจซ้ำ) · **0 scope violation**
- [x] 🧹 คืนสถานะผู้ใช้หลังเทสต์ (`desktop/tools/restore-user-state.mjs`): ลบแชท/workspace ที่สคริปต์สร้าง (ระบุ id จาก `desktop/tools/probe-ids.json` — ลบเฉพาะของสคริปต์) + คืนค่า settings เดิม → **เหลือแชท 5 / workspace 5 ตามเดิม**

**เฟส 2 ที่เหลือ (รออนุมัติ):** มอบงานขนานจริง · auto-revert เมื่อไม่ผ่าน (ตอนนี้ checkpoint รองรับไฟล์ที่ถูกสร้างใหม่แล้ว) · `delegate_tasks` เต็มรูปแบบ · retry cap 2 · โมเดลคู่งานแยกเป็น dropdown · เกณฑ์วัดคุณภาพ F1–F3 เป็นเกณฑ์ CI

## 15. ↩️ เฟส 2 — auto-revert เมื่อ verify ไม่ผ่าน + re-plan gate (รอบ 17) — ✅ (2026-12-11)
- [x] 🧱 เก็บ checkpoint **ทุกอัน** ของงานย่อย (`Delegated.ckpt_ids` / `entry.checkpoints`) — เดิมเก็บแค่ตัวแรก (ย้อนกลับได้ไม่ครบ)
- [x] ↩️ `task_verify{fail}` → **ย้อนกลับอัตโนมัติ** (`checkpoint::restore_many` / `revertCheckpoints` — ย้อนเวลาย้อนหลับ) → ไฟล์ที่ sub แก้กลับเป็นเดิม · ไฟล์ที่ถูกสร้างใหม่ถูกลบทิ้ง (ใช้ฟิลด์ `created` จากรอบ 16)
- [x] 🔁 **re-plan gate**: งานที่ escalate → บังคับให้ main ระบุแผนใหม่ในคำตอบสุดท้าย (หัวข้อ 'ต่างจากแผน:') ก่อนจบรอบ
- [x] 🧠 prompt: `DELEGATE_RULES` บอก main ว่างานที่ไม่ผ่านถูกย้อนกลับแล้ว (สั่งใหม่ได้เลย) + escalate = คงไฟล์ไว้ (ไม่ได้ย้อนกลับ)
- [x] 🐛 **แก้บั๊กที่โปรบเจอ**: cache เดิมคืนผลลัพธ์เก่าตลอด run → หลัง `file_edit`/`มอบงานย่อย` แล้ว `file_read` ยังได้เนื้อเก่า → agent วนแก้ผิดจนเตะ maxSteps (โปรบรอบ 17 รอบแรก: sub ค้างที่ maxSteps 5, main ค้างที่ maxSteps 20, กิน ~87k token) → **cache เฉพาะ tool ที่อ่านอย่างเดียว** (`READ_ONLY_TOOLS` 8 ตัว) + ล้าง cache ทั้งหมดทุกครั้งที่มีการเปลี่ยน state
- [x] 🧪 เทส: cargo **179** (+2 เคส `task_verify_fail_reverts_task_files` · `only_read_only_tools_are_cacheable`) · JS 13 ชุด (test-tier1 5e/5f/5g · test-mock A4 + **E1–E3**: อ่านไฟล์หลังแก้ต้องได้เนื้อใหม่ ไม่ใช่ของที่ cache ไว้) · parity +17 จุด · `tsc --noEmit` exit 0
- [x] 🔬 โปรบจริงบนแอป (`desktop/tools/probe-delegate.mjs`): **รอบแรกเจอบั๊ก cache** (ด้านบน) → แก้ + build ใหม่ → **โปรบรอบสองผ่านครบทุกสัญญาณ**: `🧩 delegated d1 · scope=[src/calc.js] · accept=[file:src/calc.js contains: return a + b;]` → sub แก้ไฟล์ (`🔒 checkpoint (1 file) ก่อน file_edit`) → ชั้นเครื่องตรวจผ่าน → main เรียก `task_verify{id:d1,result:fail}` → **`↩️ verify d1 ไม่ผ่าน → ย้อนกลับ 1 ไฟล์: src/calc.js`** → ไฟล์กลับเป็นต้นฉบับ (`return a - b;`) → `task_verify{escalate}` → **`🔁 re-plan: งานที่ escalate ต้องระบุแผนใหม่: d1`** → คำตอบสุดท้ายมีหัวข้อ 'ต่างจากแผน:' · สัญญาณ: reverted ✅ revertLogged ✅ replan ✅ stillBrokenFix=false · editLoop=0 · 0 scope violation · จบใน 6 step (~23.6k token)
- [x] 🧹 คืนสถานะผู้ใช้หลังเทสต์ (`desktop/tools/restore-user-state.mjs`) → แชท/workspace ที่สคริปต์สร้างถูกลบ · settings เดิม

## 16. การทำงานร่วมกันของ Main และ Sub-Agent (รอบ 18 วันที่ 13 ธันวาคม 2026)

- [x] 18.1 แยก state, session, Git fixture และพอร์ตของชุดทดสอบออกจากข้อมูลผู้ใช้
- [x] 18.2 แยกข้อมูลรายรอบและรวมค่าใช้โทเคนของงานย่อยในยอดหลัก
- [x] 18.3 เก็บ checkpoint ตามงานและลำดับเขียนจริง ป้องกันการลบ snapshot ระหว่างรอตรวจ ตรวจ SHA-256 ก่อนย้อนกลับ และหยุด retry เมื่อคืนไฟล์ไม่ครบ
- [x] 18.4 เพิ่มเทสต์แก้ไฟล์ซ้ำ ประวัติเต็ม สร้างแล้วแก้ไฟล์ใหม่ และหลายแชทพร้อมกัน
- [x] 18.5 จอง scope ก่อนเริ่มงานในชุด tool calls เดียวกันหรือระหว่างแชทในโปรเซสเดียวกัน งานคนละไฟล์ทำพร้อมกันได้ ถ้าต้องรอ main ตรวจในรอบเดียวกัน ให้ตรวจงานแรกก่อนส่งซ้ำ
- [x] ปิดการเขียนสำหรับ scope ว่าง ป้องกัน id ซ้ำ และคืนสิทธิ์เมื่อผ่าน ย้อนกลับ ส่งต่อให้ main หรือจบรอบ
- ขอบเขตปัจจุบันครอบคลุม `file_edit` และ `file_write` ภายในเอนจินเดียวกัน ดูรายละเอียดใน README
- ตัวจัดคิวทำงานในโค้ดโดยไม่ต้องเรียก LLM เพิ่ม การส่งขอบเขตไฟล์ใน prompt มีต้นทุนตามความยาว path ต้องวัดกับโมเดลจริงก่อนสรุปผลด้านต้นทุน

## 17. ลดโทเคนซ้ำและกำหนดงบต่อรอบ (รอบ 19 วันที่ 13 ธันวาคม 2026)

- ย่อคำสั่งและคำอธิบายเครื่องมือ ตัดเครื่องมือมอบงานเมื่อปิดการมอบงาน และย่อเฉพาะผลเก่าโดยรักษาผลเครื่องมือชุดล่าสุดไว้ครบ
- Node.js และ Rust ใช้งบร่วมต่อรอบ แยกยอด Main กับ Sub และใช้ยอดจาก API ก่อนค่าประมาณ ตั้งงบได้ผ่าน CLI และ API ส่วนเว็บและ Desktop ใช้ค่าอัตโนมัติตามโหมดโดยไม่ตั้งงบ รายละเอียดเกณฑ์ 60%, 80%, 95% อยู่ใน README
- ผลจำลองบน Node.js จาก 4 งาน รวม 17 คำขอต่อชุด ลดอินพุตโดยประมาณ 37.5% เมื่อเปิดให้มอบงานเฉพาะโจทย์ที่ใช้ และ 33.2% เมื่อเปิดทุกโจทย์ ทั้งสองชุดผ่านเป้า 30%
- ขั้นถัดไปคือเทียบยอดจากผู้ให้บริการจริงพร้อมอัตราทำงานสำเร็จและจำนวนครั้งที่ต้องอ่านไฟล์ซ้ำ เพื่อวัดผลของการย่อบริบทต่อคุณภาพ

**เฟส 2 ที่เหลือ (รออนุมัติ):** `delegate_tasks` เต็มรูปแบบ · retry cap 2 · โมเดลคู่งานแยกเป็น dropdown · เกณฑ์วัดคุณภาพ F1–F3 เป็นเกณฑ์ CI

---
**ลำดับทำที่แนะนำ:** ~~วงจร 1 MVP → เทส mock → ให้ user ทดสอบจริง → วงจร 2 → Code Mode → วงจร 3~~ **ครบทั้ง 3 วงจรแล้ว (v14)** — วงจรต่อไป:
**กติกากลาง:** ทุก feature ใหม่ต้องตอบได้ว่า "ช่วยโมเดลธรรมดาเก่งขึ้นได้อย่างไร และกิน token เพิ่มเท่าไหร่"
