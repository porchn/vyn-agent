# Spec — Round #15: Main/Sub Delegation (main สั่งงานชิ้นเล็ก · sub ลงมือ · main ตรวจแล้วรวม)

> เอกสารสเปก (ต่อจากรอบ #13 `2026-11-29-project-isolation-and-token-diet.md` · รอบ #14 `2026-12-06-single-model-affect-design.md`)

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

### 1.1 โมเดลถูกทำงานย่อยได้ไหม — `desktop/tools/measure-worker-model.mjs` (สคริปต์ใหม่รอบนี้)

จำลอง sub-agent จริง: system = research prompt · tools = `SUBAGENT_TOOLS` 6 ตัว · loop guard + dedupe cache เหมือนของจริง
· วัด 3 variant × 5 โมเดล (โมเดลหลัก = `nvidia/nemotron-3.5-super-vl:free`)

| variant | โมเดลหลัก | lightning:free | lightning ($0.06/0.16M) | deepseek-v4-flash | qwen3.7-flash |
|---|---|---|---|---|---|
| **A** prompt เดิม 6 step | 6 call · 11.2k tok · ไม่จบ | ไม่จบ | ไม่จบ | ไม่จบ | ไม่จบ |
| **B** กฎ "จบงาน" 5 step | **3 call · 4.3k tok · รายงานครบ** | 5 call · 7.3k · ไม่จบ | 5 call · 7.1k · ไม่จบ | 5 call · 7.9k · ไม่จบ | 5 call · 7.0k · ไม่จบ |
| **C** บังคับ JSON 3 step | ถูกตัดกลางทาง | ถูกตัด | ถูกตัด | ถูกตัด | ถูกตัด |

**ข้อสรุปที่ใช้ตัดสินใจดีไซน์รอบนี้**
1. **กฎ "จบงาน" ช่วยจริง** — โมเดลหลักลดจาก 6 call/11.2k tok เหลือ 3 call/4.3k tok (−62%) · เวลา −56% · รายงานครบ (ผลซ้ำ 2 รอบ)
   → **sub-agent ต้องมี prompt ของตัวเอง** ห้ามใช้ prompt ยาว ๆ ของ main
2. **step budget 3 = ตัดงานทิ้ง** — ทุกโมเดลถูกถูกตัดกลางทาง → ต้อง 5–6 step + กฎจบงาน
3. **โมเดลถูกยังวนไม่จบ** — เตือน: การจำลองให้ผล tool เป็นข้อความคงที่ (เข้มกว่าของจริง) → ต้องยืนยันบนแอปจริงในรอบนี้
4. **ตอนนี้โมเดลหลักฟรี** → worker แบบจ่ายเงิน = จ่ายเพิ่มโดยไม่ได้อะไร → **รอบนี้ไม่ใช่โมเดลคู่งานแยก**
   (dropdown โมเดลคู่งาน = นอกขอบเขตรอบนี้ → รอบถัดไปถ้าข้อมูลบนแอปจริงชี้ว่าไปได้)

### 1.2 ของเดิมที่ใช้ต่อได้ (ไม่ต้องสร้างใหม่)

| ของเดิม | ที่อยู่ | ใช้ทำอะไรในรอบนี้ |
|---|---|---|
| `checkpoint_before / diff_checkpoint / restore_checkpoint` | `agent/checkpoint.rs` | หลักฐานว่า sub แก้อะไร + ย้อนกลับงานที่ verify ไม่ผ่าน |
| `save_plan / plan_done` + การ์ดแผน | `agent/prompt.rs`, `commands.rs` | รูปแบบ gate เดียวกับที่มีอยู่ (run ต้องจบด้วยการกระทำครบ) |
| loop guard + dedupe cache | `agent/mod.rs` | กันโมเดลวนเรียก tool ซ้ำ |
| scope state ต่อโปรเจกต์ | `state.rs` | เก็บ `agent_plan.json` / log ของงานย่อยแยกตามโปรเจกต์ |
| `run_tool_calls` รัน tool ขนาน | `agent/mod.rs` | ต้นแบบการรัน sub-agent ขนาน |

---

## 2. สถาปัตยกรรม

### 2.1 ภาพรวม

```
ผู้ใช้ ─▶ MAIN AGENT (orchestrator, depth=0)
           │
           ├─ (1) วิเคราะห์งาน → ตัดสินใจ: ทำเอง | แตกงาน
           ├─ (2) ออกแบบงานย่อย → SubTask[] (brief สั้น + scope + accept)
           ├─ (3) delegate_tasks{tasks:[...]}  ──▶ รันขนาน ──┐
           │        │                                      │  SUB-AGENT (depth=1)
           │        │        ┌─────────────────────────────┘  context สะอาด
           │        │        ├─ อ่านไฟล์ (file_read/file_list/file_grep)
           │        │        ├─ แก้ไฟล์ (file_edit — เฉพาะใน scope)
           │        │        ├─ checkpoint ก่อนแก้ (ต่อ task)
           │        │        └─ รายงาน: {status, summary, changes[], notes[]}
           │        ◀─────── SubReport[] (จบแล้ว) ───────────┘
           ├─ (4) verify_task{id, result: pass|fail|escalate, reason, evidence[]}
           │        ├─ pass      → ปิดงาน → รวมเข้างานหลัก
           │        ├─ fail      → feedback เฉพาะจุด → delegate ใหม่ (สูงสุด 2 รอบ)
           │        └─ escalate  → main ทำเอง
           └─ (5) รวมงาน → ตอบผู้ใช้
```

### 2.2 ข้อมูล 2 ชนิด

**SubTask** (main เขียน — ส่งผ่าน argument ของ tool)
```jsonc
{
  "id": "t1",                    // main ตั้งเอง · ต้อง unique ใน run
  "title": "แก้ parser ให้รองรับ CRLF",
  "brief": "โค้ดสั้นที่ self-contained: เป้าหมาย + ไฟล์ที่เกี่ยวข้อง + รูปแบบผลลัพธ์",
  "scope": ["src/parser.rs"],    // ไฟล์ที่แต้ได้ (เส้นทาง relative ต่อ root โปรเจกต์)
  "accept": ["ฟังก์ชัน parse_line คืนค่าโดยไม่มี CR ติดท้าย"]
}
```
ข้อบังคับ: `brief` ≤ 600 ตัวอักษร · `scope` 1–5 ไฟล์ · `accept` 1–4 ข้อ · รวม task ≤ 8 ต่อครั้ง

**SubReport** (sub คืน — สร้างโดย runtime จาก diff จริง ไม่ใช่คำบอกเล่าของโมเดล)
```jsonc
{
  "id": "t1",
  "status": "ok | failed",
  "summary": "แก้ parser ให้ตัด CR ท้ายบรรทัด",
  "changes": ["src/parser.rs:42-48"],   // มาจาก diff ของ checkpoint ของ task นี้
  "checkpoint": "ckpt-xxxx",           // id ของ checkpoint → ใช้ revert ได้
  "notes": "ไม่แตะไฟล์อื่น"
}
```

**VerifyResult** (main ส่งกลับ)
```jsonc
{ "id": "t1", "result": "pass | fail | escalate", "reason": "…", "evidence": ["src/parser.rs:44"] }
```

### 2.3 กลไก 5 ตัว

| กลไก | ที่อยู่ | หน้าที่ |
|---|---|---|
| **decompose** | `DELEGATE_RULES` ใน system prompt (เฉพาะ main) | เกณฑ์แตกงาน: ① สั้นพอจบใน context เดียว ② ตรวจได้ ③ ไม่ต้องใช้บริบทแชท → ไม่ผ่าน = ทำเอง · งานย่อยที่ไม่มีผลกับ `accept` → ตัดทิ้ง |
| **delegate_tasks** | tool ใหม่ (main เท่านั้น) | รับ SubTask[] → รันขนาน → คืน SubReport[] · ถ้ามี 1 task → ทำ inline ไม่ spawn (เบากว่า) · เตือนเมื่อ scope ซ้ำกัน |
| **verify_task** | tool ใหม่ (main เท่านั้น) | main ตรวจเองด้วย tool ตาม `accept` → ผล pass/fail/escalate + เหตุผล + หลักฐาน |
| **feedback** | runtime | ไม่ผ่าน → งานกลับเข้าสถานะ `retry` (สูงสุด 2 รอบ) → เกิน → `escalate` (main ทำเอง) · ก่อน retry ต้อง revert ไฟล์ของ task นั้น |
| **gate** | runtime ใน `agent_loop` | ทุก task ที่เคย delegate ต้องถูกปิดด้วย verify (pass/fail/escalate) ก่อน run จบ — ถ้าโมเดลจบรอบก่อน → runtime ส่งข้อความกลับเข้า loop (แบบเดียวกับ plan gate) |

### 2.4 State machine ของงานย่อย (ต่อ run)

```
pending ──delegate──▶ running ──รายงาน──▶ awaiting_verify
                                              │
        ┌─────────────────────────────────────┼──────────────────────────┐
        ▼                                     ▼                          ▼
      pass                               fail (retry < 2)          fail (retry = 2)
   (ปิดงาน · รวม)                    ┌───────────────┐            ┌────────────┐
                                    │ revert ไฟล์   │            │  escalate  │
                                    │ → delegate ใหม่│            │ (main ทำเอง)│
                                    └───────────────┘            └────────────┘
```
- งานที่ `escalate` ถือว่าปิด (ไม่บล็อก run) แต่ต้องมีในรายงานสุดท้ายของ main
- `delegate_tasks` ที่ส่ง task ที่มีอยู่แล้ว → runtime บันทึกเป็น retry ของ task นั้น (increment retry counter)

### 2.5 ความปลอดภัย 4 ชั้น

| ชั้น | กลไก | กันอะไร |
|---|---|---|
| **scope** | sub แก้ไฟล์นอก `scope` → tool error ("นอกขอบเขต") | หลุดขอบเขต + ชนกันตอนขนาน |
| **checkpoint** | เปิด snapshot ให้ depth>0 (JS ปัจจุบันข้ามเมื่อ depth>0 → ต้องแก้ให้ตรงกับ Rust) | กู้ไฟล์เมื่องานไม่ผ่าน / ดูหลักฐาน |
| **rollback** | tool `revert_task{id}` → restore จาก checkpoint ของ task | งานที่ verify ไม่ผ่านไม่ทิ้งระเบิดไว้ในโปรเจกต์ |
| **gate + retry cap** | runtime บังคับ verify ครบก่อนจบ · retry ≤ 2 | งานค้าง / วนไม่จบ |

### 2.6 "ลดงานที่ไม่จำเป็น" (ข้อ 5 ของผู้ใช้) — 4 จุด

1. **prompt**: แตกเฉพาะงานที่ผ่านเกณฑ์ 3 ข้อ · งานย่อยที่ไม่กระทบ `accept` → ตัดทิ้ง · ได้ชิ้นเดียว → ทำเอง
2. **runtime**: `delegate_tasks` ที่มี 1 task → ทำ inline (ไม่ spawn sub-agent → ประหยัด 1 ชั้น context)
3. **runtime**: scope ซ้ำกันระหว่าง task → log เตือน main ให้รวมงาน
4. **main เห็นแค่ SubReport** → context หลักไม่บวมด้วยบทสนทนาของ sub

---

## 3. Prompt ที่เพิ่ม (คำต่อคำ Rust ↔ JS)

### 3.1 `DELEGATE_RULES` (เฉพาะ main, depth=0, โหมด delegation เปิด)

```
== DELEGATION (main agent) ==
- งานใหญ่ = งานที่แตะได้หลายไฟล์ หรือยาวเกินจบในบทสนทนาเดียว → แตกเป็นงานย่อยก่อนลงมือ
- แตกงานเมื่อ: ① งานย่อยสั้นพอจบใน context เดียว ② ตรวจได้จริง (มีเกณฑ์ผ่าน) ③ ไม่ต้องใช้บริบทแชท
- ถ้าแตกแล้วได้ชิ้นเดียว → ทำเอง อย่าสั่งงาน
- ตัดงานที่ไม่กระทบเกณฑ์ผ่าน — งานที่ไม่มีผลกับผลลัพธ์อย่าใส่ในแผน
- สั่งงานด้วย delegate_tasks ครั้งเดียว (ระบุทุกชิ้น) → ทำงานขนานกัน
- brief ต้อง self-contained: เป้าหมาย + ไฟล์ที่เกี่ยวข้อง + รูปแบบผลลัพธ์ (≤ 600 ตัวอักษร)
- scope = ไฟล์ที่อนุญาตให้แตะ · ห้ามให้ 2 งานย่อยแตะไฟล์เดียวกัน
- หลังได้รายงาน ต้อง verify_task ทุกชิ้น ก่อนตอบผู้ใช้ — อย่าเชื่อคำว่า "ผ่าน" ของ sub
- verify ไม่ผ่าน → สั่ง delegate_tasks ใหม่เฉพาะชิ้นที่พัง พร้อมเหตุผลใน brief (สูงสุด 2 รอบ) → ยังไม่ผ่านให้ escalate แล้วทำเอง
```

### 3.2 `SUB_SYSTEM_PROMPT` (sub-agent, depth=1) — ตามผลวัด variant B

ใช้ `SYSTEM_PROMPT` (research) + กฎคู่งานที่วัดแล้วว่าลด token 62%:
```
== SUB-AGENT RULES (you are a worker) ==
- คุณมีได้ไม่เกิน 5 tool steps — อย่าใช้เกิน
- ห้ามเรียก tool เดิมด้วย arguments เดิมซ้ำ (ผลจะเหมือนเดิม)
- หน้าที่เดียว: อ่านที่จำเป็น แล้วหยุดและเขียนรายงาน
- รายงานคือสิ่งเดียวที่ต้นทางเห็น — ใส่ path ของไฟล์และข้อเท็จจริงให้ครบ
- แก้ไฟล์ได้เฉพาะใน scope ที่ระบุ — ถ้าเกิน scope ให้หยุดและรายงานว่าทำไม่ได้
- ถ้าใกล้หมด step ให้เขียนรายงานเดี๋ยวนั้นด้วยข้อมูลที่มี
```

### 3.3 tool ที่ sub-agent ได้

`SUBAGENT_TOOLS` ปัจจุบัน = `web_search, web_fetch, calculator, file_read, file_list, file_grep`
→ รอบนี้ **เพิ่ม `file_edit`** (ไม่เพิ่ม `file_write`, ไม่เพิ่ม `run_command`, ไม่เพิ่ม `memory_*`, ไม่เพิ่ม `research_subagent`)

---

## 4. การเปลี่ยนแปลงต่อไฟล์ (เรียงตามลำดับทำ)

### 4.1 Rust — `desktop/src-tauri/src/`

| # | ไฟล์ | เปลี่ยนอะไร |
|---|---|---|
| 1 | `agent/prompt.rs` | เพิ่ม `DELEGATE_RULES` + `SUB_SYSTEM_PROMPT` (คำต่อคำกับ JS) + โหมดเลือกใน `build_system_prompt` |
| 2 | `agent/tools.rs` | เพิ่ม tool spec `delegate_tasks`, `verify_task`, `revert_task` · **เพิ่ม `file_edit` เข้าชุด sub** (Rust: `SUBAGENT_EXCLUDE` ไม่ได้ตัด file_edit อยู่แล้ว แต่ต้องเพิ่ม file_edit เข้า `subagent: true` branch) · JS: `SUBAGENT_TOOLS` ต้อง + `file_edit` (ตอนนี้มาจาก `TOOL_SPECS + PROJECT_READ_TOOLS` ซึ่งไม่มี CODE_TOOLS) |
| 3 | `agent/mod.rs` | `RunOptions.delegate_enabled` + `RunOptions.scope` (ต่อ sub) · `DelegationState` (Arc<Mutex<..>>) · `delegate_tasks` handler · `verify_task` handler · `revert_task` handler · gate ใน `agent_loop` · sub-agent ใช้ `SUB_SYSTEM_PROMPT` + scope enforcement · parallel (`join_all`) |
| 4 | `agent/exec.rs` | `ToolCtx.scope` → `tool_file_edit` บล็อก path นอก scope |
| 5 | `agent/checkpoint.rs` | เก็บ checkpoint id ต่อ task → `revert_task` เรียก `restore_checkpoint` |
| 6 | `commands.rs` | `ask` รับ `delegate: Option<bool>` → `QueuedRun.delegate` |
| 7 | `lib.rs` | `QueuedRun.delegate: Option<bool>` |
| 8 | `config.rs` | env `AGENT_NO_DELEGATION=1` ปิดฟีเจอร์ (แบบเดียวกับ `AGENT_NO_CHECKPOINTS`) |

### 4.2 JS — root

| # | ไฟล์ | เปลี่ยนอะไร |
|---|---|---|
| 9 | `research-agent.js` | prompt ทั้งสองชุด + tool 3 ตัว + `DelegationState` + gate + scope enforcement + parallel (Promise.all) + เปิด checkpoint ให้ depth>0 (ตอนนี้ `ctx.depth !== 0` → return) |
| 10 | `server.js` | parse `delegate` → ส่งเข้า `agentLoop` |
| 11 | `ui.html` | toggle "โหมดมอบงานย่อย" + ส่ง `delegate` ใน payload |

### 4.3 UI (React) — `desktop/src/`

| # | ไฟล์ | เปลี่ยนอะไร |
|---|---|---|
| 12 | `src/types.ts` | `Settings.delegate: boolean` + `DEFAULT_SETTINGS.delegate = true` |
| 13 | `src/store.ts` | ส่ง `delegate` ใน `api.ask` + persist ใน settings |
| 14 | `src/api.ts` | `AskInput.delegate?: boolean` |
| 15 | `src/components/InputBar.tsx` | สวิตช์ "มอบงานย่อย" (เปิด/ปิด) |
| 16 | `src/components/…` | สไตล์ปุ่มให้เข้ากับปุ่ม "แผน"/"สเปก" เดิม |

### 4.4 เครื่องมือ + เอกสาร

| # | ไฟล์ | เปลี่ยนอะไร |
|---|---|---|
| 17 | `desktop/tools/parity-check.mjs` | เพิ่ม check: tool ทั้ง 3 ตัวอยู่ครบทั้ง Rust/JS · prompt ตรงกันคำต่อคำ · `file_edit` อยู่ใน sub tools ทั้งคู่ · ไม่มี gate ที่ต่างกัน |
| 18 | `desktop/tools/verify-round15.mjs` | เทสต์บนแอปจริง (CDP) |
| 19 | `docs/rust-port-plan.md` | เพิ่ม §9.21 |
| 20 | `README.md` + `AGENT-ROADMAP.md` | บันทึกฟีเจอร์รอบ 15 |
| 21 | `desktop/tools/pack-deliverable.ps1` | เพิ่มไฟล์รอบ 15 |

---

## 5. เกณฑ์วัดผล (acceptance)

### 5.1 หน่วย (Rust + JS ต้องเหมือนกัน)
1. `delegate_tasks` ไม่มีไฟล์ scope ซ้ำ → log เตือน
2. sub แก้ไฟล์นอก scope → tool error → งานนั้น failed (ไม่ใช่รวม)
3. verify ครบทุก task → run จบได้ · verify ไม่ครบ → runtime ส่งข้อความกลับเข้า loop
4. verify fail → retry (สูงสุด 2) → เกิน → escalate
5. `delegate_tasks` ที่มี 1 task → ทำ inline ไม่ spawn sub-agent
6. tool counts Rust == JS (หลังเพิ่ม 3 tool ใหม่: code 14 → 17 · research 12 → 15 · sub 6 → 7)

### 5.2 บนแอปจริง (`verify-round15.mjs`)
1. งานที่กระจายได้ → log มี `🧩 delegated N task(s)` และรายงานกลับครบ
2. งานที่ verify ไม่ผ่าน → **ไม่ถูกรวม** + มี log ว่าส่งกลับ/ยกระดับ
3. ไฟล์ที่ sub แก้ถูกแก้จริงในโปรเจกต์ · หลักฐานคือ diff จริง
4. งานย่อยจบใน ≤ 3 step (เทียบกับ baseline ที่วน 6 step)
5. cleanup: ล้างแชท/ไฟล์ที่สคริปต์สร้าง · ไม่แตะแชทผู้ใช้

### 5.3 ต้องไม่เสีย (regression)
- `cargo test` เดิมผ่านหมด + เคสใหม่ผ่าน
- JS 13 ชุดผ่าน · `npx tsc --noEmit` ผ่าน · parity PASS
- `npx tauri build` สำเร็จ + ติดตั้ง NSIS + เปิดแอปจริงได้

---

## 6. ความเสี่ยง + ทางแก้

| ความเสี่ยง | ทางแก้ |
|---|---|
| main ไม่เรียก delegate เลย → ฟีเจอร์ไม่มีผล | ไม่ผิด (ปลอดภัย) · วัดจาก log ว่าเรียกบ่อยแค่ไหน · toggle ปิดได้ |
| main แตกงานเยอะเกิน → ช้าลง + เปลือง | จำกัด ≤ 8 task/ครั้ง · 1 task = inline · เกณฑ์ใน prompt |
| sub แก้ไฟล์ผิด scope | บล็อกที่ tool layer (ไม่ใช่แค่ prompt) |
| งานขนานชนกัน | scope ห้ามซ้ำ + runtime เตือน + checkpoint ต่อ task |
| งานไม่ผ่านแล้วทิ้งไฟล์เสีย | `revert_task` ก่อน retry · escalate ให้ main ทำเอง |
| โมเดลถูกวนไม่จบ (ผลวัด) | sub prompt + step budget 5 + บังคับรายงาน · ต้องยืนยันบนแอปจริง |
| เพิ่ม token ของ main (call เพิ่ม) | main เห็นแค่ SubReport (สั้น) · วัดก่อน/หลังใน verify |
| parity Rust/JS ไม่ตรง | `parity-check.mjs` + ทุก prompt เป็นคำต่อคำ |

---

## 7. นอกขอบเขตรอบนี้

- โมเดลคู่งานแยก (dropdown เลือกโมเดลสำหรับ sub) — รอบถัดไป ถ้าข้อมูลบนแอปจริงชี้ว่าไปได้
- `run_command` / Docker sandbox / เทสอัตโนมัติ
- sub-agent ซ้อนซ้อน (depth > 1)
- event contract (`log / answer / answer-delta / answer-reset / error / run / plan / queued`) — ใช้ `log` เดิมทั้งหมด
- `.env` / ไฟล์ key / AFFECT (ยังใช้โมเดลหลัก)
- โครงสร้าง UI หลัก (เพิ่มแค่ปุ่ม toggle)

---

## 8. ลำดับการทำ

1. เขียนสเปกนี้ → ผู้ใช้ตรวจ → เขียนแผน (`docs/superpowers/plans/2026-12-08-main-sub-delegation.md`)
2. Rust: prompt → tools → state/gate → scope → checkpoint/revert → commands/config
3. JS: ทำตาม Rust ทีละจุดให้ parity
4. เทสต์: Rust unit + JS unit + parity + tsc
5. build + ติดตั้ง + `verify-round15.mjs` บนแอปจริง
6. เอกสาร (README / ROADMAP / rust-port-plan) + zip + commit + push
