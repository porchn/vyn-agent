# Plan — Round #14: โมเดลเดียว (AFFECT ใช้โมเดลหลักเสมอ)

> สเปก: `docs/superpowers/specs/2026-12-06-single-model-affect-design.md`
> เป้าหมาย: ตัดตัวเลือก "โมเดลอ่านอารมณ์" ออกจาก UI · AFFECT ใช้โมเดลหลักเสมอ · fallback goal ทนทานขึ้น

## Task 1 — วัดก่อน (ห้ามเดา)
- [x] เขียน `desktop/tools/measure-affect-main-model.mjs` (เรียก affect-llm.js ตัวจริง)
- [x] วัดด้วย `nvidia/nemotron-3.5-super-vl:free` → ผ่านทั้ง 3 เคส · 7.3–13.4 วิ
- [x] บันทึกผลในสเปก

## Task 2 — ตัดตัวเลือกโมเดลที่ 2 (UI)
- [x] `ModelPicker.tsx` → ลบ `AffectModelPicker`
- [x] `InputBar.tsx` → ไม่เรียก
- [x] `types.ts` → ลบ `affectModel` จาก Settings/DEFAULT_SETTINGS
- [x] `api.ts` → ลบจาก AskInput + ไม่ส่ง
- [x] `store.ts` → ไม่ส่ง + ล้างค่าเก่าใน localStorage (migration)
- [x] `ui.html` → ลบ select + โค้ดเติมโมเดล + payload

## Task 3 — ฝั่ง Rust
- [x] `commands.rs` → ลบพารามิเตอร์ `affect_model` ของ `ask`
- [x] `lib.rs` → ลบ `QueuedRun.affect_model`
- [x] `config.rs` → ลบ `Config.affect_model` (+ env `OPENROUTER_AFFECT_MODEL`)
- [x] `agent/mod.rs` → AFFECT ใช้ `cfg.model` (โมเดลของ run นั้น) + ลบ log เตือน
- [x] `agent/affect_llm.rs` → ลบ `warn_main_model_once()`

## Task 4 — fallback goal ทนทานขึ้น (Rust ↔ JS)
- [x] `affect.rs::fallback_goal(prepared, current)` + เทสต์ 4 เคส
- [x] `affect.js::fallbackGoal(prepared, current)` + เทสต์คู่กัน
- [x] เรียกจาก `agent/mod.rs` / `research-agent.js` ด้วยข้อความปัจจุบัน

## Task 5 — ฝั่ง JS (parity)
- [x] `research-agent.js` → ตัด option `affectModel` + warning + ใช้ `CONFIG.model`
- [x] `server.js` → ไม่ parse `parsed.affectModel`

## Task 6 — เทสต์
- [x] `parity-check.mjs` → +20 check (ไม่มี affectModel ที่ไหน · โมเดลเดียวทั้ง 2 ฝั่ง · fallbackGoal รับ current)
- [x] `cargo test` → ผ่านหมด
- [x] JS 13 ชุด → ผ่านหมด
- [x] `tsc --noEmit` → exit 0

## Task 7 — ส่งมอบ
- [ ] `npx tauri build` + ติดตั้งผ่าน NSIS
- [ ] รัน `verify-round14.mjs` บนแอปจริง (AFFECT ใช้โมเดลหลัก + ยังมี SESSION FOCUS)
- [ ] อัปเดต README · AGENT-ROADMAP · rust-port-plan §9.20
- [ ] `pack-deliverable.ps1` (zip)
- [ ] commit + push (รอคำสั่งผู้ใช้)

## คำสั่งตรวจงาน
```powershell
# cargo
$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"
cd D:\Github\thai-agentic\desktop\src-tauri; cargo test

# JS + parity + tsc
cd D:\Github\thai-agentic; node test-affect.js; node test-affect-llm.js   # + อีก 11 ชุด
cd D:\Github\thai-agentic\desktop; node tools\parity-check.mjs; npx.cmd tsc --noEmit

# วัดว่าโมเดลไหนทำ AFFECT ได้
cd D:\Github\thai-agentic; node desktop\tools\measure-affect-main-model.mjs

# build + ติดตั้ง + ทดสอบบนแอปจริง
cd D:\Github\thai-agentic\desktop; npx.cmd tauri build
$ins = "D:\Github\thai-agentic\desktop\src-tauri\target\release\bundle\nsis\Thai Agentic_0.1.0_x64-setup.exe"
Start-Process -FilePath $ins -ArgumentList "/S" -Wait
node tools\verify-round14.mjs --port 9445
```
