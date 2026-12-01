# Agent Context Awareness Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** ให้ agent รู้ว่ากำลังทำงานอะไร อยู่โปรเจกต์ไหน มีอะไรค้าง และลงมือทำต่อได้แทนการถามผู้ใช้ซ้ำ

**Architecture:** แก้ 5 จุด — (1) `file_read` รองรับ `offset`/`limit` ให้อ่านไฟล์ใหญ่เป็นหน้า ๆ (2) system prompt ได้บล็อก `== PROJECT ==` (3) บล็อก `== GOAL & PENDING ==` (4) AFFECT LLM v2 คืน 6 field รวม `goal`/`pending`/`done` (5) loop guard กันวน tool เดิม · ไม่มีไฟล์ state ใหม่ — เป้าหมาย/งานค้างมาจาก LLM อ่านประวัติแชททุก turn

**Tech Stack:** Rust (Tauri v2) + Node.js (JS engine ฝั่ง server) + React 18/TS (UI — รอบนี้ไม่แตะ UI)

## Global Constraints

- **parity:** ทุกค่าต้องเหมือนกันระหว่าง Rust (`desktop/src-tauri/src/agent/*`) และ JS (`affect-llm.js`, `research-agent.js`, `affect.js`) — prompt, parse, cache key, ผลลัพธ์
- **event contract Rust ↔ UI ห้ามเปลี่ยน:** `log / answer / answer-delta / answer-reset / error / run / plan / queued` + `runId`
- **ห้ามแตะ `.env` / ไฟล์ key** (`.openrouter_key`) — อ่าน debug ได้ ห้ามพิมพ์ค่า
- **`run_command` = Docker sandbox เสมอ** — รอบนี้ไม่แต้ sandbox
- **โค้ด/สคริปต์: ASCII ล้วน** เมื่อเป็น `.ps1` (PowerShell 5.1 อ่านเป็น ANSI) — ภาษาไทยอยู่ใน comment ของ Rust/JS ได้
- **PowerShell:** ใช้ `$ErrorActionPreference='Continue'` ตอน build + `*>&1 | Out-File`
- **คำสั่งที่ใช้ได้ (copy-ready):**
  ```powershell
  $ErrorActionPreference='Continue'
  $env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"
  Set-Location D:\Github\thai-agentic\desktop\src-tauri
  cargo test --message-format short *>&1 | Out-File -FilePath 'D:\Github\thai-agentic\desktop\cargo-test.log' -Encoding utf8
  Set-Location D:\Github\thai-agentic
  node test-affect-llm.js
  node test-tools.js
  ```
- **ไม่ commit จนกว่าผู้ใช้จะสั่ง** — commit ตอนท้ายรอบนี้เมื่อผู้ใช้อนุมัติ
- **สคริปต์ทดสอบต้องแตะเฉพาะแชทที่ตัวเองสร้าง** (ห้ามลบแชทผู้ใช้)

---

### Task 1: `file_read` แบ่งหน้าได้ (Rust)

**Files:**
- Modify: `desktop/src-tauri/src/agent/exec.rs` (เพิ่ม `arg_int` + `FILE_READ_CHARS` + เขียนใหม่ `tool_file_read`)
- Test: `desktop/src-tauri/src/agent/exec.rs` (โมดูล `tests` เดิม)

**Interfaces:**
- Consumes: `arg_str(args, key) -> String` (มีอยู่แล้ว), `safe_project_path(&rel, &root) -> Result<PathBuf>`, `is_project_text_file(&Path) -> bool`, `AppError::msg`
- Produces:
  - `pub const FILE_READ_CHARS: usize = 20_000;`
  - `pub const FILE_READ_CHARS_MAX: usize = 40_000;`
  - `fn arg_int(args: &Value, key: &str) -> Option<i64>` — รับทั้ง JSON number และ string ที่เป็นตัวเลข (`"20000"`)
  - `pub fn read_slice(text: &str, rel: &str, offset: Option<i64>, limit: Option<i64>) -> Result<String>` — ฟังก์ชันบริสุทธิ์ (ตัดหน้าไฟล์) เทสต์ได้โดยไม่ต้องมี `ToolCtx`
  - `tool_file_read(args, ctx)` — อ่านไฟล์จากดิสก์แล้วเรียก `read_slice` · คืน string รูปแบบ `### FILE {rel} (chars {start}-{end} of {total})`

- [ ] **Step 1: เขียนเทสต์ที่จะ fail**

เพิ่มใน `mod tests` ของ `exec.rs`:

```rust
#[test]
fn file_read_pages_through_large_file() {
    let dir = std::env::temp_dir().join(format!("ta-fr-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let body: String = (0..1000).map(|i| format!("line{i}\n")).collect();
    std::fs::write(dir.join("big.txt"), &body).unwrap();

    let out = read_slice(&body, "big.txt", Some(0), Some(100)).expect("read");
    assert!(out.contains("of 6000"), "ต้องบอกความยาวทั้งไฟล์: {out}");
    assert!(out.contains("next offset=100"), "ต้องบอก offset ถัดไป: {out}");

    let out2 = read_slice(&body, "big.txt", Some(100), Some(100)).expect("read");
    assert!(out2.contains("(chars 100-200 of 6000)"), "{out2}");
    assert!(!out2.contains("line0\n"), "ต้องไม่ได้หัวไฟล์ซ้ำ: {out2}");

    std::fs::remove_dir_all(&dir).ok();
}

#[test]
fn file_read_offset_accepts_string_number() {
    // โมเดลส่ง offset เป็น string ("20000") — ต้องรับได้
    let dir = std::env::temp_dir().join(format!("ta-fr2-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("a.txt"), "0123456789").unwrap();
    let out = read_slice("0123456789", "a.txt", Some(5), None).expect("read");
    assert!(out.contains("(chars 5-10 of 10)"), "{out}");
    assert!(out.contains("end of file"), "{out}");
    std::fs::remove_dir_all(&dir).ok();
}

#[test]
fn file_read_offset_past_end_is_error() {
    let dir = std::env::temp_dir().join(format!("ta-fr3-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("a.txt"), "abc").unwrap();
    let e = read_slice("abc", "a.txt", Some(99), None).unwrap_err();
    assert!(e.to_string().contains("past end of file"), "{e}");
    std::fs::remove_dir_all(&dir).ok();
}
#[test]
fn arg_int_accepts_number_and_string() {
    let v = json!({ "a": 5, "b": "20000", "c": "x" });
    assert_eq!(arg_int(&v, "a"), Some(5));
    assert_eq!(arg_int(&v, "b"), Some(20000));
    assert_eq!(arg_int(&v, "c"), None);
    assert_eq!(arg_int(&v, "z"), None);
}
```

> `read_slice` เป็นฟังก์ชันบริสุทธิ์ (ไม่ต้องมี `ToolCtx`) — ทำให้เทสต์ได้โดยไม่ต้องสร้าง LlmClient/Store

- [ ] **Step 2: รันเทสต์เพื่อยืนยันว่า fail**

Run: `cargo test --lib file_read -- --nocapture`
Expected: FAIL — ยังไม่มี `arg_int` / ไม่มี behavior offset

- [ ] **Step 3: เพิ่ม `arg_int` + ค่าคงที่**

ใน `exec.rs` หลัง `fn arg_str`:

