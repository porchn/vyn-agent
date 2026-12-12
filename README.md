# code-th-agent — Compounding Agent 🤖

**Agent ที่ "เก่งขึ้นทุกวันด้วยตัวเอง"** — AI agent framework น้ำหนักเบา เขียนด้วย JavaScript ล้วน **ไม่มี dependencies เลย (zero-dependency)** รันด้วย Node.js ตรง ๆ ไม่ต้อง npm install

> หลักคิด: Agent เก่งหรือไม่เก่ง ไม่ได้อยู่ที่โมเดลอย่างเดียว — อยู่ที่ **harness** รอบโมเดล (retry/context/tools/verification) รวมถึง **ความสามารถในการสะสมประสบการณ์ข้ามรอบ** 🔁

## 🔄 วงจรสะสม (Compounding Circuits)

| วงจร | กลไก | สถานะ |
|---|---|---|
| **1. Failure→Rule** (Playbook) | ทุก run ถูกบันทึกลง `agent-events.jsonl` · run ที่มี error → Reflector ถอดเป็นกฎ 1 บรรทัด → Curator dedupe (code-only) → run ถัดไป inject กฎที่เกี่ยวเข้า system prompt (งบ ~400 tok) | ✅ |
| **2. Need→Tool** (Skill Library) | Agent มี `tool_create` — เขียน tool ใหม่เป็นไฟล์ JS เอง test-run ใน sandbox ก่อน → ถ้าผ่าน ลงทะเบียนถาวรใน `skills/` ใช้ข้าม run ได้ + inject spec เข้า run ปัจจุบันทันที | ✅ |
| **3. Task→Eval** | งานสำเร็จแบบมีขั้นตอน (≥3 steps + ใช้ tool) → Eval curator ถอด checklist (PATTERN keywords | CHECK ≤3 steps) ลง `agent_evals.json` (cap 20, dedupe Jaccard ≥0.5 → bump usage) → งานคล้ายกันถัดไปได้ eval hints inject (~300 tok) ต่อท้าย playbook | ✅ |

SPARK — ภารกิจของ agent ถูกฝังใน system prompt ทุก run: *"every run should make the NEXT run faster, cheaper, or smarter"*

## ✨ ฟีเจอร์หลัก (v17)

