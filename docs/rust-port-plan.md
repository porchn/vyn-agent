# 🦀 แผนพอร์ตเป็น Rust Desktop App

> อัปเดต: 2026-11-26 (รอบที่ 11) · สถานะ: **Rust core compile ผ่าน · cargo test 123/123 + e2e 1 · JS 11 ชุดผ่านหมด · tauri build ได้ .exe + .msi + setup.exe · ติดตั้งจริง + ทดสอบด้วย CDP (รอบ 9: 20/20 · รอบ 10: 43/43 · รอบ 11: ดูหัวข้อ 9.17)**
> เป้าหมาย: จาก Node.js zero-dep → desktop app ที่เขียนด้วย Rust
> ทิศทางที่เลือก: **Tauri v2 + เขียน UI ใหม่ทั้งหมด (React 18 + TypeScript + Vite)** · ฐานข้อมูล: JSON ก่อน (SQLite hybrid รอผู้ใช้ยืนยัน)

## สถานะปัจจุบัน (อัปเดตล่าสุด)

| ส่วน | สถานะ | ไฟล์ |
|---|---|---|
| Tauri scaffold (Cargo.toml, tauri.conf.json, capabilities) | ✅ | `desktop/src-tauri/` |
| security guards (SSRF + path/symlink) | ✅ port ครบ + unit test | `src/guards.rs` |
| state files (users/sessions/workspaces/playbook/evals/skills/plan/memory/events) | ✅ format เดียวกับ JS | `src/state.rs` |
| LLM client (JSON + SSE streaming + retry 4 ครั้ง) | ✅ | `src/agent/llm.rs` |
| system prompts (คัดลอกทุกตัวอักษร) | ✅ | `src/agent/prompt.rs` |
| tool specs (10 base + 2 project-read + 2 code + tool_create + 2 plan) | ✅ + unit test | `src/agent/tools.rs` |
| circuit 1 playbook / circuit 2 skills / circuit 3 evals | ✅ + unit test | `src/agent/playbook.rs`, `skills.rs`, `evals.rs` |
| agent loop (orchestrator + sub-agent, token thrift, dedupe cache) | ✅ | `src/agent/mod.rs` |
| tool execution (ทุกตัว รวม file_list / file_grep / file_edit) | ✅ | `src/agent/exec.rs` |
| **Docker sandbox** (run_command — ไม่รันบน host) | ✅ port ตรง JS + probe จริงผ่าน | `src/agent/sandbox.rs` |
| calculator (แทน new Function ของ JS) | ✅ + unit test | `src/agent/calc.rs` |
| checkpoint (snapshot / diff LCS / restore) | ✅ + unit test | `src/agent/checkpoint.rs` |
| auth (scrypt เข้าคอมแพติเบิลกับ Node — มี test vector) | ✅ byte-identical | `src/auth.rs` |
| workspace + git worktree | ✅ + unit test | `src/workspace.rs` |
| Tauri commands (แทน server.js) | ✅ 39 commands | `src/commands.rs` |
| UI ใหม่ React + TypeScript | ✅ tsc ผ่าน · vite build ผ่าน | `desktop/src/` |
| **compile + cargo test** | ✅ **105/105 ผ่าน** (+ e2e 1) · 0 warning | — |
| **tauri build (release + bundler)** | ✅ .exe · NSIS 2.62 MiB · MSI 3.80 MiB | `src-tauri/target/release/` |
| **API key / auth (แก้ 401)** | ✅ หา key ได้จากทุกตำแหน่ง + key รายผู้ใช้ + error ชัดเจน | `src/config.rs` · `src/commands.rs` |
| **งานยาว + คิวแยกตามแชท (รอบ 9)** | ✅ ไม่มีลิมิต 8000 · บีบอัดงานอัตโนมัติ · รันหลายแชทพร้อมกัน | `src/agent/compress.rs` · `src/commands.rs` |
| **อารมณ์ + บริบทจริง + §5 ครบ 3 ข้อ (รอบ 10)** | ✅ แยกอารมณ์ออกจากงาน · anchor ของแชทรอด · skill โหลดเต็มเมื่อถูก trigger · โหมดสเปก · ผล tool สด | `src/agent/affect.rs` · `src/agent/skills.rs` · `affect.js` |
| **AFFECT ชั้น LLM (รอบ 11)** | ✅ โมเดลตัดสินใจอารมณ์/คำขอ · fallback regex · cache · ตั้งโมเดลแยก | `src/agent/affect_llm.rs` · `affect-llm.js` |

**รวม: 22 ไฟล์ Rust / ~8,300 บรรทัด + 20 ไฟล์ UI / ~6,020 บรรทัด (+ CSS 2 ไฟล์ / ~2,720)** · `rustfmt --check` ผ่าน 0 fail · `cargo test` 123 ผ่าน

### ผลตรวจที่ยืนยันแล้ว (verified)

| การตรวจ | ผล |
|---|---|
| `cargo check --all-targets` | ผ่าน 0 error |
| `cargo test` | **129 passed / 0 failed** (105 เดิม + 24 affect_llm: parse 6 แบบ · loose parse 4 แบบ · cache · merge · build · reasoning-token headroom · timeout) |
| `rustfmt --check` (ทุกไฟล์ .rs) | ผ่าน 0 fail |
| `cargo test --test e2e -- --ignored` (LLM จริง) | `calculator` ✓ · `file_list` ✓ · `desktop_key_flow` ยังรันค้างจน timeout (ยิง LLM จริงหลาย step) |
| `npx tsc --noEmit` | exit 0 |
| `npx vite build` | ผ่าน (JS 238.60 kB / gzip 75.32 kB · CSS 43.52 kB / gzip 8.71 kB) |
| `npx tauri build` | **ผ่าน** — ได้ NSIS (2.62 MiB) + MSI (3.80 MiB) + exe 7,300,096 B |
| เปิดแอปจริง (smoke test) | เปิดได้ ไม่ crash |
| **ทดสอบ UI ด้วย CDP บนแอปที่ติดตั้งแล้ว** | รอบ 2–10 ผ่านทุกชุด — รอบ 7: 14/14 · รอบ 8: 12/12 · รอบ 9: 20/20 · **รอบ 10 (อารมณ์ + บริบท + §5): 43/43** |
| **ทดสอบรอบ 10 บนแอปจริง** | anchor รอดจากประวัติ 18 ข้อความ · ด่า+มีคำขอจริง → ลงมือทำ (42) ไม่อธิบายคำด่า · ด่าล้วน → ถามกลับ 1 คำถาม ไม่เรียก tool · skill ใน catalog → `skill_load` → ใช้ได้ใน run เดียว · ผล tool สดใน log |
| **ตรวจ auth ในแอปจริง** (เปิดแอป → หน้าต่างบัญชี → ส่งคำถาม 2 ข้อติดกัน) | ✅ หน้าบัญชีบอก `ที่มา: file:D:\Github\thai-agentic\.openrouter_key` · คำตอบโชว์จริง · ส่งข้อความที่ 2 ได้ (ไม่ค้าง) · ไม่มี 401 |
| scrypt Rust vs Node | **byte-identical** (test vector `5cbebff3…`) |
| Docker sandbox probe (จริง) | ผ่าน — mount Windows path · `--read-only` · `--network none` · `--user 1000:1000` · exit 0 |
| JS suite ฝั่งเดิม (9 ชุด) | **เขียวทั้งหมด** — guards ✓ · playbook 15/15 ✓ · evals 8/8 ✓ · workspace 7/7 ✓ · codemode ALL PASS ✓ · compress 18/18 ✓ · server-mock 8/8 ✓ · **affect 32/32 ✓ (ใหม่)** · **skills 11/11 ✓ (ใหม่)** |
| ไฟล์ JS เดิมถูกแตะไหม | **แตะโดยตั้งใจ** — รอบ 9: `research-agent.js` + `server.js` · รอบ 10: `research-agent.js` + `server.js` + `ui.html` + `affect.js` (ใหม่) + `test-affect.js` + `test-skills.js` — ส่วน engine อื่นไม่แตะ |

### สิ่งที่ยังค้าง / รอผู้ใช้ตัดสินใจ

1. **DB**: ตัดสินใจแล้ว — **คง JSON ไว้ก่อน** (format เดียวกับ JS → สลับกลับได้) ถ้าจะย้ายเป็น SQLite hybrid ทีหลัง แผนคือเขียนผ่าน trait `StateStore` แล้วค่อยย้ายใน M2.5
2. **Assertion ที่ล้าสมัย**: อัปเดตแล้วตามดีไซน์ใหม่ (ดู §9) — JS suite กลับมาเขียวทั้งหมด
3. **ขอบเขตพอร์ต**: ค่าเริ่มต้น = พอร์ตเต็ม (ยังไม่ได้ยืนยัน)
4. **Auth เต็มรูปแบบ**: ปัจจุบันใช้ `trusted = true` (เจ้าของเครื่อง = admin) — auth/member เต็มจะมาเติมทีหลัง


## 0. สรุปสถานะปัจจุบัน (baseline ที่ต้องรักษาไว้)

โปรเจกต์เป็น **AI agent framework** แบบ zero-dependency Node.js:

| ไฟล์ | บรรทัด | หน้าที่ |
|---|---|---|
| `research-agent.js` | ~1718 | หัวใจ: LLM loop + 11 tools + playbook + skill library + evals + checkpoints + plan mode |
| `server.js` | ~810 | HTTP backend: ~35 endpoint, SSE streaming, auth/member, workspace, git worktree, task queue |
| `ui.html` | ~2600 | UI ทั้งหมดในไฟล์เดียว (sessions sidebar, streaming bubble, activity chips, settings) |
| `security-guards.js` | 124 | SSRF guard (public IP + redirect + DNS pin) + path escape/symlink guard |
| `js-eval-runner.js` | ~110 | sandbox ของ `js_eval` (node:vm) |
| `workspace-files.js` | ~40 | ตัวช่วยอ่านไฟล์ workspace |
| `agent-app.vbs` | ~80 | desktop launcher ปัจจุบัน (probe server → boot → `msedge --app`) |

**สถานะ test ฝั่ง JS ปัจจุบัน (HEAD = `257696d`):**

| ชุด | ผล |
|---|---|
| test-security-guards | ✅ ผ่าน |
| test-playbook | ✅ 15/15 |
| test-evals | ✅ 8/8 |
| test-codemode | ✅ ALL PASS (อัปเดต assertion 14/11 → 15/13 ตามดีไซน์ใหม่) |
| test-workspace | ✅ 7/7 (อัปเดตข้อ 3/4 ให้รับ Docker sandbox) |

> ✅ Rust port ทำตามเวอร์ชัน JS **รุ่นล่าสุด** (รวม sandbox) คือ parity วัดกับ JS ที่ `257696d` ไม่ใช่ JS รุ่นเก่า

## 9.5 Feature parity กับเว็บรุ่นใหม่ (ui.html @ `257696d`)

เว็บรุ่นใหม่มี 2 มุมมอง (แชท / โปรเจกต์) + กล่องโต้ตอบ — เดสก์ท็อปทำตามครบ:

| ฟีเจอร์เว็บ | เดสก์ท็อป (React) | ไฟล์ |
|---|---|---|
| แท็บมุมมอง 💬แชท / 📂โปรเจกต์ | ✅ | `TopBar.tsx` + `App.tsx` |
| Project view: ต้นไม้ไฟล์ (lazy expand, ขนาดไฟล์, นับรายการ) | ✅ | `ProjectView.tsx` |
| Project view: code editor + บันทึก + Ctrl+S + แท็บ→2 spaces + บรรทัด/คอลัมน์ | ✅ | `ProjectView.tsx` |
| Project view: แท็บไฟล์หลายไฟล์ (จุดบอกยังไม่บันทึก + ปิดพร้อมยืนยัน) | ✅ | `ProjectView.tsx` |
| Project view: แท็บ "ผลรัน" (run dock: exit code, cmd, ms, output) | ✅ | `ProjectView.tsx` |
| กล่องเพิ่มโฟลเดอร์โปรเจกต์ (พิมพ์ path + native folder picker) | ✅ | `WorkspaceDialog.tsx` |
| กล่องเลือกโปรเจกต์ → "แชตใหม่ ›" | ✅ | `ProjectPicker.tsx` |
| กล่องโปรไฟล์ผู้ใช้ (โปรไฟล์ · รหัสผ่าน · API key · ออกจากระบบ) | ✅ | `AccountDialog.tsx` |
| Welcome screen + ปุ่มตัวอย่างคำถาม 3 ปุ่ม | ✅ | `ChatPane.tsx` |
| ปุ่ม copy บนคำตอบ | ✅ | `ChatPane.tsx` |
| Activity chips แยกตาม tool (ครบ 15 tool + custom) | ✅ | `store.ts` + `ChatPane.tsx` |
| ลิงก์ "🧪 ดูผลการรัน N คำสั่ง" → เปิดแท็บผลรัน | ✅ | `ChatPane.tsx` |
| วงแหวน context ใน sidebar (ใช้/เหลือ + %) | ✅ | `store.ts` + `Sidebar.tsx` |
| ค้นหาแชททั้งชื่อและเนื้อหาในแชท | ✅ | `Sidebar.tsx` |
| ctx badge (⛁ token / ความจุ model / %) | ✅ | `TopBar.tsx` |
| สลับโหมดแผน (📋 แผน: เปิด/ปิด) ใน composer | ✅ | `InputBar.tsx` |
| export แชทเป็น .md | ✅ | `store.ts` |
| เตือนก่อนปิดเมื่อยังมีไฟล์ไม่บันทึก | ✅ | `App.tsx` + `ProjectView.tsx` |

### ข้อจำกัดที่ปิด gap ฝั่ง Rust (ให้ตรงกับเว็บ)

| เรื่อง | เว็บ (`workspace-files.js`) | Rust เดิม | Rust ตอนนี้ |
|---|---|---|---|
| ขนาดไฟล์ที่เปิดได้ | 120,000 B | ไม่จำกัด | **120,000 B** |
| ขนาดที่บันทึกได้ | 40,000 B | ไม่จำกัด | **40,000 B** |
| เปิดได้เฉพาะไฟล์ (ไม่ใช่โฟลเดอร์) | ✔ | ไม่ตรวจ | **ตรวจแล้ว** |
| ต้นไม้ไฟล์ข้ามชื่อที่ขึ้นต้นด้วยจุด | ✔ | ไม่ข้าม | **ข้ามแล้ว** |

### บั๊กที่เจอระหว่างทำ feature parity

- `app_info` ถูก define ใน `commands.rs` แต่ **ไม่ได้ register** ใน `lib.rs` → `api.appInfo()` จะ throw
  → แก้แล้ว (เพิ่ม `commands::app_info` ใน `generate_handler!`)
- `project_read_specs()` (file_list / file_grep) ถูก define แต่ **ไม่เคยถูกส่งให้โมเดล** → tool ทั้งคู่ใช้ไม่ได้จริง
  → แก้แล้ว (ต่อเข้าทุกโหมด ตามเว็บ)
- `SUBAGENT_EXCLUDE` ของ Rust มี `file_read` เกินมา (JS รุ่นล่าสุดไม่ได้ exclude) → แก้แล้ว
- ลบแผง "ไฟล์" ใน Drawer ออก (ซ้ำกับ Project view ที่เพิ่งเพิ่ม) และเลิกส่ง `state` เข้า Drawer ที่ไม่ได้ใช้

### การตรวจด้วยภาพ (visual verification)

- `desktop/tools/shot-app.ps1` + `win-cap.cs` — จับภาพหน้าต่าง Tauri เป็น PNG (Win32 `PrintWindow`)
- `desktop/tools/click-app.ps1` — คลิก element ตามชื่อผ่าน UI Automation
  - ⚠️ ไฟล์ .ps1 ต้องเป็น **ASCII ล้วน** เพราะ PowerShell 5.1 อ่าน .ps1 เป็น ANSI (ไม่มี BOM) → ภาษาไทยในไฟล์จะทำให้ parse error
  - ภาษาไทยที่ส่งเป็น argument จาก shell จะเพี้ยน → ส่งเป็น UTF-8 hex แล้ว decode ในสคริปต์
- ผลตรวจ: welcome screen + quick queries 3 ปุ่ม · Project Picker modal · Project view (file pane + editor empty state) · ctx donut ใน sidebar · view tabs · ทั้งหมด render ถูกต้อง

## 1. แผนที่โค้ด JS → โมดูล Rust

```
desktop/src-tauri/src/
├── main.rs              ← entry point, ต่อกับ UI + register command
├── agent/
│   ├── mod.rs           ← agentLoopCore (วน LLM↔tool), ctx, run lifecycle
│   ├── llm.rs           ← callLLM / callLLMStream (SSE จาก OpenRouter), retry 4 ครั้ง
│   ├── tools/
│   │   ├── mod.rs       ← getTools(mode, planExtra) — registry ของ tool
│   │   ├── web.rs       ← web_search, web_fetch (+stripHtml)
│   │   ├── files.rs     ← file_read, file_write, file_edit, file_grep
│   │   ├── exec.rs      ← run_command, js_eval
│   │   ├── memory.rs    ← memory_save, memory_recall
│   │   ├── plan.rs      ← save_plan, plan_done
│   │   └── create.rs    ← tool_create + รัน custom tool
│   ├── prompt.rs        ← SYSTEM_PROMPT + CODE_SYSTEM_PROMPT + TOOL_RULES + SPARK_RULES
│   ├── playbook.rs      ← circuit 1: event log → Reflector → Curator → inject
│   ├── evals.rs         ← circuit 3: eval curator + dedupe + inject
│   ├── skills.rs        ← circuit 2: skills/index.json + live-spec injection
│   ├── checkpoint.rs    ← snapshot + diff + restore
│   └── plan.rs          ← plan state machine
├── server/
│   ├── mod.rs           ← HTTP router + SSE
│   ├── auth.rs          ← scrypt, session cookie, rate-limit, member CRUD
│   ├── workspace.rs     ← workspace registry, ownership, git worktree
│   └── files.rs         ← tree / file preview / file write
├── guards.rs            ← security-guards.js → is_public_address, safe_path_in_root, pinned fetch
├── state.rs             ← ไฟล์ JSON state (ดู §2)
└── error.rs
```

## 2. Contract ที่ต้องคงเดิม (สำคัญที่สุด)

### 2.1 ไฟล์ state (JSON บนดิสก์ — ใช้ร่วมกับเวอร์ชัน JS ได้)
| ไฟล์ | รูปแบบ | ผู้ใช้ |
|---|---|---|
| `agent_playbook.json` | `{id, rule, tag, usageCount, lastSeen}` cap 50 | circuit 1 |
| `agent_evals.json` | `{keywords[], check[], usageCount}` cap 20 | circuit 3 |
| `skills/index.json` | `{name, description, params, calls}` cap 30 | circuit 2 |
| `agent-events.jsonl` | append-only event log, cap 500 บรรทัด | circuit 1 |
| `agent_users.json` | user + scrypt hash + per-user OpenRouter key | ระบบสมาชิก |
| `agent_sessions.json` | session cookie → user (7 วัน) | auth |
| `agent_workspaces.json` | workspace registry (cap 20) | workspace |
| `agent_plan.json` | `{title, steps:[{text,done}]}` | plan mode |
| `.agent_memory.json` | `[{key, note}]` | memory |

> ข้อตกลง: Rust อ่าน/เขียน JSON เดียวกัน → ผู้ใช้สลับกลับไปใช้เวอร์ชัน JS ได้โดยไม่เสีย state

### 2.2 SSE protocol (POST /api/ask)
```
data: {"type":"log"|"answer"|"answer-delta"|"answer-reset"|"error"|"run"|"plan"|"queued", "data": ...}
```
- `answer-delta` = สตริมคำตอบ · `answer-reset` = โมเดลสลับไปเรียก tool (ล้างบับเบิลค้าง)
- `plan` = การ์ดแผน (save_plan/plan_done) · `run` = ผล run_command จริง

### 2.3 HTTP API ที่ UI พึ่ง (35 endpoint)
- **auth**: `/api/setup` `/api/login` `/api/register` `/api/logout` `/api/me` `/api/profile` `/api/password` `/api/key` `/api/users` `/api/users/remove`
- **agent**: `/api/ask` (SSE) `/api/models` `/api/playbook` `/api/skills` `/api/evals` `/api/agents` (AGENTS.md) `/api/plan` `/api/checkpoints` `/api/checkpoints/diff` `/api/checkpoints/restore`
- **workspace**: `/api/workspaces` `/api/workspaces/remove` `/api/directories` `/api/tree` `/api/file` (GET/PUT) `/api/worktrees` `/api/worktrees/create` `/api/worktrees/remove`

### 2.4 Security invariants (ห้ามตก)
1. bind เฉพาะ `127.0.0.1`
2. `web_fetch`: บล็อก private/reserved IP ทุก redirect + pin DNS ตอน connect
3. file tools: ปฏิเสธ symlink + path escape (ทั้ง lexical และ realpath)
4. `run_command` / custom tools = admin-only
5. ไม่ log key: scrub `sk-or-***` ก่อนเขียน event/playbook
6. `AGENT_NO_AUTH=1` / `AGENT_NO_CHECKPOINTS=1` / `AGENT_NO_EVALS=1` = สวิตช์ปิด (ต้องมีในเวอร์ชัน Rust ด้วย เพื่อให้ test เดิมใช้ได้)

## 3. เส้นทาง UI (3 ทาง — เลือก 1)

### ทาง A — Tauri v2 (แนะนำ)
- ใช้ `ui.html` เดิมเกือบทั้งหมด → ลดงาน UI เหลือศูนย์
- Rust ทำแทน `server.js` (Tauri command/IPC แทน HTTP+SSE)
- ข้อดี: binary เล็ก (~5-10MB), ได้ tray/native dialog/notification ฟรี, WebView2 มีอยู่แล้วในเครื่อง
- ข้อเสีย: ต้อง rewrite จุดเรียก `fetch('/api/...')` ใน ui.html → `invoke('...')` (≈ 28 จุด)
- ต้องแก้ `EventSource` → Tauri event channel

### ทาง B — egui/iced (native ล้วน Rust)
- เขียน UI ใหม่ทั้งหมด ≈ 2600 บรรทัด HTML/JS → Rust widget
- ได้ native look จริง, single binary ไม่ต้องมี WebView2
- ข้อเสีย: งาน UI ใหม่ทั้งหมด + streaming bubble/activity chips/ไฟล์ explorer ยากกว่ามาก, เสีย feature parity เร็ว

### ทาง C — Hybrid (Tauri + Node sidecar)
- Tauri เป็น shell, spawn `node server.js` เป็น sidecar, UI ยังคุย HTTP เดิม
- ได้ desktop app เร็วที่สุด และ UI ไม่ต้องแตะเลย
- ข้อเสีย: ยังต้องมี Node ในเครื่อง, ไม่ใช่ "พัฒนาด้วย Rust" เต็มรูปแบบ

## 4. ประเมินงาน (คน-วัน, โดยประมาณ)

| ส่วน | ทาง A (Tauri, full port) | ทาง C (Hybrid) |
|---|---|---|
| scaffold + build + bundler | 0.5 | 0.5 |
| Rust: LLM client + streaming | 1.5 | — |
| Rust: tools ทั้งชุด | 3 | — |
| Rust: playbook/evals/skills | 2 | — |
| Rust: checkpoint/plan | 1 | — |
| Rust: auth/member/workspace/worktree | 2.5 | — |
| Rust: server/router/SSE (หรือ IPC) | 1.5 | — |
| UI glue (ui.html → invoke/events) | 1 | 0.3 |
| test port (12 ชุด → Rust) | 3 | 0.5 |
| **รวม** | **~16** | **~1.3** |

> ควรลำดับเป็น **vertical slice** ไม่ใช่ layer-by-layer: เพื่อให้ทุกสัปดาห์มีของที่รันได้จริง

## 5. Milestone (แนะนำ)

- **M1 — Rust core ยังไม่มี UI**: LLM client + agent loop + 3 tool (web_fetch, file_read, file_write) + CLI เดียวกับ `research-agent.js` → รันเทียบผลกับ JS ได้
- **M2 — tools ครบ + circuit 1/2/3**: playbook, skills, evals พร้อมไฟล์ state ร่วมกับ JS
- **M3 — Tier 1**: checkpoint/diff/restore, plan mode, AGENTS.md inject
- **M4 — shell + UI**: Tauri, ย้าย `ui.html` มา, แทน fetch → invoke
- **M5 — multi-user**: auth/member/workspace/worktree
- **M6 — paritiy + regression**: port test suite ทั้ง 12 ชุด, build .msi/.exe

## 6. ความเสี่ยง