```rust
/// อ่านค่าตัวเลขจาก args — รับทั้ง JSON number และ string ที่เป็นตัวเลข
/// (โมเดลมักส่ง "offset":"20000" เป็น string)
fn arg_int(args: &Value, key: &str) -> Option<i64> {
    match args.get(key) {
        Some(Value::Number(n)) => n.as_i64(),
        Some(Value::String(s)) => s.trim().parse::<i64>().ok(),
        _ => None,
    }
}
```

และเพิ่มค่าคงที่ใกล้ `TEXT_BASENAMES`:

```rust
/// จำนวนตัวอักษรที่ file_read อ่านได้ต่อครั้ง (default)
pub const FILE_READ_CHARS: usize = 20_000;
/// เพดานสูงสุดต่อครั้ง (ไม่เกินนี้ ไม่ว่าจะขอเท่าไร)
pub const FILE_READ_CHARS_MAX: usize = 40_000;
```

- [ ] **Step 4: เขียน `tool_file_read` ใหม่**

แทนที่ทั้งฟังก์ชันเดิม (exec.rs ~บรรทัด 496-507):

```rust
/// ตัดหน้าไฟล์ — ฟังก์ชันบริสุทธิ์ (เทสต์ได้โดยไม่ต้องมี ToolCtx)
/// offset/limit นับเป็นตัวอักษร (UTF-8 safe)
pub fn read_slice(text: &str, rel: &str, offset: Option<i64>, limit: Option<i64>) -> Result<String> {
    let chars: Vec<char> = text.chars().collect();
    let total = chars.len();
    let off = offset.unwrap_or(0).max(0).min(i64::from(u32::MAX)) as usize;
    if off > total {
        return Err(AppError::msg(format!(
            "offset past end of file ({total} chars)"
        )));
    }
    let lim = limit
        .unwrap_or(FILE_READ_CHARS as i64)
        .clamp(1, FILE_READ_CHARS_MAX as i64) as usize;
    let end = off.saturating_add(lim).min(total);
    let body: String = chars[off..end].iter().collect();
    let mut out = format!("### FILE {rel} (chars {off}-{end} of {total})\n{body}");
    if end < total {
        out.push_str(&format!(
            "\n[next offset={end}; {} chars left]",
            total - end
        ));
    } else {
        out.push_str("\n[end of file]");
    }
    Ok(out)
}

fn tool_file_read(args: &Value, ctx: &ToolCtx) -> Result<String> {
    let rel = arg_str(args, "path");
    let abs = safe_project_path(&rel, &ctx.root)?;
    if !is_project_text_file(&abs) {
        return Err(AppError::msg("ไฟล์ชนิดนี้ไม่รองรับการอ่านแบบข้อความ"));
    }
    if !abs.exists() {
        return Err(AppError::msg(format!("File not found: {rel}")));
    }
    let text = std::fs::read_to_string(&abs)?;
    read_slice(&text, &rel, arg_int(args, "offset"), arg_int(args, "limit"))
}
```

- [ ] **Step 5: รันเทสต์ให้ผ่าน**

Run: `cargo test --lib file_read -- --nocapture`
Expected: PASS (3 เคส)

- [ ] **Step 6: รัน cargo test ทั้งหมด + rustfmt**

```powershell
$ErrorActionPreference='Continue'
$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"
Set-Location D:\Github\thai-agentic\desktop\src-tauri
cargo test --message-format short *>&1 | Out-File -FilePath 'D:\Github\thai-agentic\desktop\cargo-test.log' -Encoding utf8
$tc = "$env:USERPROFILE\.rustup\toolchains\stable-x86_64-pc-windows-msvc\bin\rustfmt.exe"
Get-ChildItem -Recurse -Filter *.rs -Path src,tests | ForEach-Object { & $tc --edition 2021 $_.FullName }
```
Expected: `test result: ok. 132 passed; 0 failed` (129 เดิม + 3 ใหม่) · rustfmt exit 0

---

### Task 2: spec ของ `file_read` + parity ฝั่ง JS

**Files:**
- Modify: `desktop/src-tauri/src/agent/tools.rs` (spec `file_read` ใน `base_specs()` — ประมาณบรรทัด 65-70)
- Modify: `research-agent.js` (`toolFileRead` — ประมาณบรรทัด 583-589)
- Test: `test-tools.js`

**Interfaces:**
- Consumes: Task 1 (`FILE_READ_CHARS`, `FILE_READ_CHARS_MAX`, `arg_int`)
- Produces: ข้อความผลลัพธ์ของ `file_read` ที่เหมือนกันทั้ง 2 ฝั่ง

- [ ] **Step 1: แก้ spec ใน `tools.rs`**

แทนที่ spec `file_read` เดิม:

```rust
spec(
    "file_read",
    "Read a text file from the project directory. Large files are returned page by page: pass \"offset\" (a character position) to continue where the previous read stopped, and use the \"next offset\" hint at the end of the result. Use file_grep to locate a line number, then file_read with offset to reach that part of a big file.",
    json!({
        "path": { "type": "string", "description": "Relative path, e.g. reports/webgpu-2026.md" },
        "offset": { "type": "integer", "description": "Character offset to start from (default 0). Use the 'next offset' hint from a previous read." },
        "limit": { "type": "integer", "description": "How many characters to read (default 20000, max 40000)" }
    }),
    &["path"],
),
```

- [ ] **Step 2: เขียนเทสต์ JS ที่จะ fail**

ใน `test-tools.js` เพิ่ม:

```js
// --- file_read แบ่งหน้า (parity กับ Rust) ---
{
  const text = "x".repeat(6000);
  const a = ra.readSlice(text, "big.txt", 0, 100);
  if (!a.includes("of 6000")) throw new Error("must report total length: " + a);
  if (!a.includes("next offset=100")) throw new Error("must report next offset: " + a);
  const b = ra.readSlice(text, "big.txt", 100, 100);
  if (!b.includes("(chars 100-200 of 6000)")) throw new Error("offset must work: " + b);
  const c = ra.readSlice(text, "big.txt", 0, 100000);
  if (!c.includes("(chars 0-6000 of 6000)")) throw new Error("limit must clamp: " + c);
  if (!c.includes("end of file")) throw new Error("must say end-of-file: " + c);
  let threw = false;
  try {
    ra.readSlice(text, "big.txt", 99999, 100);
  } catch (e) {
    threw = /past end of file/.test(String(e.message || e));
  }
  if (!threw) throw new Error("offset past end must throw");
  console.log("PASS  file_read paging (offset/limit/bounds)");
}
```

> `test-tools.js` require `research-agent.js` เป็นตัวแปร `ra` (ดูบรรทัด 24 ของไฟล์) · ต้อง export `readSlice` ออกมาด้วย (Step 4)

- [ ] **Step 3: รันเทสต์เพื่อยืนยันว่า fail**

Run: `node test-tools.js`
Expected: FAIL — ผลลัพธ์ยังไม่มี `(chars ... of ...)`

- [ ] **Step 4: แก้ `toolFileRead` ใน `research-agent.js`**

แทนที่ฟังก์ชันเดิม:

```js
const FILE_READ_CHARS = 20000;
const FILE_READ_CHARS_MAX = 40000;
// ตัดหน้าไฟล์ — ฟังก์ชันบริสุทธิ์ (เทสต์ได้โดยไม่ต้องมีไฟล์จริง)
function readSlice(text, rel, offset, limit) {
  const chars = Array.from(text);
  const total = chars.length;
  const off = Math.max(0, Number.parseInt(offset, 10) || 0);
  if (off > total) throw new Error(`offset past end of file (${total} chars)`);
  const lim = Math.min(Math.max(1, Number.parseInt(limit, 10) || FILE_READ_CHARS), FILE_READ_CHARS_MAX);
  const end = Math.min(off + lim, total);
  const body = chars.slice(off, end).join("");
  let out = `### FILE ${rel} (chars ${off}-${end} of ${total})\n${body}`;
  out += end < total ? `\n[next offset=${end}; ${total - end} chars left]` : "\n[end of file]";
  return out;
}