- **2 โหมด**: 🔎 Research (web_search + web_fetch + citation + freshness rule) / 💻 Code (`file_edit` exact-match + `file_grep`; `run_command` สำหรับ admin เท่านั้น)
- **🧑‍💼 ระบบสมาชิกเต็ม (v17)**: สมัครสมาชิกเองได้หน้าเดียวกับ login — เข้าสู่ระบบด้วยชื่อหรืออีเมล, โปรไฟล์, เปลี่ยนรหัสผ่าน, key ส่วนตัวต่อคน; สมาชิกจัดการได้เฉพาะ workspace ใน `workspaces/<ชื่อสมาชิกที่เข้ารหัส URL>/` และ workspace ที่เป็นของตนเอง, admin เห็นทั้งหมด; ล็อกอินถาวร (`agent_sessions.json`); admin เพิ่ม/ลบสมาชิก (`AGENT_NO_AUTH=1` ปิด — โหมด trusted local)
- **📦 พื้นที่ทำงาน / Workspaces (v16)**: admin เพิ่ม path ได้ตามต้องการ; สมาชิกเพิ่มได้เฉพาะใต้ `workspaces/<ชื่อที่เข้ารหัส URL>/` (ปรับรากด้วย `AGENT_WORKSPACE_ROOT`) ทุก file tool/checkpoint ทำงานในพื้นที่ที่เลือก (`agent_workspaces.json`, สูงสุด 20)
- **🌿 Git worktrees (v16)**: ปุ่ม 🌿 สร้าง/ลบ worktree ต้นแบบ repo เพื่อทดลองแก้แยกกิ่ง — สร้างแล้ว auto-ลงทะเบียนเป็น workspace ให้เลย (ต้องเป็น git repo)
- **🗂 ตัวสำรวจไฟล์ (v16)**: ปุ่ม 🗂 เปิด drawer โครงสร้างโปรเจคของพื้นที่ทำงาน (ต้นไม้ lazy-load, คลิกไฟล์ → preview ≤120KB) + 🧪 แผงผล run_command (exit code, ms, output) ใน activity card
- **🔒 Checkpoints + ย้อนกลับได้ (Tier 1)**: ก่อนทุก `file_edit`/`file_write`/`run_command` จะ snapshot ไฟล์ที่จะโดนแก้ (งานระดับโปรเจกต์ ถึง 120 ไฟล์ย่อ ≤300KB/ไฟล์) → UI ปุ่ม 🔒 ดู **diff แยกสีเป็นบล็อก** + กด **ย้อนกลับ** คืนไฟล์ได้ทันที (หน้าต่าง 30 checkpoint ล่าสุด, `AGENT_NO_CHECKPOINTS=1` ปิด) — v16 เก็บ per-workspace แล้ว
- **📋 Plan mode (Tier 1)**: สลับปุ่ม 📋 ใน UI → agent ทำแผน (research/อ่านอย่างเดียวห้ามแก้ไฟล์) → เสนอแผนผ่าน SSE เป็นการ์ด ✅/□ ในแชต → ผู้ใช้กด "อนุมัติแผน" → รูป agent ทำทีละขั้นกด `plan_done` เช็คขั้นที่เสร็จจริง
- **📐 Spec mode (Kiro)**: ปุ่ม 📐 (แยกจากปุ่มแผน — เปิดอันหนึ่งปิดอีกอัน) → งานใหญ่เขียน **REQUIREMENTS → DESIGN → TASKS** ก่อน แล้วเรียก `save_plan` ครั้งเดียวรออนุมัติ (รอบนี้ agent อ่านอย่างเดียว แก้ไฟล์ไม่ได้จนกว่าจะอนุมัติ)
- **🧠 เข้าใจอารมณ์ + บริบทจริงของแชท**: ข้อความด่าถูก **แยกอารมณ์ออกจากเนื้อหางาน** (ตัดคำหยาบ แต่ไม่แตะโค้ดในโค้ดบล็อก) → ถ้ามีคำขอจริง = รับอารมณ์ 1 ประโยคแล้วลงมือทำต่อ · ถ้าไม่มีคำขอ = ถามกลับ 1 คำถาม (ไม่อธิบายคำด่า ไม่เถียง ไม่ขอโทษซ้ำ) + **SESSION FOCUS** แทรกเป้าหมายเดิมของแชท + ข้อความล่าสุด ทุกรอบ (ประวัติยาวแค่ไหน anchor ก็รอด)
- **🧠 AFFECT ชั้น LLM (รอบ 11)**: ให้ **โมเดลเป็นผู้ตัดสินใจ** ว่าอารมณ์คืออะไร + มีคำขอจริงไหม + คำขอคืออะไร (จับคำด่าแบบอ้อมค้อมที่ regex จับไม่ได้ · แยก "บ่น" ออกจาก "ขอแก้บั๊กนี้" ได้) · ถ้า LLM พัง/ช้า/ตอบผิดรูป → **fallback เป็น regex อัตโนมัติ** (ไม่มีทางทำให้แอปพัง) · ผลลัพธ์ถูก sanitize คำหยาบซ้ำก่อนส่งต่อเสมอ · cache ในเครื่อง (กันยิงซ้ำตอนกด regenerate)
- **🔗 โมเดลเดียว (รอบ 14)**: ตัด dropdown "โมเดลอ่านอารมณ์" ออก — **AFFECT ใช้โมเดลหลักเสมอ** (งานยังแยกกันเหมือนเดิม แค่ไม่ต้องให้ผู้ใช้เลือกโมเดลที่สอง) · วัดจริงกับโมเดล reasoning: ตอบ JSON ได้ครบ ใช้เวลา ~7–13 วิ/ข้อความ · เป้าหมายแชทไม่หายแล้ว (fallback ดูข้อความล่าสุดด้วย → แชทใหม่ก็ได้ `SESSION FOCUS`)
- **🧭 Agent context awareness (รอบ 12)**: agent **รู้ว่าทำงานอะไรอยู่ · อยู่โปรเจกต์ไหน · อะไรยังค้าง** — บล็อก `== PROJECT ==` (ชื่อ/โฟลเดอร์/ไฟล์ระดับบน) + `== SESSION GOAL & PENDING WORK ==` (เป้าหมาย + งานค้าง + สถานะ) แทรกใน system prompt ทุกรอบ → บ่นว่า *"ยังทำงานไม่ได้"* แล้ว agent **ทำต่อ** แทนที่จะถามว่าอยู่โปรเจกต์ไหน · `file_read` **แบ่งหน้าได้** (`offset`/`limit` → อ่านไฟล์ใหญ่ทีละ 8,000 ตัวอักษร ไม่วนจนกิน token) · **loop guard** เตือนเมื่อเรียก tool+path เดิมซ้ำเกิน 3 ครั้งในรอบเดียว
- **🔒 แยก state ต่อโปรเจค (รอบ 13)**: agent ที่อยู่โปรเจกต์ A **เห็นแค่ของโปรเจค A** — `AGENTS.md` · memory (`memory_save`/`memory_recall`) · playbook (กฎที่เรียนรู้) · eval checklist เก็บแยกกันที่ `<data_dir>/projects/<scope_key>/` (scope key = ชื่อโฟลเดอร์ + md5 path) · โปรเจคอื่นไม่รั่วมา · seed rule (provider/web ทั่วไป) ยังอยู่ทุก scope · ไฟล์ `AGENTS.md` ของโปรเจคจริง (`<root>/AGENTS.md`) อ่านอัตโนมัติ + กฎที่แอปเขียนผ่านปุ่ม 📝 แยกต่อโปรเจค (ฝั่ง JS ย้ายที่เก็บได้ด้วย `AGENT_SCOPE_DIR`)
- **🪙 Token diet (รอบ 13)**: tool schema **2,262 → 1,016 tok** (ตัด `get_datetime` · ย่อ description ทุกตัว · ตัด description ของ param ที่ชื่อบอกชัดแล้ว) · system prompt แยก **research / code** (โหมด code ใช้ชุดสั้น) · ตัดบล็อก `Active project workspace` (ซ้ำกับ `== PROJECT ==`) · `== PROJECT ==` 40 → 20 ไฟล์ · `file_read` 20,000 → **8,000** ตัวอักษร/หน้า (max 16,000) · trim ผล tool เก่า 300 → 200 · หน้าต่าง AFFECT หัว 3 + ท้าย 12 → หัว 3 + ท้าย 8 · **วัดจริงบนแอป: step-1 input ~3,951 → 1,902–2,157 tok**
- **🧱 Progressive disclosure**: custom tool ที่ตรงกับงานเท่านั้นที่ได้ schema เต็ม · ตัวที่เหลืออยู่แค่ใน `SKILL CATALOG` (1 บรรทัด/skill) แล้วเรียก `skill_load` เพื่อโหลดเต็ม **ใช้ต่อใน run เดียวกันได้เลย**
- **⏩ ผล tool สด**: ทุก tool ที่จบจะขึ้น log `← {tool}: {ผลย่อ 1 บรรทัด}` ทันที ไม่ต้องรอจนจบ run
- **📝 AGENTS.md (Tier 1)**: กฎของผู้ใช้ในไฟล์ `AGENTS.md` — **แยกต่อโปรเจค** (รอบ 13): ไฟล์จริงของโปรเจค (`<root>/AGENTS.md`) อ่านอัตโนมัติ + ไฟล์ที่แอปเขียนผ่านปุ่ม 📝 เก็บที่ `<data_dir>/projects/<scope>/AGENTS.md` (ไม่แตะ repo ของคุณ · จำกัด 30k chars)
- **⛁ ตัวชี้วัด token/บริบท (Tier 1)**: badge ใน UI แสดง token ที่ใช้รวม เทียบ % ของ context window โมเดลที่เลือก ทันทีที่ run จบ
- **🖥 Desktop app (Rust + Tauri v2)**: `desktop/` เป็น native desktop app ที่เขียนด้วย Rust — engine (LLM loop + tools + playbook + evals) พอร์ตเป็น Rust เต็มรูปแบบ, UI เขียนใหม่ด้วย React + TypeScript, สื่อสารผ่าน Tauri IPC (แทน HTTP + SSE ของเวอร์ชัน Node.js) — ไฟล์ state JSON ใช้ร่วมกับเวอร์ชัน JS ได้ สลับกลับไปมาได้โดยไม่เสียข้อมูล
- **Streaming UI** (SSE): เห็นคำตอบไหลทีละคำ + activity chips (⚡ steps 🔍 🌐 👥 🛠 ⛁ tokens ⚠ errors) + เลข token จริงจาก API ทุก step
- **🧩 มอบงานย่อย (รอบ 15)**: main **ตัดงานใหญ่เป็นชิ้นเล็กที่ตรวจได้** แล้วมอบให้ sub-agent ทำ (context สะอาด ไม่เห็นบริบทแชท) → **ชั้นเครื่องตรวจก่อน** (`file:<path> exists|contains:<text>|not-contains:<text>`) ผ่านแล้วปิดงานอัตโนมัติโดย main ไม่เสียโทเคน · ที่เหลือ main ตัดสินเองจาก diff แล้วเรียก `task_verify (pass|fail|escalate)` · sub แก้ได้เฉพาะไฟล์ใน `scope` (นอก scope = ถูกบล็อก) · **gate**: ถ้ายังมีงานค้าง main จบรอบไม่ได้ (ตรวจให้ครบก่อน) · ปุ่ม 🧩 "มอบงาน" เปิด/ปิด (`AGENT_NO_DELEGATION=1` ปิดบังคับ)
- **🧩 เฟส 2 (รอบ 16)**: sub-agent **สร้างไฟล์ใหม่ได้** — `file_write` เข้าชุด tool ของ sub (7 → 8 ตัว) และเขียนได้**เฉพาะใน `scope`** (นอก scope = ถูกบล็อกเหมือน `file_edit` · สร้างโฟลเดอร์แม่ให้ด้วย) · main agent ยังเขียนได้แค่ `reports/` เหมือนเดิม · checkpoint จำได้ว่าไฟล์ไหน "ถูกสร้างใหม่" (diff = บรรทัดที่เพิ่มทั้งหมด · ย้อนกลับ = ลบไฟล์)
- **🧩 เฟส 2 (รอบ 17)**: งานที่ **verify ไม่ผ่านถูกย้อนกลับอัตโนมัติ** (ไฟล์ที่ sub แตะกลับเป็นเดิม · ไฟล์ที่ถูกสร้างใหม่ถูกลบทิ้ง) → สั่งใหม่ได้เลยโดยไม่ทับงานเก่า · `escalate` = คงไฟล์ไว้ให้ main ตัดสินใจต่อ · **re-plan gate**: งานที่ escalate ต้องระบุแผนใหม่ในคำตอบก่อนจบรอบ · **cache ไม่คืนผลลัพธ์เก่า**: cache เฉพาะ tool ที่อ่านอย่างเดียว — พอมีการแก้ไฟล์/มอบงานย่อย cache เดิมถูกล้างทิ้ง (กัน agent อ่านไฟล์เก่าแล้ววนแก้ผิดจนเตะ maxSteps)
- **Multi-agent**: `research_subagent` spawn ได้ (sub-agent ได้ context สดใหม่ + งบ token ต่ำกว่า) — ใช้เฉพาะเมื่อจำเป็นจริง
- **Token thrift**: parallel tool calls + dedupe ซ้ำ + trim tool results เก่า (200 chars) + history cap การจัดการ token อย่างเข้มงวด
- **Security**: server รับเฉพาะ loopback (`127.0.0.1`); file access ปฏิเสธ symlink; `web_fetch` ปฏิเสธ private/reserved IP และตรวจ redirect พร้อม pin DNS; `run_command` และ custom tools ใช้ได้เฉพาะ admin และรันด้วยสิทธิ์ OS ของ server (ไม่ใช่ sandbox); XSS-safe markdown renderer
- **Memory**: long-term memory tool (`memory_save`/`memory_recall` ลง `.agent_memory.json` **ของโปรเจคนั้น**) + session history (สนทนาต่อเนื่องใน UI)
- **UI สไตล์ OpenCode**: sessions sidebar (ค้นหา/เปลี่ยนชื่อ/ลบ/export .md), model dropdown จาก OpenRouter, settings (temp/maxSteps/โหมด code), 📓 playbook badge, 🧱 custom tools badge, 🎯 evals badge
- **🎯 Eval checklists (วงจร 3)**: งานที่สำเร็จแบบมีขั้นตอนถูกสังเคราะห์เป็น checklist ต่อชนิดงาน (1 LLM call, gate ≥3 steps + มี tool) — งานชนิดเดียวกันถัดไปได้ "จุดเริ่ม/สิ่งที่ต้องตรวจ" ฟรีใน system prompt (`--evals` ดูสรุป, `AGENT_NO_EVALS=1` ปิด)
- **⏳ คิวงาน**: UI ส่งงานตอน agent กำลังรัน → ไม่โดน 429 เปล่า ๆ — งานเข้าคิว (ลึก 1) และเริ่มเองทันทีเมื่องานก่อนหน้าจบ (SSE event `queued` + chip ⏳ ใน activity card)