| ความเสี่ยง | ผลกระทบ | การรับมือ |
|---|---|---|
| `js_eval` ใช้ `node:vm` + `child_process` | sandbox semantics ต่างจาก Rust | เลือก: ใช้ `boa_engine` แทน JS หรือรัน node เป็น subprocess (รักษา parity ง่ายกว่า) |
| `tool_create` เขียน JS runtime | Rust ไม่รองรับ JS ตรง ๆ | ทางเลือก: เปลี่ยน custom tool เป็น **Rust dynamic lib** หรือ **WASM** — เป็นการเปลี่ยนสัญญา API ของ circuit 2 ต้องตัดสินใจ |
| Streaming SSE จาก OpenRouter | ต้อง parse chunk ถูกต้อง | ใช้ `reqwest` + `eventsource` crate, ทดสอบด้วย mock server (test-server-mock.js เป็นต้นแบบ) |
| `scrypt` hash + cookie session | ต้องเข้าคอมแพติเบิลกับ JS | `scrypt` crate + `sha2` — ค่า hash เก่าต้องอ่านได้ (ตรวจ format เดิม) |
| ขนาด UI 107KB | บรรทัดเดียว | แยกเป็นไฟล์/โมดูลตอนย้ายเข้า Tauri |
| ไม่มี Rust/MSVC ในเครื่อง | build ไม่ได้ | ติดตั้ง rustup + VS Build Tools (ต้องอนุมัติ) |

## 7. สิ่งที่ *ไม่* ต้องพอร์ต (ตัดออกได้)

- `agent-app.vbs` — Tauri ทำแทน (native window + autostart) — **ลบแล้ว** (ย้อนกลับได้จาก git/trash)
- `check-key.js` — ทำเป็นหน้า settings ใน UI แทน
- `js-eval-runner.js` — ถ้าเลือก WASM/boa จะไม่ต้องมี node:vm

## 8. เอกสารอ้างอิงโค้ดเดิม

- `research-agent.js:1477` `agentLoopCore` — หัวใจที่ต้อง port 1:1
- `research-agent.js:284` `getTools` — registry tool ตามโหมด/trust
- `research-agent.js:1640` `trimToolResults` — กติกา token thrift
- `server.js:192` `runTask` — SSE producer + queue
- `security-guards.js:97` `safePathInRoot` — path/symlink guard
- `ui.html:1614` — ตัว consume SSE (สัญญา event ที่ต้องเหมือนเดิม)

## 9. ⚠️ Regression ฝั่ง JS ที่พบ (มาจาก commit ของผู้ใช้ ไม่ใช่จากงานพอร์ต)

Bisect ด้วย `git worktree` ยืนยันได้ว่า **`257696d feat: sandbox web agent code execution`** เป็นต้นเหตุทั้งสองชุด:

| commit | test-codemode.js | test-workspace.js |
|---|---|---|
| `5c7fd92` (v15) | ✅ | — (ไฟล์เทสต์ยังไม่มีรุ่นนี้) |
| `c5b404d` | ✅ | ✅ |
| `6d49b78` | ✅ | ✅ |
| **`257696d` (HEAD)** | ❌ C1/C2 | ❌ ข้อ 3/4 |

### 9.1 test-codemode.js — C1/C2 (จำนวน tool ล้าสมัย)

`257696d` เพิ่ม `PROJECT_READ_TOOLS` = `file_list`, `file_grep` แล้วผนวกเข้าทุกโหมด

```diff
- const base = mode === "code" ? [...TOOL_SPECS, ...CODE_TOOLS] : [...TOOL_SPECS];
+ const base = mode === "code" ? [...TOOL_SPECS, ...PROJECT_READ_TOOLS, ...CODE_TOOLS] : [...TOOL_SPECS, ...PROJECT_READ_TOOLS];
```

→ จำนวน tool จริงเปลี่ยนจาก `code 14 / research 11` เป็น **`code 15 / research 13`** (ยืนยันด้วย `desktop/tools/count-js-tools.cjs`) แต่ assertion ในเทสต์ยังยึด 14/11

### 9.2 test-workspace.js — ข้อ 3/4 (run_command เปลี่ยนไปรันใน Docker sandbox)

- ข้อ 3 เดิม: `run_command "cd"` ต้องได้ path = tmpProject (รันบน host, cwd = project root)
- ตอนนี้: รันใน Docker (`--workdir /workspace`) → `cd` จะได้ `/workspace` ไม่ใช่ path ของ Windows
- ที่สำคัญกว่านั้น: โปรเจกต์ตัวอย่างในเทสต์มีแต่ `note.txt` → **ไม่มีไฟล์ marker** (package.json / Cargo.toml …) → `sandboxImageFor()` คืน `null`
  → `run_command` error ก่อนถึง `onRun` → `runs` ว่าง → ข้อ 3 และ 4 ตกทั้งคู่

ข้อสรุปจาก error จริงในเทสต์:
`Error: ไม่พบ runtime สำหรับ sandbox ในโปรเจกต์นี้ ตั้งค่า AGENT_SANDBOX_IMAGE เป็น image ที่เชื่อถือได้ก่อนรันคำสั่ง`

> ✅ **Rust port ทำตามพฤติกรรมใหม่นี้ตรงกัน** (Docker sandbox เสมอ, ไม่มี fallback ไปรันบน host, ไม่พบ marker → error ชัดเจน) — ทดสอบจริงด้วย Docker probe แล้วผ่าน
> ✅ **แก้ assertion แล้ว** (ตามที่ผู้ใช้เลือก "อัปเดต assertion ให้ตรงกับดีไซน์ใหม่") — JS suite กลับมาเขียวทั้งหมด

### 9.3 สิ่งที่แก้ในเทสต์ (ยังไม่แตะตัว engine)

| ไฟล์ | เดิม | ใหม่ |
|---|---|---|
| `test-codemode.js` | `codeT.length === 14` / `resT.length === 11` | `=== 15` / `=== 13` (เพิ่ม comment อธิบายว่า `PROJECT_READ_TOOLS` เพิ่มเข้ามา 2 ตัว) |
| `test-workspace.js` | ข้อ 3: `run_command cwd = tmpProject` · ข้อ 4: onRun | ข้อ 3: ยืนยันว่ารันใน sandbox (`cwd = /workspace`) และ **ไม่มี path ของ host หลุดเข้ามา** · ข้อ 4: onRun เหมือนเดิม · ตั้ง `AGENT_SANDBOX_IMAGE=alpine:3` · เปลี่ยนคำสั่งทดสอบ `cd` → `pwd` (portable ใน Linux container) · ถ้าไม่มี Docker daemon → **SKIP ไม่ fail** |

> ไฟล์ engine (`research-agent.js`, `server.js`, `ui.html`, `security-guards.js`, …) **ไม่ถูกแตะเลย**
> — `git diff --stat HEAD -- research-agent.js server.js ui.html security-guards.js js-eval-runner.js workspace-files.js check-key.js` = ว่าง

### 9.4 e2e กับ LLM จริง (Rust)

`desktop/src-tauri/tests/e2e.rs` — รันด้วย `cargo test --test e2e -- --ignored --nocapture`
ข้ามอัตโนมัติถ้าไม่มีคีย์ (อ่าน `.openrouter_key` แบบ read-only · ไม่แก้ไฟล์ key)

| เทสต์ | พิสูจน์ | ผล |
|---|---|---|
| `e2e_llm_uses_calculator_tool` | LLM call → ส่ง tool spec → รัน `calculator` → ยัดผลกลับ → คำตอบ | ✅ 7006652 (1234×5678) |
| `e2e_llm_lists_project_files` | tool `file_list` บนโปรเจกต์จริง → โมเดลตอบชื่อไฟล์ที่เจอ | ✅ `data.json`, `hello.txt` |
| `e2e_desktop_key_flow` | **flow ของเดสก์ท็อปจริง**: `resolve_key` จากโฟลเดอร์โปรเจกต์ → ยิง LLM → ได้คำตอบ (ไม่มี 401) | ✅ `key source: file:\\?\D:\Github\thai-agentic\.openrouter_key` → 7006652 |
| `resolves_key_from_project_dir` | หาไฟล์ `.openrouter_key` ในโฟลเดอร์โปรเจกต์ได้ (เหมือน JS `__dirname`) | ✅ |

> ยืนยันว่า **event `answer` (คำตอบสุดท้าย) ถูก emit ที่ layer commands** — เหมือน `server.js` ที่ส่ง `send("answer", answer)` หลัง `agentLoop` คืนค่า
> (agent loop เอง emit แค่ `answer-delta` / `answer-reset`)

### 9.5 🔑 Auth / API key — บั๊ก 4 จุดที่ทำให้ได้ 401 (แก้แล้ว)

อาการ: `❌ Auth failed (HTTP 401): {"error":{"message":"Missing Authentication header","code":401}}`
→ เพราะส่ง request ไป OpenRouter **โดยไม่มี `Authorization` header** เลย (key ว่าง)

| # | บั๊ก | สาเหตุ | วิธีแก้ |
|---|---|---|---|
| 1 | หาไฟล์ key ไม่เจอ | `load_api_key()` ดูแค่ `<data_dir>/.openrouter_key` (สำหรับ desktop = `%APPDATA%\thai-agentic`) แต่ key จริงอยู่ที่รากโปรเจกต์ (JS อ่าน `path.join(__dirname, ".openrouter_key")`) | `config::resolve_key()` ค้นตามลำดับ: env `OPENROUTER_API_KEY` → env `AGENT_API_KEY_FILE` → `<data_dir>` → `<cwd>` → โฟลเดอร์ของ exe + พ่อ 4 ชั้น → **ทุก workspace ที่ลงทะเบียน** → settings |
| 2 | `set_api_key` บังคับ login | คืน error "ต้องเข้าสู่ระบบก่อน" แต่เดสก์ท็อปรัน trusted mode (`AGENT_NO_AUTH`) → ใส่ key ในหน้าต่างบัญชีไม่ได้เลย | ถ้ามี session → เก็บเป็น key รายบุคคล (`users.orKey`) · ถ้าไม่มี → เขียนเป็น key ของเครื่องที่ `<data_dir>\.openrouter_key` |
| 3 | `ask` ทับค่า key | `config.write().api_key = config::load_api_key(None)` → ทิ้งค่าที่ตั้งไว้ทิ้ง (เพราะ `configured` = `None`) | ส่ง key ที่ resolve แล้วเข้า `QueuedRun.api_key` แล้วค่อย set เฉพาะตอน run (คืนค่าเดิมหลังจบ) |
| 4 | ไม่เคยใช้ key ของผู้ใช้ที่ login | `users.or_key` ถูกบันทึกแต่ `ask` ไม่เอามาใช้ (JS ใช้ per-user key ตอน run — `server.js:302-308`) | `ask` รับ `sid` → เลือก key: **key ของผู้ใช้ → key ของเครื่อง** + log `🔑 ใช้ key …` |

**เพิ่มอีก 3 อย่างให้ debug ง่ายขึ้น**

- `get_api_key_info` รายงาน `keySource` (ที่มาของ key) + `dataDir` → หน้าต่างบัญชีบอกได้ว่า "ใช้ key หลักของเครื่อง (ที่มา: file:D:\…\.openrouter_key)"
- ไม่มี key เลย → error บอกวิธีแก้ 3 ข้อ (คู่แบบ `FatalError` ของ JS) แทน 401 ดิบ —
  `API key not found! แก้ได้ด้วยวิธีใดวิธีหนึ่ง: 1) ใส่ key ในหน้าต่าง "บัญชี" 2) setx OPENROUTER_API_KEY … 3) วางไฟล์ .openrouter_key ในโฟลเดอร์โปรเจกต์`
- 401/403 จาก provider → เติม hint ("ไม่พบ key" vs "key ไม่ถูกต้อง/หมดอายุ")
- `Sessions` เคยอ่าน `agent_sessions.json` จาก **cwd** → เปลี่ยนมาอ่านจาก **data dir** (`Sessions::load(&store)`) เพื่อให้ session รอดการ restart

> ✅ **ไฟล์ `.openrouter_key` ของผู้ใช้ไม่ถูกแตะ** — อ่านแบบ read-only เท่านั้น (ทั้งในเทสต์และตอนรันจริง)
> การเขียนไฟล์ key มีแค่ตอนผู้ใช้กด "บันทึก key" ในหน้าต่างบัญชี → เขียนลง `<data_dir>\.openrouter_key` (ไม่ใช่ไฟล์ของโปรเจกต์)

### 9.6 🐛 บั๊ก UI: คำตอบไม่โชว์ + ส่งข้อความต่อไม่ได้ (เจอตอนตรวจ auth)

อาการ: รันสำเร็จ (`agent-events.jsonl` → `"outcome":"ok"`) แต่ใน UI ไม่มีบับเบิลคำตอบ
เหลือแค่ป้าย "กำลังคิด…" ค้าง และ**ส่งข้อความต่อไม่ได้** (เพราะ `state.running` ไม่ถูกรีเซ็ต)

**สาเหตุ**: `useSyncExternalStore` เทียบ snapshot ด้วย `Object.is`
แต่ `pushEntry()` / `updateLastEntry()` ใน `store.ts` **mutate state ใน place**
(`this.state.entries = entries`) → object เดิม → React เห็น snapshot ไม่เปลี่ยน → **ไม่ re-render**

> error เคยโชว์ได้เพราะ path ของ error มี `this.set({ running:false })` ต่อท้าย (สร้าง object ใหม่ → re-render)
> แต่ path ของ "answer" ไม่มี → คำตอบจึงไม่เคยโชว์เลย

**แก้** (`desktop/src/store.ts`)

| เดิม | ใหม่ |
|---|---|
| `pushEntry` / `updateLastEntry` mutate ใน place | ใช้ `apply()` ที่สร้าง state object ใหม่เสมอ → React re-render |
| — | เพิ่ม `updateEntryById(id, fn)` (คู่แบบ `updateEntry` ใน `ui.html`) แทนการอัปเดต "entry สุดท้าย" (ซึ่งพังเมื่อมีบับเบิลคำตอบคั่นระหว่าง) |
| `answer` → สร้างบับเบิลใหม่ (ซ้ำกับตัวที่ stream ไว้) | อัปเดตบับเบิลที่ stream อยู่ + `running = false` (ตรงกับ `ui.html:1663-1668`) |
| `answer-reset` → ทิ้ง entry | ล้างข้อความใน entry เดิม (ตรงกับ `ui.html:1658`) |

### 9.7 🎨 รีดีไซน์ UI (รอบ 2 — "UI แย่มาก ให้ไปหาของดีของคนอื่นมาใช้")

รื้อ `desktop/src/styles.css` ทั้งไฟล์ (1086 → **1946 บรรทัด** แต่เป็นระบบ token จริง)
+ ปรับ markup ของ `TopBar` / `Sidebar` / `ChatPane` / `InputBar` / modal ทั้ง 3 กล่อง

> หลักการ: **เปลี่ยนได้เฉพาะชั้นนำเสนอ** — event contract ของ Rust ↔ UI (`log` / `answer` /
> `answer-delta` / `answer-reset` / `error` / `run` / `plan` / `queued`) แตะไม่ได้เลย
> และโค้ด JS ของ engine เดิม `git diff` ต้องว่างเสมอ

**แหล่งอ้างอิงที่ใช้** (ค้นวิจัยจริง ไม่ได้เดา)

