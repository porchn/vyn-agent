# Plan — Round #13: Per-project isolation + token diet

> อ้างอิงสเปก: `docs/superpowers/specs/2026-11-29-project-isolation-and-token-diet.md`
> ทำทีละ task · ทุก task ต้องมี test + รันจริงก่อนขึ้น task ถัดไป

## Global constraints

- **parity:** Rust ↔ JS ตรงกันทุกตัวอักษร (prompt · scope key · ค่าคงที่ · ข้อความ tool output)
- **event contract Rust ↔ UI ห้ามเปลี่ยน** (`log / answer / answer-delta / answer-reset / error / run / plan / queued` + `runId`)
- **ห้ามแตะ `.env` / ไฟล์ key** (`.openrouter_key`)
- **`run_command` = Docker sandbox เสมอ** — ไม่แต้ sandbox รอบนี้
- **สคริปต์ทดสอบแตะเฉพาะแชทที่ตัวเองสร้าง**
- `.ps1` = ASCII ล้วน
- **ไม่ commit จนกว่าผู้ใช้จะสั่ง**

## Tasks

### Task 1 — scope key + state แยกต่อโปรเจค (Rust)
`state.rs`: `scope_key(root)` · `scope_dir(root)` · `load/save_memory_for` · `load/save_playbook_for` · `load/save_evals_for` · `read/write_agents_rules_for`
→ unit test: scope key นิ่ง · ไฟล์แยกคนละโปรเจค · seed rule ยังอยู่ทุก scope

### Task 2 — root ของ default workspace (Rust)
`commands.rs::start_run` → `all_workspaces()` (รวม ws-default → `<data_dir>/general`)
→ test: resolve ws-default ได้ data_dir/general

### Task 3 — AGENTS.md ต่อ scope (Rust + UI ปุ่ม 📝)
- inject กฎของ `<root>/AGENTS.md` + `<data_dir>/projects/<scope>/AGENTS.md` (บล็อกเดียว)
- migration: global AGENTS.md → copy เข้า scope ครั้งเดียว
- คำสั่ง UI (get/save agents rules) ต้องรับ ws → เขียนลง scope ของโปรเจคปัจจุบัน
- JS: `server.js` route เดียวกัน

### Task 4 — memory / playbook / evals ต่อ scope (Rust)
- `tool_memory_save` / `tool_memory_recall` ใช้ scope จาก `ctx.root`
- playbook: global เก็บแค่ seed (`seed-…`) · rule ที่เรียนรู้เขียนลง scope
- evals: scope
- "Known memory keys" ใน prompt = ของ scope นี้

### Task 5 — parity JS ของ Task 1–4
`affect.js` / `research-agent.js` / `server.js` + `state.js` ฝั่ง JS (ถ้ามี) — scope key เดียวกัน + path เดียวกัน

### Task 6 — token diet: tool schema + system prompt
- ย่อ description ทุก tool (Rust `tools.rs` + JS `research-agent.js` ต้องตรงกัน)
- ตัด `get_datetime`
- แยก system prompt research / code
- ตัด `ACTIVE_PROJECT_RULES`
- `== PROJECT ==` 40 → 20 ไฟล์
- วัดด้วย `desktop/tools/measure-prompt-tokens.mjs` (เพิ่มลงรายการวัด)

### Task 7 — token diet: file_read + ผล tool
- `FILE_READ_CHARS` 20,000 → 8,000 · `FILE_READ_CHARS_MAX` 40,000 → 16,000 (Rust + JS)
- `trim_old_tool_chars` 300 → 200
- affect window: หัว 3 + ท้าย 8 (≤5,000) (Rust + JS)

### Task 8 — verify + build + ติดตั้ง + เอกสาร + แพ็ค zip
- `desktop/tools/verify-round13.mjs` — 7 เกณฑ์จากสเปก
- `npx tauri build` + ติดตั้งจริง + verify
- อัปเดต `docs/rust-port-plan.md` (§9.19) · `README.md` · `AGENT-ROADMAP.md` · `pack-deliverable.ps1`
- แพ็ค zip + สรุป (ยังไม่ commit)
