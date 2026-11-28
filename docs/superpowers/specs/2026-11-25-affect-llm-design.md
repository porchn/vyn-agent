# AFFECT ชั้น LLM — ให้โมเดลตัดสินใจเรื่องอารมณ์ + คำขอจริง

> วันที่: 2026-11-25 · รอบ #11 · อนุมัติแล้วโดยผู้ใช้
> สถานะ: ออกแบบเสร็จ → อยู่ระหว่างลงมือทำ

## 1. ปัญหา

รอบ #10 ทำให้ agent "ไม่ทำผิดขั้นตอน" แต่ยัง "ไม่คิดเก่ง" เพราะการตัดสินใจว่า
"ผู้ใช้ด่าจริงไหม / มีคำขอจริงไหม" ใช้ regex + word list เท่านั้น:

- คำหยาบไทย/อังกฤษแบบตรงๆ เจอ · แบบอ้อมค้อม ("เอาไปกินเลย", "ก็บงม") ไม่เจอ
- `ACTION_*` เป็น substring match → false positive ("fix" เจอใน "fixing")
- อารมณ์ 6 ระดับเป็น ladder ตายตัว → "โหดหมา ทำไมมันพัง" = angry จากคำหยาบ ไม่ใช่จากความหงุดหงิดจริง

## 2. เป้าหมาย

ให้ **LLM เป็นผู้ตัดสินใจหลัก** 3 เรื่อง: อารมณ์ · มีคำขอจริงไหม · งานที่สะอาด
โดย regex คงทำหน้าที่ 2 อย่าง (ไม่หายไป):

1. **sanitize คำหยาบออกจากข้อความเสมอ** — กันไม่ให้คำหยาบหลุดไปถึงโมเดลหลัก/คำตอบ
2. **fallback** — เมื่อ LLM พัง/ช้า/ตอบ JSON ผิดรูป → ใช้ผลแบบ regex เดิม (ไม่มีทางทำให้แอปพัง)

## 3. ตัดสินใจจากผู้ใช้ (ถามแล้ว)

| หัวข้อ | คำตอบ |
|---|---|
| เรียก LLM เมื่อไหร่ | **LLM แทน regex ทั้งหมด** — ทุกข้อความผู้ใช้ (orchestrator เท่านั้น) |
| ใช้โมเดลไหน | **ตั้งค่าแยก** — `affectModel` (ว่าง = ใช้โมเดลหลัก) |

## 4. สถาปัตยกรรม

```
ข้อความผู้ใช้ (ข้อความดิบ)
   │
   ├──→ affect::strip_profanity()  ─→ cleaned  [deterministic · เสมอ]
   │                                  (ใช้เป็น fallback + คำขอเมื่อ LLM ไม่มี task)
   │
   └──→ affect_llm::analyze(ข้อความดิบ + ประวัติท้าย 3 ข้อความ)
            ├── ok  → Parsed { tone, has_request, task }
            │         ↓ merge
            │         UserState { tone: LLM, actionable: LLM, task: sanitize(LLM.task), source: "llm" }
            └── fail → UserState { ..ผล regex.., source: "regex" }
```

**สำคัญ:** LLM ได้เห็นข้อความ **ดิบ** (ไม่ตัดคำหยาบก่อน) เพราะต้องอ่านอารมณ์ให้ได้
แต่สิ่งที่ออกจาก LLM ถูก **sanitize ด้วย regex อีกครั้ง** ก่อนไปถึงโมเดลหลักเสมอ

## 5. ข้อมูลที่คืน

```rust
pub struct UserState {
    pub tone: Tone,          // neutral|frustrated|angry|confused|urgent|grateful
    pub profanity: bool,     // regex เจอคำหยาบในข้อความดิบ
    pub actionable: bool,    // LLM บอก (หรือ regex ตอน fallback)
    pub cleaned: String,     // ข้อความดิบที่ตัดคำหยาบแล้ว (deterministic เสมอ)
    pub task: String,        // คำขอที่สกัดมา (LLM) หรือ cleaned (fallback)
    pub original: String,    // ข้อความดิบ
    pub source: &'static str,// "llm" | "regex"
}
```

การใช้งาน:
- `task_text` ที่ส่งโมเดลหลัก = `actionable ? task : (tone != neutral ? REFRAMED_TASK : task)`
- เลือก skill จาก `task` (ไม่ใช่ REFRAMED_TASK)

## 6. สัญญา LLM

**system prompt** (เหมือนกันทุกตัวอักษรทั้ง 2 ฝั่ง):