## 🏁 Quick Start

```bash
# 1. ใส่ OpenRouter API key
#    สร้างไฟล์ .openrouter_key (ดูวิธีที่จอหลักตอนรันครั้งแรก)
#    หรือตั้ง env OPENROUTER_API_KEY
node check-key.js   # (optional) ตรวจ key โดยไม่เขียนทับไฟล์; ใช้ --write เพื่อเขียนคีย์ที่เลือก

# 2. เปิด web UI
node server.js      # → http://localhost:8787 (loopback เท่านั้น)

# หรือใช้ CLI
node research-agent.js "หัวข้อ research ที่อยากรู้"
node research-agent.js --playbook   # ดูกฎที่ agent เรียนรู้มา
node research-agent.js --evals      # ดู checklist ที่ agent เก็บจากงานที่สำเร็จ
```

## 🧪 Tests (ไม่มี LLM call; smoke test อ่าน public model list)

```bash
node test-mock.js          # multi-agent + error self-recovery + sandbox escape + XSS (13)
node test-codemode.js      # verification gate + file_edit + destructive cmd block (12)
node test-tools.js         # tool_create: register/test-run/persist/reject (13)
node test-playbook.js      # event log + reflector + dedupe + prompt injection (15)
node test-server-mock.js   # SSE streaming + queue (200/200/429) + Stop + tool order (8)  ※ปิด dev server ก่อน
node test-smoke.js         # จริง: boot + route + validation (5)
node test-evals.js         # วงจร 3: eval สร้างจากงานสำเร็จ + dedupe bump + inject hints + off-switch (8)
node test-tier1.js         # Tier 1: AGENTS.md inject + plan mode + checkpoint/diff/restore (15)
node test-auth.js          # v16: setup/login/rate-limit/session + worktree create/remove + tree escape guard (25)  ※ปิด dev server ก่อน
node test-workspace.js     # v16: per-run root — file_edit/checkpoint/run cwd ลง workspace ที่เลือก (7)
node test-member.js        # ระบบสมาชิก + workspace ownership + key ส่วนตัว (ต้องว่างพอร์ต 8787; test ไม่ปิด server ให้อัตโนมัติ)
node test-security-guards.js # SSRF, redirect, IP ranges และ path traversal/symlink guards
node test-affect-llm.js     # AFFECT ชั้น LLM: prompt · parse JSON แบบเพี้ยน · loose parse · cache · merge · goal/pending/done · ctx window head3+tail12 (38)
node test-affect.js         # อารมณ์ + บริบทจริงของแชท: ตัดคำหยาบ (เก็บ code span) · actionable · GOAL&PENDING block · fallback goal · reframe (35)
node test-skills.js         # progressive disclosure: เลือก skill ที่ตรงงาน + catalog + usage + skill_load (11)
node test-tools.js          # tools ทั้งชุด + file_read paging (offset/limit) + PROJECT block + loop guard (31)
node test-compress.js       # บีบอัดงานแบบ loss-aware (18)
```