function toolFileRead({ path: rel, offset, limit }, ctx) {
  const abs = safeProjectPath(rel, rootOf(ctx));
  if (!isProjectTextFile(abs)) throw new Error("ไฟล์ชนิดนี้ไม่รองรับการอ่านแบบข้อความ");
  if (!fs.existsSync(abs)) throw new Error(`File not found: ${rel}`);
  const text = fs.readFileSync(abs, "utf8");
  return readSlice(text, rel, offset, limit);
}
```

และเพิ่ม `readSlice, toolFileRead` ใน `module.exports` ของ `research-agent.js` (ท้ายไฟล์) เพื่อให้เทสต์เรียกได้

> ⚠️ `truncate(text, 20000)` เดิมตัดกลางตัวอักษรได้ (นับ UTF-16 code unit) — `readSlice` ใช้ `Array.from` จึงปลอดภัย · ค่าคงที่อื่นให้คงเดิม

- [ ] **Step 5: รันเทสต์ให้ผ่าน**

Run: `node test-tools.js`
Expected: PASS ทั้งไฟล์

- [ ] **Step 6: เทียบผลลัพธ์ Rust ↔ JS**

Run: `cargo test --lib file_read` แล้วเทียบกับผลจาก Step 5 — ทั้ง 2 ฝั่งต้องได้ข้อความรูปแบบเดียวกันเป๊ะ (`### FILE {rel} (chars {a}-{b} of {n})` + `[next offset=…; … chars left]` / `[end of file]`)

---

### Task 3: AFFECT v2 (Rust)

**Files:**
- Modify: `desktop/src-tauri/src/agent/affect_llm.rs`
- Test: `desktop/src-tauri/src/agent/affect_llm.rs` (โมดูล `tests` เดิม)

**Interfaces:**
- Consumes: `Tone` (จาก `super::affect`), `serde_json::Value`
- Produces:
  - `pub const AFFECT_PROMPT_VERSION: &str = "v2";`
  - `pub struct Parsed { tone, has_request, task, goal: String, pending: Vec<String>, done: bool }`
  - `pub fn build_user_content(user_text: &str, history: &[(String, String)]) -> String` — รับประวัติ**ทั้งก้อน** (เดิมรับ tail 3)
  - `pub const CTX_HEAD_MSGS: usize = 3;`
  - `pub const CTX_TAIL_MSGS: usize = 12;`
  - `pub const CTX_TOTAL_CHARS: usize = 6_000;`
  - `pub const RECENT_CTX_CHARS: usize = 400;` (เดิม 200)

- [ ] **Step 1: เขียนเทสต์ที่จะ fail**

เพิ่มใน `mod tests` ของ `affect_llm.rs`:

```rust
#[test]
fn parse_v2_reads_goal_pending_done() {
    let p = parse_response(
        r#"{"tone":"frustrated","hasRequest":true,"task":"แก้เกม","goal":"สร้างเกมให้เล่นได้","pending":["เพิ่มเกมลูป"],"done":false}"#,
    )
    .expect("parse");
    assert_eq!(p.tone, Tone::Frustrated);
    assert!(p.has_request);
    assert_eq!(p.task, "แก้เกม");
    assert_eq!(p.goal, "สร้างเกมให้เล่นได้");
    assert_eq!(p.pending, vec!["เพิ่มเกมลูป".to_string()]);
    assert!(!p.done);
}

#[test]
fn parse_v2_missing_optional_fields_is_ok() {
    // goal/pending/done ขาด = ข้อมูลเสริม → ไม่ล้ม
    let p = parse_response(r#"{"tone":"neutral","hasRequest":false,"task":""}"#).expect("parse");
    assert!(p.goal.is_empty());
    assert!(p.pending.is_empty());
    assert!(!p.done);
}

#[test]
fn parse_v2_missing_has_request_still_fails() {
    // hasRequest ขาด = ต้องล้ม (fallback regex)
    assert!(parse_response(r#"{"tone":"neutral","task":"x"}"#).is_none());
}

#[test]
fn ctx_window_keeps_head_and_tail() {
    let hist: Vec<(String, String)> = (0..40)
        .map(|i| ("user".to_string(), format!("m{i}")))
        .collect();
    let c = build_user_content("ใหม่", &hist);
    assert!(c.contains("m0"), "ต้องเห็นหัวแชท: {c}");
    assert!(c.contains("m39"), "ต้องเห็นท้ายแชท: {c}");
    assert!(!c.contains("m20"), "ข้อความกลางไม่ต้องอยู่: {c}");
}

#[test]
fn prompt_v2_mentions_goal_and_pending() {
    assert!(AFFECT_SYSTEM.contains("goal"));
    assert!(AFFECT_SYSTEM.contains("pending"));
    assert!(AFFECT_SYSTEM.contains("done"));
    assert!(AFFECT_SYSTEM.contains("hasRequest"));
}
```

- [ ] **Step 2: รันเทสต์เพื่อยืนยันว่า fail**

Run: `cargo test --lib affect_llm -- --nocapture`
Expected: FAIL — struct `Parsed` ยังไม่มี field `goal`

- [ ] **Step 3: เพิ่ม field ใน `Parsed`**

```rust
pub struct Parsed {
    /// อารมณ์ของผู้ใช้
    pub tone: Tone,
    /// มีคำขอที่ลงมือทำได้ไหม
    pub has_request: bool,
    /// คำขอที่สกัดมา (ยังไม่ sanitize — ให้ผู้เรียก sanitize เอง)
    pub task: String,
    /// เป้าหมายของแชท ("" = ยังไม่มีเป้าหมายชัด)
    pub goal: String,
    /// งานที่ยังค้างอยู่
    pub pending: Vec<String>,
    /// เป้าหมายหลักเสร็จแล้วหรือยัง
    pub done: bool,
}
```

และเปลี่ยนทุกจุดที่สร้าง `Parsed` ให้ใส่ field ใหม่ (ใน `parse_object`, `parse_loose`, และในเทสต์เดิมที่สร้าง `Parsed` — ให้ใส่ `goal: String::new(), pending: vec![], done: false`)

- [ ] **Step 4: เขียน prompt v2**

แทนที่ `AFFECT_SYSTEM` ทั้งก้อน:

