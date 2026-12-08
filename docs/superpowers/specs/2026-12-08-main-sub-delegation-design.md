# Spec — Round #15: Main/Sub Delegation (main สั่งงานชิ้นเล็ก · sub ลงมือ · main ตรวจแล้วรวม)

> เอกสารสเปก (ต่อจากรอบ #13 `2026-11-29-project-isolation-and-token-diet.md` · รอบ #14 `2026-12-06-single-model-affect-design.md`)
>
> **เวอร์ชัน 2 (2026-12-08)** — ปรับหลังการวิเคราะห์ "ฉลาดพอไหม" 7 ข้อ (ดู §2) · เปลี่ยนจาก 1 เฟสเต็ม เป็น **2 เฟส**

**คำขอของผู้ใช้ (5 ข้อ):**
1. ทำงานแบบ SubAgent/MainAgent แยกกัน — main สั่งงานเฉพาะเจาะจงเป็นชิ้นเล็ก ๆ มารวมเป็นงานหลัก
   (เหตุผล: โมเดลทำงานเล็ก ๆ สั้น ๆ ได้ดีกว่าแม้เป็นโมเดลราคาถูก — งานยาว ๆ ทำบริบทไม่ได้)
2. main ต้องควบคุมงานและออกแบบงานให้ชัดเจน เพื่อสั่งงานได้ตรงและสั้นที่สุด
3. ตรวจงานชิ้นเล็กที่ได้ (เทสได้) → ผ่านก็เอาไปรวมเป็นงานใหญ่ · ไม่ผ่านต้องสั่งงานใหม่หรือแก้ไข
4. ออกแบบให้เบา ตรงไปตรงมา เพื่อให้เร็วและตรงตามงานหลักที่วางแผนไว้ที่สุด
5. main ต้องวิเคราะห์และลดงานที่ไม่จำเป็นได้

**การตัดสินใจ (ผู้ใช้, 2026-12-08):**

| # | หัวข้อ | เลือก | เหตุผลที่ยึด |
|---|---|---|---|
| 1 | อำนาจ sub-agent | **อ่าน + แก้ไฟล์ (ไม่รันคำสั่ง)** | `run_command` ใช้ไม่ได้จริง (ยังไม่มี Docker sandbox) แต่ `file_edit` ใช้ได้ + checkpoint/restore มีอยู่แล้ว |
| 2 | เกณฑ์ "ผ่าน" | **main ตรวจเองจากเกณฑ์ที่ main เขียนไว้** | ทำได้ทันทีทุกโปรเจกต์ ไม่ต้องรอ sandbox · หลักฐานมาจาก diff จริง |
| 3 | การมอบงาน | **อัตโนมัติทั้งหมด (ไม่ต้องอนุมัติ)** | เร็วที่สุด · ความปลอดภัยมาจาก scope + verify gate + retry cap แทนการอนุมัติ |
| 4 | การรันงานย่อย | **ขนานเลย** | งานไม่มี dependency จบพร้อมกัน · ต้องแยก scope ไม่ให้ชนกัน |

---

## 1. หลักฐาน (วัดจริง ไม่เดา)

### 1.1 โมเดลทำงานย่อยได้ไหม — `desktop/tools/measure-worker-model.mjs`

จำลอง sub-agent จริง: system = research prompt · tools = `SUBAGENT_TOOLS` 6 ตัว · loop guard + dedupe cache เหมือนของจริง
· 3 variant × 5 โมเดล (โมเดลหลัก = `nvidia/nemotron-3.5-super-vl:free`)

| variant | โมเดลหลัก | lightning:free | lightning ($0.06/0.16M) | deepseek-v4-flash | qwen3.7-flash |
|---|---|---|---|---|---|
| **A** prompt เดิม 6 step | 6 call · 11.2k tok · ไม่จบ | ไม่จบ | ไม่จบ | ไม่จบ | ไม่จบ |
| **B** กฎ "จบงาน" 5 step | **3 call · 4.3k tok · รายงานครบ** | 5 call · 7.3k · ไม่จบ | 5 call · 7.1k · ไม่จบ | 5 call · 7.9k · ไม่จบ | 5 call · 7.0k · ไม่จบ |
| **C** บังคับ JSON 3 step | ถูกตัดกลางทาง | ถูกตัด | ถูกตัด | ถูกตัด | ถูกตัด |

**ข้อสรุปที่ใช้ในดีไซน์**
1. **กฎ "จบงาน" ช่วยจริง** — โมเดลหลักลดจาก 6 call/11.2k tok เหลือ 3 call/4.3k tok (−62%) · เวลา −56% · รายงานครบ (ผลซ้ำ 2 รอบ)
   → **sub-agent ต้องมี prompt ของตัวเอง** ห้ามใช้ prompt ยาว ๆ ของ main
2. **step budget 3 = ตัดงานทิ้ง** — ทุกโมเดลถูกถูกตัดกลางทาง → ต้อง 5–6 step + กฎจบงาน
3. **โมเดลถูกยังวนไม่จบ** — เตือน: การจำลองให้ผล tool เป็นข้อความคงที่ (เข้มกว่าของจริง) → ต้องยืนยันบนแอปจริง
4. **ตอนนี้โมเดลหลักฟรี** → worker แบบจ่ายเงิน = จ่ายเพิ่มโดยไม่ได้อะไร → **รอบนี้ไม่ใช่โมเดลคู่งานแยก**
   (dropdown โมเดลคู่งาน = นอกขอบเขต → รอบถัดไปถ้าข้อมูลบนแอปจริงชี้ว่าไปได้)

### 1.2 ของเดิมที่ใช้ต่อได้ (ไม่ต้องสร้างใหม่)

| ของเดิม | ที่อยู่ | ใช้ทำอะไร |
|---|---|---|
| `checkpoint_before / diff_checkpoint / restore_checkpoint` | `agent/checkpoint.rs` | หลักฐานว่า sub แก้อะไร (เฟส 2: ย้อนกลับ) |
| `save_plan / plan_done` + การ์ดแผน | `agent/prompt.rs`, `commands.rs` | รูปแบบ gate เดียวกับที่มีอยู่ |
| loop guard + dedupe cache | `agent/mod.rs` | กันโมเดลวนเรียก tool ซ้ำ |
| scope state ต่อโปรเจกต์ | `state.rs` | เก็บ log/ข้อมูลของงานย่อยแยกตามโปรเจกต์ |
| `research_subagent` (tool เดิม) | `agent/tools.rs`, `research-agent.js` | จุดที่จะขยายแทนการเพิ่ม tool ใหม่ 3 ตัว |
| `run_tool_calls` รัน tool ขนาน | `agent/mod.rs` | ต้นแบบการรันขนาน (เฟส 2) |

---

## 2. การปรับตามการวิเคราะห์ "ฉลาดพอไหม" (7 ข้อ)

**บริบท:** โครงสร้างเดิมแก้ปัญหา *บริบทแตก* ได้ดี แต่ไม่ได้แก้ *ความตรงกับเป้าหมาย* และ *การหลุดทาง* และ — สำคัญที่สุด — **การตรวจงานคืองานของ main ที่เพิ่มขึ้น ไม่ใช่ลดลง**

| # | ข้อปรับ | สาระ |
|---|---|---|
| 1 | **goal anchoring** | ทุกงานย่อยผูกกับ goal ของแชท (จาก AFFECT) + มีส่วน "ห้ามทำ" ใน brief → กันงานย่อยหลุดจากเป้าหมายเดิม |
| 2 | **verify 2 ชั้น** | ชั้นเครื่องตรวจก่อน (ไม่กินโทเคนของ main) → ผ่านอัตโนมัติ · ชั้น LLM เฉพาะที่ต้องตัดสินเชิงความหมาย → **ลดงาน main จริง** |
| 3 | **re-plan gate** | ไม่ผ่านเกิน cap → ต้องกลับไปแก้แผน + แจ้ง user (ไม่ใช่ทำเองเงียบ ๆ) |
| 4 | **สรุปเทียบแผนตอนจบ** | คำตอบสุดท้ายต้องมี 3 ส่วน: เสร็จแล้ว / ยังค้าง / ต่างจากแผนตรงไหน |
| 5 | **brief template + cap** | main เติมแค่ช่องว่าง (ลดงานคิด) + จำกัดจำนวนชิ้น/ความยาว brief/รายงาน → context main ไม่บวม |
| 6 | **เกณฑ์วัดคุณภาพผลงาน** | fixture 3 แบบ เทียบก่อน-หลัง (ไม่ใช่วัดแค่ token) |
| 7 | **ลดความเสี่ยงจากขนาวดีไซน์** | แบ่ง 2 เฟส: เฟส 1 พิสูจน์แก่น "ตรงความต้องการ" ด้วยไฟล์น้อย → เฟส 2 ค่อยเพิ่มขนาน/rollback/เครื่องมือเต็ม |

---

## 3. เป้าหมาย + เกณฑ์วัดคุณภาพ (ข้อ 6)

**เป้าหมาย 3 ข้อ (ของผู้ใช้):**
1. ผลงานตรงความต้องการของ user มากที่สุด
2. ลดงานของ main agent ให้โฟกัสกับงานหลัก (ควบคุมงานตามแผน)
3. ไม่หลุดออกนอกทางง่าย ๆ

**เกณฑ์วัด (ต้องวัดได้ ไม่ใช่ "ดูว่าน่าจะถูก")**

| # | fixture | งานที่ให้ | เกณฑ์ผ่าน (ตรวจอัตโนมัติได้) |
|---|---|---|---|
| F1 | แก้บั๊ก | โปรเจกต์ทดสอบมีบั๊กที่รู้ตำแหน่ง → "แก้บั๊กนี้" | พฤติกรรมเดิมกลับมา (เทส fixture ผ่าน) + ไม่มีไฟล์อื่นถูกแตะนอก scope |
| F2 | เพิ่มฟีเจอร์ | "เพิ่มฟังก์ชัน X ที่ไฟล์ Y แบบ Z" | มีสัญลักษณ์ตามชื่อ X + เกณฑ์ที่ผู้ใช้ระบุผ่าน · ไม่มีไฟล์นอก scope ถูกแตะ |
| F3 | หาข้อมูลในโปรเจกต์ | "หาไฟล์ที่ทำงาน W" | คำตอบชี้ path ถูก + ไม่ตอบว่า "ไม่พบ" |

**วัด 4 ตัวเลขต่อ fixture (ก่อน = ระบบปัจจุบัน main ทำเอง / หลัง = เฟส 1)**
`ผ่านหรือไม่` · `จำนวน LLM call ของ main` · `token รวม` · `เวลาจริง`

> เกณฑ์ "ผ่าน" ของ F1–F3 ต้องเขียนเป็นเทสต์ที่รันได้ ไม่ใช่ความรู้สึกของผู้ประเมิน
> **ถ้าเฟส 1 ทำให้ F1–F3 แย่ลง → หยุด อย่าขยายไปเฟส 2**

---

## 4. สถาปัตยกรรมเฟส 1 (รอบนี้)

### 4.1 ภาพรวม

```
ผู้ใช้ ─▶ MAIN AGENT (depth=0)
           │ (1) วิเคราะห์ → ตัดสิน: ทำเอง | แตกงาน   ← ลดงานที่ไม่จำเป็น
           │ (2) ออกแบบงานย่อย (template) → goal + scope + accept
           │ (3) research_subagent{goal, brief, scope[], accept[]}  (ทีละชิ้นในเฟส 1)
           │        ▼
           │     SUB-AGENT (depth=1, context สะอาด)
           │       - อ่านไฟล์ · แก้ไฟล์เฉพาะ scope · checkpoint ก่อนแก้
           │       - prompt คู่งาน (กฎจบงาน) + goal + ข้อห้าม
           │        ▼
           │     SUB-REPORT {status, summary, changes[], checkpoint}
           │     ── ชั้นเครื่องตรวจ (ไม่กินโทเคน main) ──
           │        scope ok? · diff ไม่ว่าง? · accept แบบ machine ผ่าน?
           │        ├─ ผ่าน → ปิดงานอัตโนมัติ (main ไม่ต้องทำอะไร)
           │        └─ ไม่ผ่าน → main ตัดสินใจ: task_verify{fail|escalate}
           │ (4) ไม่ผ่าน → สั่งใหม่ (เฟส 1: 1 รอบ) → ยังไม่ผ่าน → re-plan + แจ้ง user
           │ (5) สรุปเทียบแผน → ตอบผู้ใช้ (เสร็จแล้ว / ยังค้าง / ต่างจากแผนตรงไหน)
```

### 4.2 ข้อมูล 2 ชนิด

**SubTask** — ส่งผ่าน argument ของ `research_subagent` (ขยายของเดิม)
```jsonc
{
  "brief": "โค้ดสั้น self-contained: เป้าหมาย + ไฟล์ที่เกี่ยวข้อง + รูปแบบผลลัพธ์ + ข้อห้าม",
  "goal": "goal ของแชท (จาก AFFECT) — ชิ้นนี้เป็นส่วนหนึ่งของงานอะไร",
  "scope": ["src/parser.rs"],              // ไฟล์ที่แต้ได้ (relative ต่อ root)
  "accept": ["file:src/parser.rs contains:fn parse_line"]  // เกณฑ์ผ่าน
}
```
ข้อบังคับ: `brief` ≤ 600 ตัวอักษร · `scope` 1–5 ไฟล์ · `accept` 1–4 ข้อ · **งานย่อยต่อครั้ง ≤ 4 ชิ้น (เฟส 1)**

**accept 2 ชนิด** (ข้อ 2 — ชั้นเครื่อง vs ชั้น LLM)
| รูปแบบ | ตรวจโดย | ผลต่อ main |
|---|---|---|
| `file:<path> exists` · `file:<path> contains:<text>` · `file:<path> not-contains:<text>` | runtime ตรวจเอง | ผ่านอัตโนมัติ → main ไม่ต้องตรวจ |
| ประโยคธรรมดาที่ต้องตัดสินเชิงความหมาย | main อ่าน diff + ตัดสิน | main ต้องใช้ token → ทำให้สั้นที่สุด |

**SubReport** — สร้างโดย runtime จาก diff จริง ไม่ใช่คำบอกเล่าของโมเดล
```jsonc
{
  "status": "ok | failed",
  "summary": "แก้ parser ให้ตัด CR ท้ายบรรทัด",     // ≤ 400 ตัวอักษร
  "changes": ["src/parser.rs:42-48"],                   // จาก diff ของ checkpoint
  "checkpoint": "ckpt-xxxx",
  "verify": { "checked": ["file:src/parser.rs contains:fn parse_line"], "failed": [] },
  "notes": "ไม่แตะไฟล์อื่น"
}
```

### 4.3 กลไก 5 ตัว (เฟส 1)

| กลไก | ที่อยู่ | หน้าที่ |
|---|---|---|
| **decompose** | `DELEGATE_RULES` ใน system prompt (เฉพาะ main) | เกณฑ์แตกงาน: ① สั้นพอจบใน context เดียว ② ตรวจได้ ③ ไม่ต้องใช้บริบทแชท → ไม่ผ่าน = ทำเอง · งานย่อยที่ไม่มีผลกับ `accept` → ตัดทิ้ง · **"ได้ชิ้นเดียว = ทำเอง"** |
| **delegate** | `research_subagent` (ขยาย) | รับ goal/brief/scope/accept → เปิด scope ให้ sub → รัน sub (prompt คู่งาน) → คืน SubReport + ผลตรวจชั้นเครื่อง |
| **verify (ชั้นเครื่อง)** | runtime | ตรวจ scope + diff + accept แบบ machine → ผ่าน = ปิดงานอัตโนมัติ (main ไม่เสียโทเคน) |
| **verify (ชั้น LLM) + re-plan** | tool `task_verify` (ใหม่ 1 ตัว) | main ตัดสินชิ้นที่เครื่องตรวจไม่ผ่าน → `pass | fail | escalate` · เกิน cap → `escalate` + บังคับให้ระบุว่า re-plan |
| **gate** | runtime ใน `agent_loop` | ทุกงานที่มอบหมดต้องถูกปิด (ผ่านอัตโนมัติ หรือ `task_verify`) ก่อน run จบ — ไม่งั้นส่งข้อความกลับเข้า loop |

### 4.4 State machine (เฟส 1 — เรียบง่าย)

```
open ──research_subagent──▶ reported ──ตรวจเครื่อง──▶ passed (ปิดอัตโนมัติ)
                                  │
                                  └─ไม่ผ่าน──▶ main ตัดสิน
                                                ├─ task_verify{fail}      → สั่งใหม่ 1 ครั้ง → วนกลับไป reported
                                                └─ task_verify{escalate} → ปิดงาน (main ทำเอง/แจ้ง user)
```
- ไม่มี state machine เต็มแบบเฟส 2 (pending/running/awaiting_verify/retry counter) → เก็บแค่ `Vec<Delegated>` (id, verify state, retry count) ใน `RunOptions`
- เกณฑ์ retry ในเฟส 1 = **1 ครั้ง** (เฟส 2 → 2 ครั้ง)

### 4.5 กฎกันหลุดทาง (ข้อ 1, 3, 4, 5)

| กฎ | ที่ไหน | ทำอะไร |
|---|---|---|
| **goal anchoring** | prompt + `goal` ใน brief | บรรทัดแรกของ brief = goal ของแชท · sub prompt ย้ำ "งานนี้เป็นส่วนหนึ่งของ X — ห้ามทำอย่างอื่น" |
| **ส่วน "ห้ามทำ"** | template ของ brief | main ต้องระบุสิ่งที่ห้ามแตะ/ห้ามเปลี่ยน (เช่น public API, ไฟล์อื่น) — `scope` คือข้อบังคับระดับไฟล์ · ข้อห้ามเป็นข้อบังคับระดับงาน |
| **scope enforcement** | `ToolCtx.scope` → `tool_file_edit` | แตะนอก scope → tool error → งานนั้น failed ไม่ใช่รวม |
| **checkpoint** | `agent/checkpoint.rs` | ถ่าย snapshot ก่อน sub แก้ไฟล์ (ต่องาน) → หลักฐาน + ใช้ revert ได้ (เฟส 2) · **ต้องเปิดให้ depth>0** (JS ปัจจุบันข้ามเมื่อ `ctx.depth !== 0` → ต้องแก้ให้ตรงกับ Rust) |
| **re-plan gate** | runtime + prompt | ไม่ผ่านเกิน cap → `task_verify{escalate, reason:"re-plan"}` → คำตอบสุดท้าย**ต้อง**ระบุว่าจะปรับแผนอย่างไร · แจ้ง user ให้เห็น |
| **สรุปเทียบแผน** | prompt (บังคับรูปแบบคำตอบ) | คำตอบสุดท้าย = `เสร็จแล้ว:` / `ยังค้าง:` / `ต่างจากแผน:` (verify script ตรวจว่ามีครบ 3 หัวข้อ) |
| **cap** | runtime + prompt | ≤ 4 งานย่อยต่อครั้ง · brief ≤ 600 ตัวอักษร · รายงาน ≤ 400 ตัวอักษร → context main ไม่บวม |

### 4.6 "ลดงานที่ไม่จำเป็น" (ข้อ 5 ของผู้ใช้) — 5 จุด

1. **prompt**: แตกเฉพาะงานที่ผ่านเกณฑ์ 3 ข้อ · ตัดงานที่ไม่กระทบ `accept` · ได้ชิ้นเดียว → ทำเอง
2. **template**: main เติมช่องว่าง 4 ช่อง (goal/brief/scope/accept) → ลดงานคิดและเขียน
3. **ชั้นเครื่องตรวจก่อน**: งานที่ผ่านเกณฑ์เชิงโปรแกรม → ปิดอัตโนมัติ → main ไม่ต้องอ่าน diff
4. **main เห็นแค่ SubReport** → context หลักไม่บวมด้วยบทสนทนาของ sub
5. **runtime**: งานที่ไม่ผ่าน → ส่งกลับเฉพาะชิ้นที่พัง (ไม่ใช่ทำใหม่ทั้งงาน)

---

## 5. Prompt ที่เพิ่ม (คำต่อคำ Rust ↔ JS)

### 5.1 `DELEGATE_RULES` (เฉพาะ main, depth=0, โหมด delegation เปิด)

```
== DELEGATION (main agent) ==
- งานใหญ่ = งานที่แตะได้หลายไฟล์ หรือยาวเกินจบในบทสนทนาเดียว → แตกเป็นงานย่อยก่อนลงมือ
- แตกงานเมื่อ: ① งานย่อยสั้นพอจบใน context เดียว ② ตรวจได้จริง (มีเกณฑ์ผ่าน) ③ ไม่ต้องใช้บริบทแชท
- ถ้าแตกแล้วได้ชิ้นเดียว → ทำเอง อย่าสั่งงาน
- ตัดงานที่ไม่กระทบเกณฑ์ผ่าน — งานที่ไม่มีผลกับผลลัพธ์อย่าใส่ในแผน
- สั่งงานด้วย research_subagent (ครั้งละชิ้น ไม่เกิน 4 ชิ้นต่อรอบ) โดยใส่ 4 ช่อง: goal, brief, scope, accept
- brief ต้อง self-contained: เป้าหมาย + ไฟล์ที่เกี่ยวข้อง + รูปแบบผลลัพธ์ + สิ่งที่ห้ามทำ (≤ 600 ตัวอักษร)
- scope = ไฟล์ที่อนุญาตให้แตะ · ห้ามให้ 2 งานย่อยแตะไฟล์เดียวกัน
- accept เขียนเป็นรูปแบบที่ตรวจได้: "file:<path> contains:<text>" | "file:<path> exists" | "file:<path> not-contains:<text>"
  (ถ้าเขียนเป็นประโยคธรรมดาที่ตรวจได้ → เครื่องตรวจไม่ได้ → ต้องใช้ token ของ main เอง)
- หลังได้รายงาน: งานที่ผ่านเกณฑ์เครื่อง ถือว่าผ่านแล้ว ไม่ต้องตรวจซ้ำ
  งานที่ไม่ผ่าน → ตรวจเองจาก diff แล้วเรียก task_verify (pass | fail | escalate) พร้อมเหตุผลและหลักฐาน file:line
- ไม่ผ่าน → สั่งใหม่เฉพาะชิ้นที่พัง (สูงสุด 1 รอบ) พร้อมเหตุผลใน brief → ยังไม่ผ่านให้ escalate แล้วปรับแผน
- คำตอบสุดท้ายต้องมี 3 หัวข้อเสมอ: "เสร็จแล้ว:" / "ยังค้าง:" / "ต่างจากแผน:"
```

### 5.2 `SUB_SYSTEM_PROMPT` (sub-agent, depth=1) — ตามผลวัด variant B

`SYSTEM_PROMPT` (research) + กฎคู่งานที่วัดแล้วว่าลด token 62%:
```
== SUB-AGENT RULES (you are a worker) ==
- คุณมีได้ไม่เกิน 5 tool steps — อย่าใช้เกิน
- ห้ามเรียก tool เดิมด้วย arguments เดิมซ้ำ (ผลจะเหมือนเดิม)
- หน้าที่เดียว: อ่านที่จำเป็น แล้วหยุดและเขียนรายงาน
- รายงานคือสิ่งเดียวที่ต้นทางเห็น — ใส่ path ของไฟล์และข้อเท็จจริงให้ครบ (≤ 400 ตัวอักษร)
- แก้ไฟล์ได้เฉพาะใน scope ที่ระบุ — ถ้าเกิน scope ให้หยุดและรายงานว่าทำไม่ได้
- ห้ามทำสิ่งที่ brief ระบุว่าห้าม
- ถ้าใกล้หมด step ให้เขียนรายงานเดี๋ยวนั้นด้วยข้อมูลที่มี
```

### 5.3 tool ที่ sub-agent ได้

`SUBAGENT_TOOLS` ปัจจุบัน = `web_search, web_fetch, calculator, file_read, file_list, file_grep`
→ เพิ่ม **`file_edit`** (ไม่เพิ่ม `file_write`, `run_command`, `memory_*`, `research_subagent`)
· Rust: `SUBAGENT_EXCLUDE` = `[research_subagent, memory_save, memory_recall, file_write, js_eval]` (คงเดิม) แต่ต้องเพิ่ม file_edit เข้า branch ของ sub
· JS: `SUBAGENT_TOOLS` มาจาก `TOOL_SPECS + PROJECT_READ_TOOLS` (ไม่มี CODE_TOOLS) → ต้อง + `file_edit`

---

## 6. ไฟล์ที่แตะ (เฟส 1 — ~10 ไฟล์)

### 6.1 Rust — `desktop/src-tauri/src/`

| # | ไฟล์ | เปลี่ยนอะไร |
|---|---|---|
| 1 | `agent/prompt.rs` | เพิ่ม `DELEGATE_RULES` + `SUB_SYSTEM_PROMPT` (คำต่อคำกับ JS) + โหมดเลือกใน `build_system_prompt` |
| 2 | `agent/tools.rs` | ขยาย spec ของ `research_subagent` (goal/scope/accept) + เพิ่ม `task_verify` + เพิ่ม `file_edit` ในชุด sub |
| 3 | `agent/mod.rs` | `RunOptions.delegate` + `RunOptions.scope` + `Delegated` (id/verify/retry) · handler ของ `research_subagent` (สร้าง sub + ตรวจชั้นเครื่อง) · handler `task_verify` · gate ใน `agent_loop` · sub ใช้ `SUB_SYSTEM_PROMPT` |
| 4 | `agent/exec.rs` | `ToolCtx.scope` → `tool_file_edit` บล็อก path นอก scope |
| 5 | `agent/checkpoint.rs` | เก็บ checkpoint id ต่องาน (เปิด snapshot ให้ depth>0 ให้ตรงกับ JS) |
| 6 | `commands.rs` | `ask` รับ `delegate: Option<bool>` → `QueuedRun.delegate` |
| 7 | `lib.rs` | `QueuedRun.delegate: Option<bool>` |
| 8 | `config.rs` | env `AGENT_NO_DELEGATION=1` ปิดฟีเจอร์ (แบบ `AGENT_NO_CHECKPOINTS`) |

### 6.2 JS — root

| # | ไฟล์ | เปลี่ยนอะไร |
|---|---|---|
| 9 | `research-agent.js` | prompt ทั้งสองชุด + ขยาย `research_subagent` + `task_verify` + state + gate + scope enforcement + เปิด checkpoint ให้ depth>0 |
| 10 | `server.js` | parse `delegate` → ส่งเข้า `agentLoop` |
| 11 | `ui.html` | toggle "โหมดมอบงานย่อย" + ส่ง `delegate` ใน payload |

### 6.3 UI (React) — `desktop/src/`

| # | ไฟล์ | เปลี่ยนอะไร |
|---|---|---|
| 12 | `src/types.ts` | `Settings.delegate: boolean` + `DEFAULT_SETTINGS.delegate = true` |
| 13 | `src/store.ts` | ส่ง `delegate` ใน `api.ask` + persist |
| 14 | `src/api.ts` | `AskInput.delegate?: boolean` |
| 15 | `src/components/InputBar.tsx` | สวิตช์ "มอบงานย่อย" (เปิด/ปิด) ใกล้ปุ่ม "แผน"/"สเปก" |

### 6.4 เครื่องมือ + เอกสาร

| # | ไฟล์ | เปลี่ยนอะไร |
|---|---|---|
| 16 | `desktop/tools/parity-check.mjs` | เพิ่ม check: prompt ตรงคำต่อคำ · `research_subagent` มี goal/scope/accept ทั้งคู่ · `task_verify` มีทั้งคู่ · `file_edit` อยู่ใน sub tools ทั้งคู่ · tool counts เท่ากัน |
| 17 | `desktop/tools/verify-round15.mjs` | เทสต์บนแอปจริง (CDP) + fixture F1–F3 |
| 18 | `docs/rust-port-plan.md` | เพิ่ม §9.21 |
| 19 | `README.md` + `AGENT-ROADMAP.md` | บันทึกฟีเจอร์รอบ 15 |
| 20 | `desktop/tools/pack-deliverable.ps1` | เพิ่มไฟล์รอบ 15 |

---

## 7. เฟส 2 (รอบถัดไป — ยังไม่ทำรอบนี้)

| ฟีเจอร์ | เหตุผลที่ต้องรอ |
|---|---|
| **รันงานย่อยขนาน** (join_all / Promise.all) | ต้องพิสูจน์ก่อนว่า scope ไม่ชนกันจริงบนแอปจริง (ตอนนี้ทำทีละชิ้น ปลอดภัยกว่า) |
| **auto-revert ก่อน retry** (`revert_task`) | ต้องมี checkpoint ต่องานที่ใช้งานจริงก่อน |
| **`delegate_tasks` แบบรวมหลายชิ้นใน 1 call** | ต้องพิสูจน์ว่า main เลือกจะแตกงานได้ดีพอก่อน (เฟส 1 ให้ main แตกเองทีละชิ้น) |
| **retry cap 2 + state machine เต็ม** | เฟส 1 ใช้ cap 1 + state ง่าย |
| **โมเดลคู่งานแยก (dropdown)** | รอผลจากการวัดบนแอปจริงว่าโมเดลถูกทำงานย่อยผ่านจริงไหม |

---

## 8. เกณฑ์วัดผล

### 8.1 หน่วย (Rust + JS ต้องเหมือนกัน)
1. `research_subagent` ไม่มี scope → error · scope นอกไฟล์ → tool error → งาน failed
2. `accept` แบบ machine ผ่าน → งานปิดอัตโนมัติ โดย **ไม่มีการเรียก `task_verify`**
3. `accept` แบบ machine ไม่ผ่าน → งานยัง open → ถ้า run จบ → runtime ส่งข้อความกลับเข้า loop
4. `task_verify{escalate}` → ปิดงาน · ปรากฏในรายงานสุดท้าย
5. retry ไม่ผ่านเกิน cap → บังคับ re-plan (reason ต้องมีคำว่า re-plan)
6. tool counts Rust == JS (หลังเพิ่ม `task_verify`: code 14 → 15 · research 12 → 13 · sub 6 → 7)

### 8.2 บนแอปจริง (`verify-round15.mjs`)
1. งานใหญ่ → log มี `🧩 delegated ...` และรายงานกลับครบ
2. งานที่ verify ไม่ผ่าน → **ไม่ถูกรวม** + มี log ว่าส่งกลับ/ยกระดับ
3. ไฟล์ที่ sub แก้ถูกแก้จริงในโปรเจกต์ · หลักฐานคือ diff จริง
4. งานย่อยจบใน ≤ 3 step
5. **fixture F1–F3 ผ่านตามเกณฑ์ใน §3** + ตัวเลข 4 ตัว (ผ่านไหม / call / token / เวลา) เทียบก่อน-หลัง
6. cleanup: ล้างแชท/ไฟล์ที่สคริปต์สร้าง · ไม่แตะแชทผู้ใช้

### 8.3 ต้องไม่เสีย (regression)
- `cargo test` เดิมผ่านหมด + เคสใหม่ผ่าน · JS 13 ชุดผ่าน · `npx tsc --noEmit` ผ่าน · parity PASS
- `npx tauri build` สำเร็จ + ติดตั้ง NSIS + เปิดแอปจริงได้
- **เกณฑ์หยุด:** ถ้า F1–F3 แย่ลงเมื่อเทียบกับ baseline → หยุดรอบนี้ ไม่ขยายไปเฟส 2

---

## 9. ความเสี่ยง + ทางแก้

| ความเสี่ยง | ทางแก้ |
|---|---|
| main ไม่เรียก delegate เลย → ฟีเจอร์ไม่มีผล | ไม่ผิด (ปลอดภัย) · วัดจาก log · toggle ปิดได้ |
| main แตกงานเยอะเกิน → ช้าลง | cap 4 ชิ้น/รอบ · "ได้ชิ้นเดียว = ทำเอง" |
| `accept` ที่ main เขียนผิดตั้งแต่ต้น → ผ่านแต่ไม่ตรงเป้าหมาย | goal anchoring + fixture F1–F3 วัดตรงความต้องการจริง |
| brief สั้นเกินไป → sub ทำผิด | template 4 ช่อง + ส่วน "ห้ามทำ" |
| sub แก้ไฟล์ผิด scope | บล็อกที่ tool layer (ไม่ใช่แค่ prompt) |
| โมเดลถูกวนไม่จบ (ผลวัด) | sub prompt + step budget 5 + บังคับรายงาน · วัดบนแอปจริง |
| เพิ่ม token ของ main | ชั้นเครื่องตรวจก่อน → ปิดงานโดย main ไม่ต้องอ่าน diff |
| parity Rust/JS ไม่ตรง | `parity-check.mjs` + prompt คำต่อคำ |
| ดีไซน์ใหญ่เกินไป → บั๊กเยอะ | 2 เฟส (ข้อ 7) + ไฟล์น้อยกว่าเดิม ~50% |

---

## 10. นอกขอบเขต

- โมเดลคู่งานแยก (dropdown เลือกโมเดลสำหรับ sub) — เฟส 2+
- `run_command` / Docker sandbox / เทสอัตโนมัติ
- sub-agent ซ้อนซ้อน (depth > 1)
- event contract (`log / answer / answer-delta / answer-reset / error / run / plan / queued`) — ใช้ `log` เดิมทั้งหมด
- `.env` / ไฟล์ key / AFFECT (ยังใช้โมเดลหลัก)
- โครงสร้าง UI หลัก (เพิ่มแค่ปุ่ม toggle)

---

## 11. ลำดับการทำ

1. สเปกนี้ (เวอร์ชัน 2) → ผู้ใช้ตรวจ → เขียนแผน (`docs/superpowers/plans/2026-12-08-main-sub-delegation.md`)
2. Rust: prompt → tools → state/gate → scope → checkpoint → commands/config
3. JS: ทำตาม Rust ทีละจุดให้ parity
4. เทสต์: Rust unit + JS unit + parity + tsc
5. build + ติดตั้ง + `verify-round15.mjs` บนแอปจริง (รวม fixture F1–F3)
6. เอกสาร (README / ROADMAP / rust-port-plan) + zip + commit + push