```
You are the "affect reader" of a coding assistant.
Read the user's LAST message and classify it.

Return ONLY one JSON object (no prose, no markdown fence):
{"tone":"neutral","hasRequest":false,"task":""}

Fields:
- "tone": one of neutral | frustrated | angry | confused | urgent | grateful
  — the emotion of the USER, not of you. neutral if the user is calm, polite, or just asking a question.
- "hasRequest": true only if the message contains something the assistant can DO or ANSWER right now
  (edit/inspect code, run a command, write a file, explain something, answer a question).
  false if the user is only venting, insulting, greeting, or reporting a problem without asking for anything.
- "task": the concrete request, in the SAME language as the user, WITHOUT any insult or profanity.
  One short sentence. If "hasRequest" is false, use "".

Rules:
- Insults and profanity are NOT requirements and MUST NOT appear in "task".
- If the message mixes an insult WITH a real request: "hasRequest"=true and "task"=ONLY the request.
- Do not invent scope. Do not add politeness, apologies, or explanations.
```

**user content**:
```
RECENT CHAT (may be empty):
[user] ...
[assistant] ...

NEW MESSAGE:
<ข้อความดิบของผู้ใช้>
```
- ประวัติท้ายสุด 3 ข้อความ · ตัดที่ 200 ตัวอักษร/ข้อความ · ข้อความใหม่ตัดที่ 1000 ตัวอักษร

**body**: `{ model, messages:[system,user], temperature: 0, max_tokens: 1000 }`
(`max_tokens` 1000 เพราะโมเดล reasoning กิน token ไปกับ `reasoning` — ถ้าน้อยเกิน `content` จะว่าง)

## 7. parse (ทนทาน)

1. สแกนหา JSON object ที่ "balanced" ทุกตัวใน response (เคารพ quote/escape)
2. ลอง parse ทีละตัวจนกว่าจะได้ object ที่มี `hasRequest`
3. `tone` ไม่มี/ไม่ถูกต้อง → default `neutral`
4. `hasRequest` ไม่มี → **ถือว่าล้มเหลว → fallback regex**
5. `task` ว่าง → ใช้ `cleaned`

รองรับ: ```json fence · คำพูดนำหน้า/ท้าย · `"true"`/`"false"` เป็น string · JSON ที่มี `{` นอก

## 8. ความทนทาน

| กรณี | ผล |
|---|---|
| LLM ช้าเกิน 30 วิ (timeout) | → regex fallback + log `⚠️ affect LLM ไม่ทัน → ใช้ regex` |
| LLM error | → regex fallback + log |
| JSON ผิดรูป | → regex fallback + log |
| content ว่าง (reasoning model กิน token หมด) | → regex fallback + log `empty response` |
| ไม่มี API key | → regex fallback เงียบ ๆ |
| cache hit | ไม่ยิง LLM ซ้ำ |

**timeout**: ค่าเริ่มต้น **30,000 มิลลิวินาที** (ปรับผ่าน env `AGENT_AFFECT_TIMEOUT_MS`)
— วัดจริงกับโมเดล reasoning (`nemotron-3.5-super-vl:free`) ได้ 2–24 วิ
→ ถ้าชี้ `affectModel` ไปโมเดลเร็ว ให้ตั้ง timeout ต่ำลง

**max_tokens**: **1000** (ไม่ใช่ 200) — โมเดล reasoning ใช้ `reasoning` + `reasoning_details`
กิน token ไปกับ reasoning → ถ้าเพดานน้อยเกิน `content` จะว่าง → parse ไม่ได้

**cache**: in-memory, key = SHA-256(prompt_version + ข้อความ + ประวัติท้าย) เก็บ 100 รายการล่าสุด (LRU)
→ กันกด regenerate/retry แล้วยิงซ้ำ · Rust: `parking_lot::Mutex` + `once_cell::Lazy` · JS: `Map` ระดับ module

## 9. การตั้งค่า

- `Settings.affectModel: string` — ว่าง = ใช้โมเดลหลัก
- React: `types.ts` · `store.ts` · `api.ts` · `ModelPicker.tsx` (dropdown) · `ui.html` (select)
- Rust: `Config.affect_model` · `RunOptions.affect_model` (ราย-run เหมือน `model`) · `commands.rs` (`ask`)
- log เตือนครั้งเดียวต่อโปรเซสว่า "affect ใช้โมเดลหลัก — ตั้ง affectModel แยกเพื่อความเร็ว"

## 10. ไฟล์ที่แตะ

| ไฟล์ | การเปลี่ยน |
|---|---|
| `desktop/src-tauri/src/agent/affect_llm.rs` | **ใหม่** — prompt + parse + cache + analyze (async) |
| `affect-llm.js` | **ใหม่** — คู่ JS |
| `desktop/src-tauri/src/agent/affect.rs` | เพิ่ม field `task`/`source` ใน `UserState` + `analyze()` ใส่ค่าเริ่มต้น |
| `desktop/src-tauri/src/agent/mod.rs` | เรียก LLM ก่อนสร้าง system prompt + merge + log |
| `desktop/src-tauri/src/agent/prompt.rs` | ไม่เปลี่ยน (tone block เดิมใช้ได้) |
| `desktop/src-tauri/src/config.rs` | เพิ่ม `affect_model` |
| `desktop/src-tauri/src/commands.rs` | รับ + ส่ง `affect_model` |
| `research-agent.js` | เรียก LLM + merge + log |
| `server.js` | ส่ง `affectModel` |
| `ui.html` | select โมเดลตัดอารมณ์ |
| `desktop/src/{types,store,api}.ts` | `affectModel` |
| `desktop/src/components/ModelPicker.tsx` | dropdown |
| `test-affect-llm.js` | **ใหม่** — เทสต์ JS (parity) |
| `desktop/src-tauri/src/agent/affect_llm.rs` (tests) | unit test ในไฟล์ |
| `desktop/tools/verify-round11.mjs` | **ใหม่** — CDP verify |
| `desktop/tools/pack-deliverable.ps1` | เพิ่มไฟล์ใหม่ |

## 11. เกณฑ์วัด

1. Rust unit test: parse 5 แบบ (```json · คำพูดนำหน้า · tone ผิด · ขาด hasRequest · JSON มี `{` นอก) → ต้องผ่าน/ตก fallback ถูก
2. JS test เท่ากันทุกเคส (parity)
3. `cargo test` 125 ผ่านหมด · JS 11 ชุดผ่านหมด · `tsc --noEmit` · `vite build`
4. CDP verify รอบ 11: ข้อความด่าแบบอ้อมค้อมที่ regex จับไม่ได้ → LLM จับได้ → ตอบรับอารมณ์ 1 ประโยค + ทำงานต่อ + ไม่มีคำหยาบในคำตอบ
5. `tauri build` + ติดตั้งจริง + ลบแชทที่สคริปต์สร้าง + คืน settings

