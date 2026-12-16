# Spec — Round #14: โมเดลเดียว (AFFECT ใช้โมเดลหลักเสมอ)

> เอกสารสเปก (ต่อจากรอบ #13 `2026-11-29-project-isolation-and-token-diet.md`)

**คำถามจากผู้ใช้:**
> "ทำไมเราต้องมี 2 ai model" → "ถ้าจะมีไว้แค่แยกอารมณ์ มันดูสำคัญไม่พอ … ใช้โมเดลตัวเดียวแยกงานทำ 2 อย่างเลยได้ไหม ทำทั้งโมเดลหลัก และโมเดล AFFECT โดยไม่ต้องให้เลือก"

**การตัดสินใจ (ผู้ใช้):** **1 โมเดล** — AFFECT ยังทำงานแยกกันเหมือนเดิม (1 LLM call ก่อนเข้า loop) แต่ใช้ **โมเดลหลักเสมอ** → ผู้ใช้ไม่ต้องเห็นตัวเลือกโมเดลที่ 2

> เหตุผลที่ผู้ใช้พูดถูก: โค้ดเดิมถ้าเลือก "ตามโมเดลหลัก" ก็คือ AFFECT เรียกโมเดลหลักอยู่แล้ว
> → เอาตัวเลือกออก = บังคับให้เป็นตัวเดียวกัน = **ตรรกะเดิมไม่เปลี่ยน แค่ไม่ต้องให้ผู้ใช้ตัดสินใจ**

---

## 1. หลักฐาน (วัดจริง ไม่เดา)

### 1.1 โมเดลหลักทำหน้าที่ AFFECT ได้จริงไหม
`desktop/tools/measure-affect-main-model.mjs` (สคริปต์ใหม่ รอบนี้) เรียก `affect-llm.js` ตัวจริง
(prompt เดียวกัน · `max_tokens` 1,000 เหมือนกัน · timeout 30 วิ) ด้วย `nvidia/nemotron-3.5-super-vl:free`

| ข้อความ | ผล | เวลา |
|---|---|---|
| "อ่านไฟล์ big.txt ให้หน่อย…" | ✅ JSON ถูกรูป · goal ถูกต้อง | 7.3 วิ |
| "ทำต่อ" + ประวัติแชท | ✅ goal = งานเดิมจากประวัติ (**regex ทำไม่ได้**) | 9.0 วิ |
| "มันพังอีกแล้ววะ กูบอกแล้วให้แก้…" | ✅ tone=angry · hasRequest=false | 13.4 วิ |

→ **โมเดล reasoning ตอบ JSON ได้** (thinking ไม่กิน `max_tokens` หมด) — รวมโมเดลได้จริง
→ ต้นทุน: **~7–13 วิต่อข้อความ** (run ปกติใช้เวลาเป็นนาที → เพิ่มราว 10–20%)

### 1.2 จุดพลาดที่เจอระหว่างทาง (ต้องแก้ด้วย รอบนี้)
รอบ #13 รันจริงบนแอป: `openrouter/free` ตอบ `empty response` → fallback เป็น regex →
`fallback_goal()` คืนค่าว่าง → **ไม่มีบล็อก `SESSION FOCUS` เลย** → agent ไม่รู้เป้าหมายของแชท

สาเหตุ: `fallback_goal(prepared)` ดูแค่ **ประวัติแชท** — แชทใหม่ไม่มีประวัติ → ไม่มี anchor → ว่าง

**แก้:** ให้ `fallback_goal` ดู **ข้อความที่ผู้ใช้เพิ่งส่ง** ด้วย → แชทใหม่ก็ได้ goal = ข้อความแรกของแชท

### 1.3 สิ่งที่ AFFECT มีหน้าที่อะไรจริง (จากโค้ด)
| ผลลัพธ์ | โค้ดทำได้ไหม | หมายเหตุ |
|---|---|---|
| `tone` | ✅ word list | LLM เพิ่มความละเอียด |
| `hasRequest` | ✅ `has_actionable_request()` | LLM ดีกว่าเวลาเป็นคำอ้อม |
| `task` | ✅ `clean_project_context()` | ตัดคำหยาบ + reframe |
| `goal` / `pending` | ❌ **LLM เป็นเจ้าของจริง** | ต้องมี fallback จากประวัติ + ข้อความปัจจุบัน |

---

## 2. การออกแบบ

### 2.1 สิ่งที่เปลี่ยน
| # | ไฟล์ | เปลี่ยนอะไร |
|---|---|---|
| 1 | `desktop/src/components/ModelPicker.tsx` | ลบ `AffectModelPicker` ทิ้ง |
| 2 | `desktop/src/components/InputBar.tsx` | ไม่เรียก `AffectModelPicker` |
| 3 | `desktop/src/types.ts` | ลบ `affectModel` ออกจาก `Settings` + `DEFAULT_SETTINGS` |
| 4 | `desktop/src/api.ts` | ลบ `affectModel` ออกจาก `AskInput` + ไม่ส่ง |
| 5 | `desktop/src/store.ts` | ไม่ส่ง `affectModel` + ล้างค่าเก่าที่ค้างใน localStorage |
| 6 | `ui.html` | ลบ `<select id="affectModel">` + โค้ดเติมโมเดล + ไม่ส่งใน payload |
| 7 | `desktop/src-tauri/src/commands.rs` | ลบพารามิเตอร์ `affect_model` ของคำสั่ง `ask` |
| 8 | `desktop/src-tauri/src/lib.rs` | ลบ `QueuedRun.affect_model` |
| 9 | `desktop/src-tauri/src/config.rs` | ลบ `Config.affect_model` (+ env `OPENROUTER_AFFECT_MODEL`) |
| 10 | `desktop/src-tauri/src/agent/mod.rs` | AFFECT ใช้ `cfg.model` (ถูกทับด้วยโมเดลของ run นั้นแล้ว) + ลบ log เตือน "affect ใช้โมเดลหลัก" |
| 11 | `desktop/src-tauri/src/agent/affect_llm.rs` | ลบ `warn_main_model_once()` |
| 12 | `desktop/src-tauri/src/agent/affect.rs` | `fallback_goal(prepared, current)` — เพิ่มข้อความปัจจุบัน |
| 13 | `research-agent.js` | ตัด option `affectModel` + ใช้ `CONFIG.model` + `fallbackGoal(sessionHistory, userTask)` |
| 14 | `server.js` | ไม่ parse `parsed.affectModel` |
| 15 | `affect.js` | `fallbackGoal(prepared, current)` — เพิ่มข้อความปัจจุบัน |

### 2.2 กติกาคงเดิม (สำคัญ — ไม่ใช่การ "รวมงาน")
- AFFECT ยังเป็น **call แยก 1 ครั้งก่อนเข้า loop หลัก** (ไม่รวมกับ main call)
- ยังมี 3 ชั้น fallback เหมือนเดิม: LLM → regex → ค่าว่าง
- `AFFECT_MAX_TOKENS = 1,000` · `AFFECT_TIMEOUT_MS = 30,000` ไม่เปลี่ยน
- ไม่แตะ event contract (`log / answer / answer-delta / answer-reset / error / run / plan / queued`)

### 2.3 fallback_goal ใหม่ (Rust ↔ JS ต้องตรงกัน)
```
fallback_goal(prepared, current):
  1. หา user message แรกที่ actionable ใน prepared (ประวัติแชท) → ใช้เป็น goal
  2. ถ้าไม่มี → ถ้า current (ข้อความที่เพิ่งส่ง) actionable → ใช้ current
  3. ถ้ายังไม่มี → "" (ปลอดภัย ไม่เดา)
```
> กติกาเดิม "ประวัติมี anchor เก่า → ยึดของเก่า" ยังอยู่ (ข้อ 1 มาก่อนข้อ 2)
> เพราะเป้าหมายเดิมของแชทสำคัญกว่าข้อความล่าสุด

---

## 3. ผลกระทบ

| | ก่อน | หลัง |
|---|---|---|
| ตัวเลือกโมเดลใน UI | 2 (โมเดลหลัก + อ่านอารมณ์) | **1** |
| โมเดลที่ AFFECT ใช้ | ผู้ใช้เลือกเอง | โมเดลหลักเสมอ |
| ความเร็วต่อข้อความ | ~0.3 วิ (ถ้าเลือกโมเดลฟรี/เร็ว) | **+7–13 วิ** (โมเดล reasoning) |
| SESSION FOCUS ในแชทใหม่ | ขึ้นกับว่า affect LLM ตอบได้ไหม | **ได้เสมอ** (fallback จากข้อความปัจจุบัน) |

**ทางเลือกที่ยังไม่ทำ (ไว้รอบหน้า):** ข้ามการยิง AFFECT เมื่อ regex มั่นใจว่าเป็นคำขอชัดเจน
(เร็วขึ้นอีก แต่เปลี่ยน "วิธีทำงาน" ที่ผู้ใช้เลือกไว้ — ต้องขออนุมัติก่อน)

---

## 4. เทสต์

| ไฟล์ | อะไร |
|---|---|
| `desktop/src-tauri/src/agent/affect.rs` (tests) | `fallback_goal` 4 เคส: ข้ามคำบ่น · แชทใหม่ใช้ข้อความปัจจุบัน · ประวัติชนะข้อความล่าสุด · ข้อความไม่มีคำขอ → ว่าง |
| `test-affect.js` | เทสต์ JS คู่กัน (38 ข้อ) |
| `desktop/tools/parity-check.mjs` | +20 check: ไม่มี `affectModel` ที่ไหนเลย · AFFECT ใช้โมเดลเดียวกันทั้ง 2 ฝั่ง · `fallback_goal` รับข้อความปัจจุบันทั้ง 2 ฝั่ง |
| `desktop/tools/measure-affect-main-model.mjs` | สคริปต์วัด: โมเดลไหนทำ AFFECT ได้ + ใช้เวลาเท่าไหร่ |
| `cargo test` · JS 13 ชุด · `tsc --noEmit` | ต้องผ่านหมด |
