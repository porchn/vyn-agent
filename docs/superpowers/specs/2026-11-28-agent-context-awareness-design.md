# Agent รู้ว่าทำงานอะไรอยู่ และทำต่อได้ — PROJECT + GOAL & PENDING

> วันที่: 2026-11-28 · รอบ #12 · อนุมัติแล้วโดยผู้ใช้ (ตัด ledger ออกตามผู้ใช้)
> สถานะ: ออกแบบเสร็จ → อยู่ระหว่างลงมือทำ
> ต่อยอดจาก: `2026-11-25-affect-llm-design.md` (รอบ #11 — AFFECT ชั้น LLM)

## 1. ปัญหา (หลักฐานจริงจากแชท `s-mwjh3d560jzis` "ฮ่วย")

ผู้ใช้สั่งให้ agent แก้เกมที่ `reports/index.html` (71KB) แล้วเกมเล่นไม่ได้
ผลลัพธ์: agent ตอบว่า *"เข้าใจว่างงครับ ผมมองไม่เห็นโปรเจคของคุณ / ผมไม่รู้ว่าคุณกำลังทำโปรเจกต์อะไรอยู่ เพราะผมมองไม่เห็นไฟล์หรือหน้าจอของคุณได้ครับ"*

จาก activity log ของแชทนั้นพบ **วงจรบั๊ก 4 จุดที่ต่อกัน**:

| # | หลักฐาน | สาเหตุ |
|---|---|---|
| ① | step 2-24 เรียก `file_read({"path":"reports/index.html","offset":"20000"..."71000"})` 20+ ครั้ง และ**ทุกครั้งได้หัวไฟล์เหมือนเดิม** → ครบ 24 step → `Stopped: reached max steps (24)` · กิน **231,812 token** | `file_read` มีแค่ `path` (ไม่มี `offset`) และตัดที่ 20,000 ตัวอักษร — ไฟล์ 71KB อ่านได้แค่ 28% |
| ② | `✗ Error: ไม่พบ runtime สำหรับ sandbox ในโปรเจกต์นี้` | Docker Desktop ไม่ได้รัน → `run_command` ใช้ไม่ได้ → agent verify ไม่ได้เลย (ยังไม่แก้รอบนี้ — ผู้ใช้แจ้งว่า sandbox ยังไม่ได้เริ่ม) |
| ③ | log `🧭 session focus injected` แต่เป้าหมายคือคำว่า **"ฮ่วย"** (คำบ่นแรก) → agent จึงถามว่าอยู่โปรเจกต์ไหน | `focus_block()` ใช้ **ข้อความผู้ใช้คนแรก** เป็น "Original goal" เสมอ |
| ④ | log `🧠 affect จาก LLM: tone=frustrated · มีคำขอ=no` สำหรับ "ก็มันเล่นไม่ได้" / "ไม่มี" → agent **ถามคำถามเดิมซ้ำ 4 รอบ** แล้วหยุดงาน | prompt AFFECT นิยาม `hasRequest=false` เมื่อ "reporting a problem without asking for anything" → เข้าเส้นทาง reframe ที่สั่ง **"Do not call any tools"** |

**สรุป:** agent ไม่ได้ "ฉลาดไม่พอ" — มัน **ถูกบล็อกข้อมูล 3 อย่าง**
(1) อ่านไฟล์ใหญ่ไม่ได้ · (2) ไม่รู้ว่าอยู่โปรเจกต์ไหน · (3) ไม่รู้ว่างานยังไม่เสร็จ
แล้ว AFFECT ก็สั่งให้มัน "อย่าเรียก tool" ในจังหวะที่ควรลงมือทำต่อ

## 2. เป้าหมาย

ให้ agent ตอบคำถาม 3 ข้อนี้ได้เสมอในทุก turn:

1. **ที่ไหน** — กำลังทำงานในโปรเจกต์ไหน มีไฟล์อะไรบ้าง
2. **ทำอะไร** — เป้าหมายของแชทนี้คืออะไร
3. **อะไรค้าง** — งานที่ยังไม่เสร็จคืออะไร → แล้ว **ลงมือทำต่อ** ไม่ถามผู้ใช้ซ้ำ

## 3. นิยามที่ผู้ใช้ยืนยัน

> *"ถ้าคำสั่งคือให้สร้างแอป แล้วมันยังทำงานไม่ได้ ก็แสดงว่ามันค้างไหม"*

- **เป้าหมาย (goal)** = สิ่งที่ผู้ใช้สั่งให้ทำ → *"สร้างแอป"* · *"แก้เกมให้เล่นได้"*
- **งานค้าง (pending)** = **สถานะของเป้าหมายนั้น** → ยังทำงานไม่ได้ = ยังค้าง · ใช้ได้แล้ว = เสร็จ
- ไม่ต้องมี to-do list แยก — เป้าหมาย 1 อย่าง + สถานะว่าเสร็จยัง

## 4. ตัดสินใจจากผู้ใช้

| หัวข้อ | คำตอบ |
|---|---|
| แก้อะไรบ้าง | **ครบ 5 ข้อ**: `file_read` offset · `== PROJECT ==` · `== GOAL & PENDING ==` · AFFECT v2 · loop guard |
| เป้าหมาย/งานค้างมาจากไหน | **รวมใน affect call เดิม** (1 LLM call/turn — ไม่เพิ่ม latency) |
| เก็บเป้าหมายเป็นไฟล์แยกไหม | **ไม่** — ผู้ใช้ตัด ledger ออก · LLM อ่านจากประวัติแชททุก turn |
| sandbox / Docker | **ไม่แตะรอบนี้** (ผู้ใช้แจ้งว่ายังไม่ได้เริ่มทำ) |
| event contract Rust ↔ UI | **ห้ามเปลี่ยน** |

## 5. สถาปัตยกรรม

```
ประวัติแชท (UI ส่งมาทั้งก้อน) ─┐
ข้อความใหม่ (ดิบ) ──────────┴─→ affect_llm::analyze()   ← 1 call เดิม
                                  │
                                  ├─ ok → Parsed { tone, has_request, task, goal, pending[], done }
                                  │        ├─→ merge() → UserState (tone/actionable/task)
                                  │        ├─→ == SESSION GOAL & PENDING ==  (system prompt)
                                  │        └─→ reframe? (เฉพาะเมื่อ has_request=false)
                                  │
                                  └─ fail → regex fallback (goal = anchor ที่ดีขึ้น)

system prompt = SYSTEM_PROMPT + SESSION_FOCUS_RULES
              + == PROJECT ==            (ใหม่)
              + == GOAL & PENDING ==     (เพิ่ม pending/status ในบล็อกเดิม)
              + == USER TONE ==          (เดิม)
```

## 6. การเปลี่ยนแปลง

### 6.1 `file_read` แบ่งหน้าได้

**สัญญา tool (Rust `tools.rs` + JS `research-agent.js` — ต้องตรงกัน):**

```jsonc
{
  "path":  "string",   // บังคับ
  "offset": "number",  // ไม่บังคับ · default 0 · จุดเริ่ม (นับเป็นตัวอักษร)
  "limit":  "number"   // ไม่บังคับ · default 20000 · max 40000
}
```

**ผลลัพธ์ (ปกติ):**
```
### FILE reports/index.html (chars 20000-40000 of 71000)
<เนื้อหา 20000 ตัวอักษร>
[next offset=40000; 31000 chars left]
```

**ผลลัพธ์ (ถึงท้ายไฟล์แล้ว):**
```
### FILE reports/index.html (chars 0-20000 of 71000)
<เนื้อหา>
[end of file]
```

**ขอบเขต:**
- `offset` นับเป็น **ตัวอักษร (char) ไม่ใช่ byte** — ต้อง UTF-8 safe (ใช้ `.chars()`) เหมือน `truncate()` เดิม
- `offset` เกินความยาวไฟล์ → error: `offset past end of file (N chars)`
- `limit` เกิน 40000 → ตัดเหลือ 40000 (ไม่ error)
- ไฟล์ที่อ่านทั้งไฟล์ได้ (< limit) → ผลลัพธ์เดิมเปลี่ยนเล็กน้อย (เพิ่มบรรทัดสถานะ) — **ต้องอัปเดต JS ให้ตรงกัน**
- **ภาษาของ marker = ASCII/อังกฤษ** (`[end of file]` · `[next offset=N; M chars left]` · `offset past end of file (N chars)`) — ให้เข้ากับ style ของ tool output เดิมที่เป็นอังกฤษ (ไม่ใช้ไทยใน marker)

**ทำไมต้อง:** ไฟล์เกม 71KB → ตอนนี้อ่านได้ 20KB (28%) แล้ว agent วนจนครบ step กิน 231k token

### 6.2 `== PROJECT ==` ใน system prompt

โหลดทุก turn (orchestrator เท่านั้น, `depth == 0`):

```
== PROJECT ==
- Name: Game-Core-Engine
- Directory: D:\Github\Game-Core-Engine
- Files at root: reports, index.html
- Every file tool is relative to this directory. You CAN read and edit these files.
  Never say you cannot see the project, and never ask the user which project this is —
  it is written above.
```

- **ที่มา:** `RunOptions.root` (มีอยู่แล้ว — `commands.rs` แปลง `ws` → `ws_dir` → `root`) + ชื่อ workspace
- **รายชื่อไฟล์:** `exec::list_root_entries()` — ระดับบนเท่านั้น (ไม่กิดลึก) · ไม่เกิน 40 รายการ · กรองของ build/dependency + โฟลเดอร์ที่ซ่อน + `.env` (ตัวกรองเดียวกับ `tool_file_list`) · เรียงชื่อ A→Z
- **ไม่แตะ:** ถ้าหา workspace ไม่ได้ → ไม่ inject (ไม่ใช่ error)

### 6.3 `== GOAL & PENDING ==` ใน system prompt

ขยายบล็อก `== SESSION FOCUS ==` เดิม (ไม่เพิ่มบล็อกใหม่) เพื่อไม่ให้ prompt บวม:

```
== SESSION GOAL & PENDING WORK ==
- Goal: แก้เกมให้เล่นได้จริง
- Status: ยังไม่เสร็จ
- Pending:
  แก้เกมให้เล่นได้จริง
- Latest message: ก็มันเล่นไม่ได้
- Continue working on the goal and the pending items above. Do NOT ask the user what you are working on or which project this is. If the goal is already satisfied, say so plainly.
```

> ⚠️ ข้อความข้างบนคือผลลัพธ์จริงแบบ byte-by-byte ของ `affect::goal_block()` (Rust) / `affect.goalBlock()` (JS) — ต้องตรงกันทุกตัวอักษร

- **Goal / Pending / Status** มาจากผล AFFECT LLM ของ turn นี้ (6.4)
- **Status** = `เสร็จแล้ว` เมื่อ `done == true` แล้วไม่มี pending
- **Goal ว่าง** (ยังไม่มีเป้าหมายชัด) → บล็อกนี้ไม่ inject (เหมือนเดิม)

### 6.4 AFFECT v2 — คืน 6 field

**output (JSON เดียว):**
```json
{"tone":"neutral","hasRequest":false,"task":"","goal":"","pending":[],"done":true}
```

| field | ความหมาย |
|---|---|
| `tone` | เหมือนเดิม (neutral/frustrated/angry/confused/urgent/grateful) |
| `hasRequest` | มีงานที่ทำต่อได้ตอนนี้ไหม |
| `task` | คำขอที่สกัดได้ (ไม่มีคำหยาบ) |
| `goal` | **เป้าหมายของแชท** — คงเดิมถ้าไม่มีงานใหม่ |
| `pending` | **งานที่ยังค้าง** (รวมเป้าหมายที่ยังไม่เสร็จ) |
| `done` | เป้าหมายหลักเสร็จแล้วหรือยัง |

**สัญญาใหม่ที่ต้องเขียนใน prompt (สำคัญที่สุด):**
> - If the chat has a goal and the user says the result is still not working
>   ("ยังทำงานไม่ได้", "ยังไม่ได้", "ยังพัง", "ก็มันเล่นไม่ได้") →
>   the goal is **NOT done** → `hasRequest=true`, `task=<goal>`, `done=false`,
>   `pending=[<goal>]`. Do NOT set hasRequest=false for such a message.
> - `hasRequest=false` ONLY for greetings, pure venting/insults, or thanks/acknowledgements.
> - `goal`: look back through the chat for the objective. If the latest messages
>   report it is not finished yet, keep the same goal — do not invent a new one.
> - `pending`: the concrete things still left to do. Empty only when the goal is done.

**สิ่งที่ต้องเปลี่ยน:**
- `AFFECT_PROMPT_VERSION`: `v1` → `v2` (cache ล้างเอง เพราะอยู่ใน key)
- `Parsed` เพิ่ม field `goal: String`, `pending: Vec<String>`, `done: bool`
- **parse:** field ที่ขาด →
  - **`hasRequest` ขาด = ล้มเหลว** → fallback เป็น regex (เหมือนเดิม · ปลอดภัยกว่าเดา)
  - **`tone` ขาด = `neutral`** (เหมือนเดิม)
  - **`goal` / `pending` / `done` ขาด = ใช้ค่าว่าง / `false`** (ข้อมูลเสริม ไม่ใช่แกนการตัดสินใจ → ไม่ทำให้ทั้งรอบล้ม)
- **หน้าต่างประวัติที่ส่งให้ LLM:** เดิมส่งท้าย 3 ข้อความ × 200 ตัวอักษร → **ใหม่: ข้อความ 3 รายการแรกของแชท + 12 รายการท้ายสุด** (นับทั้งข้อความผู้ใช้และคำตอบของ assistant · รวม ≤ 6,000 ตัวอักษร) เพื่อให้ LLM เห็นทั้งจุดเริ่มและจุดล่าสุด
  - เหตุผล: เป้าหมายมักถูกพูดครั้งแรก ๆ ถ้าส่งแค่ท้าย ๆ LLM จะไม่เห็นเป้าหมายเลย
- **fallback (regex):** `goal` = ข้อความผู้ใช้แรกที่ regex มองว่า actionable · **ถ้าไม่มีเลย = เป้าหมายว่าง (ไม่เดา)** · `pending` = `[goal]` · `done` = false

### 6.5 loop guard — กันวน tool เดิม

นับ `(tool_name, path)` ที่ถูกเรียกซ้ำ **ภายในรอบเดียว** — ถ้า ≥ 3 ครั้ง ให้เติมท้ายผลลัพธ์:

```
[LOOP GUARD] You called file_read on "reports/index.html" 3 times in this run and the result did not change.
-> Change your approach: use file_grep to find a line number, then file_read with offset, or edit the file directly.
```

- นับใน `run_tool_calls` (มี cache dedupe อยู่แล้ว — เพิ่มตัวนับซ้อนบน cache key เดิม)
- cache เดิมครอบคลุม "เรียกซ้ำแบบ args เหมือนกันเป๊ะ" — guard นี้จับกรณี "args ต่างแต่ผลเหมือนกัน" (อ่านไฟล์เดิมวน)

### 6.6 anchor ของ SESSION FOCUS (fallback ตอน LLM พัง)

`focus_block()` เดิมใช้ข้อความผู้ใช้แรก → เปลี่ยนเป็น **เป้าหมายจาก LLM** · ถ้า LLM พัง → anchor ที่ผ่านกรอง regex (ข้อความผู้ใช้แรกที่ actionable) แทนข้อความแรกลอย ๆ

## 7. ขอบเขตที่ไม่แตะ

- **sandbox / Docker** — ยังไม่ได้เริ่มทำ (ผู้ใช้แจ้ง) · ไม่แก้ error message ของ sandbox รอบนี้
- **event contract** Rust ↔ UI — `log / answer / answer-delta / answer-reset / error / run / plan / queued` + `runId` เหมือนเดิม
- **`.env` / ไฟล์ key** — ไม่แตะ
- **UI** — ไม่ต้องเพิ่มปุ่ม/การ์ดใหม่ (ทุกอย่างเกิดใน prompt)

## 8. ทดสอบ

### 8.1 unit (Rust + JS parity)
| สิ่งที่ทดสอบ | เกณฑ์ |
|---|---|
| `file_read` offset/limit | อ่านช่วงกลางไฟล์ถูก · ระบุ `next offset` · ถึงท้ายแล้วขึ้น `[end of file]` · offset เกิน → error `offset past end of file (N chars)` · UTF-8 safe (ไม่ตัดกลางตัวอักษร) |
| `file_read` JS = Rust | ผลลัพธ์เหมือนกันทุกเคส |
| AFFECT v2 parse | ครบ 6 field · ขาด `hasRequest` → fallback · ขาด `goal` → ใช้ค่าว่าง (ไม่ล้ม) · loose parse ยังทำงาน |
| prompt v2 | สตริงสำคัญครบ (`hasRequest=true`, `done=false`, `pending`) |
| หน้าต่างประวัติ | ส่ง 3 รายการแรก + 12 รายการท้าย · รวม ≤ 6,000 ตัวอักษร |
| `== PROJECT ==` | มีชื่อ + dir + ไฟล์ · มีประโยค "Never say you cannot see the project" |
| `== GOAL & PENDING ==` | goal/pending/status ถูกต้อง · goal ว่าง → ไม่ inject |
| fallback regex | goal = ข้อความ actionable แรก · pending=[goal] |
| loop guard | เรียกซ้ำ 3 ครั้ง → ผลลัพธ์มีคำเตือน |

### 8.2 integration (CDP verify รอบ 12 — บนแอปที่ติดตั้งจริง)
1. สร้างแชททดสอบใน workspace ทดสอบ (ห้ามแตะแชทผู้ใช้) → "สร้างแอปเกมง่ายๆ ให้ฉัน"
2. ตรวจ: log มี `== GOAL & PENDING ==` พร้อม goal ที่ถูกต้อง (ไม่ใช่คำบ่นแรก)
3. ส่ง "ยังทำงานไม่ได้" → ตรวจ: `มีคำขอ=yes` · agent **เรียก tool ต่อ** (ไม่ถามกลับ) · คำตอบบอกว่ากำลังแก้อะไร
4. สร้างไฟล์ ~50KB ใน workspace ทดสอบ → สั่งให้อ่านส่วนกลาง → ตรวจ: agent ใช้ `offset` และเห็นเนื้อหาช่วงกลาง (ไม่ได้หัวไฟล์ซ้ำ)
5. คืน settings + ลบแชทที่สคริปต์สร้าง

## 9. ข้อจำกัดที่รู้ล่วงหน้า

- **แชทยาวมาก** — เป้าหมายที่พูดไว้นานแล้วอาจหลุดจากหน้าต่าง 6,000 ตัวอักษร → LLM อาจหา goal ไม่พบ → ถือว่ายังไม่มี goal (ปลอดภัย) · ผู้ใช้เลือกไม่ทำ ledger ด้วยเหตุผีนี้
- **affect LLM ล้ม** → fallback เป็น regex → ความแม่นยำต่ำกว่า (แต่ไม่พังแอป)
- **`run_command` ยังใช้ไม่ได้** จนกว่าจะติดตั้ง sandbox — agent จึงยัง verify ด้วยการรันไม่ได้ (รอบนี้ไม่แก้)

## 10. ไฟล์ที่แตะ

| ไฟล์ | อะไรเปลี่ยน |
|---|---|
| `desktop/src-tauri/src/agent/exec.rs` | `tool_file_read` รองรับ offset/limit |
| `desktop/src-tauri/src/agent/tools.rs` | spec ของ `file_read` + ข้อความ loop guard |
| `desktop/src-tauri/src/agent/affect.rs` | `focus_block` ใช้ goal จาก LLM · fallback anchor ใหม่ |
| `desktop/src-tauri/src/agent/affect_llm.rs` | prompt v2 · `Parsed` +3 field · parse · หน้าต่างประวัติ |
| `desktop/src-tauri/src/agent/mod.rs` | ประกอบ `== PROJECT ==` + `== GOAL & PENDING ==` · loop guard |
| `desktop/src-tauri/src/agent/prompt.rs` | บล็อก prompt ใหม่ |
| `research-agent.js` | `toolFileRead` offset/limit + บล็อก focus (parity) |
| `affect-llm.js` | prompt v2 + parse + หน้าต่างประวัติ (parity) |
| `test-affect-llm.js` · `test-tools.js` · เทสต์ Rust | เพิ่มเคสใหม่ |
| `desktop/tools/verify-round12.mjs` | verify ในแอปจริง |
| `docs/rust-port-plan.md` · `README.md` · `AGENT-ROADMAP.md` | เอกสาร |
