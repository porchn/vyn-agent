# Spec — Round #13: Per-project isolation + token diet

> เอกสารสเปก (คู่กับ plan `2026-11-28-agent-context-awareness.md` → รอบนี้คือรอบ #13)

**ปัญหาที่ผู้ใช้รายงาน (เทสด้วยตัวเอง):**
1. **ใช้โทเคนเยอะมาก เกินความจำเป็น**
2. **จำงานข้ามโปรเจค** — พออยู่โปรเจคหนึ่ง agent กลับยกตัวอย่างไฟล์ของโปรเจคอื่น
   → ต้องการ: *agent รู้แค่หน้าที่ตัวเองในแต่ละโปรเจคเท่านั้น*

**การตัดสินใจของผู้ใช้ (ask_user):**
- ขอบเขต: **แยกครบ** — AGENTS.md + memory + playbook + eval + root
- งบโทเคน: **~1,800 tok/ครั้ง** (เดิม ~3,950)
- ขนาดหน้า file_read: **8,000 ตัวอักษร/หน้า** (เดิม 20,000)

---

## 1. หลักฐาน (ไม่เดา — วัด/อ่านโค้ดจริง)

### 1.1 ข้ามโปรเจค — 3 ช่องทาง ยืนยันแล้ว

| # | ช่องทาง | หลักฐาน | ที่อยู่ |
|---|---|---|---|
| A | **AGENTS.md เดียวทั้งแอป** | `state.rs:373` `agents_file() = self.dir.join("AGENTS.md")` → ไฟล์เดียว อ่านจาก data dir → inject ทุกโปรเจค | `state.rs:377` `read_agents_rules()` |
| B | **root ของ default workspace ผิด** | `commands.rs:461` ใช้ `load_workspaces()` (registry เท่านั้น) → `ws-default` ไม่มีใน registry → `root = data_dir` (ทั้ง repo!) แทน `<data_dir>/general` | `commands.rs:460-463` |
| C | **memory / playbook / evals global** | `load_memory()` / `load_playbook()` / `load_evals()` อ่านจาก data dir เดียว ไม่มี scope | `state.rs:257/270/299` |

**ข้อมูลจริงในเครื่องผู้ใช้** (`%APPDATA%\thai-agentic\AGENTS.md`, 566 B):

```
โปรเจคปัจจุบันประกอบด้วย:
- โฟลเดอร์: `reports/`
- ไฟล์: `reports/game.js`, `reports/index.html`
```

→ นี่คือ **กฎของโปรเจคเกมโปรเจคเดียว** แต่ถูก inject เข้า agent ทุกโปรเจค → ตรงกับอาการที่ผู้ใช้เห็นเป๊ะ

**หลักฐานเสริม:** `agent_workspaces.json` (ใน data dir) มีพาธทุกโปรเจค (`D:\Github\Game-Core-Engine`, `D:\Github\m-agent`, …)
→ เมื่อ root = data dir (ช่อง B) agent อ่านไฟล์นี้ได้ และรอบ 12 ที่เพิ่มบล็อก `== PROJECT ==` ก็ยัง **แสดงชื่อไฟล์เหล่านี้เป็น "Files at root"** ด้วย

### 1.2 โทเคนเยอะ — วัดจริง (`desktop/tools/measure-prompt-tokens.mjs`)

| ชิ้น | ขนาด | ≈ token |
|---|---|---|
| tool schema (code mode, 15 tools) | 9,046 chars | **2,262** |
| ├ `tool_create` | 1,152 | 288 |
| ├ `research_subagent` | 806 | 202 |
| ├ `js_eval` | 695 | 174 |
| ├ `memory_save`+`memory_recall` | 930 | 233 |
| system prompt (ข้อความ) | ~6,400 chars | ~1,600 |
| **รวม step 1 (วัดจาก log จริง `⛁ ~3951 tok in`)** | | **~3,950** |
| `file_read` ต่อครั้ง | 20,000 chars | 5,000 |
| run 8 step จริง (agent-events.jsonl) | | **51,986** |

สูตร: `Σ ทุก step (system 1,600 + tools 2,262 + history ≤2,000 + ผล tool ล่าสุด 2×5,000)`
→ 8 step = 30,900 (system+tools ซ้ำ) + ~25,000 (file_read 5 ครั้ง) ≈ 52,000 ✓ ตรงกับ log

---

## 2. การออกแบบ

### 2.1 ขอบเขต (scope) ต่อโปรเจค

**scope key** = มาจาก **root dir** เท่านั้น (Rust/JS คำนวณตรงกันเอง ไม่ต้องพึ่ง ws id):

```
scope_key(root) = sanitize(basename(root)) + "-" + md5(root)[0..8]
ตัวอย่าง: general-1a2b3c4d · Game-Core-Engine-9f8e7d6c
```

**ที่เก็บ state ต่อ scope** — `<data_dir>/projects/<scope_key>/`

| ไฟล์ | เดิม | ใหม่ |
|---|---|---|
| `AGENTS.md` (กฎที่บันทึกในแอป) | `<data_dir>/AGENTS.md` | `<data_dir>/projects/<scope>/AGENTS.md` |
| `.agent_memory.json` | `<data_dir>/.agent_memory.json` | `<data_dir>/projects/<scope>/.agent_memory.json` |
| `agent_playbook.json` | `<data_dir>/agent_playbook.json` | `<data_dir>/projects/<scope>/agent_playbook.json` (+ global เก็บแค่ seed rule) |
| `agent_evals.json` | `<data_dir>/agent_evals.json` | `<data_dir>/projects/<scope>/agent_evals.json` |

**global tier เหลือแค่อะไร:** playbook **seed rule** (id ขึ้นต้น `seed-` → เป็นกฎ provider/web ทั่วไป ไม่ผูกกับโปรเจค) · skills (`skills/index.json`) · users/sessions/workspaces/checkpoints/events

> กฎที่ reflector เรียนรู้ (id `r-…`) → เขียนลง **scope ของโปรเจคที่กำลังรัน** เท่านั้น

### 2.2 AGENTS.md — 2 แหล่ง แต่ทั้งคู่ผูกกับโปรเจค

1. **`<root>/AGENTS.md`** — ไฟล์กฎของโปรเจคจริง (มาตรฐาน Claude Code/Cursor) → อ่านอัตโนมัติ
2. **`<data_dir>/projects/<scope>/AGENTS.md`** — ที่ปุ่ม 📝 ใน UI เขียน (แอปเป็นเจ้าของ ไม่ไปแตะ repo ผู้ใช้)

ทั้งคู่ inject ในบล็อกเดียว (`# Project rules (AGENTS.md)`) → ไม่มีของโปรเจคอื่นหลุดเข้ามาได้

**Migration:** ถ้า `<data_dir>/AGENTS.md` (global เดิม) ยังมี และ scope ปัจจุบันยังไม่มีไฟล์ → คัดลอกไปไว้ใน scope **ครั้งเดียว** (ตอนรันแรกของโปรเจคนั้น) แล้วเลิกอ่านไฟล์ global → กฎเดิมของผู้ใช้ไม่หาย แต่ไม่รั่วข้ามโปรเจคอีก

### 2.3 root ของ default workspace

`commands.rs::start_run` → ใช้ `ws_mod::all_workspaces(&store)` (มี ws-default อยู่แล้ว → `<data_dir>/general`) แทน `load_workspaces()`
→ agent เห็นแค่โฟลเดอร์ของโปรเจค ไม่เห็น `agent_workspaces.json` / playbook / checkpoints ของทั้งระบบ

### 2.4 ลดโทเคน (เป้า ~1,800 tok/step 1)

| มาตรการ | เดิม | ใหม่ | ประหยัด |
|---|---|---|---|
| tool schema | 2,262 tok | ~900 tok (ย่อ description ทุกตัว + ตัด `get_datetime`) | ~1,360 |
| system prompt | ~1,600 tok | code mode ใช้ชุดสั้นเฉพาะ code (~600 chars แทน 1,700) | ~275 |
| `ACTIVE_PROJECT_RULES` | มี (ซ้ำกับบล็อก PROJECT) | ตัดออก | ~95 |
| `== PROJECT ==` | 40 ไฟล์ | 20 ไฟล์ | ~50 |
| `file_read` | 20,000 chars/หน้า | **8,000** (max 16,000) | 5,000→2,000 ต่อ read |
| ผล tool เก่า | trim 300 chars | 200 chars | ~25/step |
| affect window | หัว 3 + ท้าย 12 (≤6,000) | หัว 3 + ท้าย 8 (≤5,000) | (โมเดลแยก — เร็วขึ้น) |

**ข้อสำคัญ:** system prompt + tool schema ถูกส่ง **ทุก step** → ลดตรงนี้คือลดเชิงพากย์ทั้ง run

### 2.5 สิ่งที่ไม่แตะ

- event contract Rust ↔ UI (`log/answer/…` + `runId`)
- `run_command` = Docker sandbox (ยังไม่มี runtime — ไม่ใช่ scope รอบนี้)
- skills/tool library ระดับเครื่อง (เครื่องมือที่ผู้ใช้สร้างเอง = ของส่วนตัว ไม่ใช่ "เนื้อหาของโปรเจค")
- checkpoints (ต่อ run/ไฟล์ — ไม่ใช่บริบทที่โมเดลอ่าน)

---

## 3. เกณฑ์รับงาน (acceptance)

| # | เกณฑ์ | วิธีตรวจ |
|---|---|---|
| 1 | default workspace root = `<data_dir>/general` | `file_list` ที่ default workspace **ต้องไม่เห็น** `agent_workspaces.json` / `AGENTS.md` ของ data dir |
| 2 | AGENTS.md ของโปรเจค A ไม่โผล่ในโปรเจค B | เขียนกฎตัวอย่างใน scope A → run ใน B ต้องไม่มีใน log |
| 3 | memory แยก scope | `memory_save` ใน A → `memory_recall` ใน B ไม่เจอ |
| 4 | playbook แยก scope | rule ที่เรียนรู้ใน A ไม่โผล่ใน B (seed rule ยังอยู่ทุก scope) |
| 5 | step-1 input ≤ ~2,000 tok | log `⛁ ~N tok in` ของ step แรก |
| 6 | file_read คืน 8,000 chars/หน้า | `### FILE … (chars 0-8000 of N)` |
| 7 | ไม่มี regression | cargo test + JS 13 ชุด + verify บนแอปจริง |

## 4. parity

ทุกค่า/ข้อความต้องเหมือนกันระหว่าง Rust (`desktop/src-tauri/src/**`) กับ JS (`affect.js`, `affect-llm.js`, `research-agent.js`, `server.js`)
→ เพิ่ม `desktop/tools/parity-check.mjs` (ของรอบ 12) ให้ตรวจ scope key + ค่าคงที่ + prompt ด้วย