```rust
pub const AFFECT_SYSTEM: &str = r#"You are the "affect reader" of a coding assistant.
Read the user's LAST message, using the chat history for context, and classify it.

Return ONLY one JSON object (no prose, no markdown fence):
{"tone":"neutral","hasRequest":false,"task":"","goal":"","pending":[],"done":true}

Fields:
- "tone": one of neutral | frustrated | angry | confused | urgent | grateful
  — the emotion of the USER, not of you. neutral if the user is calm, polite, or just asking a question.
- "hasRequest": true if there is something the assistant can DO or ANSWER right now
  (edit/inspect code, run a command, write a file, explain something, answer a question).
- "task": the concrete request, in the SAME language as the user, WITHOUT any insult or profanity.
  One short sentence. If "hasRequest" is false, use "".
- "goal": the objective of this whole chat, in the SAME language as the user, WITHOUT profanity.
  Look back through the chat history for the objective. If the latest messages report that it is
  still not working yet, keep the SAME goal — do not invent a new one. Use "" if there is no goal yet.
- "pending": the concrete things still left to do, as a short list of strings (max 5).
  Include the goal itself when it is not finished yet. Use [] when everything is done.
- "done": true only if the goal is fully achieved and nothing is left pending.

Rules:
- Insults and profanity are NOT requirements and MUST NOT appear in "task", "goal" or "pending".
- If the message mixes an insult WITH a real request: "hasRequest"=true and "task"=ONLY the request.
- IMPORTANT: if the chat has a goal and the user says the result is still not working
  ("ยังทำงานไม่ได้", "ยังไม่ได้", "ยังพัง", "ก็มันเล่นไม่ได้", "ยังไม่เสร็จ") then the goal is NOT done:
  set "hasRequest"=true, "task"=the goal, "done"=false and "pending"=[the goal].
  Do NOT set hasRequest=false for such a message.
- "hasRequest"=false ONLY for greetings, pure venting/insults, or thanks/acknowledgements.
- Do not invent scope. Do not add politeness, apologies, or explanations."#;
```

และเปลี่ยน `AFFECT_PROMPT_VERSION` เป็น `"v2"`

- [ ] **Step 5: แก้ `parse_object` / `parse_loose` ให้อ่าน field ใหม่**

ใน `parse_object` ก่อน `Some(Parsed {...})` เพิ่ม:

```rust
    // goal — ไม่มี = ว่าง (ข้อมูลเสริม)
    let goal = obj
        .get("goal")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    // pending — ไม่มี = ว่าง
    let pending: Vec<String> = obj
        .get("pending")
        .and_then(|v| v.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .take(5)
                .collect()
        })
        .unwrap_or_default();
    // done — ไม่มี = false
    let done = match obj.get("done") {
        Some(Value::Bool(b)) => *b,
        Some(Value::String(s)) => s.trim().eq_ignore_ascii_case("true"),
        _ => false,
    };
```

แล้วใส่ `goal`, `pending`, `done` ใน `Some(Parsed { ... })`

ใน `parse_loose` เพิ่มแบบเดียวกัน แต่ใช้ helper ที่มีอยู่:

```rust
    let goal = loose_string(text, "goal").unwrap_or_default().trim().to_string();
    let pending = loose_array(text, "pending");
    let done = loose_scalar(text, "done")
        .map(|d| d.trim().eq_ignore_ascii_case("true"))
        .unwrap_or(false);
```

เพิ่ม helper สำหรับ loose parse (ต่อจาก `loose_string` ในไฟล์เดียวกัน):

```rust
/// อ่าน array ของ string หลัง `"key":[...]` (loose) — เก็บเฉพาะข้อความใน quote
fn loose_array(text: &str, key: &str) -> Vec<String> {
    let Some(rest) = loose_after_key(text, key) else {
        return Vec::new();
    };
    let rest = rest.trim_start();
    let Some(rest) = rest.strip_prefix(':') else {
        return Vec::new();
    };
    let rest = rest.trim_start();
    let Some(open) = rest.find('[') else {
        return Vec::new();
    };
    let rest = &rest[open + 1..];
    let Some(close) = rest.find(']') else {
        return Vec::new();
    };
    rest[..close]
        .split(',')
        .filter_map(|part| {
            let p = part.trim();
            let p = p.strip_prefix('"').or_else(|| p.strip_prefix('\''))?;
            let p = p.strip_suffix('"').or_else(|| p.strip_suffix('\''))?;
            let p = p.trim();
            if p.is_empty() {
                None
            } else {
                Some(p.to_string())
            }
        })
        .take(5)
        .collect()
}
```

แล้วใน `parse_loose` ใช้:

```rust
    let goal = loose_string(text, "goal").unwrap_or_default().trim().to_string();
    let pending = loose_array(text, "pending");
    let done = loose_scalar(text, "done")
        .map(|d| d.trim().eq_ignore_ascii_case("true"))
        .unwrap_or(false);
```

- [ ] **Step 6: เปลี่ยนหน้าต่างประวัติที่ส่งให้ LLM**

แทนที่ `build_user_content` เดิม:

```rust
/// เนื้อหาฝั่ง user ของ request: หัวแชท + ท้ายแชท + ข้อความใหม่
/// หัว 3 + ท้าย 12 (รวม ≤ 6,000 ตัวอักษร) — เห็นทั้งจุดเริ่มและจุดล่าสุด
pub fn build_user_content(user_text: &str, history: &[(String, String)]) -> String {
    let mut s = String::from("RECENT CHAT (may be empty):\n");
    let window = ctx_window(history);
    if window.is_empty() {
        s.push_str("(none)\n");
    } else {
        for (role, content) in &window {
            s.push_str(&format!("[{role}] {}\n", clip(content, RECENT_CTX_CHARS)));
        }
    }
    s.push_str("\nNEW MESSAGE:\n");
    s.push_str(&clip(user_text, NEW_MSG_CHARS));
    s
}

/// เลือกข้อความที่ส่งให้ LLM — หัว 3 + ท้าย 12 (รวม ≤ CTX_TOTAL_CHARS)
pub fn ctx_window(history: &[(String, String)]) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = Vec::new();
    let n = history.len();
    let head_end = CTX_HEAD_MSGS.min(n);
    let tail_start = n.saturating_sub(CTX_TAIL_MSGS);
    for i in 0..head_end {
        out.push(history[i].clone());
    }
    for i in tail_start..n {
        if i < head_end {
            continue;
        }
        out.push(history[i].clone());
    }
    let mut total = 0usize;
    out.retain(|(_, c)| {
        let len = c.chars().count();
        if total + len > CTX_TOTAL_CHARS && total > 0 {
            return false;
        }
        total += len;
        true
    });
    out
}
```

และเพิ่มค่าคงที่:

```rust
/// กี่ข้อความแรกของแชทที่ส่งให้ LLM (เห็นจุดเริ่มต้น — ที่ผู้ใช้บอกเป้าหมาย)
pub const CTX_HEAD_MSGS: usize = 3;
/// กี่ข้อความท้ายสุดของแชทที่ส่งให้ LLM
pub const CTX_TAIL_MSGS: usize = 12;
/// งบตัวอักษรรวมของหน้าต่างประวัติ
pub const CTX_TOTAL_CHARS: usize = 6_000;
```

แก้ `RECENT_CTX_CHARS` จาก `200` เป็น `400`

- [ ] **Step 7: รันเทสต์ให้ผ่าน**

Run: `cargo test --lib affect_llm -- --nocapture`
Expected: PASS (ทุกเคสในไฟล์)

---

### Task 4: AFFECT v2 (JS parity)

**Files:**
- Modify: `affect-llm.js`
- Test: `test-affect-llm.js`

**Interfaces:**
- Consumes: Task 3 (ค่าคงที่ + prompt + parse)
- Produces: `affectLlm.parseResponse` คืน object ที่มี `goal`, `pending`, `done` · `affectLlm.buildUserContent` รับประวัติทั้งก้อน

- [ ] **Step 1: เพิ่มเทสต์ JS ที่จะ fail**

ใน `test-affect-llm.js` เพิ่ม:

```js
// --- v2: goal / pending / done ---
{
  const p = affectLlm.parseResponse(
    '{"tone":"frustrated","hasRequest":true,"task":"แก้เกม","goal":"สร้างเกมให้เล่นได้","pending":["เพิ่มเกมลูป"],"done":false}'
  );
  if (!p) throw new Error("parse ไม่ได้");
  if (p.goal !== "สร้างเกมให้เล่นได้") throw new Error("goal ผิด: " + p.goal);
  if (!Array.isArray(p.pending) || p.pending[0] !== "เพิ่มเกมลูป") throw new Error("pending ผิด");
  if (p.done !== false) throw new Error("done ผิด");
  console.log("PASS  parse v2: goal/pending/done");
}
{
  const p = affectLlm.parseResponse('{"tone":"neutral","hasRequest":false,"task":""}');
  if (!p) throw new Error("field เสริมขาดแล้วต้องยัง parse ได้");
  if (p.goal !== "" || p.pending.length !== 0 || p.done !== false) throw new Error("ค่า default ผิด");
  console.log("PASS  parse v2: field เสริมขาด = default");
}
{
  if (affectLlm.parseResponse('{"tone":"neutral","task":"x"}') !== null) {
    throw new Error("hasRequest ขาด = ต้อง parse ไม่ได้");
  }
  console.log("PASS  parse v2: hasRequest ขาด = ล้ม");
}
{
  const hist = [];
  for (let i = 0; i < 40; i++) hist.push(["user", "m" + i]);
  const c = affectLlm.buildUserContent("ใหม่", hist);
  if (!c.includes("m0")) throw new Error("ต้องเห็นหัวแชท");
  if (!c.includes("m39")) throw new Error("ต้องเห็นท้ายแชท");
  if (c.includes("m20")) throw new Error("ข้อความกลางไม่ต้องอยู่");
  console.log("PASS  ctx window: หัว 3 + ท้าย 12");
}
```

- [ ] **Step 2: รันเทสต์เพื่อยืนยันว่า fail**

Run: `node test-affect-llm.js`
Expected: FAIL — ยังไม่มี `goal` ในผลลัพธ์

- [ ] **Step 3: แก้ `affect-llm.js`**

- แก้ `AFFECT_PROMPT_VERSION` เป็น `"v2"`
- แก้ `AFFECT_SYSTEM` ให้เหมือน Rust **ทุกตัวอักษร**
- แก้ `RECENT_CTX_CHARS` เป็น `400` · เพิ่ม `CTX_HEAD_MSGS = 3`, `CTX_TAIL_MSGS = 12`, `CTX_TOTAL_CHARS = 6000`
- แก้ `parseResponse` ให้คืน `goal`, `pending`, `done` (ขาด = default ไม่ล้ม) และยังคงพฤติกรรม "hasRequest ขาด = ล้ม"
- แก้ `buildUserContent(userText, history)` ให้รับประวัติทั้งก้อนและเลือกหน้าต่างหัว 3 + ท้าย 12 (≤ 6,000 ตัวอักษร)

> ⚠️ **parity:** prompt ต้องเหมือน Rust เป๊ะ — คัดลอกจาก `affect_llm.rs` ที่แก้ใน Task 3 มาใส่ (ระวัง escape ให้เหมือนกัน)

- [ ] **Step 4: รันเทสต์ให้ผ่าน**

Run: `node test-affect-llm.js`
Expected: PASS ทั้งไฟล์ (เคสเดิม 30 + เคสใหม่ 4)

- [ ] **Step 5: เทียบ prompt Rust ↔ JS**

เปิดไฟล์ทั้งสองแล้วเทียบ `AFFECT_SYSTEM` ทีละบรรทัด — ต้องเหมือนกันทุกตัวอักษร

---

### Task 5: บล็อก `== PROJECT ==` + `== GOAL & PENDING ==` (Rust)

**Files:**
- Modify: `desktop/src-tauri/src/agent/affect.rs` (`focus_block` → `goal_block`)
- Modify: `desktop/src-tauri/src/agent/prompt.rs` (`build_system_prompt` — เพิ่มพารามิเตอร์ `project_block`)
- Modify: `desktop/src-tauri/src/agent/mod.rs` (ประกอบบล็อก + เรียก affect ด้วยประวัติทั้งก้อน)
- Modify: `desktop/src-tauri/src/agent/tools.rs` (`RunOptions` ไม่อยู่ที่นี่ — อยู่ `mod.rs`)
- Modify: `desktop/src-tauri/src/agent/mod.rs` (`RunOptions` เพิ่ม field `ws_name`)
- Modify: `desktop/src-tauri/src/commands.rs` (ส่ง `ws_name`)
- Modify: `desktop/src-tauri/src/lib.rs` (`QueuedRun` เพิ่ม `ws_name` + ส่งต่อ)

**Interfaces:**
- Consumes: Task 3 (`Parsed.goal`, `Parsed.pending`, `Parsed.done`)
- Produces:
  - `pub fn goal_block(goal: &str, pending: &[String], done: bool, last_user: &str) -> Option<String>`
  - `pub fn project_block(name: &str, dir: &str, files: &[String]) -> String`
  - `RunOptions.ws_name: Option<String>`

- [ ] **Step 1: เขียนเทสต์ที่จะ fail**

ใน `affect.rs` โมดูล `tests`:

```rust
#[test]
fn goal_block_lists_goal_and_pending() {
    let b = goal_block(
        "แก้เกมให้เล่นได้",
        &["เพิ่มเกมลูป".to_string(), "เชื่อมปุ่มเริ่ม".to_string()],
        false,
        "ก็มันเล่นไม่ได้",
    )
    .expect("block");
    assert!(b.contains("แก้เกมให้เล่นได้"), "{b}");
    assert!(b.contains("เพิ่มเกมลูป"), "{b}");
    assert!(b.contains("เชื่อมปุ่มเริ่ม"), "{b}");
    assert!(b.contains("ยังไม่เสร็จ"), "{b}");
    assert!(b.contains("ก็มันเล่นไม่ได้"), "{b}");
}

#[test]
fn goal_block_empty_goal_is_none() {
    assert!(goal_block("", &[], false, "สวัสดี").is_none());
}

#[test]
fn goal_block_done_has_no_pending() {
    let b = goal_block("สร้างแอป", &[], true, "ใช้ได้แล้ว").expect("block");
    assert!(b.contains("เสร็จแล้ว"), "{b}");
}
```

ใน `prompt.rs` โมดูล `tests`:

```rust
#[test]
fn project_block_says_where_we_are() {
    let b = project_block(
        "Game-Core-Engine",
        "D:\\Github\\Game-Core-Engine",
        &["reports/ (game.js, index.html)".to_string()],
    );
    assert!(b.contains("Game-Core-Engine"), "{b}");
    assert!(b.contains("Game-Core-Engine"), "{b}");
    assert!(b.contains("Never say you cannot see the project"), "{b}");
}
```

- [ ] **Step 2: รันเทสต์เพื่อยืนยันว่า fail**

Run: `cargo test --lib goal_block -- --nocapture` และ `cargo test --lib project_block -- --nocapture`
Expected: FAIL — ยังไม่มีฟังก์ชัน

- [ ] **Step 3: เพิ่ม `goal_block` ใน `affect.rs`**