## 12. ผลกระทบ

- latency ต่อข้อความ +1 LLM call (ยกเว้น cache hit) — เหตุนี้ต้องตั้ง affectModel แยกเป็นโมเดลเร็ว
- token +~300-600 ต่อข้อความ
- ถ้าไม่ตั้ง affectModel → ใช้โมเดลหลัก (ช้าที่สุด แต่ยังถูกกว่าโมเดลแพง)
- ความฉลาดเพิ่ม: จับคำด่าแบบอ้อมค้อม · แยก "บ่น" ออกจาก "ขอแก้บั๊กนี้" ได้แม้ไม่มีคำใน word list

## 13. บันทึกจากการทดสอบจริง (เพิ่มทีหลัง)

| อาการ | สาเหตุ | แก้ |
|---|---|---|
| `content` ว่าง → parse ไม่ได้ → fallback ทุกครั้ง | โมเดล reasoning กิน `max_tokens` (200) หมด → content เหลือ 0 ตัวอักษร | ยก `max_tokens` → 1000 + error `empty response` |
| timeout 8 วิ ชนเกือบทุกครั้ง | โมเดลใช้เวลา 2–24 วิ (วัดจริง) | ยก timeout → 30 วิ + ปรับผ่าน env `AGENT_AFFECT_TIMEOUT_MS` |
| เทสต์ mock เพี้ยน (request แรกกลายเป็น affect call) | ทุก run ยิง affect ก่อน → mock ได้ request แรก = affect | ทุก mock ที่ override `global.fetch` ต้องแยก system ที่มี `"affect reader"` → ตอบ JSON และไม่นับเป็น call ของ loop หลัก (แก้ 9 ไฟล์) |
| doc comment ใน parameter list ของ tauri command | `///` บน parameter = attribute ที่ Rust ไม่อนุญาต | เปลี่ยนเป็น `//` |

> ✅ **ยืนยันว่า LLM จับคำด่าอ้อมค้อมได้จริง** — ข้อความ `"เอาไปกินเลย ทำไมมันถึงพังบริวยขนาด"`
> (ไม่มีคำหยาบใน word list เลย) → LLM ตอบ `{"tone":"frustrated","hasRequest":false,"task":""}`
> ขณะที่ regex จับไม่ได้ (neutral + ไม่มีคำขอ) → นี่คือหลักฐานว่าการอัปเกรดมีผลจริง