## 🗂 โครงสร้าง

```
research-agent.js   ← หัวใจ: LLM + tools + loop + playbook + skill library + evals + Tier1 (ckpt/plan/AGENTS)
server.js           ← web backend (SSE + task queue + checkpoints/plan/AGENTS routes, port 8787)
security-guards.js  ← ตรวจ public IP/redirect และป้องกัน path หลุด workspace ผ่าน symlink
ui.html             ← UI ทั้งหมด (single file)
js-eval-runner.js   ← sandbox runner ของ js_eval (node:vm)
desktop/             ← 🦀 Desktop app เวอร์ชัน Rust (Tauri v2 + React/TS) — ดู docs/rust-port-plan.md
test-*.js           ← 12 ชุดทดสอบ regression
docs/project-history.md  ← index เอกสาร + version history
AGENT-ROADMAP.md    ← roadmap ของระบบ (วงจร 1-3 + Code Mode)
```

## 🔗 การอ้างอิงแนวคิด

ดีไซน์นี้ดึงแรงบันดาลใจและหลักการจาก: **ACE** (playbook Reflector/Curator), **Alita** (self-evolving tools), **Voyager** (skill library), **SWE-agent** (ACI/guardrails), **OpenHands** (event stream), **Letta/MemGPT** (memory)

---
*โปรเจ็คต์เรียนรู้ — สร้างด้วยวิธี "talk-driven development" สรุปทุกการพัฒนาไว้ขั้นต่ำ 1 เอกสาร และไม่ลงที่ต้องพึ่ง framework ภายนอก*