```rust
/// สร้างบล็อก GOAL & PENDING (เป้าหมาย + งานที่ค้าง + สถานะ)
/// → None = ยังไม่มีเป้าหมายชัด → ไม่ต้อง inject
pub fn goal_block(goal: &str, pending: &[String], done: bool, last_user: &str) -> Option<String> {
    let g = goal.trim();
    if g.is_empty() {
        return None;
    }
    let mut b = String::from("== SESSION GOAL & PENDING WORK ==\n");
    b.push_str(&format!("- Goal: {}\n", clip(g, 300)));
    b.push_str(&format!(
        "- Status: {}\n",
        if done && pending.is_empty() {
            "เสร็จแล้ว"
        } else {
            "ยังไม่เสร็จ"
        }
    ));
    if pending.is_empty() {
        b.push_str("- Pending: (none)\n");
    } else {
        b.push_str("- Pending:\n");
        for p in pending.iter().take(5) {
            b.push_str(&format!("  {}\n", clip(p, 200)));
        }
    }
    if !last_user.trim().is_empty() {
        b.push_str(&format!(
            "- Latest message: {}\n",
            clip(last_user.trim(), 200)
        ));
    }
    b.push_str("- Continue working on the goal and the pending items above. Do NOT ask the user what you are working on or which project this is. If the goal is already satisfied, say so plainly.");
    Some(b)
}
```

- [ ] **Step 4: เพิ่ม `project_block` ใน `prompt.rs`**

```rust
/// สร้างบล็อก PROJECT (ชื่อโปรเจกต์ + โฟลเดอร์ + ไฟล์ระดับบน)
/// ให้โมเดลรู้ว่าตัวเอง "อยู่ที่ไหน" — ไม่งั้นมันจะบอกว่ามองไม่เห็นโปรเจกต์
pub fn project_block(name: &str, dir: &str, files: &[String]) -> String {
    let mut b = String::from("== PROJECT ==\n");
    b.push_str(&format!("- Name: {}\n", name));
    b.push_str(&format!("- Directory: {}\n", dir));
    if files.is_empty() {
        b.push_str("- Files at root: (none visible)\n");
    } else {
        b.push_str(&format!("- Files at root: {}\n", files.join(", ")));
    }
    b.push_str("- Every file tool is relative to this directory. You CAN read and edit these files.\n  Never say you cannot see the project, and never ask the user which project this is — it is written above.");
    b
}
```

- [ ] **Step 5: เพิ่ม `ws_name` ใน `RunOptions` และส่งค่าจาก `commands.rs` / `lib.rs`**

ใน `mod.rs` โครงสร้าง `RunOptions` เพิ่ม:

```rust
    /// ชื่อโปรเจกต์ที่แชทนี้ผูกไว้ (ไว้แสดงในบล็อก == PROJECT ==)
    pub ws_name: Option<String>,
```

ใน `commands.rs` ตรงที่สร้าง `RunOptions` เพิ่ม:

```rust
        ws_name: Some(ws_obj.name.clone()),
```

ใน `lib.rs` โครงสร้าง `QueuedRun` เพิ่ม field `ws_name: Option<String>` และตอนสร้าง `RunOptions` ใส่ค่าจาก `run.ws_name.clone()` — ถ้าเป็น `None` ให้หา workspace จาก `run.ws` แล้วใช้ `name` ของมัน

- [ ] **Step 6: ประกอบบล็อกใน `mod.rs`**

หลังบล็อก `session_focus` เดิม ให้แทนที่ด้วย:

```rust
    // บล็อกเป้าหมาย/งานค้าง — มาจาก AFFECT LLM (ถ้า LLM พัง → ใช้ regex fallback)
    let goal_block = if opts.depth == 0 {
        let last_user = prepared_history
            .iter()
            .rev()
            .find(|(role, _)| role == "user")
            .map(|(_, c)| c.clone())
            .unwrap_or_default();
        affect::goal_block(
            &user_state.goal,
            &user_state.pending,
            user_state.done,
            &last_user,
        )
    } else {
        None
    };
```

และแก้การเรียก `affect_llm::analyze` ให้ส่งประวัติทั้งก้อน:

```rust
        let recent: Vec<(String, String)> = prepared_history.clone();
```

(แทนที่การ `.rev().take(RECENT_CTX_MSGS).rev()` เดิม — การเลือกหน้าต่างย้ายไปอยู่ใน `build_user_content`)

- [ ] **Step 7: เพิ่ม field `goal`/`pending`/`done` ใน `UserState` (affect.rs) + merge**

ใน `affect.rs` โครงสร้าง `UserState` (บรรทัด ~237) เพิ่ม:

```rust
    /// เป้าหมายของแชท (มาจาก LLM — fallback เป็น anchor)
    pub goal: String,
    /// งานที่ยังค้าง
    pub pending: Vec<String>,
    /// เป้าหมายหลักเสร็จแล้วหรือยัง
    pub done: bool,
```

`UserState` **ไม่มี `Default` derive** และถูกสร้างที่เดียวใน `affect::analyze()` (บรรทัด ~502) → ต้องใส่ค่าเริ่มต้นตรงนั้นด้วย:

```rust
        goal: String::new(),
        pending: Vec::new(),
        done: false,
```

และใน `affect_llm::merge` เพิ่ม:

```rust
    if !parsed.goal.trim().is_empty() {
        state.goal = parsed.goal.trim().to_string();
    }
    state.pending = parsed.pending.clone();
    state.done = parsed.done;
```

- [ ] **Step 8: แทนที่ `focus_block` ด้วยการใช้ goal จาก LLM**

ลบการเรียก `affect::focus_block(&prepared_history)` ใน `mod.rs` แล้วแทนด้วย `goal_block` ข้างบน · ฟังก์ชัน `focus_block` เดิมใน `affect.rs` ให้เปลี่ยนเป็น fallback:

```rust
/// fallback เมื่อ LLM พัง — หา anchor ที่เป็น "งานจริง" (ข้อความผู้ใช้แรกที่ actionable)
/// (ถ้าไม่มีข้อความ actionable เลย = คืนค่าว่าง → ไม่ inject บล็อก → ไม่เดา · ปลอดภัย)
pub fn fallback_goal(prepared: &[Msg]) -> String {
    prepared
        .iter()
        .find(|(role, content)| role == "user" && analyze(content).actionable)
        .map(|(_, c)| c.clone())
        .unwrap_or_default()
}
```

และใน `mod.rs` ตรงที่ affect LLM ล้ม (branch `Err(e)`) ให้ใส่:

```rust
            Err(e) => {
                log(format!("⚠️ affect LLM ไม่สำเร็จ ({e}) → ใช้ regex"));
                user_state.goal = affect::fallback_goal(&prepared_history);
                user_state.pending = if user_state.goal.trim().is_empty() {
                    Vec::new()
                } else {
                    vec![user_state.goal.clone()]
                };
            }
```

> ต้องแน่ใจว่า branch `Ok(p)` ก็ได้ goal ด้วย — ดูโค้ด `merge()` ที่แก้ใน Step 7

- [ ] **Step 9: ใส่บล็อก `== PROJECT ==` ใน system prompt**

ใน `prompt.rs` `build_system_prompt` เพิ่มพารามิเตอร์ `project_block: Option<&str>` แล้วแทรกหลัง `system.push_str(focus)`:

```rust
    if let Some(pj) = project_block {
        system.push_str("\n\n");
        system.push_str(pj);
        logs.push("📁 project context injected (ชื่อโปรเจกต์ + โฟลเดอร์)".to_string());
    }
```

และใน `mod.rs` `build_system` เพิ่มพารามิเตอร์ `project_block: Option<&str>` แล้วส่งต่อ · สร้างค่า:

```rust
    // บล็อกโปรเจกต์ — รายการไฟล์ระดับบน (ไม่เกิน 40)
    let project_block = if opts.depth == 0 {
        let root = opts.root.clone().unwrap_or_else(|| agent.config.read().data_dir.clone());
        let name = opts.ws_name.clone().unwrap_or_else(|| {
            root.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_default()
        });
        let files = exec::list_root_entries(&root);
        Some(prompt::project_block(&name, &root.to_string_lossy(), &files))
    } else {
        None
    };
```

- [ ] **Step 10: เพิ่ม `list_root_entries` ใน `exec.rs`**

```rust
/// รายการไฟล์/โฟลเดอร์ระดับบนของโปรเจกต์ (สูงสุด 40 รายการ) — ใช้ทำบล็อก == PROJECT ==
pub fn list_root_entries(root: &Path) -> Vec<String> {
    const MAX: usize = 40;
    let Ok(read) = std::fs::read_dir(root) else {
        return Vec::new();
    };
    let mut out: Vec<String> = Vec::new();
    for entry in read.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        let Ok(ft) = entry.file_type() else { continue };
        if ft.is_symlink() {
            continue;
        }
        if ft.is_dir() && PROJECT_SKIP_DIRS.contains(&name.as_str()) {
            continue;
        }
        if name.starts_with('.') {
            continue;
        }
        out.push(name);
        if out.len() >= MAX {
            break;
        }
    }
    out.sort_by(|a, b| a.to_lowercase().cmp(&b.to_lowercase()));
    out
}
```

> ถ้า `PROJECT_SKIP_DIRS` เป็น private ให้ใช้ได้ในโมดูลเดียวกัน (ไฟล์เดียวกัน) — ถ้าอยู่คนละโมดูล ให้ทำ `pub`

- [ ] **Step 11: รันเทสต์ให้ผ่าน**

Run: `cargo test --message-format short *>&1 | Out-File ...`
Expected: `test result: ok. 136 passed; 0 failed` (129 + 3 จาก Task 1 + 4 ใหม่)

---

### Task 6: parity ฝั่ง JS ของบล็อก `PROJECT` + `GOAL & PENDING`

**Files:**
- Modify: `affect.js` (เพิ่ม `goalBlock`)
- Modify: `research-agent.js` (ประกอบบล็อก + `listRootEntries`)
- Test: `test-affect.js`

**Interfaces:**
- Consumes: Task 5 (`goal_block`, `project_block`)
- Produces: `affect.goalBlock(goal, pending, done, lastUser) -> string|null`

- [ ] **Step 1: เขียนเทสต์ JS ที่จะ fail**

ใน `test-affect.js` เพิ่ม:

```js
// --- GOAL & PENDING block ---
{
  const b = affect.goalBlock(
    "แก้เกมให้เล่นได้",
    ["เพิ่มเกมลูป", "เชื่อมปุ่มเริ่ม"],
    false,
    "ก็มันเล่นไม่ได้"
  );
  if (!b) throw new Error("ได้ block");
  if (!b.includes("แก้เกมให้เล่นได้")) throw new Error("ไม่มี goal");
  if (!b.includes("เพิ่มเกมลูป")) throw new Error("ไม่มี pending");
  if (!b.includes("ยังไม่เสร็จ")) throw new Error("ไม่มี status");
  if (!b.includes("ก็มันเล่นไม่ได้")) throw new Error("ไม่มี latest message");
  console.log("PASS  GOAL & PENDING block");
}
{
  if (affect.goalBlock("", [], false, "สวัสดี") !== null) {
    throw new Error("goal ว่างต้องได้ null");
  }
  console.log("PASS  GOAL & PENDING: goal ว่าง = null");
}
```

- [ ] **Step 2: รันเทสต์เพื่อยืนยันว่า fail**

Run: `node test-affect.js`
Expected: FAIL — `goalBlock` ยังไม่มี

- [ ] **Step 3: เพิ่ม `goalBlock` ใน `affect.js`**

คัดลอกตรรกะจาก Rust Task 5 Step 3 มาแปลงเป็น JS (ชื่อ `goalBlock`, พารามิเตอร์ `goal, pending, done, lastUser`) — ข้อความในบล็อกต้อง**เหมือนกันทุกตัวอักษร**

- [ ] **Step 4: ประกอบบล็อกใน `research-agent.js`**

- เพิ่ม `projectBlock(name, dir, files)` (คัดจาก Rust Task 5 Step 4)
- เพิ่ม `listRootEntries(root)` (คัดจาก Rust Task 5 Step 10 โดยใช้ตัวกรองเดียวกับ `toolFileList`)
- ในจุดที่เดิมเรียก `focusBlock(sessionHistory)` ให้เปลี่ยนเป็น `goalBlock(userState.goal, userState.pending, userState.done, lastUserMsg)`
- ในจุดที่เรียก `affectLlm.analyze(...)` ให้ส่งประวัติทั้งก้อน (ไม่ใช่ tail 3)
- ใส่ `projectBlock` เข้า system prompt ต่อจาก `sessionFocus` (ลำดับเดียวกับ Rust)

- [ ] **Step 5: เพิ่ม `goal`/`pending`/`done` ใน `userState` ฝั่ง JS**

ใน `affect.js` ที่ `analyze()` คืน object ให้เพิ่ม `goal: ""`, `pending: []`, `done: false` และใน `affect-llm.js` ฟังก์ชัน `merge` ให้คัดลอกค่าจาก `parsed` (เหมือน Rust Task 5 Step 7)

- [ ] **Step 6: รันเทสต์ JS ทั้งชุด**

```powershell
Set-Location D:\Github\thai-agentic
foreach($t in 'test-security-guards.js','test-playbook.js','test-evals.js','test-workspace.js','test-codemode.js','test-compress.js','test-server-mock.js','test-affect.js','test-affect-llm.js','test-skills.js','test-tier1.js','test-mock.js','test-tools.js'){ node $t }
```
Expected: ทุกชุด exit 0

---

### Task 7: loop guard — กันวน tool เดิม

**Files:**
- Modify: `desktop/src-tauri/src/agent/mod.rs` (`run_tool_calls`)
- Modify: `research-agent.js` (ฝั่ง JS)
- Test: `desktop/src-tauri/src/agent/mod.rs` (unit) + `test-tools.js`

**Interfaces:**
- Consumes: cache key เดิมใน `run_tool_calls`
- Produces: ข้อความเตือนที่แทรกท้ายผลลัพธ์เมื่อ tool+path เดิมถูกเรียก ≥ 3 ครั้งในรอบเดียว

- [ ] **Step 1: เขียนเทสต์ที่จะ fail**

เพิ่มใน `mod.rs` โมดูล `tests`:

```rust
#[test]
fn repeat_warning_appears_after_third_call() {
    let warns = crate::agent::exec::repeat_warning("file_read", "reports/index.html", 3);
    assert!(warns.contains("file_read"));
    assert!(warns.contains("reports/index.html"));
    assert!(warns.contains("Change your approach"));
    assert!(crate::agent::exec::repeat_warning("file_read", "reports/index.html", 2).is_empty());
}
```

- [ ] **Step 2: รันเทสต์เพื่อยืนยันว่า fail**

Run: `cargo test --lib repeat_warning -- --nocapture`
Expected: FAIL — ยังไม่มีฟังก์ชัน

- [ ] **Step 3: เพิ่ม `repeat_warning` ใน `exec.rs`**