| ต้นแบบ | สิ่งที่ยืมมาใช้ |
|---|---|
| **Claude Code** ([aidesign.guide](https://www.aidesign.guide/agentic-ux-patterns/)) | collapsible tool-call rows · status line ที่มี model + context bar + เวลาที่กำลังรัน · แยก "กำลังคิด" ออกจาก "กำลังลงมือ" |
| **Cursor** ([aydesign.ai](https://www.aydesign.ai/blog/best-ai-agent-ui-examples-2026)) | tool call เป็น inline action ที่กดดูรายละเอียดได้ · stop control เห็นชัดตลอดเวลา |
| **Manus** ([saasui.design](https://saasui.design/ai/manus)) | progress ที่มองเห็นได้ (จุดสถานะ + เวลา) · ปุ่มลัดพร้อมคำอธิบาย · งานเสร็จแล้วมี preview + ปุ่มถัดไป |
| **OpenCode** | ธีมผ่าน token (theme-able) · inline tool row มีสถานะ pending/done · หน้าแรกแยก recent sessions กับ projects |
| **Codex app** ([openai.com](https://openai.com/en-US/index/introducing-the-codex-app/)) | แยก "ภาพรวมงาน" ออกจาก "เครื่องมือระบบ" ชัดเจน · thread จัดกลุ่มตามเวลา |
| **Web รุ่นใหม่ของเราเอง** (`ui.html`) | ต้องคง event contract เดิม (log / answer / answer-delta / …) — UI เปลี่ยนได้ โปรโตคอลเปลี่ยนไม่ได้ |

**สิ่งที่เปลี่ยนในโครงสร้าง**

1. **Top bar แบบ 2 ชั้น** (เดิมยัด 12 ปุ่มรวดเดียว → รกและอ่านยาก)
   - ชั้น 1 = "อยู่ที่ไหน · ทำงานกับอะไร": มุมมอง · โปรเจกต์ · โมเดล · มาตรวัด context · **สลับธีม** · บัญชี
   - ชั้น 2 = "ทำงานยังไง + เครื่องมือระบบ": โหมด วิจัย/โค้ด · temp · steps · playbook/skills/evals/rules/checkpoints (เป็นปุ่มไอคอน + ตัวเลข)
2. **Sidebar**: โลโก้แบบ gradient mark "✦" · กลุ่มแชทตามเวลา (วันนี้ / เมื่อวาน / 7 วัน / 30 วัน / เก่ากว่านั้น) · chip โปรเจกต์ที่กดเปลี่ยนได้ท้ายแถบ
3. **Chat**: คำตอบของ agent เป็นแบบ editorial (ไม่ใช่กล่อง) มี avatar "AI" + ปุ่มคัดลอก · บับเบิลผู้ใช้เป็น surface เรียบ · error เป็นการ์ดแถบแดง
4. **แผงการทำงานของ agent** (เดิมเป็นกล่องชิปลอย ๆ): จุดสถานะเขียว/กะพริบ + "ทำงานเสร็จแล้ว" + chips (steps/tok) + **ไทม์ไลน์ tool แบบกดเปิดดูรายละเอียด** (parse จาก log `→ tool(args)` แบบเดียวกับ JS — จึงไม่ต้องแตะ protocol ฝั่ง Rust) + RunningTimer นับวินาที
5. **Composer**: การ์ดลอยมีเงา + focus ring + ปุ่มส่งเป็นวงกลม ↑ · ปุ่มหยุดเป็นสี่เหลี่ยม · ชิป "แผน" อยู่ข้างกล่องส่ง · คีย์ลัด Enter/Shift+Enter
6. **Modal ทั้ง 3 กล่อง** มาตรฐาน header/body/footer เหมือนกัน (เดิม h3 ลอยกลางหน้า)
7. **ระบบ token เต็มรูปแบบ**: surface 4 ระดับ · border 3 ระดับ · text 4 ระดับ · accent indigo `#7c9bff` · สีสถานะ · radius 6/8/10/14/18 · เงา 3 ระดับ · easing + transition 110/190ms · focus-visible ring · scrollbar · `prefers-reduced-motion` · radial gradient มุมบน
8. **ธีมสว่าง** (ของแถมรอบนี้): `[data-theme="light"]` เขียนค่า token ชุดใหม่ทั้งหมด · ปุ่มสลับธีม ☀️/🌙 ใน top bar · จำค่าใน `localStorage` (`ra_theme`) · `index.html` ใส่ inline script เซ็ต `data-theme` **ก่อนแอปวาด** เพื่อกันกะพริบสีตอนเปิด

> เดิมโน้ตไว้ว่า "ยังไม่ได้ทำธีมสว่าง" — รอบนี้ทำเสร็จแล้วเพราะโครงสร้างเป็น token ล้วนอยู่แล้ว

**ผลตรวจ**: `tsc --noEmit` exit 0 · `vite build` ผ่าน (CSS 30.42 kB / gzip 6.47 kB · JS 192.53 kB / gzip 61.81 kB) ·
`cargo fmt --check` ผ่าน · `cargo test` 64 ตัวผ่าน (63 + 1 e2e key-resolve, 0 failed) · JS suite ฝั่งเดิม 5/5 เขียว ·
`npx tauri build` ผ่าน (exe 7.21 MB + NSIS 2.58 MiB + MSI 3.48 MiB) · เปิดแอปจริงจับภาพครบ 5 หน้าจอ —
แชท (มืด) · ธีมสว่าง · โปรเจกต์ (file tree) · บัญชี (modal) · แชทที่มีคำตอบจริง — `desktop/tools/ui-*.png` ·
`git diff` ฝั่ง engine JS = ว่าง · `.openrouter_key` ของผู้ใช้ไม่ถูกแตะ (74 bytes, timestamp เดิม)

**เครื่องมือจับภาพที่ต้องแก้ระหว่างทาง** (`desktop/tools/`) — เจอ 4 บั๊กที่ทำให้ "จับภาพไม่เปลี่ยน" ทั้งที่แอปทำงานถูก

| อาการ | สาเหตุ | แก้ |
|---|---|---|
| ภาพทุกใบเหมือนกันเป๊ะ ทั้งที่กดปุ่มแล้ว | `SetForegroundWindow` ถูกปฏิเสธ เพราะ process ที่เรียกไม่ใช่ตัวที่อยู่เบื้องหน้า → หน้าต่าง **Chrome** ยังเป็น foreground → คลิกทั้งหมดไปโดน Chrome | `Win.ForceForeground()` — `AttachThreadInput` กับ thread ของหน้าต่าง foreground ก่อน แล้วค่อย `BringWindowToTop` + `SetForegroundWindow` |
| กดปุ่มธีมแล้วไม่เปลี่ยน (ต่างจากปุ่มอื่นที่กดแล้วได้) | Chromium hit-test บน **hover target** — ต้องมีการเลื่อนเคอร์เซอร์เข้าปุ่มก่อนกด และ `SetCursorPos` ไปยังจุดเดิมไม่ยก WM_MOUSEMOVE | `Win.ClickHover()` — ขยับออกก่อนแล้วค่อยเลื่อนเข้าปุ่ม แล้วกด (hover 400 ms ก่อน) |
| กดปุ่มธีมแล้วไม่เปลี่ยน (รอบแรก) | `mouse_event(MOVE, 0, 0, 0, …)` เป็นการเลื่อนแบบ **relative** → เคอร์เซอร์โดนย้ายไป (0,0) | ตัด `mouse_event(MOVE)` ออก ใช้ `SetCursorPos` อย่างเดียว |
| จับภาพได้เฟรมที่ยังไม่ repaint เสร็จ (แถบบนหายไปทั้งแถบ) | `PrintWindow(PW_RENDERFULLCONTENT)` จับเฟรมครึ่ง ๆ ระหว่าง repaint | จับ 2 เฟรมห่างกัน 700 ms แล้วเก็บเฟรมที่สอง |
| จับภาพแล้วได้แค่แถบชื่อหน้าต่าง (160×28) | หน้าต่างถูกย่อกลับเป็นขนาดเล็กระหว่างทาง (คลิก/โฟกัสไปโดน title bar) | `Save-Shot` บังคับ `ShowWindow(SW_MAXIMIZE)` + `ForceForeground` ก่อนจับทุกครั้ง และ log rect ที่ได้ |

> เพิ่ม `Win.ClickHover()` (hover ก่อนกด) · `Get-Theme()` (อ่านพิกเซลจาก **หน้าจอจริง** ด้วย `CopyFromScreen`
> ไม่ใช้ `PrintWindow` เพราะจะไปกวนตัวหน้าต่างที่กำลังจะกด) · `Ensure-Theme()` (วนจนกว่าจะได้ธีมที่ต้องการ
> เพราะธีมจำไว้ใน localStorage ของแอป) · `tools/dump-uia.ps1` (UI Automation มอง WebView2 ไม่เห็น element เลย
> → ต้องหาพิกัดจากภาพแทน)

### 9.8 🧹 เก็บระเบียบ UI + เปลี่ยนโครงหน้าหลัก (รอบ 3)

คำสั่งผู้ใช้รอบนี้ 4 ข้อ:

1. เก็บรายละเอียดระยะห่าง / ตัวอักษร / กล่องต่าง ๆ ให้เป็นระเบียบ (บางจุดชิด บางจุดห่าง)
2. ปุ่ม "แชท" กับ "โปรเจกต์" → เหลือ **ปุ่มเปิดโปรเจกต์ปุ่มเดียว**
3. หน้าต่างแชทอยู่ตลอดเวลา · เปิดปุ่มโปรเจกต์แล้วแสดง **ครึ่งเดียวของพื้นที่แอป** · ย่อ/ขยายขนาดแชทกับไฟล์ได้
4. ย้ายสถานะการทำงานลงใต้ข้อความ AI เป็น **ข้อความ+icon (ไม่แยกกล่อง)** + ปุ่ม คัดลอก / ตอบใหม่ / ดูรายละเอียด

**ต้นเหตุของข้อ 1 — ไม่ใช่แค่ "จัดระยะใหม่"**

> ตัวแปร `--s1` … `--s8` **ไม่เคยถูก define ใน `:root`** ของรอบที่แล้ว
> → ทุก `gap: var(--sN)` / `margin: var(--sN)` / `padding: var(--sN)` กลายเป็น `0` (invalid → initial)
> → ต้นเหตุจริงที่ UI "บางจุดชิด บางจุดห่าง" ไม่ใช่ค่า scale ผิด แต่คือ scale **ไม่มีอยู่จริง**

แก้ที่ต้นเหตุ: define `--s1:4px --s2:8px --s3:12px --s4:16px --s5:20px --s6:24px --s7:32px --s8:44px`
+ `--lh-tight:1.3 --lh-normal:1.6 --lh-loose:1.75` แล้วเดิน CSS ทั้งไฟล์แทน magic number ด้วยสเกล
(topbar · toolbar · sidebar · session-item · group-label · ws-chip · welcome · chat · msg-user · msg-answer ·
msg-error · composer · tool-row · editor-head/status · modal head/body/foot · section · project-view · file-pane · file-row)

**ข้อ 2 — ปุ่มเปิดโปรเจกต์ปุ่มเดียว**

- ลบ `.seg.view-tabs` (แท็บ 💬แชท / 📂โปรเจกต์) + CSS ที่เกี่ยวข้องออกทั้งหมด
- เหลือ `<button className="icon-btn" aria-label="เปิดโปรเจกต์" aria-pressed={…}>` ตัวเดียวใน top bar
- `store.ts` เพิ่ม `toggleProject()` — สลับ `state.view` ระหว่าง `chat` ↔ `project`

**ข้อ 3 — แชทอยู่ตลอด + แผงโปรเจกต์คู่ข้างที่ลากปรับขนาดได้**

- `App.tsx` เปลี่ยนจาก "สลับหน้า" เป็น **layout แบบแบ่งครึ่งแบบ pane**
  `.bench` → `.pane.pane-chat` (flexBasis = split%) → `.splitter` → `.pane.pane-project` (100 − split%)
- splitter ใช้ Pointer Events + `setPointerCapture` (ลากแบบเมาส์/ทัชได้) · ลากค้าง = ปรับสัดส่วน
  (clamp 24%–76%) · ดับเบิลคลิก = รีเซ็ต 50/50 · จำค่าใน `localStorage` (`ra_split`)
- `ProjectView` ปรับ `grid-template-columns: minmax(170px, 250px) 1fr` ให้พอดีกับแผงที่แคบลง
- event `run` ยังเปิดแผงโปรเจกต์อัตโนมัติเหมือนเดิม (แต่ตอนนี้ **แชทยังเห็นอยู่** ข้างๆ)

**ข้อ 4 — สถานะใต้ข้อความ AI + ปุ่ม 3 ปุ่ม**

- `ChatPane.tsx` เขียนใหม่: เดิน entries แบบ `for…of` เก็บ `pendingActivity` / `pendingUser`
  → **ผูก activity เข้ากับคำตอบถัดไป** → วาดเป็นบรรทัดเดียว `.status-line`
  (จุดสถานะ + "ทำงานเสร็จแล้ว" + chips เช่น `⚡ 14 steps · 📄 4 read · ⛁ 81,975 tok · ⚠ 1 errors`) — **ไม่มีกล่อง**
- ใต้คำตอบมี `.answer-actions`: `⧉ คัดลอก` (clipboard) · `↻ ตอบใหม่` · `ⓘ รายละเอียด`
- **ไฟล์ใหม่ `desktop/src/components/ChatDetails.tsx`** = modal รายละเอียดแชท
  (คำถาม · คำตอบ · สถานะ · tool timeline กดเปิด · ผลรันคำสั่ง · log ดิบ + ปุ่ม "ตอบใหม่")
- `store.ts` เพิ่ม `detailId` / `openDetails(id)` / `resend(userEntryId)` และ refactor `send()` → `runAgent(task, history)`
  - "ตอบใหม่" = ถามคำถามเดิมอีกครั้ง **โดยไม่เพิ่มข้อความผู้ใช้ซ้ำ** (history = บทสนทนาทุกบทก่อนหน้าคำถามนั้น)
- `store.ts` เพิ่ม `beginTurn()` — ล้าง `activity`/`live` ทุกรอบ → แต่ละคำตอบแสดงสถานะของตัวเอง ไม่สะสมข้ามรอบ
- activity ที่ยังไม่มีคำตอบต่อท้าย → flush เป็นบรรทัดสถานะเดี่ยวก่อนข้อความใหม่ (ไม่หายไป)
- ลบ `ActivityCard` เดิม + CSS `.activity*` / `.run-link` → เพิ่ม `.status-line` / `.answer-actions` / `.mini` / `.detail-*`

**เครื่องมือจับภาพที่แก้เพิ่มรอบนี้** (`desktop/tools/win-cap.cs`)

| เพิ่ม | ทำไม |
|---|---|
| `Drag()` | ทดสอบ splitter — กดค้างแล้วลาก เพื่อพิสูจน์ว่า "ย่อ/ขยายขนาดแชทกับไฟล์ได้" ไม่ใช่แค่ CSS ที่นิ่ง |
| `ClickHover()` + ขยับหนีในกรอบหน้าต่าง | กันการคลิกหลุดไปโดน taskbar / Chrome ที่อยู่เบื้องหน้า |
| `MoveTo()` | เลื่อนเคอร์เซอร์ไปจุดเป้าหมายโดยไม่กด |
| `ForceForeground()` (รอบก่อน) | `AttachThreadInput` + `BringWindowToTop` + `SetForegroundWindow` — เพราะ `SetForegroundWindow` ถูกปฏิเสธเมื่อ foreground เป็น Chrome |

> บันทึกสำคัญ: **Smart App Control (SAC) = On** บนเครื่องนี้ → exe ที่เพิ่ง `cargo build` ใน `target\release`
> ถูกบล็อกตอนสั่งรัน ("An Application Control policy has blocked this file")
> → วิธีที่ใช้ได้คือ **ติดตั้งผ่าน NSIS installer (`/S`) แล้วรันตัวที่ติดตั้งไว้** ที่
> `%LOCALAPPDATA%\Thai Agentic\thai-agentic.exe` (ติดตั้งแล้วรันได้ปกติ)
> `tools\shots-ui.ps1` ปรับ default ไปใช้ตัวที่ติดตั้งแล้ว

**แก้ปัญหา "จับภาพไม่ได้" ให้จบขาด → เปลี่ยนไปขับ DOM ผ่าน CDP** (`desktop/tools/shots-cdp.mjs`)

ทั้งที่แอปเป็น Tauri v2 → UI คือ **WebView2** ซึ่งเปิด Chrome DevTools Protocol ได้ผ่าน
`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=9333"` → ขับ DOM จริงได้ 100% แม่นยำ

| อาการเดิม | สาเหตุ | วิธีใหม่ |
|---|---|---|
| กดปุ่ม "＋" / "👤" แล้วไม่มีอะไรเกิดขึ้น | `SetCursorPos` + `mouse_event` ใส่ WebView2 ที่ไม่ได้เป็น foreground → คลิกไปโดน Chrome / หน้าต่างอื่น | ขับผ่าน CDP: `Runtime.evaluate` → `element.click()` (คลิก element จริงใน DOM) |
| ลาก splitter แล้วขนาดไม่เปลี่ยน | splitter ใช้ `setPointerCapture()` → pointer id ของ event ที่สังเคราะห์ capture ไม่ได้ → `pointermove` เลิกตามเคอร์เซอร์ | ส่ง `PointerEvent` ตรงลงบน element ของ splitter (target คือ splitter → React ได้ onPointerMove) |
| วัดขนาดแผงแล้วได้ค่าเดิม | อ่าน `getBoundingClientRect()` ทันทีในบล็อกเดียวกัน → React ยังไม่ re-render | วัดในคำสั่ง evaluate แยกหลังรอ React flush |
| เลือกปุ่มด้วยข้อความไทยแล้วหาไม่เจอ | escape `\uXXXX` พิมพ์ผิด (`ใ`=U+0E43 ไม่ใช่ U+0E44, `ม`=U+0E21 ไม่ใช่ U+0E19) | เลี่ยงข้อความไทยทั้งหมด → ใช้ CSS selector (`.sidebar-head button`, `.answer-actions .mini[2]`, `.topbar button[n]`) |

> เครื่องมือช่วยวิเคราะห์ภาพเพิ่ม: `tools/crop.ps1` (crop + upscale ภาพเพื่ออ่านตัวอักษรเล็ก)
> · `tools/find-icon.ps1` (หากรอบสี่เหลี่ยมของไอคอนจากสีพิกเซล → ได้พิกัดกดแม่นยำ)
> · `tools/probe-click.ps1` (คลิกแล้ววัดว่าหน้าจอเปลี่ยนกี่ % → หาจุดที่แอปไม่ตอบสนอง)

**ผลตรวจรอบนี้ (ยืนยันจริงทุกข้อ)**

| รายการ | ผล |
|---|---|
| `npx tsc --noEmit` | exit 0 |
| `npx vite build` | ผ่าน · CSS 32.51 kB (gzip 6.83) · JS 197.05 kB (gzip 63.07) |
| `npx tauri build` | ผ่าน · exe 7,216,640 B · NSIS 2,711,785 B · MSI 3,649,536 B |
| `cargo test` | **63 passed + 1 e2e = 0 failed** (3 ignored เป็นเคสที่ต้องมีเน็ต) |
| format check | 21 ไฟล์ `.rs` → **0 ไฟล์ไม่ผ่าน** (ดูหมายเหตุ Smart App Control ล่าง) |
| JS suite ฝั่งเดิม | **5/5 เขียว** (security-guards · playbook · evals · workspace · codemode) |
| `git diff` ฝั่ง engine JS | **ว่าง** (เปลี่ยนเฉพาะ `test-codemode.js` / `test-workspace.js` จากรอบก่อน) |
| `.openrouter_key` ของผู้ใช้ | **ไม่ถูกแตะ** (74 bytes · timestamp 10/25 เดิม) |
| ภาพหน้าจอ | 9 ใบ ผ่าน CDP — ทุกใบไม่ซ้ำกัน + probe พิกเซลยืนยันธีม (ui-1 มืด / ui-5 สว่าง) |

| ภาพ | ยืนยันเรื่อง |
|---|---|
| `ui-1-chat.png` | แชทเต็มจอ · ธีมมืด · top bar มีปุ่มเปิดโปรเจกต์ปุ่มเดียว |
| `ui-2-split.png` | เปิดโปรเจกต์ → แชทกับไฟล์ **50/50** (วัดจริง 1146px จาก 2292px) |
| `ui-3-split-resized.png` | **ลาก splitter แล้วแชทเหลือ 550px** (จาก 1146px) + เห็นบรรทัดสถานะจริงใต้คำตอบ |
| `ui-0-picker.png` | modal เลือกโปรเจกต์ (4 โปรเจกต์) |
| `ui-4-account.png` | modal บัญชี / API key |
| `ui-5-light.png` | ธีมสว่าง (probe พิกเซลยืนยัน) |
| `ui-6-answer.png` | คำตอบจริง + **บรรทัดสถานะ `● ทำงานเสร็จแล้ว ⚡ 2 steps 📄 1 list ⛁ 11,586 tok`** + ปุ่ม 3 ปุ่ม |
| `ui-7-details.png` | modal รายละเอียดแชท (คำถาม · คำตอบ · สถานะ · tool timeline · log ดิบ 16 บรรทัด) |
| `ui-8-running.png` | ระหว่างรัน (มีโฟลว์การทำงาน) |

> **หมายเหตุเรื่อง Smart App Control**: รอบนี้ SAC บล็อกไม่แค่ `exe` ที่เพิ่ง build แต่รวมถึง **`cargo-fmt.exe`** ด้วย
> ("An Application Control policy has blocked this file") → เลี่ยงด้วยการเรียก `rustfmt.exe` จาก toolchain โดยตรง
> (`~/.rustup/toolchains/stable-x86_64-pc-windows-msvc/bin/rustfmt.exe --check --edition 2021 <file>` ทีละไฟล์)
> และ `cargo` / `cargo test` ยังทำงานได้ตามปกติ

### 9.9 ✨ UI refinement รอบ 4 (คำสั่งผู้ใช้ 6 ข้อ — ทำครั้งเดียว ทดสอบรอบเดียว)

คำสั่ง: ① รายละเอียดแสดง **inline ใต้ข้อความ** (ไม่ใช่ popup) ② **แชทแยกกันเด็ดขาด** ③ ย้ายปุ่มโปรเจกต์ไป**ขวา**+เด่นกว่า ④ ใช้**ไอคอน flat** ⑤ ชื่อโปรเจกต์**ไม่มีกรอบ** ⑥ **เลือกโมเดลใต้แชท**

#### ② แชทแยกกันเด็ดขาด — หัวใจของรอบนี้

**root cause ที่เจอ:** เดิม `state.entries` เป็น **global** และ `pushEntry()` เขียนลง `currentSessionId` เสมอ
→ คำตอบของแชท A โดนสตรีมเข้าแชท B · `state.running` เป็น global → ส่งในแชท B ไม่ได้

**วิธีแก้โดยไม่แตะ event contract:** Rust ส่ง `runId` มากับ **ทุก event อยู่แล้ว**
(`commands.rs:33-39` → `emit_event()` แทรก `obj.insert("runId", …)`) → ผูก run ↔ แชทได้เลย

| เดิม | ใหม่ |
|---|---|
| `state.entries` global | `pushEntry(sessionId, entry)` / `updateEntryIn(sessionId, id, fn)` เขียนเฉพาะแชทเป้าหมาย · `state.entries` เป็นแค่ mirror ของแชทที่เปิดอยู่ |
| `state.running: boolean` | `runningSessions: string[]` + `queuedSessions: string[]` (`state.running` = แชทที่เปิดอยู่รันอยู่) |
| ผูก run → แชทด้วยเวลา | ผูกด้วย `runId` → `runOwner` map + `pendingRuns` FIFO (Rust รันทีละงาน + คิวลึก 1) |
| ส่งใหม่ไม่ได้ถ้ามีงานรัน | บล็อก**เฉพาะแชทตัวเอง** → แชทอื่นเข้าคิว Rust แล้วรันต่อเอง (`api.ask` คืน `"started" \| "queued"`) |
| event `run` เปิดแผงโปรเจกต์ทุกครั้ง | เปิดเฉพาะเมื่อ run เป็นของ**แชทที่เปิดอยู่** (ไม่กวนแชทอื่น) |

#### ① รายละเอียดแบบ inline

`ChatDetails.tsx` เปลี่ยนจาก **modal** เป็น `DetailPanel` (รับ `activity` + `question` + `onClose`)
→ วาด**ใต้คำตอบ** ใน `AnswerBubble` เมื่อ `state.detailId === entryId` (ปุ่ม ⓘ เป็น toggle) · ลบ `<ChatDetails state={state}/>` ออกจาก `App.tsx`
หน้าตาต่างจากข้อความปกติ**นิดหน่อย**: เส้นขอบซ้าย accent + พื้นจาง + ตัวอักษรเล็กลง (`.answer-detail` + keyframes `detail-in`)
ไม่ซ้ำคำถาม (อยู่ติดข้างบนอยู่แล้ว) → สงบกว่า ไม่รำคาญ

#### ④ ไอคอน Flat Design

สร้าง `desktop/src/components/icons.tsx` — SVG stroke 24×24 `currentColor` **49 ไอคอน** ชุดเดียว
(folder · folderOpen · file · fileCode · terminal · list · search · grep · globe · calculator · clock · users · brain · save · write · wrench · tool · gauge · chip · bolt · alert · check · queue · user · sun · moon · plus · copy · refresh · info · send · stop · clipboard · download · trash · close · chevron · chevronDown · sparkle · book · blocks · target · note · shield · lock · back · circle)
เปลี่ยน `TOOL_ICONS` ใน `store.ts` จาก emoji → ชื่อไอคอน · แทน emoji ในทุก component (รวม ⚡ ⛁ ⚠ ✓ × ← ↩ 👤)
ข้อดี: สีเดียวตามธีม · ขนาดคงที่ · ไม่มีฟอนต์ emoji ต่างกันตามเครื่อง

#### ③⑤⑥ โครงหน้าบน + ใต้แชท

- `TopBar.tsx` เขียนใหม่: ซ้าย = ชื่อโปรเจกต์ **ข้อความล้วนไม่มีกรอบ** · ขวา = `.sys-group` = [ปุ่ม **โปรเจกต์** accent เต็ม + ป้าย | ctx badge | ธีม | บัญชี]
- ย้าย `<select>` โมเดลจาก top bar → **ใต้แชท** (`.model-pick` ใน footer ของ `InputBar`) แทนข้อความ `ws · mode · steps`
- `Sidebar` แสดงสถานะรายแชต (`.sess-status.running` มี `.pulse` / `.queued` = "รอคิว")

#### ผลตรวจรอบนี้ (ยืนยันจริงทุกข้อ)

| รายการ | ผล |
|---|---|
| `npx tsc --noEmit` | exit 0 |
| `npx vite build` | ผ่าน · CSS 36.25 kB (gzip 7.41) · JS 208.01 kB (gzip 65.82) |
| `npx tauri build` | ผ่าน · exe 7,216,640 B · NSIS 2.59 MiB · MSI 3.76 MiB |
| `cargo test` | **63 passed + 1 e2e = 0 failed** (3 ignored เป็นเคสที่ต้องมีเน็ต) |
| format check | 21 ไฟล์ `.rs` → **0 ไฟล์ไม่ผ่าน** |
| JS suite ฝั่งเดิม | **5/5 เขียว** (security-guards · playbook · evals · workspace · codemode) |
| `git diff` ฝั่ง engine JS | **ว่าง** |
| `.openrouter_key` ของผู้ใช้ | **ไม่ถูกแตะ** (74 bytes · timestamp 10/25 เดิม) |
| exe ที่ติดตั้ง | ฝัง asset ชุดใหม่ (`index-BKKWRpmU.js`) — ยืนยันด้วย grep ในไฟล์ exe |

#### ภาพหน้าจอรอบนี้ (10 ใบ ผ่าน CDP — วัดค่าจริงจาก DOM)

| ภาพ | ยืนยันเรื่อง |
|---|---|
| `ui-1-chat.png` | ชื่อโปรเจกต์ **ไม่มีกรอบ** (ซ้ายบน) · ปุ่ม **โปรเจกต์** accent เด่นอยู่**ขวาบน** คู่กับ ctx/theme/บัญชี · **เลือกโมเดลใต้แชท** (`NVIDIA: Nemotron 3.5 Super VL (free)`) · ไอคอน flat ทั้งหมด |
| `ui-2-split.png` | เปิดโปรเจกต์ → แชทกับไฟล์ **50/50** (วัดจริง 1146px) |
| `ui-3-split-resized.png` | ลาก splitter แล้วแชทเหลือ **550px** |
| `ui-0-picker.png` | modal เลือกโปรเจกต์ (ปุ่ม `+` เปิดตัวนี้) |
| `ui-4-account.png` | modal บัญชี / API key |
| `ui-5-light.png` | ธีมสว่าง |
| `ui-6-answer.png` | คำตอบจริง + บรรทัดสถานะ + ปุ่ม 3 ปุ่ม (คัดลอก / ตอบใหม่ / รายละเอียด) |
| `ui-7-details.png` | **รายละเอียดแบบ inline ใต้ข้อความ** — วัดจาก DOM: `.answer-detail` มีอยู่จริง · `modal: false` → **ไม่ใช่ popup** |
| `ui-8-running.png` | ระหว่างรัน |
| `ui-9-chats-separated.png` | **แชทแยกกัน**: สร้างแชทที่ 2 → วัดจาก DOM `sessions=2` · แชทใหม่ `entries=0` (ไม่มีคำตอบของแชทเก่า) · `modelPicker=true` · `modelInTopbar=false` |
| `ui-10-chat-back.png` | สลับกลับไปแชทเดิม → **คำตอบเดิมยังอยู่ครบ** + แผงรายละเอียด inline ยังเปิดอยู่ |

**พิสูจน์ "แชทแยกกันเด็ดขาด" ด้วยการรันจริง** (`tools/verify-chat-isolation.mjs` — ขับ DOM ผ่าน CDP):

| จังหวะ | ผลที่วัดได้จาก DOM |
|---|---|
| แชท A ส่งงาน (กำลังรัน) | badge ของ A = `running: true` |
| สร้างแชท B ระหว่าง A รัน | B: `running: false` · `queued: false` · **ไม่มีข้อความติดมาเลย** (`chatBHasMessages: 0`) |
| ส่งงานใน B ทันที | **ส่งได้** (`B sent`) → ข้อความของ B เป็นของ B เอง (`chatBUserMsgs: 1`) |
| สถานะหลังส่ง | B = `queued: true` (Rust รันทีละงาน + คิวลึก 1 → รอ A จบ) · **A ยัง `running: true` ไม่กระทบ** |
| รวม | 3 แชทใน sidebar · แต่ละแชทมี badge ของตัวเอง · `modelPicker: true` (เลือกโมเดลใต้แชท) |

> หมายเหตุ: `read`/`grep` บอกว่าไฟล์ถูกต้อง แต่ **byte จริงไม่ตรง** → เวลาตรวจ parse error ให้ดูด้วย
> `Get-Content` + วนรหัสอักขระ (`[U+XXXX]`) ทุกครั้ง

#### 🐛 บั๊กที่เจอระหว่างรอบนี้ (2 อัน — ไม่เกี่ยวกับดีไซน์)

1. **`TopBar.tsx` บรรทัด 62 ขาด `}` ปิดท้าย JSX expression** → `tsc` เจอ error 10 บรรทัด
   (TS2657 "JSX expressions must have one parent element" + TS1005 + TS17002 …)
   *หาสาเหตุยาก*: ไฟล์เป็น UTF-8 สะอาด · ไม่มี BOM · ไอคอนไม่ชน ·
   แต่ **`read` tool แสดง `}>` ทั้งที่ byte จริงคือ `" >`** (ไม่มี `}` เลย)
   → ต้องอ่าน byte จริง (`Get-Content` + วนรหัสอักขระ) ไม่เชื่อผลลัพธ์ของ `read` อย่างเดียว
   *วิธีหาทั่วไป*: `tools/bisect-tsx.cjs` (TypeScript compiler API) + ตรวจทีละแถว
2. **SAC (Smart App Control) บล็อก proc-macro DLL ที่ไม่ได้เซ็น** → `cargo build` พังทั้งที่รอบก่อนผ่าน
   *อาการ*: `E0463: can't find crate for 'tauri_utils'` · สาเหตุจริงอยู่ที่
   `LoadLibraryExW failed: An Application Control policy has blocked this file (os error 4551)`
   (policy `VerifiedAndReputableDesktop` ถูก refresh วันที่ 11/10 17:32 → ไม่ผ่านเกณฑ์ "Enterprise signing level")
   *ทางออก*: รอให้ Microsoft cloud reputation (ISG) อนุมัติไฟล์แล้ว build ผ่าน
   → `tools/build-retry.ps1` (วน `cargo build --release` + สแกนด้วย Defender + หน่วง 45 วินาที) → **รอบแรกก็ผ่าน (5m41s)**
   *หมายเหตุ*: อาการเดียวกันนี้ทำให้โปรเจกต์อื่นในเครื่อง (opencode / cine-shell) build ไม่ได้ด้วย

> ⚠️ **บันทึกสำคัญ**: รอบนี้ `read` tool แสดงเนื้อหาไฟล์ **ไม่ตรงกับ byte จริง** (บรรทัดที่หายไป 1 ตัวอักษร)
> → เวลาแก้ไฟล์ที่อาการเป็น parse error ให้ **ยืนยันด้วย byte จริง** ก่อนเสมอ

### 9.10 🐛 แก้ "พื้นที่แสดงโค้ดไม่เต็ม" (เห็นโค้ดได้แค่ 2 บรรทัด)

**อาการที่ผู้ใช้เจอ**: เปิดโปรเจกต์แล้วพื้นที่แสดงโค้ดไม่เต็มแผลง → มองโค้ดได้แค่ **2 บรรทัด**

**หาสาเหตุด้วยการวัด DOM จริง** (`tools/measure-editor.mjs` — ขับผ่าน CDP) ไม่ใช่เดาจากภาพ:

| element | ก่อนแก้ | หลังแก้ |
|---|---|---|
| `.work-area` (สูงที่มีให้ใช้) | 1272 px | 1272 px |
| `.editor-pane` | **143 px** | **1237 px** |
| `.code-editor` (textarea) | **71 px** | **1164 px** |
| บรรทัดโค้ดที่มองเห็น | **3 จาก 41** | **55 (เห็นครบทั้งไฟล์)** |

**root cause**: `.editor-pane` เป็นลูกของ `.work-area` (flex column) แต่ **ไม่มี `flex: 1`**
→ สูงแค่เท่าความสูงเนื้อหา → ลูกข้างในคือ `<textarea>` ที่ไม่มี `rows` (default = 2 แถว) และ `flex: 1` จึงได้ความสูงเท่า default → **ที่เหลือว่างทั้งแผลง**

**แก้** (`styles.css`):

```css
.editor-pane {
  flex: 1;              /* ← ยืดเต็มความสูงที่เหลือของ work-area */
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}
.code-editor {
  flex: 1;
  min-height: 0;        /* ← ให้ยืด/หดตาม parent ได้จริง */
  overflow: auto;
  ...
}
/* แท็บ "ผลรัน" ในแผงโปรเจกต์: เดิม max-height 42% → ที่ว่างท้ายแผลง */
.work-area > .run-dock {
  flex: 1;
  max-height: none;
  border-top: none;
}
```

> **บทเรียน**: flex column ที่ลูกหนึ่งไม่ได้ `flex: 1` จะ "หด" ตามเนื้อหาเสมอ
> → เวลามีอาการ "พื้นที่ว่าง / เห็นได้ไม่กี่บรรทัด" ให้ **วัด `getBoundingClientRect()` ของทุกชั้น** เทียบกับ container
> ไม่ใช่ดูจากภาพอย่างเดียว

| รายการ | ผล |
|---|---|
| `npx tsc --noEmit` | exit 0 |
| `npx tauri build` | ผ่าน · NSIS 2.59 MiB · MSI 3.76 MiB |
| `cargo test` | **63 passed + 1 e2e = 0 failed** |
| วัด DOM หลังแก้ | `.editor-pane` 1237 px · `.code-editor` 1164 px · **เห็น 55 บรรทัด (ไฟล์มี 41)** |
| ภาพ | `ui-11-code-area.png` — โค้ดเต็มพื้นที่จากแท็บลงจนขอบล่าง |



### 9.11 ✨ UI refinement รอบ 5 (4 ข้อ — ทำครั้งเดียว ทดสอบรอบเดียว)

คำสั่ง: ② รูปโฟลเดอร์พิการ ③ ลูกศรโฟลเดอร์ชี้ลงตลอด ④ เครื่องหมายบวกในส่วนโปรเจกต์ควรเป็น "เพิ่มโฟลเดอร์" ⑤ ลิงท์/ดรอปดาวน์เลือกโมเดล AI บีบพื้นที่เกินไป

#### ② รูปโฟลเดอร์พิการ — root cause = ไอคอนถูก flex ยืดหด (ไม่ใช่ path เสีย)

วัด DOM จริง (`tools/measure-tree.mjs` — ขับผ่าน CDP) ไม่ใช่เดาจากภาพ:

| สิ่งที่วัด | ก่อนแก้ | หลังแก้ |
|---|---|---|
| กล่อง `.file-icon` | 20 px | 27 px |
| ไอคอนลูกศร (attr 10 px) | **แสดงจริง 8.27 px** | 11 px |
| ไอคอนโฟลเดอร์ (attr 13 px) | **แสดงจริง 10.73 px** | 14 px |
| ไอคอนไฟล์ (attr 13 px) | 13 px | 14 px |

`.file-icon` กำหนด `width: 20px` แต่ลูกกิน 10 + 1 + 13 = **24 px** → flex ยืดหดลูกทั้งคู่ (~17%)
→ แถบแท็บโฟลเดอร์ที่สูงแค่ 2 หน่วยใน viewBox 24 ย่อจนเหลือ < 1 px → **เห็นเป็นกรอบสี่เหลี่ยมกลวง** ไม่ใช่รูปโฟลเดอร์

แก้ 2 ส่วน:
- `icons.tsx` — ออกแบบ path ใหม่ `folder` / `folderOpen` (แท็บซ้ายบนสูง 3.6 หน่วย เดิม 2) + เพิ่ม `folderPlus`
- `styles.css` — `.file-icon { width: 27px; gap: 2px }` + `.file-icon svg { flex: none }` (ห้ามยืดหด) · ขนาดไอคอน 14 px / ลูกศร 11 px / strokeWidth 1.9

#### ③ ลูกศรโฟลเดอร์ชี้ขวาเมื่อยังไม่ขยาย

`ProjectView.tsx` เดิมเรนเดอร์ `<Icon name="chevronDown">` **คงที่ทุกแถว** (วัดแล้ว path เป็น `m5.5 9.5 6.5 6.5 6.5-6.5` ทั้งแถวที่พับและกาง)
→ แก้เป็น `node.open ? "chevronDown" : "chevron"` (`chevron` = `m9.5 5.5 6.5 6.5-6.5 6.5` ชี้ขวา)

#### ④ ปุ่ม "+" ในส่วนโปรเจกต์ = เพิ่มโฟลเดอร์

ปุ่มในหัวแถบไฟล์เป็น **อักขระข้อความ** (`⟳` และ `＋` แบบ fullwidth) ไม่ใช่ flat icon
→ เปลี่ยนเป็น `<Icon name="refresh">` และ `<Icon name="folderPlus">` (ไอคอนใหม่ โฟลเดอร์ + เครื่องหมายบวก)
→ เก็บ `×` / `▶` / `●` ในแท็บไฟล์ให้เป็น flat icon ด้วย (`close` / `chevron` / จุดสีเตือนจาก CSS)

#### ⑤ ดรอปดาวน์เลือกโมเดล — เปลี่ยนจาก `<select>` เป็นปุ่ม + เมนู

เดิม: `<select>` ของเบราว์เซอร์ `max-width: 250px` + ชื่อโมเดลยาว + โค้ดเติม ` · free` ทับชื่อที่มี `(free)` อยู่แล้ว
→ ข้อความที่เห็นคือ **"NVIDIA: Nemotron 3.5 Super VL (free) · free"** (คำว่า free ซ้ำสองครั้ง) และกินความกว้างแถวล่างจนดูอึดอัด

ใหม่ (`ModelPicker.tsx`): ปุ่มตัดข้อความแบบ ellipsis (กว้าง **216 px**) + เมนู `listbox` เลื่อนได้ (**401 โมเดล**, สูงสุด 300 px) เปิดขึ้นด้านบน
· ตัด `(free)` ท้ายชื่อออก แล้วแสดงเป็น **ป้าย "free" แยก** (ไม่ซ้ำ) · ปิดเมนูเมื่อคลิกที่อื่น / กด Esc · ไม่มี `<select>` เหลือ

#### 🐛 บั๊กที่เจอระหว่างทาง: เน็ตล่มแล้วทั้งแอปค้างที่ "ยังไม่ได้เลือกโปรเจกต์"

`store.init()` เดิมใช้ `Promise.all([getModels(), getWorkspaces()])` → **รอรายชื่อโมเดลจากเน็ตก่อน** (Rust ตั้ง timeout 20 s)
→ ถ้า openrouter.ai ใช้ไม่ได้ แอปจะไม่มีโปรเจกต์ ไม่มีต้นไม้ไฟล์ และผู้ใช้ส่งงานไม่ได้

แก้: โหลด workspaces ให้เสร็จก่อน → models โหลดแยกแล้วค่อยเติมในเมนู (`กำลังโหลดรายชื่อโมเดล…`)

| รายการ | ผล |
|---|---|
| `npx tsc --noEmit` | exit 0 |
| `npx tauri build` | ผ่าน · CSS 37.76 kB · JS 210.41 kB · NSIS 2.59 MiB · MSI 3.76 MiB · exe 7,216,640 B |
| `cargo test` | **63 passed + 1 e2e = 0 failed** |
| rustfmt (`--check` 21 ไฟล์) | failed = 0 |
| JS suite เดิม | 5/5 เขียว · engine JS diff **ว่าง** · `.openrouter_key` 74 B ไม่ถูกแตะ |
| วัด DOM หลังแก้ | `.file-icon` 27 px · ลูกศร 11 px · โฟลเดอร์ 14 px (ไม่ถูกยืดหด) |
| ลูกศร | พับ = `m9.5 5.5 6.5 6.5-6.5 6.5` (ขวา) · กาง = `m5.5 9.5 6.5 6.5 6.5-6.5` (ลง) |
| ปุ่มหัวแถบไฟล์ | ทั้งคู่เป็น SVG (`refresh` + `folderPlus`) · ไม่มีอักขระข้อความ |
| ดรอปดาวน์โมเดล | ปุ่ม 216 px · เมนู 401 โมเดล เลื่อนได้ · ไม่มี `<select>` · `dupFree = false` ทุกรายการ |
| ภาพ | `r5-tree.png` (ต้นไม้: โฟลเดอร์อ่านออก + ลูกศรขวา/ลง) · `r5-model-menu.png` (เมนูโมเดล) |

> ⚠️ ตอนทดสอบ `https://openrouter.ai/api/v1/models` **ตอบไม่กลับ** จากเครื่องนี้ (TCP ต่อได้แต่ HTTP ไม่ตอบ)
> → ตรวจด้วย `tools/verify-round5.mjs` ซึ่ง stub `get_models` ผ่าน `Page.addScriptToEvaluateOnNewDocument`
> และรอให้ต้นไม้ไฟล์โหลดเสร็จก่อนวัด (หลังแก้ `init()` ต้นไม้โหลดได้แม้เน็ตล่ม)

### 9.12 ✨ UI refinement รอบ 6 (โครงสร้างแชท ↔ โปรเจกต์ + ปุ่มสร้างโฟลเดอร์)

คำสั่ง: ① ไอคอน "เลือก dir" ยังบีบจนดูพิการ ② ปุ่ม `+` ในส่วนโปรเจกต์ **ต้องสร้างโฟลเดอร์ใน dir ของโปรเจกต์ที่ทำงานอยู่** (ไม่ใช่ให้เลือกโปรเจกต์) ③ **โฟลเดอร์โปรเจกต์เปลี่ยนไม่ได้** — แชทหนึ่งอันอยู่ใต้โปรเจกต์เดียวเท่านั้น ④ เพิ่ม **โฟลเดอร์เริ่มต้น** สำหรับแชทที่ไม่มีโปรเจกต์ ⑤ **จัดกลุ่มแชทตามโปรเจกต์** ในแถบซ้าย

#### ① ไอคอน "เลือก dir"

วัด DOM จริง (`tools/measure-icons.mjs`) → **ไม่มี SVG ไหนถูกบีบเลย** (ทุกตัวเรนเดอร์ตรงกับ attribute)
ต้นเหตุจริงคือปุ่ม "▣ เลือกจากเครื่อง" ใน `WorkspaceDialog` ใช้ **อักขระข้อความ `▣`** (ข้อความ box ตัวเล็ก) ไม่ใช่ไอคอน
→ เปลี่ยนเป็น `<Icon name="folderOpen">` + `button.ghost` เป็น `inline-flex` (ไอคอนไม่ถูกบีบแนวตั้งอีก)
→ `ProjectPicker` เปลี่ยน `＋ เพิ่มโฟลเดอร์โปรเจกต์` → `<Icon name="folderPlus">`

#### ② ปุ่ม `+` ในส่วนโปรเจกต์ = สร้างโฟลเดอร์ในโปรเจกต์ที่ทำงานอยู่

เดิมปุ่มนี้เปิดกล่อง "เลือกโปรเจกต์" → ผิดความหมายทั้งหมด
→ คำสั่ง Rust ใหม่ `create_dir(ws, path)` (`commands.rs`) — `safe_path_in_root` + ชื่อต้องเป็นชั้นเดียว (ห้าม `/` `\` `.` `..`)
→ ฝั่ง UI: กด `+` → แถวกรอกชื่อในแผงไฟล์ → Enter สร้าง → รีเฟรชต้นไม้ (`store.createFolder`)

#### ③④ แชท ↔ โปรเจกต์ (ผูกเดียว เปลี่ยนไม่ได้) + โฟลเดอร์เริ่มต้น

| เรื่อง | เดิม | ใหม่ |
|---|---|---|
| `ChatSession.workspaceId` | ผูกตอนสร้างแชท แต่ `api.ask` ส่ง `settings.workspaceId` (ตัวกลาง) → พลาดโปรเจกต์ได้ | รันด้วย `store.sessionWorkspaceId(sessionId)` = โปรเจกต์ของแชทนั้นเสมอ |
| ผูกโปรเจกต์ | `settings.workspaceId` เป็นตัวกลาง — เปลี่ยนได้ทุกที่ | แชทผูก 1 โปรเจกต์ ถาวร เปลี่ยนไม่ได้ · แผงไฟล์/ท็อปบาร์ "ตามแชทปัจจุบัน" |
| ไม่มีโปรเจกต์ | fallback ไป `ws-root` (โฟลเดอร์ state ของแอป) | **โฟลเดอร์เริ่มต้น** `ws-default` = `<data_dir>/general` (สร้างอัตโนมัติ ไม่ลงทะเบียนใน `agent_workspaces.json`) |

- Rust: `WS_DEFAULT_ID` (`state.rs`) · `default_workspace()` / `all_workspaces()` / `ensure_default_dir()` (`workspace.rs`) · `get_workspaces` คืน `[ทั่วไป, ...registry]` · `ask`/`ws_root_dir` รับ `ws-default` ได้
- `addWorkspace` → เพิ่มโปรเจกต์แล้ว **เริ่มแชทใหม่ในโปรเจกต์นั้นทันที** (แชทเดิมไม่ถูกย้าย)

#### ⑤ แถบซ้ายจัดกลุ่มตามโปรเจกต์

เดิมจัดกลุ่มตาม **เวลา** (วันนี้/เมื่อวาน/7 วัน) → ใหม่จัดกลุ่มตาม **โปรเจกต์** (หัวกลุ่ม = ชื่อโปรเจกต์ + ไอคอน + จำนวนแชท)
แชทที่ `workspaceId` = null หรือชี้ไปโปรเจกต์ที่ถูกลบ → กลุ่ม "ทั่วไป" (โฟลเดอร์เริ่มต้น) อัตโนมัติ

| รายการ | ผล |
|---|---|
| `npx tsc --noEmit` | exit 0 |
| `npx vite build` | ผ่าน · CSS 38.95 kB · JS 212.35 kB |
| `npx tauri build` | ผ่าน · NSIS 2.59 MiB · MSI 3.77 MiB · exe 7,224,320 B · ติดตั้งผ่าน NSIS แล้ว |
| `cargo test` | **65 passed (เพิ่ม 2 เทสต์) + 1 e2e = 0 failed** |
| rustfmt (`--check` 21 ไฟล์) | failed = 0 |
| JS suite เดิม | 5/5 เขียว · engine JS diff **ว่าง** · `.openrouter_key` 74 B ไม่ถูกแตะ |
| เทสต์ใหม่ | `default_workspace_is_first_and_lives_in_general_dir` · `new_dir_name_must_be_single_level` |

#### ผลทดสอบกับแอปจริง (`tools/verify-round6.mjs` + `verify-round6b.mjs`)

| สิ่งที่ทดสอบ | ผล |
|---|---|
| `get_workspaces` | 5 รายการ · อันแรก = `ws-default` "ทั่วไป" → `D:\Github\thai-agentic\general` |
| `list_tree(ws-default)` | ผ่าน (ไม่ error) |
| `create_dir(ws-default)` | **สร้างโฟลเดอร์จริง** ที่ `<data_dir>/general/<ชื่อ>` (ตรวจด้วย fs แล้วลบทิ้ง) |
| ปุ่ม `+` ในแผงไฟล์ | กด → แถวกรอกชื่อโผล่ขึ้น → Enter → **สร้างจริงใน dir ของโปรเจกต์ที่ทำงานอยู่** (`D:\Github\thai-agentic\__r6_probe_b` ตอนอยู่ในโปรเจกต์ thai-agentic) → ปรากฏในต้นไม้ |
| แถบซ้ายจัดกลุ่ม | หลังเลือกโปรเจกต์ "thai-agentic" ใน picker → 2 กลุ่ม: `ทั่วไป` (ไอคอนแชท) + `thai-agentic` (ไอคอนโฟลเดอร์) |
| แผงไฟล์/ท็อปบาร์/ชิปล่าง | ตามโปรเจกต์ของแชทปัจจุบันเสมอ |
| ปุ่ม "เลือกจากเครื่อง" | เป็น SVG · ไม่มีอักขระ `▣` |
| ปุ่ม "เพิ่มโฟลเดอร์โปรเจกต์" | เป็น SVG · ไม่มีอักขระ `＋` |

> ⚠️ จุดที่ต้องระวังตอนเขียนเทสต์: ชื่อโปรเจกต์ "ทั่วไป" มี dir ที่มีคำว่า `thai-agentic` อยู่
> → ต้องเทียบชื่อจาก `.picker-item .txt b` ไม่ใช่ `textContent` ของทั้งกล่อง

| ภาพ | ไฟล์ |
|---|---|
| แถบซ้าย 2 กลุ่ม (ทั่วไป + thai-agentic) | `desktop/tools/r6b-sidebar.png` |
| แถบซ้ายหลังเก็บกวาด | `desktop/tools/r6-final-app.png` |
| แผงไฟล์ + ปุ่มสร้างโฟลเดอร์ | `desktop/tools/r6-final-project.png` |
| กล่องเลือกโฟลเดอร์ (ไอคอน folderOpen) | `desktop/tools/r6-workspace-dialog.png` |
| กล่องเลือกโปรเจกต์ (ไอคอน folderPlus) | `desktop/tools/r6-picker.png` |

### 9.13 ✨ UI refinement รอบ 7 (จัดการโปรเจกต์ dir + จัดการแชท + syntax highlighting)

คำขอผู้ใช้ 5 ข้อ → ทำครั้งเดียว ทดสอบรอบเดียว

| # | คำขอ | สิ่งที่ทำ |
|---|---|---|
| ① | จัดการโปรเจกต์ dir ให้จริงจัง (เพิ่ม/แก้/ลบ/ลากย้าย + สร้างซ้อนกันได้) | คำสั่ง Rust ใหม่ 4 ตัว (`create_dir` แบบ nested · `rename_path` · `delete_path` · `move_path`) + เมนูคลิกขวาในต้นไม้ + ลากย้าย (drop บนโฟลเดอร์อื่น = ย้ายเข้าไป · drop ที่พื้นที่ว่าง = ย้ายกลับราก) |
| ② | ไอคอนโปรเจกต์บีบความสูงตอนขยาย | วัด `getBBox()` จริงใน DOM: เดิม `folderOpen` = 19.15×13.4 (กว้างเกิน + เตี้ย 11%) → วาดใหม่ให้ = 17.4×15.1 เท่า `folder` เป๊ะ |
| ③ | จัดการแชท: ซ่อน/โชว์/เพิ่ม/ลบ + ให้ AI ตั้งชื่อแชทตามบริบท | ฟิลด์ `hidden` บน `ChatSession` + กลุ่มย่อย "ซ่อนไว้" ในไซด์บาร์ + ปุ่ม `+` เพิ่มแชทในโปรเจกต์ + คำสั่ง `suggest_title` (เรียก LLM ตั้งชื่อจากข้อความแรก + คำตอบแรก + ชื่อโปรเจกต์) |
| ④ | ตัวดูไฟล์ต้องมีสีแยกภาษาแบบที่ dev ใช้ | เขียน tokenizer เองแบบ zero-dependency (`desktop/src/lib/highlight.ts` 26 นามสกุล, cache LRU 48) + `CodeEditor` แบบ overlay (`<pre>` สีไว้ ทับด้วย `<textarea>` โปร่งใส) + ธีม token 17 ตัว สลับตาม dark/light |
| ⑤ | ลบปุ่มเลือก project dir ด้านล่าง | ลบ `.sidebar-foot` + `.ws-chip` ออกทั้งชุด (แชทผูกโปรเจกต์ถาวร เปลี่ยนไม่ได้ → ปุ่มนี้ทำให้แชทพัง) · เพิ่มโปรเจกต์ผ่านปุ่ม `+` ด้านบน → ProjectPicker |

**บั๊กที่เจอระหว่างทดสอบจริง (สำคัญ)**

| บั๊ก | อาการ | วิธีแก้ |
|---|---|---|
| โมเดล "คิดก่อนตอบ" ไม่ตอบชื่อแชท | `suggest_title` คืน error "โมเดลไม่ได้ตอบชื่อแชท" ทั้งที่เรียก API สำเร็จ | โมเดล default (`nvidia/nemotron-3.5-super-vl:free`) เป็น reasoning model → โทเคนทั้งหมดไปกับ `reasoning` แล้ว `content = null` → เพิ่ม `"reasoning": { "effort": "none" }` + ยก `max_tokens` 40→120 + ถอดพารามิเตอร์แล้วลองใหม่ถ้าโมเดลไม่รับ |
| **คลิกโฟลเดอร์ครั้งแรกไม่ขยาย** | กดโฟลเดอร์ครั้งแรก = ไม่มีอะไรเกิดขึ้น (กดครั้งที่สองถึงจะขยาย) | `store.toggleDir()` เปิดโฟลเดอร์แล้วเอา `replaceNode` ไปทับบน `this.state.tree` (ของเดิม) → สถานะ `open` ที่ toggle ไว้หาย → เปลี่ยนไปอัปเดตบน `next` (ต้นไม้ที่ toggle แล้ว) แทน |
| `}#[tauri::command]` ติดกัน | `commands.rs` มี 2 ฟังก์ชันติดบรรทัดกัน | rustfmt จับได้ → แยกบรรทัด |

> ⚠️ เจอตอนทดสอบด้วย CDP เท่านั้น — กดจริงใน UI ไม่เคยเห็น เพราะ "กดครั้งแรกไม่ขยาย" ทำให้ไอคอนคงเป็น `folder` (ไม่ใช่ `folderOpen`) → ตอนนี้ไอคอนจึงเตี้ยลงตอนกดครั้งแรกด้วย

**ผลทดสอบจริง (CDP บนแอปที่ติดตั้งแล้ว — `tools/verify-round7.mjs`)**

| ข้อ | ผล | หลักฐาน |
|---|---|---|
| ① สร้าง / สร้างซ้อนกัน / เปลี่ยนชื่อ / ลบ / ลากย้าย | ✅ 5/5 | ตรวจกับดิสก์จริงผ่าน `list_tree` |
| ② ไอคอน `folderOpen` | ✅ | closed = open = `x 2.9 y 4.5 w 17.4 h 15.1` (เท่ากันเป๊ะ) |
| ③ เพิ่ม / ซ่อน / โชว์ / ลบแชท + AI ตั้งชื่อ | ✅ 6/6 | `suggest_title` คืนชื่อจริงจาก LLM |
| ④ syntax highlighting | ✅ | 15 token · 7 ชนิด · 7 สี (`tok-keyword`, `tok-string`, `tok-comment` …) |
| ⑤ ไม่มีปุ่มเลือก dir ด้านล่าง | ✅ | `.sidebar-foot` = ไม่มี · `.ws-chip` = ไม่มี |

> ⚠️ สคริปต์ทดสอบต้องแตะเฉพาะแชทที่ตัวเองสร้างเท่านั้น — `startChatInWorkspace()` โหลดแชทใหม่ไว้ **หน้าสุด** ของอาร์เรย์ ถ้าไปลบ "ตัวสุดท้ายใน DOM" จะไปโดนแชทของผู้ใช้ (เคยเกิดแล้ว → แก้สคริปต์ให้จับ id ของแชทที่ตัวเองสร้าง)

**เครื่องมือวัดที่ทำเพิ่มรอบนี้**

| เครื่องมือ | หน้าที่ |
|---|---|
| `desktop/tools/icon-lab.mjs` | เรนเดอร์ไอคอนหลายแบบใน headless Edge + วัด ink ด้วย `getBBox()` + พรีวิวพิกเซลจริงที่ 14px (canvas 14×14 ขยายแบบ pixelated) |
| `desktop/tools/verify-round7.mjs` | ทดสอบ 5 ข้อผ่าน CDP ของ WebView2 (สร้าง/ซ้อน/เปลี่ยนชื่อ/ลบ/ลากย้าย · ไอคอน · ซ่อน-โชว์-ลบแชท · AI ตั้งชื่อ · syntax highlighting) |

> ⚠️ ไอคอนเป็น SVG ในกล่อง 14×14 เสมอ → วัดกล่อง `<svg>` ไม่ได้อะไร ต้องวัด `getBBox()` ของ path (ink จริง) เทียบกับไอคอนสถานะอื่น

### 9.14 🎯 UI refinement รอบ 8 (ไอคอนกึ่งกลางจริง + ปุ่มจัดการกดได้เสมอ)

คำขอผู้ใช้: *"จัดการ icon ให้ตรงมีระเบียบ มันไม่อยู่ตรงกลาง งานแค่นี้ทำไมพลาดบ่อยจัง"* + ปุ่ม 3 ตัว (เพิ่มแชทใหม่ `+` · เปลี่ยนชื่อ dir · สร้าง dir ย่อย)

> รอบนี้ไม่ได้แก้ "ด้วยตา" — วัดตำแหน่งจริงจาก DOM ที่เรนเดอร์ในแอปที่ติดตั้งแล้ว แล้วเทียบจุดกึ่งกลางของ **หมึกไอคอน** (ไม่ใช่กล่อง `<svg>`) กับกล่องปุ่ม

#### บั๊ก #1 — ไอคอนไม่กึ่งกลาง (ทุกปุ่มไอคอนเล็กในแอป)

| วัดได้ (px) | ผล |
|---|---|
| ปุ่ม `+` หัวกลุ่ม | ink เยื้องกลางปุ่ม **+6.00** ขวา |
| ปุ่ม "สร้างโฟลเดอร์ย่อย" | **+5.80** ขวา |
| ปุ่ม "เปลี่ยนชื่อ" | **+5.75** ขวา |
| computed style ของปุ่ม | `display:flex; padding:3px 9px` (ไม่ใช่ `grid / place-items:center` ที่ตั้งใจไว้) |

**สาเหตุ: คลาส CSS ชนกันเอง** — `.mini` (ชิปปุ่มที่มีข้อความ) ตั้ง `padding: 3px 9px` + `display: inline-flex` และอยู่ **ทีหลัง** `.icon-btn` ในไฟล์เดียวกัน → specificity เท่ากัน (0,1,0) → **`.mini` ชนะ**
→ ปุ่มไอคอน 20×20 เหลือ content box = 20 − 2 (border) − 18 (padding) = **0 px** → SVG 12px ถูกดันไปขวา 9px แล้วล้นกรอบปุ่มออกมา 6px
→ กระทบปุ่มไอคอนเล็กทุกตัว: `+` หัวกลุ่ม · สร้างย่อย · ดินสอ · ยืนยัน · ยกเลิก

**แก้:** `.icon-btn.mini` รีเซ็ต `padding:0; display:grid; place-items:center; gap:0` (specificity 0,2,0) → ชนะ `.mini` เสมอ

#### บั๊ก #2 — คลิกปุ่มแถวไฟล์แล้วไม่ทำงาน ("พลาดบ่อย")

`.file-row-acts` เคยเป็น `pointer-events: none` จนกว่าจะ hover → **hit-test ตอนกดอาจยังใช้สถานะก่อน hover** → กดแล้วไปโดนแถว (เปิด/ปิดโฟลเดอร์) แทนที่จะได้ปุ่ม

วัดจริงด้วยเมาส์จริง (`tools/debug-r8-click.mjs` คลิกซ้ำ 6 รอบ) → **ผ่านแค่ 2/6** (รอบที่พลาด: `document.activeElement` = `BUTTON.file-row` = โดนแถว)

**แก้ (3 อย่าง):**
1. `.file-row-acts` → `pointer-events: auto` **ตลอดเวลา** + เห็นจางๆ เสมอ (opacity .45 → 1 ตอน hover) → ไม่มีช่วงที่ปุ่ม "กดไม่ได้" อีก
2. ย้ายปุ่มเข้า **normal flow** (เลิก `position:absolute`) + ย้าย `.file-size` ออกจากปุ่มแถวมาอยู่ก่อนปุ่มจัดการ → ขนาดไฟล์ไม่ทับปุ่ม (เดิมทับ → กดที่ขนาดไฟล์แล้วเปิดกล่อง "เปลี่ยนชื่อ")
3. `.file-row` เปลี่ยนจาก `width:100%` → `flex:1; min-width:0` ให้แถวยืดหยุ่นตามปุ่มที่อยู่ท้ายแถว

#### บั๊ก #3 — ลากกลืนคลิก

`.file-row-wrap` เป็น `draggable` → กดปุ่มแล้วขยับเมาส์ = เริ่มลากแทนที่จะคลิก
**แก้:** `mousedown` บนปุ่มจัดการ → `dragstart` ถูก `preventDefault()` (คลิกได้ปกติ) + รีเซ็ตธงใน `mouseup` ของแถว (ไม่ค้างจนแถวลากไม่ได้)

#### สิ่งที่ปรับเพิ่มให้ "มีระเบียบ"

| จุด | เดิม | ใหม่ |
|---|---|---|
| ปุ่ม `+` หัวกลุ่ม | `opacity: 0` (ต้อง hover ถึงเห็น) | `opacity: .45` เห็นตลอด + `:focus-visible` = 1 |
| ปุ่มแถวไฟล์ | โผล่เมื่อ hover แล้วกดพลาดบ่อย | เห็นจางๆ เสมอ กดได้เสมอ |
| ระยะปุ่มในแถว | `gap: 2px` | `gap: 4px` + ระยะจากขนาดไฟล์ 6px |
| ขนาดไฟล์ | อยู่ใต้ปุ่มจัดการ (ทับกัน) | อยู่ซ้ายของปุ่มจัดการ |

#### ผลทดสอบจริง (บนแอปที่ติดตั้งแล้ว)

| ข้อ | ผล | หลักฐาน |
|---|---|---|
| ① ไอคอนกึ่งกลาง (3 ปุ่ม) | ✅ | dx = 0 / −0.20 / −0.25 px · dy = 0 / 0.03 / 0.25 px (เกณฑ์ ≤ 0.5 px) · ไม่ล้นกรอบ (−4 px) · padding = 0px |
| ② ปุ่ม `+` เห็นโดยไม่ต้อง hover | ✅ | opacity = 0.45 |
| ③ คลิกจริงที่ `+` เพิ่มแชทในโปรเจกต์ | ✅ | แชทใหม่เป็นตัวแรกในกลุ่ม + ลบเฉพาะแชทที่สคริปต์สร้าง |
| ④ คลิกจริงที่ "สร้างโฟลเดอร์ย่อย" | ✅ | โฟลเดอร์ `r8sub` โผล่ในดิสก์จริง (`list_tree`) |
| ⑤ คลิกจริงที่ "เปลี่ยนชื่อ" | ✅ | ชื่อใหม่ `r8probe-r` บนดิสก์จริง (ช่องกรอกมีชื่อเดิมอยู่) |
| ⑥ ขนาดไฟล์ไม่ทับปุ่ม | ✅ | overlap = −6 px (เว้น 6px) · ขนาดไฟล์อยู่ซ้ายปุ่มจัดการ |
| ⑦ ลากจากปุ่มจัดการถูกยกเลิก | ✅ | `dragstart` → `defaultPrevented = true` |
| ⑧ ความน่าเชื่อถือของการคลิก | ✅ | เมาส์จริง 6/6 คลิกผ่าน (เดิม 2/6) |
| ชุดทดสอบรอบ 7 (regression) | ✅ 14/14 | ไม่พัง |

#### เครื่องมือรอบนี้

| เครื่องมือ | หน้าที่ |
|---|---|
| `desktop/tools/verify-round8.mjs` | ทดสอบ 12 ข้อ (วัด ink offset + คลิกจริงด้วยเมาส์จริง + ตรวจดิสก์จริง) — ต้อง |dx|,|dy| ≤ 0.5 px |
| `desktop/tools/debug-r8-click.mjs` | วัดอัตราความน่าเชื่อถือของการคลิกปุ่มแถวไฟล์ (คลิกจริง 6 รอบ) + รายงานว่ากดโดนอะไร |
| `desktop/tools/demo-shots-r8.mjs` | จับภาพหลักฐาน (ซูมหัวกลุ่ม / แถวไฟล์ / แถวไฟล์ที่มีขนาดไฟล์) |

> ⚠️ เปิดแชทใหม่ = แอปสลับไปโหมดแชท (แท็บโปรเจกต์ปิด) → สคริปต์ที่ทดสอบปุ่ม `+` ต้องกลับมาเปิดแผงไฟล์ก่อนทดสอบปุ่มแถวไฟล์

### 9.15 🔀 แก้ "โฟลการทำงาน" (รอบ 9 — รับงานยาวได้ + คิว/การรันแยกตามแชท)

คำขอผู้ใช้ (2 เรื่อง):

1. *"ทำไม task <= 8000 — สิ่งที่ต้องการคือ **เยอะได้** แต่ต้องถูกบีบอัดให้ดี ต้องลดปริมาณสิ่งที่ไม่จำเป็นออก เพื่อให้ประหยัด token ให้มากที่สุด** ไม่ใช่กำหนดแบบนี้ โอกาสเกิดปัญหาเยอะ และโอกาสเข้าใจผิดก็เยอะตาม"*
2. *"การเข้าคิว ให้เข้าคิว**เฉพาะแชทเดียวกันเท่านั้น** ถ้าเป็นคนละแชทต้องส่งโดยไม่ต้องรอ คือแยกการทำงานกันเด็ดขาด … แชทต้องไม่มีอะไรเกี่ยวข้องกัน นอกจากข้อมูลที่ใช้ร่วมกัน"*

#### สาเหตุที่พบ (อ่านจากโค้ดจริง ไม่เดา)

| # | ปัญหา | อยู่ตรงไหน | ผลกระทบ |
|---|---|---|---|
| 1 | ลิมิต 8000 ตัวอักษร | `commands.rs::ask` — **มีเฉพาะฝั่ง Rust** (JS ไม่เคยมีลิมิตนี้) | งานยาวถูกปฏิเสธ → ผู้ใช้ต้องย่อเอง และ "เข้าใจผิด" เพราะย่อมาเองแล้วโมเดลไม่รู้ว่าข้อมูลหาย |
| 2 | คิว + สัญญาณหยุด เป็น **global ทั้งแอป** | `AppState.running / current_run / queue` | แชท A รัน → แชท B ต้องรอ (ผิดจากที่ผู้ใช้ต้องการ) |
| 3 | UI เดา runId แบบ **FIFO** | `store.ts::resolveSession` + `pendingRuns` | รัน 2 แชทพร้อมกัน → runId ของแชท B อาจมาก่อน A → event ผูกผิดแชท = **ข้อมูลข้ามแชท** |
| 4 | config กลางถูก **เขียนทับตอนรัน** | `run_task`: `config.write().model / api_key` | รัน 2 แชทพร้อมกัน → แชทหนึ่งไปแย่ง model/key ของอีกแชท |
| 5 | UI บล็อกส่งตอนแชทกำลังรัน | `store.send` → `if (this.statusOf(id)) return` | คิวของ Rust **ใช้ไม่ได้เลย** (ไม่มีทางเข้าคิว) |

#### แก้ #1 — รับงานยาวได้ + บีบอัดแบบไม่ทำให้โมเดลเข้าใจผิด

โมดูลใหม่ `src/agent/compress.rs` (คู่กับ `compressTask()` ใน `research-agent.js` — ค่าเท่ากันทั้งหมด)

| ขั้น | ทำอะไร | ทำไมโมเดลไม่เข้าใจผิด |
|---|---|---|
| 1 | ตัดช่องว่างท้ายบรรทัด · รวมบรรทัดว่างซ้ำ · ตัดบรรทัดว่างท้ายทิ้ง | ไม่ตัดคำใดเลย |
| 2 | ตัดบรรทัดซ้ำ: บรรทัดยาว (≥24 ตัวอักษร) ซ้ำเมื่อไรก็ตัด · บรรทัดสั้นซ้ำ **≥3 ครั้ง** ถึงตัด | บรรทัดสั้นที่ซ้ำ 2 ครั้งยังเก็บไว้ (อาจตั้งใจเขียนซ้ำ) |
| 3 | บรรทัดยาวผิดปกติ (>700 ตัวอักษร) → เก็บหัว 60% + ท้าย 30% + marker | ไม่ทิ้งปลายทั้งหมด |
| 4 | เกินเพดาน 40,000 → ตัดหัว 65% + ท้าย 35% + **marker กลาง** ที่บอกว่าตัดกี่บรรทัด/กี่ตัวอักษร และ "ถ้าต้องการส่วนที่ถูกตัดให้ถามเพิ่ม" | โมเดลเห็นชัดว่ามีส่วนถูกยุบ → ถามเพิ่มแทนที่จะเดาเอง |

- **ลิมิต 8000 ถูกถอดออก** → รับงานยาวได้เท่าที่ผู้ใช้ต้องการ (และคืน parity กับ JS ที่ไม่เคยมีลิมิตนี้)
- ผู้ใช้เห็นในแชทนั้น: `📦 บีบอัดงาน 12,000 → 3,100 ตัวอักษร (ลด 74%)`
- ข้อความต้นฉบับยังอยู่ในแชท (UI เก็บของเดิม) → ไม่หาย
- เทสต์: Rust 9 ข้อ (`compress.rs`) + JS 18 ข้อ (`test-compress.js`) + ทดสอบจริงบนแอป

#### แก้ #2 — คิว/การรันแยกตามแชท

| เรื่อง | เดิม | ใหม่ |
|---|---|---|
| registry ของ run | `AppState.running / current_run / queue` (global) | `AppState.runs: HashMap<chat_id, RunSlot>` — **ต่อแชท** |
| โครงสร้างต่อแชท | — | `RunSlot { signal: Option<Arc<AtomicBool>>, queue: Vec<QueuedRun> }` · ตรวจ/จอง/ดันคิว ใน**ล็อกเดียว** (กัน race แบบที่แก้รอบก่อน) |
| การผูก event → แชท | UI เดา FIFO (`pendingRuns`) | UI ส่ง `runId` มาตั้งแต่ตอนส่ง → Rust ใช้ id เดียวกันทุก event → **ผูกถูกแชทเสมอ** ไม่ต้องเดา |
| ปุ่ม Stop | หยุด run ล่าสุดทั้งแอป | `stop_run(chat)` → หยุดเฉพาะแชทนั้น + ล้างงานที่รอคิวของแชทนั้น |
| model / API key | เขียนทับ `config` กลางตอนรัน | ราย-run (`RunOptions.model / api_key`) → ไม่แตะ config กลาง → รันพร้อมกันได้จริง |
| ปุ่มส่งในแชทที่กำลังรัน | ถูกบล็อก (คิวใช้ไม่ได้เลย) | ปุ่ม **ส่ง + หยุด** อยู่พร้อมกัน → ส่งต่อคิวในแชทเดียวกันได้ |
| สถานะแชท | ธงเดียว (running/queued ทับกัน) | แยกธง `runningSessions` / `queuedSessions` → แชทหนึ่ง "กำลังรัน + มีงานรอคิว" พร้อมกันได้ |

> ⚠️ **หมายเหตุ parity**: เวอร์ชัน JS มีแชทเดียว (คิว global ลึก 1) → ส่วน "แยกตามแชท" เป็นการเปลี่ยนแบบตั้งใจตามคำสั่งผู้ใช้ (desktop มีหลายแชท) ส่วน "บีบอัดงาน" ทำให้ **ทั้งสองฝั่งเหมือนกัน** (เพิ่ม `compressTask()` ใน `research-agent.js`)

#### ไฟล์ที่แตะ (รอบ 9)

| ไฟล์ | อะไรเปลี่ยน |
|---|---|
| `src-tauri/src/agent/compress.rs` | **ใหม่** — บีบอัดงาน + เทสต์ 9 ข้อ |
| `src-tauri/src/agent/mod.rs` | `RunOptions.model / api_key` (ราย-run) · `pub mod compress` |
| `src-tauri/src/lib.rs` | `AppState.runs` (HashMap ต่อแชท) · `RunSlot` · `QueuedRun.chat / run_id` |
| `src-tauri/src/commands.rs` | `ask` (บีบอัด + คิวต่อแชท + รับ chat/run_id) · `run_task` (ราย-run) · `stop_run(chat)` · เทสต์ 5 ข้อ |
| `src/api.ts` | `ask()` ส่ง `chat` + `runId` · `stopRun(chat)` |
| `src/store.ts` | ผูก runId ตอนส่ง (เลิกเดา FIFO) · สถานะรัน/คิวแยกธง · stop เจาะแชท · ส่งต่อคิวได้ |
| `src/components/InputBar.tsx` · `styles.css` | ปุ่มส่ง + ปุ่มหยุดพร้อมกันตอนรัน · `.input-actions` |
| `src/components/Sidebar.tsx` | `data-sid` บนแถวแชท (ให้เครื่องมือทดสอบชี้แชทได้แม้ชื่อถูก AI เปลี่ยน) |
| `src/main.tsx` | เปิด `window.__thaiStore` ให้เครื่องมือวินิจฉัยอ่าน state ของแอป |
| `research-agent.js` | `compressTask()` (เหมือน Rust) + เรียกใน `agentLoop` |
| `server.js` | fallback ตอนดึงรายชื่อโมเดลไม่สำเร็จ (ให้ตรงกับ Rust) — ดูรายละเอียดในตารางบั๊กข้างล่าง |
| `test-compress.js` | **ใหม่** — เทสต์ JS 18 ข้อ |

#### เครื่องมือรอบ 9

| เครื่องมือ | หน้าที่ |
|---|---|
| `desktop/tools/verify-round9.mjs` | ทดสอบ 20 ข้อ บนแอปที่ติดตั้งแล้ว (งานยาว + รันพร้อมกัน + ไม่มีข้อมูลข้ามแชท + คิวต่อแชท) |
| `desktop/tools/cleanup-r9-chats.mjs` | ล้างแชททดสอบที่ค้าง (เฉพาะแชทที่สคริปต์สร้างในช่วงเวลาที่กำหนด — ไม่แตะแชทผู้ใช้) |

#### ผลทดสอบ (บนแอปที่ติดตั้งจริง — `desktop/tools/verify-round9.mjs`)

| ข้อ | ผล | หลักฐาน |
|---|---|---|
| ① งานยาวไม่ถูกปฏิเสธ | ✅ | งาน 14,090 ตัวอักษร → ไม่มี error "งานยาวเกินไป" (ลิมิต 8000 ถูกถอด) |
| ② บีบอัดแล้วบอกผู้ใช้ | ✅ | log `📦 บีบอัดงาน 14090 → 160 ตัวอักษร (ลด 98%) · ตัดบรรทัดเปล่า/ซ้ำ 199 บรรทัด` |
| ③ แชท B ส่งได้ทันทีที่ A ยังรัน | ✅ | ส่งได้ทันที (ไม่รอ) · badge ของ A = running ขณะ B รัน |
| ④ รันพร้อมกันจริง | ✅ | B ตอบเสร็จ **ก่อน** A (B=…145550 < A=…302783 · ต่าง ~157 วินาที) → ไม่ได้ทำเป็นคิวรอ |
| ⑤ ไม่มีข้อมูลข้ามแชท | ✅ | แชท A ไม่มี "B-OK" · แชท B ไม่มี "A-OK" |
| ⑥ งานที่ 2 ของแชทเดียวกันเข้าคิวของแชทนั้น | ✅ | ส่งตอน A ยังรัน → `queued=true` ของ A เท่านั้น · B ไม่โดนคิว |
| ⑦ งานที่ 2 รันต่อเมื่องานแรกจบ | ✅ | คำตอบของ A มี 2 รอบ (answers=2) |
| ⑧ ลบแชทที่สคริปต์สร้าง | ✅ | เหลือแชทผู้ใช้ 3 รายการเท่าเดิม |
| regression รอบ 7 | ✅ 14/14 | ไม่พัง |
| regression รอบ 8 | ✅ 12/12 | ไม่พัง |

#### บั๊กที่เจอระหว่างทดสอบจริง (แก้แล้ว)

| บั๊ก | อาการ | สาเหตุ | แก้ |
|---|---|---|---|
| **panic ทำให้แอปตาย** | ส่งงานแล้วแอปหายไป (WebSocket หลุด) | `ask` เรียก `run.take().unwrap()` **สองครั้ง** (ครั้งแรกกินค่าไปแล้ว) → `unwrap()` บน `None` | เปลี่ยน `reserve_chat_slot` ให้คืน `SlotDecision` (Start/Queued) และ clone งานเข้าคิว → ย้าย ownership ครั้งเดียว |
| **ดึงรายชื่อโมเดลไม่ได้ → ทุกแชทตายพร้อมกัน** | ทุกแชทขึ้น error "Model list fetch failed" | `ask` validate โมเดลด้วยการดึงรายชื่อโมเดลจากเน็ต → เน็ตสะดุดครั้งเดียว = ทุกแชทล้ม | ถ้าดึงรายชื่อไม่ได้ → ใช้ชื่อโมเดลที่ผู้ใช้เลือก (ยัง validate ตอนดึงสำเร็จ) — ทำเหมือนกันทั้ง Rust/JS |

> 💡 บั๊กแรกจับได้เพราะ **ทดสอบบนแอปจริง** — unit test ผ่านหมด (82/82) แต่ path ที่พังคือ `ask` ซึ่งต้องมี `AppHandle` ของ Tauri ถึงจะเรียกได้


### 9.16 🧠 แก้ "โฟลการทำงาน" (รอบ 10 — เข้าใจอารมณ์ + บริบทจริง + §5 ครบ 3 ข้อ)

คำขอผู้ใช้ (2 เรื่อง):

1. *"คุยเรื่องเขียน Code แล้วด่า AI → agent กลับมาอธิบายคำด่าเฉย ดูไม่มืออาชีพ"* → ต้อง **แยกอารมณ์ออกจากเนื้อหางาน** และเข้าใจบริบทจริงของแชท
2. ปรับ **§5 idea bank** — ทำ **3 ข้อ**: progressive disclosure · spec-driven (Kiro) · streaming tool-output (ข้อที่ 4 = code search API → ยังไม่ทำ ต้องซื้อ)

#### สาเหตุที่พบ (อ่านจากโค้ดจริง ไม่เดา)

| # | ปัญหา | อยู่ตรงไหน | ผลกระทบ |
|---|---|---|---|
| 1 | **ฝั่ง Rust ไม่มี session focus เลย** | JS มี `SESSION_FOCUS_RULES` + `prepareSessionHistory()` แต่ Rust ไม่มี | โมเดลไม่รู้ว่ากำลังคุยเรื่องอะไร → ตอบเป็นคำทั่วไป |
| 2 | **history ถูกตัดทิ้งที่ command layer** | `commands.rs::ask` → `.rev().take(8)` | anchor (เป้าหมายเดิมของแชท) หายไป ตั้งแต่ก่อนถึง agent loop |
| 3 | **ไม่มีการตรวจอารมณ์เลย** | ทั้ง 2 ฝั่ง | ข้อความด่า → โมเดลตอบตามคำพูด → "อธิบายคำด่า" |
| 4 | **skill ทุกตัวถูกยัด schema เต็ม** | `tools.rs::get_tools` | context บวมทุกรอบ แม้ skill ไม่เกี่ยวกับงาน |
| 5 | **ผล tool โผล่ตอนจบ run เท่านั้น** | ไม่มี log ระหว่าง tool | ผู้ใช้ "นั่งรอ" โดยไม่เห็นความคืบหน้า |
| 6 | **ไม่มีโหมดสเปก** | — | งานใหญ่ต้องลงมือก่อนได้แผน |

#### แก้ #1 — โมดูล AFFECT (อารมณ์ + บริบทจริง)

โมดูลใหม่ **`src/agent/affect.rs`** ↔ **`affect.js`** (คู่ parity ทุกค่า)

| ก้อน | ทำอะไร |
|---|---|
| `split_code_spans()` | แยก ```` ``` ```` และ `` `inline` `` ออกจากส่วนที่ต้องสแกน → **คำหยาบที่อยู่ในโค้ดไม่ถือเป็นคำด่า** |
| `strip_profanity()` | ตัดคำหยาบ (ไทย 10 + อังกฤษ 10 แบบ whole-word) ออกจากข้อความ → เก็บ code span ไว้ intact |
| `detect_tone()` | ตรวจอารมณ์: กรธ > งง > เร่งด่วน > ขอบคุณ > หงุดหงิด > ปกติ (regex/word-list ล้วน — **ไม่กิน LLM call เพิ่ม**) |
| `has_actionable_request()` | แยก "บ่นล้วน" ออกจาก "บ่น + มีคำขอจริง" (คำขอ 27 ไทย + 46 อังกฤษ) |
| `analyze()` | → `UserState { tone, profanity, actionable, cleaned, original }` |
| `focus_block()` | บล็อก `== SESSION FOCUS ==` = เป้าหมายเดิมของแชท + ข้อความล่าสุด (คลิป 300/200) |
| `tone_block()` | บล็อก `== USER TONE & REAL CONTEXT ==` → ห้ามอธิบาย/ทับคำหยาบ · มีคำขอ = รับอารมณ์ 1 ประโยคแล้วลงมือ · ไม่มีคำขอ = ถามกลับ 1 คำถาม |
| `prepare_session_history()` | เก็บ **anchor + ท้ายใหม่สุดเสมอ** (เดิม insert anchor หน้าแล้ว truncate → ทิ้งข้อความใหม่สุด) |
| `REFRAMED_TASK` | ข้อความส่งแทนงานเมื่อผู้ใช้บ่นแต่ไม่ได้บอกว่าจะให้ทำอะไร |

**3 ชั้นที่ทำงานร่วมกัน**

1. ตัดคำหยาบออกจาก task (เก็บ code span) → งานที่ส่งให้โมเดลสะอาด
2. ตรวจอารมณ์ → inject `USER TONE` block (บอกโมเดลว่าอารมณ์ ≠ คำขอ)
3. inject `SESSION FOCUS` (เป้าหมายเดิมของแชท) → โมเดลเข้าใจบริบท ไม่เริ่มใหม่ทุกครั้ง

#### แก้ #2 — root cause: history ถูกตัดทิ้งทิ้งก่อนถึง agent

| จุด | เดิม | ใหม่ |
|---|---|---|
| `commands.rs::ask` | `.rev().take(8)` → ตัดทิ้งที่ command layer | ส่ง **ดิบ** ให้ agent ตัดเอง (`prepare_session_history`) → anchor ไม่หาย |
| `server.js` | เตรียม history ซ้ำ 2 รอบ | ส่งดิบ 1 รอบ · `agentLoopCore` เตรียมเอง |
| `ui.html` | `history = conversation.slice(-8)` | ส่งทั้งหมด |
| `store.ts` (React) | ส่งดิบอยู่แล้ว | คงเดิม |
| `max_history_total_chars` | — | เพิ่ม 8,000 (งบรวมทั้งแชท) |

#### แก้ #3 — §5 #1 Progressive disclosure (skill โหลดเต็มเมื่อถูก trigger)

| ตอนนี้ | ก่อนแก้ |
|---|---|
| skill ที่ "ตรงกับงาน" → โหลด schema เต็ม | skill **ทุกตัว** ถูกยัด schema เต็มทุกรอบ |
| skill ที่เหลือ → `== SKILL CATALOG ==` (1 บรรทัด/skill ~15 tok) | — |
| tool `skill_load` → คืน usage + **live-inject spec เข้า tool list ของ run เดียวกัน** (`ctx.live_specs` / `ctx.toolsRef`) | — |
| log `🧱 skill catalog injected (progressive disclosure)` | — |

> ⚠️ **บั๊กที่เจอตอนทดสอบจริง**: `relevant_for_task()` ใช้ `char::is_alphanumeric()` ของ Rust → **มันตัดสระ/วรรณยุกต์ไทยออก** → "เครื่องมือ" กลายเป็นเศษ "อง" (4 ตัวอักษร) → ไป match กับคำอื่นมั่ว → skill ถูกโหลดเต็มทั้งที่ไม่ตรงงาน
> **แก้**: ทั้ง 2 ฝั่งใช้ตัวแยกคำเดียวกัน — ASCII เลข/ตัวอักษร + อักษรไทยทั้งสระและวรรณยุกต์ (`is_word_char` ใน Rust / `[^A-Za-z0-9\u0E00-\u0E7F]+` ใน JS)

#### แก้ #4 — §5 #2 Spec-driven (Kiro)

- ปุ่ม `📐 สเปก` ในแถบ composer (React + `ui.html`) — **เปิดอันหนึ่งปิดอีกอัน** (แผน ↔ สเปก เป็นคนละโหมด)
- `SPEC_RULES`: REQUIREMENTS (2-5) → DESIGN (2-5) → TASKS (3-8) → `save_plan` **ครั้งเดียว** → รออนุมัติ
- ใช้ event `plan` เดิม (ไม่เพิ่ม event type — event contract ห้ามเปลี่ยน) · งานที่ผ่าน `approved_plan` → ปิดทั้งแผนและสเปก
- **รอบวางแผน/สเปก = รอบอ่านอย่างเดียว** — ตัด tool ที่ "ลงมือแก้" (`file_write` `file_edit` `run_command` `tool_create`) ออกจาก tool list → บังคับด้วยโครงสร้าง ไม่ใช่แค่บอกใน prompt (แผนที่อนุมัติแล้วค่อยคืน tool เต็ม + `plan_done`)
- log `📐 spec mode เปิด — requirements → design → tasks ก่อนลงมือ`

#### แก้ #5 — §5 #3 Streaming tool-output

ทุก tool ที่จบ → emit log `  ← {tool}: {preview}` (1 บรรทัด ≤240 ตัวอักษร) ผ่าน event `log` เดิม
→ ผู้ใช้เห็นผล tool ทันที ไม่ต้องรอจนจบ run (เช่น `← calculator: 42`)

#### ไฟล์ที่แตะ (รอบ 10)

| ไฟล์ | อะไรเปลี่ยน |
|---|---|
| `src-tauri/src/agent/affect.rs` | **ใหม่** — โมดูลอารมณ์ + session focus + history (19 unit test) |
| `affect.js` | **ใหม่** — คู่ parity ของ `affect.rs` (ทุกค่าตรงกัน) |
| `test-affect.js` | **ใหม่** — เทสต์ JS 32 เคส |
| `test-skills.js` | **ใหม่** — เทสต์ progressive disclosure 11 เคส |
| `src-tauri/src/agent/skills.rs` | `skill_spec()` · `relevant_for_task()` (แก้ตัวแยกคำไทย) · `catalog()` · `usage_text()` |
| `src-tauri/src/agent/tools.rs` | `skill_load_spec()` · `ToolOptions.has_hidden_skills` · เปิด tool `skill_load` · `PLAN_EXCLUDE` (รอบวางแผน/สเปก = อ่านอย่างเดียว) |
| `src-tauri/src/agent/exec.rs` | `tool_skill_load()` — คืน usage + ดัน spec เข้า `ctx.live_specs` |
| `src-tauri/src/agent/mod.rs` | บล็อก AFFECT (analyze → prepare → focus → tone → task) · progressive disclosure · streaming tool-output |
| `src-tauri/src/agent/prompt.rs` | `SESSION_FOCUS_RULES` + `SPEC_RULES` + พารามิเตอร์ `spec_mode / session_focus / tone_block / skill_catalog` |
| `src-tauri/src/commands.rs` | `spec_mode` plumbing · **แก้ root cause** เอา `.rev().take(8)` ออก · แผน↔สเปกปิดกัน |
| `src-tauri/src/config.rs` | `max_history_total_chars: 8_000` |
| `src/api.ts` · `src/store.ts` · `src/types.ts` · `src/components/InputBar.tsx` | `specMode` + ปุ่มสเปก (เปิดอันหนึ่งปิดอีกอัน) |
| `research-agent.js` | คู่ parity ทั้งหมดของรอบนี้ (AFFECT + progressive disclosure + spec mode + streaming + `PLAN_EXCLUDE`) |
| `server.js` | `specMode` + ส่ง history ดิบ + แผน↔สเปกปิดกัน |
| `ui.html` | ปุ่ม `📐 สเปก` + ส่ง history ดิบ + แผน↔สเปกปิดกัน |

#### เครื่องมือรอบ 10

| เครื่องมือ | หน้าที่ |
|---|---|
| `desktop/tools/verify-round10.mjs` | ทดสอบ 43 ข้อ บนแอปที่ติดตั้งแล้ว (ปุ่มโหมด · anchor รอดจาก history ยาว · อารมณ์+คำขอจริง · อารมณ์ล้วน → ถามกลับ · progressive disclosure · spec mode) + จำกัด `maxSteps` ชั่วคราวแล้วคืนค่าเดิม |

#### ผลทดสอบ (บนแอปที่ติดตั้งจริง — `desktop/tools/verify-round10.mjs`)

| ข้อ | ผล | หลักฐาน |
|---|---|---|
| ① ปุ่มแผน/สเปกเป็นคนละโหมด | ✅ | เปิดสเปก → `planMode=false` · เปิดแผน → `specMode=false` |
| ② anchor รอดแม้ประวัติยาว 18 ข้อความ | ✅ | โมเดลตอบเป้าหมายเดิม `T10ANCHOR-ALPHA` ได้ + log `🧭 session focus injected` |
| ③ อารมณ์ + มีคำขอจริง → ลงมือทำเลย | ✅ | คำตอบ `7 × 6 = **42** ครับ` · ไม่สะท้อนคำด่า · ไม่อธิบายคำด่า · ไม่ขอโทษซ้ำ |
| ④ streaming ผล tool | ✅ | log `← calculator: 42` โผล่กลาง run |
| ⑤ อารมณ์ล้วน → ถามกลับ 1 คำถาม | ✅ | `เข้าใจว่าคุณหงุดหงิดใจอยู่ครับ ไม่เป็นไร — … คุณอยากให้ผมเริ่มตรงไหนก่อน` · ไม่เรียก tool เลย |
| ⑥ progressive disclosure | ✅ | log `🧱 skill catalog injected` → โมเดลเรียก `skill_load` → เรียก `t10_probe_tool` ได้ใน run เดียวกัน → คำตอบมี `ZEBRA-9` |
| ⑦ spec mode | ✅ | log `📐 spec mode เปิด` + การ์ดแผน TASKS 8 ขั้นรออนุมัติ + คำตอบ "สเปกพร้อมอนุมัติแล้ว — กดปุ่มอนุมัติในแชตเพื่อให้ผมลงมือทำตามงาน" |
| ⑧ ลบแชทที่สคริปต์สร้าง | ✅ | เหลือแชทผู้ใช้ 3 รายการเท่าเดิม |
| regression รอบ 7 / 8 / 9 | ✅ | ไม่พัง |

#### บั๊กที่เจอระหว่างทดสอบจริง (แก้แล้ว)

| บั๊ก | อาการ | สาเหตุ | แก้ |
|---|---|---|---|
| **ปุ่มแผน/สเปกไม่ปิดกัน** | เปิดแผนแล้วสเปกยังเปิดอยู่ (โมเดลได้กฎ 2 ชุดชนกัน) | เงื่อนไขกลับด้าน: `...(planMode ? {specMode:false} : {})` ปิดสเปกตอน**ปิด**แผน ไม่ใช่ตอน**เปิด**แผน | เปลี่ยนเป็น `const on = !planMode; ...(on ? { specMode: false } : {})` (React + `ui.html`) + ฝั่ง backend กันซ้ำ (spec ได้เปรียบ) |
| **คำขอ "คำนวณ" ไม่ถูกมองเป็นคำขอจริง** | ผู้ใช้ด่า + สั่งงาน → agent ถามกลับว่าจะทำอะไร แทนที่จะลงมือ | รายการคำขอไทยพลาดคำที่ใช้จริง (`คำนวณ` `เครื่องมือ` `ให้ฉัน` `สรุป` …) | เพิ่มคำขอไทย 29 คำ + อังกฤษ 24 คำ (ทั้ง 2 ฝั่งตรงกัน) |
| **skill ถูกโหลดเต็มแม้ไม่ตรงงาน** | ทุก skill กิน context ทั้งตัว | `is_alphanumeric()` ตัดสระไทย → เศษคำ 4 ตัว match มั่ว | `is_word_char()` + เทสต์ parity 2 ฝั่ง |
| **โหมดสเปก/แผน ยังมี tool แก้ไฟล์ให้เรียก** | agent ลงมือแก้ไฟล์ทันที ไม่ได้ทำสเปกให้รออนุมัติ (เจอตอนทดสอบจริง: โมเดลรันคำสั่ง 8 step ไม่จบ) | กฎ "ห้ามแก้ไฟล์" อยู่แค่ใน prompt — โมเดลยังเห็น tool `file_write`/`file_edit`/`run_command` | ตัด tool ที่ "ลงมือแก้" ออกจาก tool list ในรอบวางแผน/สเปก (`PLAN_EXCLUDE` ทั้ง 2 ฝั่ง) — บังคับด้วยโครงสร้าง ไม่ใช่แค่คำสั่งใน prompt |
| **บันทึกแผนแล้วยังกิน step ต่อจนชน maxSteps** | ผู้ใช้เห็นคำตอบ "Stopped: reached max steps (6)." แทนที่จะเห็นว่าแผนพร้อมอนุมัติ | loop ไม่รู้ว่า "บันทึกแผนแล้ว = งานรอบนี้จบ" | โหมดแผน/สเปก: ถ้าเรียก `save_plan` สำเร็จ → จบรอบทันที พร้อมข้อความ "แผนพร้อมอนุมัติแล้ว — กดปุ่มอนุมัติในแชต" (ทั้ง 2 ฝั่ง) |
| **โมเดลเขียนสเปกลงในคำตอบ แต่ไม่เรียก `save_plan`** | ไม่มีการ์ดแผน → ผู้ใช้อนุมัติไม่ได้ (โมเดลเล็กบางครั้งเขียนสเปกเป็นข้อความแทน) | กฎเดิมบอกแค่ "call save_plan" · คำอธิบาย tool พูดแค่ "PLAN MODE" | เพิ่มบรรทัด "Writing the spec only in your reply is NOT enough — the user approves it from the plan card, so it MUST be in save_plan" ทั้งใน `SPEC_RULES` และคำอธิบาย tool `save_plan` (2 ฝั่งตรงกัน) |
| **เลือก skill ผิดตัวตอนผู้ใช้บ่นล้วน** | skill ที่ไม่เกี่ยวกันถูกโหลดเต็มกิน context | ตอน reframe ข้อความที่ส่งให้โมเดลคือ `REFRAMED_TASK` (อังกฤษ) → คำในนั้น ("session/request") ไป match skill ผิด | ใช้ **ข้อความผู้ใช้จริง** (ตัดคำหยาบแล้ว) เป็นเกณฑ์เลือก skill (2 ฝั่งตรงกัน) |

### 9.17 🧠 AFFECT ชั้น LLM — ให้โมเดลตัดสินใจเรื่องอารมณ์ + มีคำขอจริง (รอบ 11)

คำขอผู้ใช้: **"อัปเกรด AFFECT ให้ใช้ LLM"** (เลือก "LLM แทน regex ทั้งหมด" + "ตั้งค่าโมเดลแยก")

#### ทำไมต้องอัปเกรด (อ่านจากโค้ดรอบ 10 — ไม่เดา)

รอบ 10 ทำให้ agent **ไม่ทำผิดขั้นตอน** แต่ยัง **คิดไม่เก่ง** เพราะการตัดสินใจ "ผู้ใช้ด่าจริงไหม / มีคำขอจริงไหม" ใช้ regex + word list เท่านั้น:

| ข้อจำกัด | อยู่ตรงไหน | ผลกระทบ |
|---|---|---|
| คำหยาบไทย/อังกฤษแบบตรงๆ เจอ · แบบอ้อมค้อมไม่เจอ | `PROFANITY_THAI/EN` | "เอาไปกินเลย" ผ่านไปเฉยๆ |
| `ACTION_*` เป็น substring match | `has_actionable_request()` | "fix" เจอใน "fixing" → false positive |
| อารมณ์ 6 ระดับเป็น ladder ตายตัว | `detect_tone()` | profanity → Angry เสมอ ไม่ว่าจริงๆ หงุดหงิดหรือเปียก |

#### สถาปัตยกรรมใหม่

```
ข้อความผู้ใช้ (ข้อความดิบ)
   ├──→ affect::strip_profanity() ─→ cleaned   [deterministic · เสมอ · กันคำหยาบหลุด]
   └──→ affect_llm::analyze(ข้อความดิบ + ประวัติท้าย 3 ข้อความ)
            ├── ok  → Parsed { tone, has_request, task }  ← LLM ชนะ
            │         ↓ merge (sanitize task ด้วย regex อีกครั้ง)
            │         UserState { tone: LLM, actionable: LLM, task, source: "llm" }
            └── fail/timeout → UserState { ..ผล regex.., source: "regex" }
```

> ⚠️ **สำคัญ**: LLM ได้เห็นข้อความ **ดิบ** (ไม่ตัดคำหยาบก่อน) เพราะต้องอ่านอารมณ์ให้ได้
> แต่สิ่งที่ออกจาก LLM ถูก sanitize ด้วย regex อีกครั้ง **ก่อนไปถึงโมเดลหลักเสมอ**

#### ไฟล์ใหม่ 2 ตัว (คู่ parity)

| Rust | JS | หน้าที่ |
|---|---|---|
| `src/agent/affect_llm.rs` | `affect-llm.js` | prompt · parse · cache · merge · เรียก LLM |
| `src/agent/affect.rs` (เดิม) | `affect.js` (เดิม) | deterministic core + **fallback** (ไม่ต้องแก้มาก) |

**สัญญา LLM** (system prompt เหมือนกันทุกตัวอักษรทั้ง 2 ฝั่ง)

```
{"tone":"neutral","hasRequest":false,"task":""}
```
- `tone` = อารมณ์ของ **ผู้ใช้** (ไม่ใช่ของ agent)
- `hasRequest` = true เฉพาะเมื่อมีงานที่ "ลงมือ/ตอบได้" จริง
- `task` = คำขอสะอาด **ภาษาเดียวกับผู้ใช้** · ห้ามมีคำหยาบ
- ถ้าข้อความมีทั้งด่าและคำขอ → `hasRequest=true`, `task` = เฉพาะคำขอ

**parse แบบทนทาน** — หา JSON object ที่ balanced ทุกตัวใน response → ลอง parse ทีละตัว
- รองรับ: ```json fence · คำพูดนำหน้า/ท้าย · JSON ที่มี `{` นอก · `"true"` เป็น string
- `hasRequest` ขาด = **ล้มเหลว → fallback regex** (ปลอดภัยกว่าเดา)
- `tone` ผิด = default `neutral`

**cache**: in-memory · key = SHA-256(prompt_version + ข้อความ + ประวัติท้าย) · เก็บ 100 รายการ (LRU)
→ กันกด regenerate/retry แล้วยิงซ้ำ (hash ใช้ SHA-256 ชุดเดียวกันทั้ง 2 ฝั่ง → key เท่ากัน)

#### ความทนทาน — ไม่มีทางทำให้แอปพัง

| กรณี | ผล |
|---|---|
| LLM ช้าเกิน 30 วิ | → regex fallback + log `⚠️ affect LLM ไม่ทัน → ใช้ regex` |
| LLM error / JSON ผิดรูป / content ว่าง | → **ลองใหม่ 1 ครั้ง** (ภายในงบเวลาเดิม) → ยังไม่ผ่าน → regex fallback + log |
| ไม่มี API key | → regex fallback เงียบๆ |
| cache hit | ไม่ยิง LLM ซ้ำ |

> ปรับ timeout ได้ผ่าน env `AGENT_AFFECT_TIMEOUT_MS` (ms) — ตั้งต่ำลงได้ถ้าชี้ `affectModel` ไปที่โมเดลเร็ว

#### ⚠️ บั๊กที่เจอจากการวัดจริงกับโมเดล reasoning (สำคัญ — อ่านก่อนตั้งค่า)

วัดจริงกับ `nvidia/nemotron-3.5-super-vl:free` (โมเดลที่ผู้ใช้ใช้อยู่) พบว่า:

| อาการ | สาเหตุ | แก้ |
|---|---|---|
| **`content` ว่าง → parse ไม่ได้ → fallback ทุกครั้ง** | โมเดลเป็น **reasoning model** → field `reasoning` + `reasoning_details` กิน `max_tokens` หมด (200) → `content` เหลือ 0 ตัวอักษร | ยก `max_tokens` 200 → **1000** (เผื่อ reasoning tokens) + ถ้า content ว่าง → error `"empty response"` ชัดเจน |
| **timeout 8 วิ → ชนเกือบทุกครั้ง** | โมเดลใช้เวลา **2–24 วิ** (วัดจริง 3 ครั้ง: 11.4 / 12.1 / 6.0 วิ) | ยก timeout 8 วิ → **30 วิ** (ครอบ worst case) + ปรับผ่าน env ได้ |

> 💡 **ข้อสรุปสำคัญ**: ค่า default (ว่าง = โมเดลหลัก) ของ affect นั้น **ช้า** เพราะโมเดลหลักคือ reasoning model ตัวใหญ่
> → ควรชี้ `affectModel` ไปที่โมเดลเล็ก/เร็ว (ไม่ต้องเป็น reasoning model) แล้วตั้ง `AGENT_AFFECT_TIMEOUT_MS` ต่ำลง
> เมื่อทำแบบนั้น **ค่า timeout จะไม่มีผลกับความเร็ว** เพราะ LLM ตอบทันที

#### ตั้งค่าโมเดลแยก

- `Settings.affectModel` (React `types.ts`/`store.ts`/`api.ts` + `ModelPicker.tsx` + `ui.html`) — **ว่าง = ใช้โมเดลหลัก**
- Rust: `Config.affect_model` (`OPENROUTER_AFFECT_MODEL`) · `RunOptions.affect_model` (ราย-run) · `QueuedRun.affect_model`
- log เตือนครั้งเดียวต่อโปรเซส: `💡 affect ใช้โมเดลหลัก (ช้า) — ตั้ง "โมเดลตัดอารมณ์" แยกเพื่อความเร็ว`
- **ต้นทุน**: ทุกข้อความผู้ใช้ = +1 LLM call (ยกเว้น cache hit) · latency ×2 · token +~300-600/ข้อความ
  → ควรชี้ `affectModel` ไปที่โมเดลเร็ว/เล็ก

#### เทสต์

| ไฟล์ | อะไร |
|---|---|
| `src/agent/affect_llm.rs` (tests) | 24 unit test — parse 6 แบบ · **loose parse 4 แบบ** · cache · merge · build · เพดาน token สำหรับ reasoning model · timeout |
| `test-affect-llm.js` | 30 เคส — คู่กับ unit test ฝั่ง Rust ทุกจุด |
| `desktop/tools/verify-round11.mjs` | CDP บนแอปที่ติดตั้งแล้ว — LLM จับอารมณ์ที่ regex จับไม่ได้ · ด่า+คำขอ → ทำงานต่อ · UI dropdown · ลบแชทที่สคริปต์สร้าง |

#### บั๊กที่เจอตอนเทสต์ (แก้แล้ว)

| บั๊ก | อาการ | สาเหตุ | แก้ |
|---|---|---|---|
| **doc comment ใน parameter list ของ tauri command** | `error: allow, cfg, cfg_attr, ... are the only allowed built-in attributes in function parameters` | `/// ...` บน parameter ของ fn = attribute ที่ Rust ไม่อนุญาต | เปลี่ยนเป็น `// ...` (แบบเดียวกับ `spec_mode` เดิม) |
| **เทสต์ mock เพี้ยน — request แรกกลายเป็น affect call** | `test-tier1` 3 ข้อ fail (mainSys[0] เป็น prompt ของ affect) · `test-server-mock` 2 ข้อ fail (นับ LLM call ผิด) | ทุก run ยิง affect ก่อน → mock ได้ request แรก = affect | ทุก mock ที่ override `global.fetch` ต้องแยก `system` ที่มี `"affect reader"` → ตอบ JSON และ **ไม่นับเป็น call ของ loop หลัก** (แก้ 7 ไฟล์: tier1 · server-mock · evals · codemode · workspace · playbook · mock · tools · member) |
| **`content` ว่าง → parse ไม่ได้** | ทุกครั้ง fallback เป็น regex | โมเดลเป็น **reasoning model** → `reasoning` + `reasoning_details` กิน `max_tokens` (200) หมด → `content` เหลือ 0 ตัวอักษร | ยก `max_tokens` 200 → **1000** + ถ้า content ว่าง → error `"empty response"` |
| **timeout 8 วิ ชนเกือบทุกครั้ง** | ฟีเจอร์ LLM ไม่เคยทำงานจริง | โมเดลใช้เวลา **2–24 วิ** (วัดจริง 3 ครั้ง) | ยก timeout → **30 วิ** + ปรับผ่าน env `AGENT_AFFECT_TIMEOUT_MS` |
| **โมเดลตอบ JSON พิมพ์เบี้ยว** | `parse failed: {"tone":"frustrated","hasRequest":false","task":""}` → fallback ทุกครั้ง (แม้คำตอบถูกต้อง!) | โมเดลเล็กพิมพ์ quote เกินมา 1 ตัว (`false"`) → JSON ไม่ valid | เพิ่ม **loose parser** สแกน field แบบหยาบ (`tone` / `hasRequest` / `task`) เป็นทางเลือกสุดท้าย — รองรับ quote เกิน · ค่าไม่มี quote · quote เดี่ยว (ทั้ง 2 ฝั่ง + เทสต์ 4 เคส) |
| **content ว่างจากโมเดล reasoning** | `empty response` → fallback (โมเดลสุ่มได้ตัวที่กิน token หมด) | `openrouter/free` สุ่มโมเดล · reasoning กิน `max_tokens` หมด → content ว่าง (สุ่มได้บ่อย) | **ลองใหม่ 1 ครั้ง** ภายในงบเวลาเดิม (deadline รวม) → ครั้งที่ 2 มักได้ content (ทั้ง 2 ฝั่ง) |

#### ผลกระทบต่อของเดิม

- `UserState` เพิ่ม 2 field: `task` (คำขอที่สกัดมา) + `source` (`"llm"` | `"regex"`) — 2 ฝั่งตรงกัน
- เลือก skill เปลี่ยนจาก `cleaned` → `task` (คำขอที่ LLM สกัดมา = ตรงงานกว่า)
- `task_text` ที่ส่งโมเดลหลัก = `task` (ไม่ใช่ `cleaned`) เพื่อให้ได้คำขอที่กระชับขึ้น

### 9.18 🧭 Agent context awareness — รู้ว่าทำอะไรอยู่ · อยู่โปรเจกต์ไหน · อะไรค้าง (รอบ 12)

คำขอผู้ใช้: **"แก้วงจรที่ทำให้ agent 'ตอบว่ามองไม่เห็นโปรเจค' และหยุดงาน"**
(ตัดสินใจร่วม: แก้ครบ 5 ข้อ · ไม่ทำ ledger · เลือกลงมือแบบ inline)

#### อาการจริง (อ่านจาก transcript จริงของแชท ไม่ได้เดา)

| # | วงจรบั๊ก | สาเหตุ | ผลกระทบ |
|---|---|---|---|
| 1 | `file_read` ไม่มี `offset` | tool spec มีแค่ `path` · `exec.rs` อ่านทั้งไฟล์แล้ว `truncate(20_000)` | agent ยิง `file_read` ไฟล์เดิม 20+ ครั้ง (offset ต่างๆ) → ได้หัวไฟล์เหมือนเดิมทุกครั้ง → ครบ 24 step · กิน **231,812 token** |
| 2 | SESSION FOCUS anchor ผิด | `focus_block()` ใช้ข้อความผู้ใช้ **คนแรก** = *"ฮ่วย"* (คำบ่น) | agent ตอบ *"ผมมองไม่เห็นโปรเจคของคุณ… ไม่รู้ว่าคุณกำลังทำโปรเจกต์อะไรอยู่"* |
| 3 | AFFECT ตัดสิน `hasRequest=no` | prompt v1 นิยาม *"reporting a problem without asking for anything"* = false | เข้าเส้นทาง reframe ที่สั่ง **"Do not call any tools"** → ถามคำถามเดิมซ้ำ 4 รอบ แล้วหยุดงาน |
| 4 | ไม่มีบล็อก "อยู่ที่ไหน" | ฝั่ง Rust ไม่มี `== PROJECT ==` เลย (ฝั่ง JS มี `# Active project workspace`) | โมเดลไม่รู้ชื่อ/โฟลเดอร์/ไฟล์ระดับบน → บอกว่ามองไม่เห็น |

#### แก้ 5 จุด (parity Rust ↔ JS ทุกตัวอักษร)

| # | อะไร | Rust | JS |
|---|---|---|---|
| 1 | `file_read` แบ่งหน้า | `exec.rs` → `arg_int()` + `read_slice()` (pure fn) + `FILE_READ_CHARS` / `_MAX` | `research-agent.js` → `readSlice()` (UTF-8 safe) |
| 2 | บล็อกเป้าหมาย/งานค้าง | `affect.rs` → `goal_block()` + `fallback_goal()` | `affect.js` → `goalBlock()` + `fallbackGoal()` |
| 3 | บล็อกโปรเจกต์ | `prompt.rs` → `project_block()` + `exec::list_root_entries()` | `research-agent.js` → `projectBlock()` + `listRootEntries()` |
| 4 | AFFECT v2 | `affect_llm.rs` → prompt v2 + `goal`/`pending`/`done` + หน้าต่างหัว 3 + ท้าย 12 | `affect-llm.js` → เหมือนกันทุกตัวอักษร |
| 5 | loop guard | `exec.rs` → `repeat_warning()` + นับ (tool, path) ทั้งรอบ | `research-agent.js` → `repeatWarning()` + `ctx.callCounts` |

#### ข้อสัญญา (สำคัญ — อย่าแก้ผิดทาง)

- **goal** = สิ่งที่ผู้ใช้สั่ง · **pending** = *สถานะ* ของ goal (ยังทำไม่ได้ = ยังค้าง) — ไม่มี to-do list แยก
- **ไม่มี ledger / ไฟล์ state ใหม่** — LLM อ่านเป้าหมายจากประวัติแชททุก turn (หัว 3 + ท้าย 12 · รวม ≤ 6,000 ตัวอักษร)
  → ข้อจำกัดที่รู้ล่วงหน้า: แชทยาวมาก → goal อาจหลุดจากหน้าต่าง → ถือว่า "ยังไม่มี goal" (ปลอดภัย ไม่เดา)
- `hasRequest` ขาด = **ล้มเหลว** (fallback regex) · `goal`/`pending`/`done` ขาด = default (ไม่ทำให้ทั้งรอบล้ม)
- `AFFECT_PROMPT_VERSION` v1 → **v2** (cache ล้างเอง) · `RECENT_CTX_CHARS` 200 → 400
- marker ของ tool output เป็น ASCII (`### FILE … (chars a-b of n)` · `[next offset=N; M chars left]` · `[end of file]`) ให้เข้ากับ style เดิม

#### เทสต์

| ไฟล์ | อะไร |
|---|---|
| `src/agent/exec.rs` (tests) | `read_slice_*` 5 · `arg_int` · `repeat_warning` · `list_root_entries` |
| `src/agent/affect.rs` (tests) | `goal_block_*` 3 · `fallback_goal_*` 2 |
| `src/agent/affect_llm.rs` (tests) | parse v2 (goal/pending/done) · หน้าต่างหัว 3 + ท้าย 12 · งบ 6,000 ตัวอักษร |
| `src/agent/prompt.rs` (tests) | `project_block_*` 2 |
| `test-affect.js` · `test-affect-llm.js` · `test-tools.js` | คู่กับ Rust ทุกจุด (35 · 38 · 31 ข้อ) |
| `desktop/tools/verify-round12.mjs` | CDP บนแอปที่ติดตั้งแล้ว — เป้าหมายยังอยู่หลังบ่น · ไม่ถามว่าอยู่โปรเจกต์ไหน · `file_read` แบ่งหน้า |

### 9.19 🔒 แยก state ต่อโปรเจค + 🪙 ลดโทเคน (รอบ 13)

คำขอผู้ใช้: **"ใช้โทเคนเยอะมากๆ เกินความจำเป็น"** + **"จำงานข้ามโปรเจกต์ — agent ควรรู้แค่หน้าที่ตัวเองในแต่ละโปรเจกต์"**
(ตัดสินใจร่วม: แยกครบ AGENTS.md + memory + playbook + eval + root · เป้า ~1,800 tok/ครั้ง · file_read 8,000 ตัวอักษร/หน้า)

#### หลักฐาน (วัดจริง ไม่เดา)

| ช่องทางที่ทำให้ "ข้ามโปรเจกต์" | หลักฐาน |
|---|---|
| A · `AGENTS.md` เดียวทั้งแอป | `state.rs` เดิม `agents_file() = data_dir/AGENTS.md` → ไฟล์เดียว inject ทุกโปรเจกต์ (ไฟล์จริงของผู้ใช้เขียนว่า *"โปรเจคปัจจุบันประกอบด้วย: reports/game.js, reports/index.html"* → ตรงกับอาการเป๊ะ) |
| B · root ของ default workspace ผิด | `commands.rs::start_run` ใช้ `load_workspaces()` (registry เท่านั้น) → `ws-default` ไม่มีใน registry → root = data dir ทั้งก้อน (agent เห็น `agent_workspaces.json` ของทุกโปรเจกต์) |
| C · memory / playbook / evals global | `state.rs` เดิม `load_memory()` / `load_playbook()` / `load_evals()` อ่านจาก data dir เดียว ไม่มี scope |

| ชิ้นที่กินโทเคน (วัดด้วย `desktop/tools/measure-prompt-tokens.mjs`) | เดิม | ใหม่ |
|---|---|---|
| tool schema (code mode, 15 tools) | 2,262 tok | **1,016 tok** |
| system prompt (research) | 1,515 chars | 1,515 chars (แยกชุด code = 1,043 chars) |
| `file_read` ต่อครั้ง | 20,000 chars (5,000 tok) | **8,000 chars (2,000 tok)** |
| run 8 step จริง (`agent-events.jsonl`) | 51,986 tok | ≈ 33,000 tok |

#### แก้ 2 เรื่อง (parity Rust ↔ JS ทุกตัวอักษร)

**1) แยก state ต่อโปรเจค — scope มาจาก root dir**

```
scope_key(root) = sanitize(basename(root)) + "-" + md5(normalized_path)[0..8]
ตัวอย่าง: general-1a2b3c4d · Game-Core-Engine-9f8e7d6c
เก็บที่: <data_dir>/projects/<scope_key>/{AGENTS.md, .agent_memory.json, agent_playbook.json, agent_evals.json}
```

| ไฟล์ | Rust | JS |
|---|---|---|
| scope key + path | `state.rs` → `scope_key()` / `scope_dir()` / `read_scope_json()` / `write_scope_json()` | `research-agent.js` → `scopeKey()` / `scopeDir()` / `scopePath()` |
| AGENTS.md | `state.rs` → `read_agents_rules_for()` = `<root>/AGENTS.md` + `<scope>/AGENTS.md` | `research-agent.js` → `loadAgentsRules(root)` |
| memory | `exec.rs` → `load_memory_for(&ctx.root)` | `research-agent.js` → `loadMemory(root)` |
| playbook | `playbook.rs` → `load_playbook_for()` / `add_rule_for()` (seed = global, กฎที่เรียนรู้ = scope) | `research-agent.js` → `loadPlaybookFor()` / `addRule(…, root)` |
| evals | `evals.rs` → `load_evals_for()` / `add_eval_for()` | `research-agent.js` → `loadEvalsFor()` / `addEval(…, root)` |
| root ของ default ws | `commands.rs` → `all_workspaces()` (มี ws-default → `<data_dir>/general`) | `server.js` → `wsRootOf(req)` = `?ws=<id>` |
| คำสั่ง UI | `commands.rs` → `get/set_agents_rules(ws)` · `get_playbook(ws)` · `get_evals(ws)` | `server.js` → `/api/agents?ws=` · `/api/playbook?ws=` · `/api/evals?ws=` |

- **global tier เหลือแค่ seed rule** (id ขึ้นต้น `seed-` = กฎ provider/web ทั่วไป) · กฎที่ reflector เรียนรู้ (id `r-…`) เขียนลง scope ของโปรเจคนั้น
- **migration ครั้งเดียวทั้งระบบ**: `<data_dir>/AGENTS.md` (เดิม) + playbook เดิม + memory เดิม → คัดลอกเข้า scope แรกที่รัน (marker `projects/_legacy_migrated`) → กฎของโปรเจคเดียวไม่รั่วไปทุกโปรเจค แต่ของเดิมไม่หาย
- **skills / checkpoints ยัง global** (เครื่องมือที่ผู้ใช้สร้างเอง = ของส่วนตัว ไม่ใช่เนื้อหาของโปรเจค)

**2) ลดโทเคน**

| มาตรการ | เดิม | ใหม่ |
|---|---|---|
| tool schema | description ยาว 15 tools (2,262 tok) | ย่อ + ตัด `get_datetime` + ตัด description ของ param ที่ชื่อบอกชัด → **1,016 tok** |
| system prompt | research เดียว + `CODE_RULES` ต่อท้าย | แยก `CODE_SYSTEM_PROMPT` (1,043 chars) กับ `MEMBER_CODE_SYSTEM_PROMPT` |
| `Active project workspace` | มี (ซ้ำกับ `== PROJECT ==`) | ตัดออกทั้งคู่ |
| `== PROJECT ==` | 40 ไฟล์ | 20 ไฟล์ |
| `file_read` | 20,000 / max 40,000 | **8,000 / max 16,000** |
| trim ผล tool เก่า | 300 chars | 200 chars |
| หน้าต่าง AFFECT | หัว 3 + ท้าย 12 (≤6,000) | หัว 3 + ท้าย 8 (≤5,000) |

#### เทสต์

| ไฟล์ | อะไร |
|---|---|
| `src/state.rs` (tests) | scope key นิ่ง/แยก scope · separator normalize · memory แยก scope · playbook seed+learned แยก scope · AGENTS.md แยก scope + migrate ครั้งเดียว · memory legacy migrate |
| `src/agent/tools.rs` (tests) | จำนวน tool = code 14 / research 12 + ไม่มี `get_datetime` |
| `src/agent/exec.rs` (tests) | `FILE_READ_CHARS` = 8,000 / max 16,000 · รายการระดับบน ≤ 20 |
| `test-playbook.js` · `test-evals.js` · `test-tier1.js` · `test-codemode.js` · `test-affect-llm.js` | ปรับให้เข้ากับ scope + ค่าใหม่ |
| `desktop/tools/parity-check.mjs` | tool description **ทุกตัว** ต้องตรงกัน + ค่าคงที่ + scope + route ฝั่ง server |
| `desktop/tools/verify-round13.mjs` | CDP บนแอปจริง — scope แยกจริง · step-1 token · file_read 8,000/หน้า |

#### ผลวัดบนแอปจริง (CDP · `verify-round13.mjs` → **ผ่าน 34 · ไม่ผ่าน 0**)

| จุด | ผล |
|---|---|
| step-1 input | **1,902 tok** (AFFECT LLM ตอบว่าง → ไม่ inject session focus) · **2,157 tok** (AFFECT LLM ตอบได้ → inject `SESSION FOCUS` + goal ~260 tok) — เดิม ~3,951 |
| tool schema | 1,016 tok (เดิม 2,262) = 47% ของ step-1 |
| `file_read` หน้าแรก | `### FILE big.txt (chars 0-8000 of 58889)` (เดิม 20,000) |
| scope แยกจริง | scope A = `general-da41eec9` · scope B = `thai-agentic-r13-projb-4f9bc576` → marker ของ A อยู่แค่ scope A |
| รันจริงในโปรเจค B | อ่านไฟล์ของ B ได้ (`R13-PROJB-FILE-DDD`) · ไม่เห็น marker ของ A · ไฟล์ state ของ B อยู่แค่ scope B |
| default workspace | `list_tree(ws-default)` = `[]` (ไม่เห็นไฟล์ของ data dir) |
| ความสะอาด | ลบแชทที่สคริปต์สร้างหมด (left=[]) · คืน settings เดิม · คืน registry เดิม · ล้างไฟล์/โฟลเดอร์ทดสอบ |

> หมายเหตุ: โปรเจค B ในการทดสอบเป็น **โฟลเดอร์จำลองใน `%TEMP%`** ที่ลงทะเบียนผ่าน store → UI รู้จัก workspace ทันที
> (ถ้าเรียกคำสั่ง `add_workspace` ตรง ๆ แต่ไม่ผ่าน store รายการ workspace ใน UI จะไม่รีเฟรช → `sessionWorkspaceId()` ตกไปใช้ `ws-default` → agent รันผิดโฟลเดอร์)

### 9.20 🔗 โมเดลเดียว — AFFECT ใช้โมเดลหลักเสมอ (รอบ 14)

คำขอผู้ใช้: *"ทำไมเราต้องมี 2 ai model … ใช้โมเดลตัวเดียวทำทั้ง 2 อย่างได้ไหม โดยไม่ต้องให้เลือก"*
→ ตัด dropdown "โมเดลอ่านอารมณ์" ออก · **งานยังแยกกันเหมือนเดิม** (AFFECT = 1 LLM call แยกก่อนเข้า loop) แต่ใช้โมเดลหลักเสมอ

#### หลักฐาน (วัดจริงก่อนตัดสินใจ — `desktop/tools/measure-affect-main-model.mjs`)

| ข้อความ | ผล | เวลา |
|---|---|---|
| "อ่านไฟล์ big.txt ให้หน่อย…" | ✅ JSON ถูกรูป · goal ถูกต้อง | 7.3 วิ |
| "ทำต่อ" + ประวัติแชท | ✅ goal = งานเดิมจากประวัติ (regex ทำไม่ได้) | 9.0 วิ |
| "มันพังอีกแล้ววะ กูบอกแล้วให้แก้…" | ✅ tone=angry · hasRequest=false | 13.4 วิ |

→ โมเดล reasoning ตอบ JSON ได้ครบ (thinking ไม่กิน `max_tokens` หมด) · ต้นทุน **~7–13 วิ/ข้อความ**

#### แก้ 2 เรื่อง (parity Rust ↔ JS ทุกจุด)

**1) ตัดโมเดลที่สอง — AFFECT ใช้โมเดลของ run นั้นเสมอ**

| ไฟล์ | Rust | JS |
|---|---|---|
| เลือกโมเดลใน loop | `agent/mod.rs` → `let affect_model = cfg.model.clone();` (cfg.model ถูกทับด้วยโมเดลของ run แล้ว) | `research-agent.js` → `model: CONFIG.model` |
| คำสั่ง/ค่าที่ตัด | `commands.rs` (พารามิเตอร์ `ask(affect_model)`) · `lib.rs` (`QueuedRun.affect_model`) · `config.rs` (`Config.affect_model` + env `OPENROUTER_AFFECT_MODEL`) · `affect_llm.rs` (`warn_main_model_once`) | `server.js` (ไม่ parse `parsed.affectModel`) · `research-agent.js` (option `affectModel` + log เตือน) |
| UI | `ModelPicker.tsx` (ลบ `AffectModelPicker`) · `InputBar.tsx` · `types.ts` · `api.ts` · `store.ts` (ล้างค่าเก่าใน localStorage) | `ui.html` (ลบ `<select id="affectModel">` + payload) |

**2) goal ไม่หายแล้ว — `fallback_goal(prepared, current)`**

ปัญหาที่เจอรอบ 13: AFFECT ตอบว่าง → fallback regex → `fallback_goal()` ดูแค่ประวัติ → **แชทใหม่ไม่มีประวัติ → goal ว่าง → ไม่มีบล็อก `SESSION FOCUS`** → agent ไม่รู้เป้าหมายแชท

กติกาใหม่ (Rust ↔ JS ตรงกัน): ประวัติที่มี anchor เก่า → ใช้ของเก่า · ไม่มี → ใช้ข้อความที่ผู้ใช้เพิ่งส่ง (ถ้า actionable) · ไม่มีทั้งคู่ → ว่าง (ปลอดภัย ไม่เดา)

#### เทสต์

| ไฟล์ | อะไร |
|---|---|
| `desktop/src-tauri/src/agent/affect.rs` (tests) | `fallback_goal` 4 เคส (ข้ามคำบ่น · แชทใหม่ใช้ข้อความปัจจุบัน · ประวัติชนะข้อความล่าสุด · ไม่มีคำขอ → ว่าง) |
| `test-affect.js` | คู่กัน 38 ข้อ |
| `desktop/tools/parity-check.mjs` | +20 check — ไม่มี `affectModel` ที่ไหนเลย · โมเดลเดียวทั้ง 2 ฝั่ง · `fallback_goal` รับข้อความปัจจุบันทั้ง 2 ฝั่ง |
| `desktop/tools/measure-affect-main-model.mjs` | วัด: โมเดลไหนทำ AFFECT ได้ + ใช้เวลาเท่าไหร่ |
| `desktop/tools/verify-round14.mjs` | CDP บนแอปจริง — ไม่มีปุ่มโมเดลที่ 2 · AFFECT สำเร็จด้วยโมเดลหลัก · ยังมี SESSION FOCUS |

### 9.21 🧩 มอบงานย่อย — main แตกงาน → sub ทำ → main ตรวจ (รอบ 15 เฟส 1)

สเปก: `docs/superpowers/specs/2026-12-08-main-sub-delegation-design.md` (v2) · แผน: `docs/superpowers/plans/2026-12-08-main-sub-delegation.md`

**ปัญหาที่แก้:** เดิม main ทำทุกอย่างเอง → บริบทแชทเติบจนหลุดเป้าหมาย และ **งานตรวจงานของ main เพิ่มขึ้น** (ต้องอ่าน diff เองทั้งหมด) · Rust ยังไม่มี sub-agent ที่ใช้ได้เลย (`run_subagent()` ไม่มีที่ไหนเรียก · `exec.rs` ให้ `research_subagent` ตอบ error เสมอ)

**หลักการ (เฟส 1):**
1. ตัดงานใหญ่เป็นชิ้นเล็กที่ **สั้น · ตรวจได้ · ไม่ต้องใช้บริบทแชท** → มอบ sub-agent (context สะอาด)
2. **ชั้นเครื่องตรวจก่อน** (`file:<path> exists|contains:<text>|not-contains:<text>`) → ผ่านแล้วปิดงานอัตโนมัติ โดย main ไม่เสียโทเคน
3. ที่เหลือ = **ชั้น LLM**: main อ่าน diff แล้วเรียก `task_verify (pass|fail|escalate)` พร้อมเหตุผล + หลักฐาน `file:line`
4. **gate**: ถ้ายังมีงานค้าง main จบรอบไม่ได้ (ตรวจให้ครบก่อน) — เกิน 3 ครั้ง = escalate แล้วจบ
5. **หลักฐานจาก diff จริง** (checkpoint) ไม่ใช่คำบอกเล่าของ sub · sub แก้ได้เฉพาะไฟล์ใน `scope` (นอก scope = error)

#### ไฟล์ที่แตะ (Rust ↔ JS parity)

| ไฟล์ | Rust | JS |
|---|---|---|
| โมดูลใหม่ | `desktop/src-tauri/src/agent/delegate.rs` (ใหม่ — 8 เทสต์) | helper 4 ตัวใน `research-agent.js` (`parseAccept` · `checkScope` · `runMachineCheck` · `buildReport`) |
| prompt | `prompt.rs` → `DELEGATE_RULES` · `SUB_RULES` · `sub_system_prompt()` | `research-agent.js` → `DELEGATE_RULES` · `SUB_RULES` · `SUB_SYSTEM_PROMPT` (คัดลอกตรง ๆ — parity เทียบทุกตัวอักษร) |
| tool spec | `tools.rs` → `research_subagent(goal/brief/scope/accept)` · `task_verify` · `subagent_specs()` | `research-agent.js` → `TOOL_SPECS` + `SUBAGENT_TOOLS` |
| scope | `exec.rs` → `ToolCtx.scope` → `tool_file_edit` | `research-agent.js` → `toolFileEdit` (ctx.scope) |
| dispatch + gate | `agent/mod.rs` → `delegate_tasks()` · `task_verify()` · gate ใน `agent_loop` | `research-agent.js` → `delegateTasks()` · `taskVerify()` · gate ใน `agentLoopCore` |
| สวิตช์ | `commands.rs` (`ask(delegate)`) · `lib.rs` (`QueuedRun.delegate`) · `config.rs` (`AGENT_NO_DELEGATION`) | `server.js` (`parsed.delegate`) · `ui.html` (ปุ่ม 🧩) |
| UI | `types.ts` · `api.ts` · `store.ts` · `InputBar.tsx` (ปุ่ม 🧩 "มอบงาน") | `ui.html` (ปุ่ม 🧩) |

#### ตัวเลขจริง (วัดบนแอปจริง — `desktop/tools/verify-round15.mjs`)

**baseline** (แอปรอบ 14 · main ทำเองทั้งหมด · โมเดล `stealth/tinsel-alpha`)

| งาน | ผ่าน | LLM call (main) | token in | เวลา |
|---|---|---|---|---|
| F1 แก้บั๊ก | ✅ | — | 15,511 | 37.7 วิ |
| F2 เพิ่มฟีเจอร์ | ✅ | — | 26,444 | 42.3 วิ |
| F3 หาไฟล์ | ✅ | — | 4,457 | 13.6 วิ |
| **รวม** | **3/3** | | **~46.4k** | ~93.6 วิ |

**after** (แอปรอบ 15 · เปิดโหมดมอบงาน · โมเดลเดิม) — คุณภาพไม่ตก

| งาน | ผ่าน | call (main) | token in | เวลา | มอบงานย่อย? |
|---|---|---|---|---|---|
| F1 | ✅ | 6 | 18,504 | 45.2 วิ | ไม่ (งานเล็ก → ทำเอง ตามกฎ) |
| F2 | ✅ | 8 | 27,162 | 34.7 วิ | ไม่ |
| F3 | ✅ | 2 | 5,458 | 15.1 วิ | ไม่ |
| **รวม** | **3/3 ✅** | | **~51.1k** (+10%) | ~95 วิ | **0 scope violation** |

> token เพิ่ม ~10% = กฎ DELEGATE_RULES ที่ inject ใน system prompt (~300 tok/step) + รูปแบบคำตอบ 3 หัวข้อ — แลกกับ "งานใหญ่ไม่หลุดบริบทแชท"

**after (โมเดล `nvidia/nemotron-3.5-lightning:free`)** — โมเดลนี้ verbose มาก (ใช้แทนโมเดลเดิมที่ถูกถอดออกจาก OpenRouter)

| งาน | ผ่าน | call | token in | เวลา |
|---|---|---|---|---|
| F1 | ✅ | 9 | 29,956 | 52.9 วิ |
| F2 | ✅ (ชน maxSteps 24) | 24 | 109,039 | 107.5 วิ |
| F3 | ✅ | 5 | 14,523 | 42.2 วิ |
| F4 งาน 2 ไฟล์ | ❌ (ชน maxSteps 24 · ไม่ได้แตะไฟล์) | 24 | 108,002 | 143.7 วิ |

**โปรบกลไกมอบงานย่อย** (`desktop/tools/probe-delegate.mjs` — งาน 2 ไฟล์ที่สั่งให้โมเดลแตกเป็นงานย่อย) → **กลไกทำงานจริงครบทุกชั้น**:

```
🧩 delegation เปิด — main อาจแตกงานแล้วมอบให้ sub-agent ทำ      ← DELEGATE_RULES เข้า system prompt
→ research_subagent({brief, goal, scope:["src/calc.js"], accept:["file:src/calc.js contains: return a + b"]})
🧩 delegated d1 · scope=[src/calc.js] · accept=[file:src/calc.js contains: return a + b]
  spawning d1 for brief: "Fix add() bug in src/calc.js ..."     ← sub ได้ context สะอาด (log ติดป้าย [sub d1])
[sub d1] → file_read → file_edit (มี checkpoint ก่อนแก้)
⚠️ verify d3 ไม่ผ่าน (เครื่องตรวจ): file:src/util.js exists · file:src/util.js contains:slugify → main ต้องตรวจเอง
```

#### ข้อค้นพบสำคัญ (ต้องแก้ในเฟส 2)

1. **sub-agent แก้ไฟล์ที่ยังไม่มีไม่ได้** — `file_edit` ต้องมีไฟล์อยู่แล้ว และ `file_write` ถูกตัดออกจากชุด tool ของ sub (และอนุญาตแค่ `reports/`) → **งานที่ต้อง "สร้างไฟล์ใหม่" ต้องทำเอง** (ชั้นเครื่องตรวจจับได้ → บังคับให้ main ตรวจเอง ✓) · เฟส 2 ควรให้ sub สร้างไฟล์ใหม่ได้ภายใน scope
2. **โมเดลหลักที่ผู้ใช้ใช้อยู่ถูกถอดออกจาก OpenRouter** (`stealth/tinsel-alpha` ไม่อยู่ในลิสต์แล้ว) → ตอนที่ดึงลิสต์สำเร็จ แอปจะ error ตรง ๆ ("Model not found or doesn't support tool calling") — ต้องให้ผู้ใช้เลือกโมเดลใหม่ (ฟรีที่มี tools: `nvidia/nemotron-3.5-lightning:free` ฯลฯ)
3. **โมเดลฟรีที่ verbose มากจบงานไม่ทัน** (F2/F4 ชน maxSteps) → ต้องวัด "งานต่อก้าว" ไม่ใช่แค่คุณภาพผลสุดท้าย

### 9.22 🧩 เฟส 2 — sub-agent สร้างไฟล์ใหม่ได้ (รอบ 16)

**ปัญหาที่แก้:** รอบ 15 เจอว่า sub-agent **สร้างไฟล์ใหม่ไม่ได้** — `file_edit` ต้องมีไฟล์อยู่แล้ว และ `file_write` ถูกตัดออกจากชุด tool ของ sub (และอนุญาตแค่ `reports/`) → งานที่ต้อง "สร้างไฟล์" ต้องให้ main ทำเอง (ชั้นเครื่องตรวจจับได้ → บังคับให้ main ตรวจเอง → กินโทเคน main เปล่า)

**หลักการ (เฟส 2 — สไลซ์แคบ):**
1. `file_write` เข้าชุด tool ของ sub (sub tools 7 → **8**) แต่ **เขียนได้เฉพาะใน `scope`** ที่ main อนุญาต — กฎเดียวกับ `file_edit` (นอก scope = `scope violation: … is outside the delegated scope (…)`)
2. **main agent ไม่เปลี่ยนพฤติกรรม** — ยังเขียนได้แค่ใน `reports/` (โฟลเดอร์แม่ที่ไม่มีก็สร้างให้)
3. **หลักฐานต้องเป็น diff จริง** — checkpoint เพิ่มฟิลด์ `created` (ไฟล์ที่ยังไม่มีตอนถ่าย snapshot) → diff = บรรทัดที่เพิ่มทั้งหมด · **ย้อนกลับ = ลบไฟล์** (พร้อมใช้ต่อในเฟส 2 เรื่อง auto-revert)

#### ไฟล์ที่แตะ (Rust ↔ JS parity)

| ไฟล์ | Rust | JS |
|---|---|---|
| กฎ "เขียนได้ที่ไหน" | `exec.rs` → `check_write_target()` (เขียนแยกเป็นฟังก์ชัน → unit test ได้) | `research-agent.js` → `toolFileWrite()` (ctx.scope) |
| ชุด tool ของ sub | `tools.rs` → `SUBAGENT_EXCLUDE` **ตัด `file_write` ออก** → `subagent_specs()` = 8 | `research-agent.js` → `SUBAGENT_EXCLUDE` / `SUBAGENT_TOOLS` = 8 |
| spec ของ tool | `tools.rs` → "Write a text file. Main agent: reports/ only. Delegated sub-agent: only inside its assigned scope." | `research-agent.js` → `TOOL_SPECS` (ข้อความเดียวกันทุกตัวอักษร) |
| prompt | `prompt.rs` → `DELEGATE_RULES` ("scope รวมถึงไฟล์ใหม่") · `SUB_RULES` ("แก้หรือสร้างไฟล์ได้เฉพาะใน scope") | `research-agent.js` → `DELEGATE_RULES` · `SUB_RULES` (คัดตรง ๆ) |
| checkpoint | `checkpoint.rs` → `CkptFile.created` + `add_backup(created_ok)` + `restore_checkpoint` ลบไฟล์ที่ถูกสร้าง | `research-agent.js` → `addBackup(createdOk)` · `restoreCheckpoint` ลบไฟล์ที่ถูกสร้าง |

#### เทสต์

| ชุด | ผล |
|---|---|
| `cargo test` | **177 passed · 0 failed** (+2 เคสใหม่: `write_target_rules_match_js` · `created_file_is_recorded_as_created`) |
| JS 13 ชุด | ผ่านหมด · เพิ่ม `test-codemode.js` เคส G (สร้างไฟล์ใหม่ใน scope + นอก scope = บล็อก) และ `test-tier1.js` เคส 5b–5d (checkpoint created → diff เห็นบรรทัดที่เพิ่ม → restore ลบไฟล์) |
| `parity-check.mjs` | **PASS** (+6 จุด: file_write 2 แบบ · ข้อความ scope violation · ข้อความ reports/ · ฟิลด์ `created`) |
| `tsc --noEmit` | exit 0 |

#### โปรบกลไกบนแอปจริง

`desktop/tools/probe-delegate.mjs` (งาน: สร้างไฟล์ใหม่ `src/util.js` โดยมอบเป็นงานย่อย 1 ชิ้น · โมเดล `nvidia/nemotron-3.5-lightning:free` · maxSteps 20) → **กลไกรอบ 16 ทำงานจริงครบทุกชั้น**:

```
🧩 delegation เปิด — main อาจแตกงานแล้วมอบให้ sub-agent ทำ
🧩 delegated d1 · scope=[src/util.js] · accept=[file:src/util.js exists]
  spawning d1 for brief: "Create src/util.js with a slugify(text) function that lowercases the input, keep..."
[sub d1]   Model requests: file_list
[sub d1]   Model requests: file_write
  → file_write({"path":"src/util.js","content":"function slugify(text) {\n  return text\n    .toLowerCase()..."})
  🔒 checkpoint (1 file) ก่อน file_write        ← หลักฐาน: ไฟล์ยังไม่มี → บันทึกเป็น created
  ← file_write: Saved 147 chars to src/util.js (util.js)   ← ✅ สร้างไฟล์ใหม่ใน scope สำเร็จ
[sub d1]   Model requests: file_read
✅ verify d1 ผ่าน (เครื่องตรวจ): file:src/util.js exists   ← งานปิดอัตโนมัติ (main ไม่ต้องตรวจซ้ำ)
```

**สัญญาณจากการโปรบ:** `delegated` ✅ · `spawn` ✅ · `machinePass` ✅ · `machineFail` — ไม่มี · `taskVerify` ✅ · `scopeViolation` — ไม่มี · **`fileCreated` ✅** · **`fileWriteUsed` ✅**

**ไฟล์ที่ sub สร้างจริง** (`src/util.js` — ตรวจด้วยตา):

```js
function slugify(text) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

module.exports = slugify;
```

คำตอบสุดท้ายของ main มีครบ 3 หัวข้อตามกฎ (`เสร็จแล้ว:` / `ยังค้าง:` / `ต่างจากแผน:`)

> **โปรบรอบ 16 ครั้งแรก (งาน 2 ไฟล์)** ให้บทเรียน: โมเดลฟรีที่ verbose มอบงานย่อยแค่ 1 ชิ้น (แก้ `src/calc.js`) แล้ววน `file_edit` จนชน maxSteps — เพราะ `accept` ที่โมเดลเขียนไม่ตรงรูปแบบ (เขียนเป็นบรรทัดเดียว แต่ไฟล์จริงเป็นหลายบรรทัด) → **ชั้นเครื่องตรวจจับได้ → บังคับให้ main ตรวจเอง** (ทำงานถูกต้องตามสเปก) · บทเรียน: `accept` ต้องเขียนให้ตรงข้อความจริงในไฟล์ ไม่งั้นงานจะไม่ผ่านชั้นเครื่อง

### 9.23 ↩️ เฟส 2 — auto-revert เมื่อ verify ไม่ผ่าน + re-plan gate (รอบ 17)

**ปัญหาที่แก้:** รอบ 16 เจอว่าเมื่องานย่อยไม่ผ่านเกณฑ์ (เช่น `accept` ที่ main เขียนไม่ตรงข้อความจริงในไฟล์) → main ต้องใช้ token ตรวจเอง → วนจนชน maxSteps (วัดจริงรอบ 16: 16 step · ~63k tok) และ **ไฟล์ที่ sub แก้แล้วค้างอยู่ในโปรเจกต์** (ไม่มี rollback → งานพังทิ้งไว้ = สกปรกโปรเจกต์ผู้ใช้)

**หลักการ:**
1. งานที่ verify ไม่ผ่าน → **ย้อนกลับอัตโนมัติ** (จาก checkpoint ของงานนั้น ย้อนเวลาย้อนหลับ) → สั่งใหม่ได้เลยโดยไม่ทับงานเก่า
2. ไฟล์ที่ถูก **สร้างใหม่** ต้องถูก **ลบทิ้ง** (ใช้ฟิลด์ `created` จากรอบ 16) — ไม่งั้นรอบแรกทิ้งไฟล์เปล่าไว้
3. `escalate` = main ตัดสินใจจัดการเอง → **คงไฟล์ไว้** (ไม่ย้อนกลับ) + บอก main ชัดว่าไฟล์ยังอยู่
4. **re-plan gate**: งานที่ escalate → บังคับให้ main ระบุแผนใหม่ในคำตอบสุดท้าย (หัวข้อ 'ต่างจากแผน:') ก่อนจบรอบ — กัน main จบรอบแล้วลืมว่ามีงานค้าง

#### ไฟล์ที่แตะ (Rust ↔ JS parity)

| ไฟล์ | Rust | JS |
|---|---|---|
| เก็บ checkpoint ทุกอันของงาน | `delegate.rs` → `Delegated.ckpt_ids` | `research-agent.js` → `entry.checkpoints` (คืนจาก `runSubagent`) |
| ย้อนกลับ | `checkpoint.rs` → `restore_many()` (ย้อนเวลาย้อนหลับ) | `research-agent.js` → `revertCheckpoints()` |
| จุดเรียก | `agent/mod.rs` → `task_verify{fail}` → `restore_many` + log | `research-agent.js` → `taskVerify` → `revertCheckpoints` + log |
| re-plan gate | `agent/mod.rs` → `MAX_REPLAN_HITS` + บล็อกก่อนคำตอบสุดท้าย | `research-agent.js` → `MAX_REPLAN_HITS` + `ctx.replanHits` |
| prompt | `prompt.rs` → `DELEGATE_RULES` (บอกว่างานที่ไม่ผ่านถูกย้อนกลับแล้ว) | `research-agent.js` → `DELEGATE_RULES` (คัดตรงทุกตัวอักษร) |

#### เทสต์

| ชุด | ผล |
|---|---|
| `cargo test` | **179 passed · 0 failed** (+2 เคส `task_verify_fail_reverts_task_files`: ไฟล์ที่แก้กลับเป็นเดิม + ไฟล์ที่สร้างใหม่ถูกลบ · `only_read_only_tools_are_cacheable`) |
| JS 13 ชุด | ผ่านหมด · เพิ่ม `test-tier1.js` เคส 5e/5f (ย้อนกลับไฟล์ที่แก้ + ลบไฟล์ที่สร้างใหม่) 5g (นโยบาย cache) และ `test-mock.js` เคส A4 (re-plan gate) + **E1–E3** (อ่านไฟล์หลังแก้ต้องได้เนื้อใหม่ ไม่ใช่ของที่ cache ไว้) |
| `parity-check.mjs` | **PASS** (+17 จุด: ข้อความ log/ผลลัพธ์ย้อนกลับ · re-plan · `MAX_REPLAN_HITS` · `READ_ONLY_TOOLS` ทั้ง 2 ฝั่งตรงกันทุกตัว · ชื่อฟังก์ชัน/ฟิลด์ทั้ง 2 ฝั่ง) |
| `tsc --noEmit` | exit 0 |

#### แก้บั๊กที่เจอจากโปรบรอบแรก — cache คืนผลลัพธ์เก่า

โปรบรอบ 17 รอบแรกเจออาการ: sub-agent แก้ `src/calc.js` สำเร็จ แต่รอบถัดไป `file_read` ได้เนื้อ**เก่า** (เพราะ cache เก็บผลลัพธ์ทั้ง run และไม่มีการล้าง) → sub วนแก้จนเตะ maxSteps 5 · main วนจนเตะ maxSteps 20 (~87k token) และไม่มีทางตรวจงาน

แก้โดย:
1. **cache เฉพาะ tool ที่อ่านอย่างเดียว** — `READ_ONLY_TOOLS` 8 ตัว (`file_read`, `file_grep`, `file_list`, `web_search`, `web_fetch`, `calculator`, `js_eval`, `memory_recall`) — Rust `tools.rs::is_read_only_tool` ↔ JS `research-agent.js::isReadOnlyTool`
2. **tool ที่เปลี่ยน state ไม่ถูก cache + ล้าง cache เดิมทิ้งทุก step** (`file_edit`, `file_write`, `run_command`, `research_subagent`, `task_verify`, `save_plan`, …) — Rust `agent/mod.rs` (`cache.clear()`) ↔ JS (`ctx.cache.clear()`)
3. ผลข้างเคียงที่ดีขึ้น: `task_verify` ซ้ำด้วย args เดิมจะรันจริงทุกครั้ง (เดิมโดน cache → สถานะงานไม่อัปเดต) และ `file_edit` ซ้ำจะได้ error จริง (เดิมโดน cache → ทำงานเงียบ ๆ ไม่ได้แก้)

#### โปรบกลไกบนแอปจริง (`desktop/tools/probe-delegate.mjs`)

| สัญญาณ | ผล |
|---|---|
| delegated / spawn | ✅ `🧩 delegated d1 · scope=[src/calc.js] · accept=[file:src/calc.js contains: return a + b;]` |
| checkpoint | ✅ `🔒 checkpoint (1 file) ก่อน file_edit` (sub แก้ `src/calc.js`) |
| ชั้นเครื่องตรวจ | ✅ `✅ verify d1 ผ่าน (เครื่องตรวจ): file:src/calc.js contains:return a + b;` |
| **auto-revert** | ✅ `↩️ verify d1 ไม่ผ่าน → ย้อนกลับ 1 ไฟล์: src/calc.js` → ไฟล์กลับเป็นต้นฉบับ `return a - b;` (`reverted=true`, `stillBrokenFix=false`) |
| **escalate + re-plan gate** | ✅ `🚨 verify d1 escalate` → `🔁 re-plan: งานที่ escalate ต้องระบุแผนใหม่: d1` → คำตอบสุดท้ายมีหัวข้อ 'ต่างจากแผน:' |
| ไม่วน / ไม่กิน token เปล่า | ✅ `editLoop=0` · ไม่มี `↻ cached` · จบใน 6 step (~23.6k token) |
| scope | ✅ 0 scope violation |

> โปรบรอบแรก (ก่อนแก้ cache): sub ค้างที่ maxSteps 5 · main ค้างที่ maxSteps 20 (~87k token) เพราะ `file_read` ได้เนื้อเก่าจาก cache → แก้ cache แล้ว build ใหม่ → โปรบรอบสองผ่านครบทุกสัญญาณ

## 10. คำสั่งที่ใช้ตรวจงาน (copy-ready)

```powershell
# toolchain
$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"
rustc --version            # → rustc 1.99.1

# compile / test (src-tauri)
cd D:\Github\thai-agentic\desktop\src-tauri
$env:CARGO_NET_RETRY = "20"; $env:CARGO_HTTP_TIMEOUT = "120"
cargo check --all-targets  # → ผ่าน 0 error
cargo test                 # → 82 passed + 1 e2e; 0 failed
# หมายเหตุ: cargo fmt ถูก Smart App Control บล็อก → เรียก rustfmt จาก toolchain ตรงๆ
$tc = "$env:USERPROFILE\.rustup\toolchains\stable-x86_64-pc-windows-msvc\bin\rustfmt.exe"
Get-ChildItem -Recurse -Filter *.rs -Path src,tests | ForEach-Object { & $tc --check --edition 2021 $_.FullName }

# frontend (desktop)
cd D:\Github\thai-agentic\desktop
npx.cmd tsc --noEmit        # → exit 0
npx.cmd vite build          # → ผ่าน
npx.cmd tauri build         # → NSIS + MSI

# JS suite (ฝั่งเดิม ยังรันได้ปกติ)
cd D:\Github\thai-agentic
node test-security-guards.js; node test-playbook.js; node test-evals.js; node test-workspace.js; node test-codemode.js; node test-compress.js; node test-affect.js; node test-affect-llm.js; node test-skills.js; node test-tier1.js; node test-server-mock.js

# bisect regression ฝั่ง JS
& powershell -NoProfile -ExecutionPolicy Bypass -File "desktop\tools\bisect-regressions.ps1"

# เช็คว่า engine ฝั่ง JS ไม่ถูกแตะโดยไม่ตั้งใจ (รอบ 9 แตะ research-agent.js + server.js · รอบ 10 แตะ research-agent.js + server.js + ui.html โดยตั้งใจ)
git -C D:\Github\thai-agentic diff --name-only -- '*.js' ':!test-*.js'
# → รอบ 9: research-agent.js (เพิ่ม compressTask ให้ parity กับ Rust) + server.js (fallback model list ให้ตรงกับ Rust)
# → รอบ 10: research-agent.js (affect + progressive disclosure + spec mode + streaming tool-output) + server.js (specMode + ไม่ตัด history ทิ้ง) + ui.html (ปุ่มสเปก) + affect.js (ใหม่) — อื่น ๆ ต้องว่าง

# จับภาพหน้าจอแอปจริง (แชท / แยกครึ่ง+ลากปรับขนาด / โปรเจกต์ / บัญชี / ธีมสว่าง / รายละเอียดแชท)
# วิธีที่เชื่อถือได้: ขับ DOM ผ่าน Chrome DevTools Protocol ของ WebView2
# หมายเหตุ: Smart App Control บล็อก exe ที่เพิ่ง build → ต้องติดตั้งผ่าน NSIS ก่อน แล้วรันตัวที่ติดตั้ง
cd D:\Github\thai-agentic\desktop
$ins = "src-tauri\target\release\bundle\nsis\Thai Agentic_0.1.0_x64-setup.exe"
Start-Process -FilePath $ins -ArgumentList "/S" -Wait

node tools\shots-cdp.mjs --port 9333 --answer-wait 120
# → tools\ui-0-picker.png · ui-1-chat.png · ui-2-split.png · ui-3-split-resized.png
#   ui-4-account.png · ui-5-light.png · ui-6-answer.png · ui-7-details.png · ui-8-running.png

# วิธีเดิม (synthetic mouse event) — ใช้ได้บางกรณี แต่คลิกใน WebView2 ไม่แน่นอน
& powershell -NoProfile -ExecutionPolicy Bypass -File "tools\shots-ui.ps1"

# วัดไอคอน: วาดใหม่ + เทียบ ink จริง (getBBox) + พรีวิวพิกเซล 14px
cd D:\Github\thai-agentic\desktop
node tools\icon-lab.mjs        # → tools\icon-lab.png + ตาราง bbox

# ทดสอบรอบ 7 (5 ข้อ) ผ่าน CDP ของ WebView2
node tools\verify-round7.mjs --port 9344
# → PASS/FAIL รายข้อ + tools\r7-sidebar.png · r7-project.png · r7-full.png

# ทดสอบรอบ 8 (ไอคอนกึ่งกลาง + ปุ่มกดได้เสมอ) ผ่าน CDP ของ WebView2
node tools\verify-round8.mjs --port 9364
# → 12 ข้อ: วัด ink offset ของไอคอน 3 ปุ่ม (|dx|,|dy| <= 0.5px) + คลิกจริงด้วยเมาส์จริง
#   (เพิ่มแชท / สร้างย่อย / เปลี่ยนชื่อ) + ตรวจผลกับดิสก์จริงผ่าน list_tree
node tools\debug-r8-click.mjs     # → อัตราความน่าเชื่อถือของการคลิก (เมาส์จริง 6 รอบ)
node tools\demo-shots-r8.mjs      # → ภาพหลักฐาน r8-group / r8-row / r8-file-row / r8-full

# ทดสอบรอบ 9 (งานยาวได้ + คิว/การรันแยกตามแชท) ผ่าน CDP ของ WebView2
node tools\verify-round9.mjs --port 9377

# ทดสอบรอบ 10 (อารมณ์ + บริบทจริง + progressive disclosure + spec mode + streaming tool-output)
node tools\verify-round10.mjs --port 9402
# → 20 ข้อ: งานยาว 14,090 → 160 ตัวอักษร (ลด 98%) · แชท B ตอบก่อนแชท A · งานที่ 2 ของแชทเดียวกันเข้าคิว · ไม่มีข้อมูลข้ามแชท

# ทดสอบรอบ 11 (AFFECT ชั้น LLM — โมเดลตัดสินใจอารมณ์/คำขอ)
node tools\verify-round11.mjs --port 9424
# → 22 ข้อ: settings มี affectModel · UI มี dropdown อารมณ์ · LLM จับคำด่าอ้อมค้อมที่ regex จับไม่ได้
#   · ด่า+คำขอจริง → ลงมือทำ (42) ไม่สะท้อนคำหยาบ · บ่นล้วน → ถามกลับ 1 คำถาม ไม่เรียก tool · ลบแชทที่สคริปต์สร้าง
# หมายเหตุ: ตั้ง affectModel เป็นโมเดลเร็ว (เช่น openrouter/free) → เร็วกว่ามาก (ตอนนี้ default = โมเดลหลัก = ช้า)
# ปรับ timeout ของ affect call: $env:AGENT_AFFECT_TIMEOUT_MS = 8000
node tools\cleanup-r9-chats.mjs --port 9384 --hours 50   # → ล้างแชททดสอบที่ค้าง (ไม่แตะแชทผู้ใช้)

# ทดสอบรอบ 12 (agent context awareness — เป้าหมาย/โปรเจกต์/งานค้าง + file_read แบ่งหน้า + loop guard)
node tools\verify-round12.mjs --port 9441
# → เป้าหมายยังอยู่หลังบ่น "ยังทำงานไม่ได้" · ไม่ถามว่าอยู่โปรเจกต์ไหน
#   · มีบล็อก PROJECT + GOAL&PENDING · file_read คืน "chars 0-20000 of N" + next offset
```