```rust
/// คำเตือนเมื่อโมเดลเรียก tool เดิมกับ path เดิมซ้ำเกิน 3 ครั้งในรอบเดียว
pub fn repeat_warning(tool: &str, path: &str, count: u32) -> String {
    if count < 3 {
        return String::new();
    }
    format!(
        "\n[LOOP GUARD] You called {tool} on \"{path}\" {count} times in this run and the result did not change.\n-> Change your approach: use file_grep to find a line number, then file_read with offset, or edit the file directly."
    )
}
```

- [ ] **Step 4: นับการเรียกซ้ำใน `run_tool_calls`**

ใน `mod.rs` `run_tool_calls` เพิ่มตัวนับ (อยู่ข้าง `cache`):

```rust
    let mut call_counts: HashMap<String, u32> = HashMap::new();
```

และหลังคำนวณ `key` เดิม เพิ่ม:

```rust
        let path_for_count = args
            .get("path")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let count_key = format!("{}::{}", tc.function.name, path_for_count);
        let cnt = call_counts.entry(count_key).or_insert(0);
        *cnt += 1;
        let count = *cnt;
```

แล้วหลังได้ผลลัพธ์ของ tool ตัวนั้น ให้แทรกคำเตือน (เฉพาะ tool ที่มี `path`):

```rust
        if count >= 3 && !path_for_count.is_empty() {
            let warn = crate::agent::exec::repeat_warning(&tc.function.name, &path_for_count, count);
            if !warn.is_empty() {
                result.push_str(&warn);
            }
        }
```

> ต้องแก้ให้ถูกจุด: ผลลัพธ�ถูกเก็บใน `ToolResult { id, result }` — ใส่คำเตือนลงใน `result` ก่อนสร้าง `ToolResult`

- [ ] **Step 5: รันเทสต์ให้ผ่าน**

Run: `cargo test --lib repeat_warning -- --nocapture` → PASS

- [ ] **Step 6: ทำฝั่ง JS**

ใน `research-agent.js` ที่จุดที่เก็บผลลัพธ์ tool ในรอบเดียว ให้นับ `(name, path)` แล้วแทรกข้อความเดียวกันเมื่อ ≥ 3 ครั้ง — ข้อความต้องตรงกับ Rust ทุกตัวอักษร

- [ ] **Step 7: รันเทสต์ทั้งหมด**

Run: `cargo test` + ชุด JS ทั้งหมด → ผ่านหมด

---

### Task 8: verify ในแอปจริง + เอกสาร

**Files:**
- Create: `desktop/tools/verify-round12.mjs`
- Modify: `docs/rust-port-plan.md` (เพิ่ม §9.18)
- Modify: `README.md` (ฟีเจอร์ + รายการเทสต์)
- Modify: `AGENT-ROADMAP.md` (ติ๊กรอบ 12)
- Modify: `desktop/tools/pack-deliverable.ps1` (เพิ่มไฟล์ใหม่เข้าแพ็ค)

**Interfaces:**
- Consumes: ทุกอย่างจาก Task 1-7
- Produces: `desktop/tools/verify-round12.mjs` + เอกสารที่อัปเดต

- [ ] **Step 1: เขียน `desktop/tools/verify-round12.mjs`**

ใช้โครงสร้างเดียวกับ `verify-round11.mjs` (spawn แอป + CDP + `window.__thaiStore` + `window.__r11`-style helper) แต่ตรวจ 4 อย่าง:

1. **settings** — มี `affectModel` (เหมือนรอบ 11) · คืนค่าเดิมท้าย
2. **GOAL & PENDING ถูก inject** — สร้างแชททดสอบ → ส่ง "สร้างแอปเกมง่ายๆ ให้ฉัน" → ตรวจว่า log มี `session focus injected` และคำตอบอ้างถึงงานที่ถูกต้อง (ไม่ใช่คำบ่นแรก)
3. **"ยังทำงานไม่ได้" → ทำต่อ ไม่ถามกลับ** — ส่ง "ยังทำงานไม่ได้" → ตรวจ log มี `มีคำขอ=yes` และมีการเรียก tool (`Model requests:`) และคำตอบ **ไม่** ถามว่า "อยู่โปรเจกต์ไหน"
4. **file_read แบ่งหน้า** — สร้างไฟล์ ~50KB ใน workspace ทดสอบ (`ws-default` → `<data_dir>/general/`) → สั่งให้อ่านช่วงกลาง → ตรวจ log มี `file_read` ที่มี `offset` และผลลัพธ์ไม่ใช่หัวไฟล์ซ้ำ

ท้ายสคริปต์: ลบแชทที่สคริปต์สร้าง · ลบไฟล์ทดสอบ · คืน settings เดิม

- [ ] **Step 2: build + ติดตั้งจริง**

```powershell
$ErrorActionPreference='Continue'
Set-Location D:\Github\thai-agentic\desktop
npx.cmd tauri build *>&1 | Out-File -FilePath 'D:\Github\thai-agentic\desktop\tauri-build.log' -Encoding utf8
Get-Process -Name 'thai-agentic' -ErrorAction SilentlyContinue | Stop-Process -Force
$ins = "D:\Github\thai-agentic\desktop\src-tauri\target\release\bundle\nsis\Thai Agentic_0.1.0_x64-setup.exe"
Start-Process -FilePath $ins -ArgumentList "/S" -Wait
```
Expected: `Finished 2 bundles` · exe ติดตั้งที่ `%LOCALAPPDATA%\Thai Agentic`

> หมายเหตุ: Tauri patch exe ทับตอนทำ NSIS แล้ว MSI patch ทับอีกที → hash ของ `target\release\thai-agentic.exe` กับตัวที่ติดตั้ง **ต่างกันเสมอ** เป็นเรื่องปกติ ไม่ใช่บั๊ก

- [ ] **Step 3: รัน verify**

```powershell
Set-Location D:\Github\thai-agentic\desktop
node tools\verify-round12.mjs --port 9441 2>&1 | Tee-Object -FilePath D:\Github\thai-agentic\desktop\r12-verify.log
```
Expected: ผ่านทุกข้อ (0 ไม่ผ่าน)

- [ ] **Step 4: อัปเดตเอกสาร**

- `docs/rust-port-plan.md` — เพิ่ม §9.18 พร้อมตาราง "อะไรเปลี่ยน / ไฟล์ / ผลทดสอบ" และคำสั่งตรวจงาน
- `README.md` — เพิ่มบรรทัดฟีเจอร์ "🧭 agent รู้ที่อยู่ + เป้าหมาย + งานค้าง" และเพิ่ม `node test-tools.js` / verify script ในรายการเทสต์
- `AGENT-ROADMAP.md` — เพิ่ม `- [x] **Agent context awareness**` พร้อมรายละเอียด
- `desktop/tools/pack-deliverable.ps1` — เพิ่ม `docs\superpowers\specs\2026-11-28-agent-context-awareness-design.md` และ `desktop\tools\dump-chats.mjs` + `desktop\tools\verify-round12.mjs` (อยู่ใน `desktop\tools` แล้ว ถ้ามีอยู่ใน include)

- [ ] **Step 5: แพ็ค zip**

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File D:\Github\thai-agentic\desktop\tools\pack-deliverable.ps1
```
Expected: `zip: ...  ~0.9 MB  files=...`

- [ ] **Step 6: รายงานผล + รอผู้ใช้สั่ง commit**

สรุป: อะไรเปลี่ยน · ผลทดสอบ (cargo test / JS / verify) · ไฟล์ที่ส่งมอบ · **ยังไม่ commit จนกว่าผู้ใช้สั่ง**
