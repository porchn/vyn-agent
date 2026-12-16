# Plan — Round #15 เฟส 1: Main/Sub Delegation (main สั่งงานชิ้นเล็ก · sub ลงมือ · main ตรวจ)

> สเปก: `docs/superpowers/specs/2026-12-08-main-sub-delegation-design.md` (เวอร์ชัน 2)
> เป้าหมาย: main agent ตัดงานเป็นชิ้นเล็กที่ตรวจได้ → มอบ sub-agent (context สะอาด) → ตรวจด้วยชั้นเครื่องก่อน (main ไม่เสียโทเคน) → รวมเข้างานหลัก → สรุปเทียบแผน
> ขอบเขตรอบนี้ = **เฟส 1** เท่านั้น (ไม่ขนาน · ไม่ auto-revert · ไม่มีโมเดลคู่งานแยก)

## Global Constraints

- **parity บังคับ**: ทุกข้อความ/ค่า/พฤติกรรมต้องเหมือนกันระหว่าง Rust (`desktop/src-tauri/src/**`) กับ JS (`research-agent.js`, `server.js`, `ui.html`)
- **event contract ห้ามเปลี่ยน**: `log / answer / answer-delta / answer-reset / error / run / plan / queued` + `runId` — ใช้ `log` เดิมทั้งหมด
- **ห้ามแตะ `.env` / ไฟล์ key** (`.openrouter_key`) — อ่าน debug ได้ ห้ามพิมพ์ค่า
- **AFFECT ยังใช้โมเดลหลักเสมอ** — รอบนี้ไม่แตะ
- **Rust tool count ต้องเท่ากับ JS**: code 14 → 15 · research 12 → 13 · sub 6 → 7 (เพิ่ม `task_verify` 1 ตัว)
- **Windows/PowerShell 5.1**: ห้ามใช้ `&&` · ใช้ `$ErrorActionPreference='Continue'` + `*>&1 | Out-File` · สคริปต์ `.ps1` ต้อง ASCII ล้วน
- **ห้ามใช้ `Get-Content -Raw` + `Set-Content`** กับไฟล์ภาษาไทย → ใช้ tool `edit`/`write` หรือ node `fs.readFileSync/writeFileSync` (utf8)
- **ลบไฟล์**: `rm -- "<path>"` คำสั่งเดี่ยว ห้ามต่อท้าย pipe/คำสั่งอื่น
- **`git commit -m ""` (ว่าง) ห้ามใส่** — git จะกิน argument ถัดไปเป็น pathspec
- **ไฟล์ `docs/sub-agent-prompt-exp.txt.txt` เป็นของโปรเจกต์อื่น → ห้าม commit**
- **commit + push ทุกรอบ** (ผู้ใช้อนุมัติไว้ตั้งแต่รอบ 9–15) · ทำบน `main`
- **ตรวจงานจริงก่อนบอกว่าเสร็จ**: cargo test · JS 13 ชุด · tsc · parity · build + ติดตั้ง · verify บนแอปจริง
- **สคริปต์ทดสอบห้ามแตะแชทผู้ใช้** (มี 5 แชท) — แตะเฉพาะแชทที่สคริปต์สร้างเอง แล้วลบทิ้ง

## ข้อค้นพบสำคัญระหว่างเขียนแผน (เพิ่มงาน)

> **Rust ยังไม่มี sub-agent ที่ใช้งานได้เลย**
> `agent/mod.rs:1033` มี `run_subagent()` แต่ **ไม่มีที่ไหนเรียก** และ `exec.rs:264` ให้ `research_subagent` ตอบว่า *"sub-agent ต้องถูกเรียกจาก agent loop"* เสมอ
> → แอปเดสก์ท็อป (Rust) เรียก sub-agent ไม่ได้เลย ส่วน JS (เวอร์ชันเดิม) ทำได้
> → **เฟส 1 ต้อง implement dispatch ฝั่ง Rust ใหม่** ไม่ใช่แค่ขยายของเดิม (งานเพิ่ม ~1 ไฟล์ + logic ใน `mod.rs`)

---

## Task 1 — Fixture + baseline (วัดก่อนแก้โค้ด)

**Files:**
- Create: `desktop/tools/fixtures/delegate-demo/` — โปรเจกต์ทดสอบเล็ก (ไฟล์จริง 3–4 ไฟล์ + บั๊ก 1 + ฟังก์ชันที่ยังไม่มี)
- Create: `desktop/tools/verify-round15.mjs` — สคริปต์วัด 4 ตัวเลขต่อ fixture บนแอปจริง (CDP) + เขียนผลลง `desktop/r15-quality.json`
- Test: เอง (สคริปต์คือตัวทดสอบ)

**Interfaces:**
- Produces: `desktop/r15-quality.json` = `{ baseline: {F1:{},F2:{},F3:{}}, after: {...} }` · แต่ละรายการ = `{pass, calls, tokens, ms}`

- [ ] **Step 1: สร้าง fixture โปรเจกต์**
  `desktop/tools/fixtures/delegate-demo/` ต้องมี:
  - `README.md` — บอกว่าเป็น fixture ของ agent ห้ามแก้นอก scope
  - `src/calc.js` — มีบั๊กจริง 1 จุด (`add()` คืนค่าผิด) + จุดที่จะเป็นเกณฑ์ผ่าน (`normalize()`)
  - `src/greet.js` — ยังไม่มีฟังก์ชัน `greetUser` (เกณฑ์ของ F2 = ต้องมี `greetUser` ที่ export)
  - `src/notes.txt` — ข้อความตัวอย่างสำหรับ F3 (ต้องชี้ path ถูก)

- [ ] **Step 2: เขียน `verify-round15.mjs`**
  ต้องทำ 4 อย่าง:
  1. ลงทะเบียน fixture เป็น workspace (ใช้ `store.addWorkspace` ผ่าน CDP เหมือน `verify-round13.mjs` — ดูไฟล์นั้นเป็นต้นแบบ) · **ห้าม** แตะแชทผู้ใช้
  2. สร้างแชทใหม่หลังสลับ workspace → ส่ง 3 งาน (F1/F2/F3) ทีละแชท
  3. เก็บตัวเลขจาก log: จำนวน LLM call (`⛁ ~N tok in` นับครั้ง) · token รวม · เวลา · ผ่าน/ไม่ผ่าน (ตรวจไฟล์หลังรันตามเกณฑ์)
  4. ลบแชทที่สคริปต์สร้าง + คืน registry/settings เดิม

  เกณฑ์ผ่านแต่ละ fixture (เขียนเป็นฟังก์ชัน `checkFixture(id, root)`):
  - F1: `require('./src/calc.js').add(2,3) === 5` และ diff ของไฟล์อื่นนอก `src/calc.js` ว่าง
  - F2: `grep -q "greetUser" src/greet.js` และไฟล์อื่นนอก `src/greet.js` ไม่ถูกแตะ
  - F3: คำตอบมีคำว่า `notes.txt` (path ถูก) และไม่มีคำว่า "ไม่พบ"

- [ ] **Step 3: รันเป็น baseline (ก่อนแก้โค้ด)**
  ```powershell
  Set-Location D:\Github\thai-agentic\desktop
  node tools\verify-round15.mjs --port 9446 --phase baseline *>&1 | Tee-Object -FilePath D:\Github\thai-agentic\desktop\r15-baseline.log
  ```
  Expected: `r15-quality.json` มี `baseline.F1/F2/F3` ครบ (ค่าผ่านอาจเป็น true เพราะ main ทำเองได้ — นั่นถือเป็นเกณฑ์เทียบ)

- [ ] **Step 4: commit**
  ```powershell
  git -C D:\Github\thai-agentic add -- desktop/tools/fixtures desktop/tools/verify-round15.mjs
  git -C D:\Github\thai-agentic commit -m "test: round 15 fixtures + quality baseline script"
  ```

---

## Task 2 — โมดูลใหม่ `agent/delegate.rs` (Rust)

**Files:**
- Create: `desktop/src-tauri/src/agent/delegate.rs`
- Modify: `desktop/src-tauri/src/agent/mod.rs` (เพิ่ม `pub mod delegate;`)

**Interfaces:**
- Produces:
  ```rust
  pub enum AcceptCheck { FileExists { path: String }, FileContains { path: String, text: String }, FileNotContains { path: String, text: String } }
  pub fn parse_accept(spec: &str) -> Option<AcceptCheck>;
  pub fn check_scope(rel_path: &str, scope: &[String]) -> bool;
  pub fn run_machine_check(root: &Path, checks: &[AcceptCheck]) -> (Vec<String>, Vec<String>); // (passed, failed)
  pub struct Delegated { pub id: String, pub accept: Vec<String>, pub scope: Vec<String>,
                        pub status: VerifyStatus, pub retries: u8, pub checkpoint: Option<String> }
  pub enum VerifyStatus { Open, Passed, Failed, Escalated }
  pub fn build_report(id:&str, summary:&str, changes:&[String], passed:&[String], failed:&[String], notes:&str) -> String; // JSON
  ```
  ทุกฟังก์ชันมี unit test ในไฟล์เดียวกัน

- [ ] **Step 1: เขียนเทสต์ก่อน (fail)**

  ใน `delegate.rs` เขียน `#[cfg(test)] mod tests`:
  ```rust
  #[test]
  fn parses_accept_forms() {
      assert!(matches!(parse_accept("file:src/a.rs exists"), Some(AcceptCheck::FileExists { .. })));
      assert!(matches!(parse_accept("file:src/a.rs contains:fn parse"), Some(AcceptCheck::FileContains { .. })));
      assert!(matches!(parse_accept("file:src/a.rs not-contains:XXX"), Some(AcceptCheck::FileNotContains { .. })));
      assert!(parse_accept("งานนี้ดีแล้ว").is_none());
  }
  #[test]
  fn scope_blocks_other_files() {
      let scope = vec!["src/a.rs".to_string()];
      assert!(check_scope("src/a.rs", &scope));
      assert!(!check_scope("src/b.rs", &scope));
      assert!(!check_scope("../outside.rs", &scope));
  }
  #[test]
  fn machine_check_reports_pass_and_fail() { /* เขียนไฟล์ชั่วคราวใน temp dir → ตรวจ contains/exists/not-contains */ }
  ```

- [ ] **Step 2: รันเทสต์ให้ fail**
  ```powershell
  $env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"
  Set-Location D:\Github\thai-agentic\desktop\src-tauri
  cargo test --message-format short delegate *>&1 | Out-File -FilePath D:\Github\thai-agentic\desktop\cargo-test.log -Encoding utf8
  ```
  Expected: error — `cannot find function parse_accept` / ไม่มีโมดูล

- [ ] **Step 3: เขียน implementation**
  - `parse_accept`: แยกด้วย `:` — รูปแบบ `file:<path> exists` / `file:<path> contains:<text>` / `file:<path> not-contains:<text>`; ถ้าไม่ตรงรูปแบบ → `None` (→ ไม่ machine-checkable → ต้องให้ main ตัดสิน)
  - `check_scope`: normalize path (`\` → `/`, ตัด `./`), เทียบกับ scope แบบ exact หรือขึ้นต้นด้วย `scope/` + ปฏิเสธ path ที่มี `..`
  - `run_machine_check`: อ่านไฟล์ด้วย `std::fs::read_to_string` (ignore error → treat เป็น fail), คืนรายการข้อความที่ผ่าน/ไม่ผ่าน
  - `build_report`: `serde_json::json!` → string (compact)

- [ ] **Step 4: รันเทสต์ให้ผ่าน**
  คำสั่งเดิม → Expected: `test result: ok` ทั้ง 3 เคส

- [ ] **Step 5: commit**
  ```powershell
  git -C D:\Github\thai-agentic add -- desktop/src-tauri/src/agent/delegate.rs desktop/src-tauri/src/agent/mod.rs
  git -C D:\Github\thai-agentic commit -m "feat(agent): delegate module - accept parsing, scope check, machine verify"
  ```

---

## Task 3 — Prompt 2 ชุด (Rust)

**Files:**
- Modify: `desktop/src-tauri/src/agent/prompt.rs` (เพิ่ม `DELEGATE_RULES`, `SUB_SYSTEM_PROMPT`)
- Modify: `desktop/src-tauri/src/agent/prompt.rs::build_system_prompt` (เพิ่มพารามิเตอร์ `delegate: bool` → ต่อท้าย `DELEGATE_RULES`)

**Interfaces:**
- Produces: `pub const DELEGATE_RULES: &str` · `pub const SUB_SYSTEM_PROMPT: &str` · `build_system_prompt(..., delegate: bool)` (เพิ่มพารามิเตอร์ท้ายสุด)

- [ ] **Step 1: เพิ่ม `DELEGATE_RULES`** — ข้อความตามสเปก §5.1 **คำต่อคำ** (ต้องตรงกับ JS ใน Task 8)
- [ ] **Step 2: เพิ่ม `SUB_SYSTEM_PROMPT`** — ข้อความตามสเปก §5.2 (research prompt + กฎคู่งาน)
- [ ] **Step 3: ต่อ `DELEGATE_RULES` ใน `build_system_prompt`**
  ```rust
  if delegate {
      system.push_str(DELEGATE_RULES);
      logs.push("🧩 delegation เปิด — main อาจแตกงานแล้วมอบให้ sub-agent".to_string());
  }
  ```
- [ ] **Step 4: เทสต์ parity ใน `prompt.rs`**
  ```rust
  #[test]
  fn delegate_rules_present() { assert!(DELEGATE_RULES.contains("research_subagent")); assert!(DELEGATE_RULES.contains("task_verify")); }
  #[test]
  fn sub_system_has_worker_rules() { assert!(SUB_SYSTEM_PROMPT.contains("SUB-AGENT RULES")); assert!(SUB_SYSTEM_PROMPT.contains("scope")); }
  ```
- [ ] **Step 5: cargo test → commit**
  ```powershell
  git -C D:\Github\thai-agentic add -- desktop/src-tauri/src/agent/prompt.rs
  git -C D:\Github\thai-agentic commit -m "feat(agent): delegation + worker system prompts"
  ```

---

## Task 4 — Tool specs (Rust)

**Files:**
- Modify: `desktop/src-tauri/src/agent/tools.rs`

**Interfaces:**
- Produces: `research_subagent` spec ใหม่ (params: brief, goal, scope, accept) · `task_verify` spec ใหม่ · sub tools มี `file_edit`

- [ ] **Step 1: แก้ spec ของ `research_subagent`**
  ```rust
  spec(
      "research_subagent",
      "Delegate ONE small, self-contained task to a clean sub-agent. Use rarely.",
      json!({
          "brief": { "type": "string", "description": "self-contained brief (goal, files, expected output, what NOT to do)" },
          "goal": { "type": "string", "description": "the chat goal this task belongs to" },
          "scope": { "type": "array", "items": { "type": "string" }, "description": "files the sub-agent may edit" },
          "accept": { "type": "array", "items": { "type": "string" }, "description": "pass criteria: file:<path> exists | file:<path> contains:<text> | file:<path> not-contains:<text>" }
      }),
      &["brief"],
  )
  ```
- [ ] **Step 2: เพิ่ม spec `task_verify`**
  ```rust
  spec(
      "task_verify",
      "Close ONE delegated task: pass | fail | escalate. Evidence must be file:line.",
      json!({
          "id": { "type": "string" },
          "result": { "type": "string", "description": "pass | fail | escalate" },
          "reason": { "type": "string" },
          "evidence": { "type": "array", "items": { "type": "string" } }
      }),
      &["id", "result"],
  )
  ```
  และใส่ใน `base_specs()` (โมเดลหลักเท่านั้น)
- [ ] **Step 3: ให้ sub ได้ `file_edit`**
  ใน `get_tools()` → สร้าง helper:
  ```rust
  pub fn subagent_specs() -> Vec<Value> {
      let mut out = base_specs();
      out.extend(project_read_specs());
      out.extend(code_specs()); // มี file_edit
      out.retain(|t| {
          let n = t.pointer("/function/name").and_then(|v| v.as_str()).unwrap_or("");
          !SUBAGENT_EXCLUDE.contains(&n)
      });
      out
  }
  ```
  (SUBAGENT_EXCLUDE คงเดิม → sub ไม่ได้ file_write/js_eval/memory_*/research_subagent แต่ได้ file_edit)
- [ ] **Step 4: เทสต์**
  ```rust
  #[test]
  fn subagent_has_file_edit_but_not_write() {
      let names: Vec<String> = subagent_specs().iter().filter_map(|t| t.pointer("/function/name").and_then(|v| v.as_str()).map(String::from)).collect();
      assert!(names.contains(&"file_edit".to_string()));
      assert!(!names.contains(&"file_write".to_string()));
      assert!(!names.contains(&"research_subagent".to_string()));
  }
  #[test]
  fn task_verify_only_for_main() {
      let main_names: Vec<String> = get_tools("code", &ToolOptions::default(), &[]).iter().filter_map(|t| t.pointer("/function/name").and_then(|v| v.as_str()).map(String::from)).collect();
      let sub_names: Vec<String> = subagent_specs().iter().filter_map(|t| t.pointer("/function/name").and_then(|v| v.as_str()).map(String::from)).collect();
      assert!(main_names.contains(&"task_verify".to_string()));
      assert!(!sub_names.contains(&"task_verify".to_string()));
  }
  ```
- [ ] **Step 5: cargo test → commit**
  ```powershell
  git -C D:\Github\thai-agentic add -- desktop/src-tauri/src/agent/tools.rs
  git -C D:\Github\thai-agentic commit -m "feat(agent): delegation tool specs - subagent brief/scope/accept + task_verify"
  ```

---

## Task 5 — Scope enforcement (Rust)

**Files:**
- Modify: `desktop/src-tauri/src/agent/exec.rs` (`ToolCtx` + `tool_file_edit`)
- Modify: `desktop/src-tauri/src/agent/mod.rs` (สร้าง `ToolCtx` → ใส่ `scope`)

**Interfaces:**
- Produces: `ToolCtx.scope: Option<Vec<String>>` · `tool_file_edit` คืน error เมื่อ path นอก scope

- [ ] **Step 1: เพิ่มฟิลด์ใน `ToolCtx`**
  ```rust
  /// ขอบเขตไฟล์ที่ sub-agent แก้ได้ (None = ไม่จำกัด)
  pub scope: Option<Vec<String>>,
  ```
- [ ] **Step 2: เช็ค scope ใน `tool_file_edit`** (ก่อนเขียนไฟล์)
  ```rust
  if let Some(scope) = &ctx.scope {
      if !delegate::check_scope(rel, scope) {
          return Err(AppError::msg(format!(
              "scope violation: {rel} is outside the delegated scope ({})",
              scope.join(", ")
          )));
      }
  }
  ```
- [ ] **Step 3: ใส่ scope ตอนสร้าง `ToolCtx` ใน `mod.rs`**
  ```rust
  scope: opts.scope.clone(),
  ```
- [ ] **Step 4: เทสต์** — ใน `exec.rs` (unit test ต้องเขียน `ToolCtx` เองยาก → ให้ทดสอบผ่าน `delegate::check_scope` ใน Task 2 แล้ว + เพิ่ม integration test ใน Task 6)
- [ ] **Step 5: cargo test → commit**
  ```powershell
  git -C D:\Github\thai-agentic add -- desktop/src-tauri/src/agent/exec.rs desktop/src-tauri/src/agent/mod.rs
  git -C D:\Github\thai-agentic commit -m "feat(agent): scope enforcement for delegated file edits"
  ```

---

## Task 6 — Dispatch + state + gate (Rust) — หัวใจของเฟส 1

**Files:**
- Modify: `desktop/src-tauri/src/agent/mod.rs`

**Interfaces:**
- Produces:
  ```rust
  // RunOptions
  pub delegate: bool,                       // เปิดโหมดมอบงานย่อย
  pub scope: Option<Vec<String>>,           // ขอบเขตไฟล์ของ sub-agent ปัจจุบัน
  pub delegated: Arc<parking_lot::Mutex<Vec<delegate::Delegated>>>, // งานที่มอบหมดใน run นี้
  ```
  + handler `research_subagent` (ใน `run_tool_calls`) + handler `task_verify` + gate ใน `agent_loop`

- [ ] **Step 1: เพิ่มฟิลด์ใน `RunOptions` + `Default`**
  ```rust
  delegate: false,
  scope: None,
  delegated: Arc::new(parking_lot::Mutex::new(Vec::new())),
  ```
  (`RunOptions` ต้อง derive Clone-safe → `Arc<Mutex<..>>` ใช้ได้)

- [ ] **Step 2: implement `run_subagent` ใหม่ (รับ SubTask)**
  ```rust
  pub async fn run_subagent(
      agent: &Agent,
      task: &delegate::SubTask,
      opts: &RunOptions,
      emit: &EventSink,
  ) -> Result<(String, Option<String>)>   // (report_text, checkpoint_id)
  ```
  - `sub_opts.scope = Some(task.scope.clone())`
  - `sub_opts.tools = Some(tools::subagent_specs())`
  - `sub_opts.max_steps = 5`
  - `sub_opts.mode = "research"`
  - system prompt ของ sub ต้องเป็น `prompt::SUB_SYSTEM_PROMPT` → เพิ่มพารามิเตอร์ `worker_system: bool` ใน `RunOptions` แล้วใน `build_system`:
    ```rust
    if opts.depth != 0 {
        return (if opts.worker_system { prompt::SUB_SYSTEM_PROMPT.to_string() } else { prompt::SYSTEM_PROMPT.to_string() }, Vec::new());
    }
    ```
  - คืนค่า: report + checkpoint id ของไฟล์ที่ sub แก้ (ดึงจาก `checkpoint_before` ที่ถูกเรียกใน `run_tool_calls` — ให้เก็บ id ล่าสุดใน `RunOptions.last_checkpoint: Arc<Mutex<Option<String>>>`)

- [ ] **Step 3: จับ `research_subagent` ใน `run_tool_calls`** (ก่อน `exec::run_tool`)
  ```rust
  if name == "research_subagent" {
      // parse args → delegate::SubTask
      // ตรวจ scope ซ้ำระหว่างงาน → log เตือน
      // เรียก run_subagent → ได้ report + checkpoint
      // รัน machine check (delegate::run_machine_check) → ถ้าผ่านทั้งหมด → status = Passed
      // ถ้าไม่ผ่าน → status = Open (ให้ main ตัดสินด้วย task_verify)
      // push ลง opts.delegated
      // คืน report เป็น tool result
  }
  ```
- [ ] **Step 4: จับ `task_verify`**
  ```rust
  if name == "task_verify" {
      let id = args["id"]; let result = args["result"]; // pass | fail | escalate
      // หา task ใน opts.delegated → อัปเดต status
      // fail → ถ้า retries < 1 → คืน "retry ได้ 1 ครั้ง" (status = Open) · เกิน → status = Escalated + บังคับ re-plan
      // คืนข้อความยืนยัน
  }
  ```
- [ ] **Step 5: gate ใน `agent_loop`**
  จุดที่ loop จะจบรอบ (โมเดลคืน content ไม่มี tool call) → ก่อนจบ:
  ```rust
  let open: Vec<String> = opts.delegated.lock().iter()
      .filter(|d| d.status == delegate::VerifyStatus::Open)
      .map(|d| d.id.clone()).collect();
  if !open.is_empty() {
      // ส่งข้อความกลับเข้า messages → ให้โมเดลตรวจต่อ
      messages.push(json!({"role":"user","content": format!(
          "ยังตรวจงานที่มอบหมดไม่ครบ: {}\n- ตรวจงานที่ไม่ผ่านด้วย task_verify (pass | fail | escalate)\n- escalate เมื่อผ่านไม่ได้ใน 1 รอบ → ระบุว่าจะปรับแผนอย่างไร", open.join(", ")
      )}));
      continue; // ไม่จบรอบ
  }
  ```
- [ ] **Step 6: เทสต์ integration ใน `mod.rs`**
  ```rust
  #[test]
  fn delegated_task_lifecycle() {
      let mut d = delegate::Delegated::new("t1", vec!["file:a.rs exists".into()], vec!["a.rs".into()]);
      assert_eq!(d.status, delegate::VerifyStatus::Open);
      d.status = delegate::VerifyStatus::Passed;
      assert_eq!(d.status, delegate::VerifyStatus::Passed);
  }
  ```
- [ ] **Step 7: cargo test → commit**
  ```powershell
  git -C D:\Github\thai-agentic add -- desktop/src-tauri/src/agent/mod.rs
  git -C D:\Github\thai-agentic commit -m "feat(agent): dispatch research_subagent, task_verify, delegation gate"
  ```

---

## Task 7 — เปิด/ปิดฟีเจอร์ (Rust)

**Files:**
- Modify: `desktop/src-tauri/src/commands.rs` (`ask` + `QueuedRun`)
- Modify: `desktop/src-tauri/src/lib.rs` (`QueuedRun`)
- Modify: `desktop/src-tauri/src/config.rs` (`AGENT_NO_DELEGATION`)

**Interfaces:**
- Produces: `ask(..., delegate: Option<bool>)` · `QueuedRun.delegate: Option<bool>` · `config::delegation_off() -> bool`

- [ ] **Step 1: `config.rs`**
  ```rust
  /// สวิตช์จาก env — ปิดฟีเจอร์มอบงานย่อย
  pub fn delegation_off() -> bool {
      std::env::var("AGENT_NO_DELEGATION").as_deref() == Ok("1")
  }
  ```
- [ ] **Step 2: `lib.rs`** → `pub delegate: Option<bool>,` ใน `QueuedRun`
- [ ] **Step 3: `commands.rs`** → เพิ่มพารามิเตอร์ `delegate: Option<bool>` ใน `ask` → `QueuedRun { delegate: Some(use_delegate), .. }` โดย `use_delegate = delegate.unwrap_or(true) && !config::delegation_off()`
- [ ] **Step 4: ส่งต่อใน `run_task`** → `RunOptions { delegate: run.delegate.unwrap_or(false), .. }`
- [ ] **Step 5: cargo test → commit**
  ```powershell
  git -C D:\Github\thai-agentic add -- desktop/src-tauri/src/commands.rs desktop/src-tauri/src/lib.rs desktop/src-tauri/src/config.rs
  git -C D:\Github\thai-agentic commit -m "feat: delegation toggle plumbing (ask -> QueuedRun -> RunOptions)"
  ```

---

## Task 8 — ฝั่ง JS (parity)

**Files:**
- Modify: `research-agent.js`

**Interfaces:**
- ต้องตรงกับ Rust ทุกจุด: prompt คำต่อคำ · ชื่อ tool · ข้อความ log · รูปแบบ report

- [ ] **Step 1: prompt 2 ชุด** — `DELEGATE_RULES` + `SUB_SYSTEM_PROMPT` **คัดลอกจาก Rust ตรง ๆ** (copy จาก `prompt.rs`)
- [ ] **Step 2: `SUBAGENT_TOOLS` + file_edit**
  ```js
  const SUBAGENT_TOOLS = [...TOOL_SPECS, ...PROJECT_READ_TOOLS, ...CODE_TOOLS]
    .filter((t) => !SUBAGENT_EXCLUDE.has(t.function.name));
  ```
  (CODE_TOOLS มี file_edit · SUBAGENT_EXCLUDE เดิมตัด file_write/js_eval/memory_*/research_subagent)
- [ ] **Step 3: helper ฝั่ง JS** (คู่ `delegate.rs`)
  ```js
  function parseAccept(spec) { /* file:X exists | file:X contains:T | file:X not-contains:T → null */ }
  function checkScope(rel, scope) { /* path นอก scope → false */ }
  function runMachineCheck(root, accept) { /* คืน {passed:[], failed:[]} */ }
  function buildReport(id, summary, changes, passed, failed, notes) { /* JSON */ }
  ```
- [ ] **Step 4: `runSubagent(task, ctx)`** → รับ `{brief, goal, scope, accept}` · ส่ง `scope` + `workerSystem` ลง `agentLoop` · คืน report
- [ ] **Step 5: `toolFileEdit` scope check**
  ```js
  if (ctx?.scope && !checkScope(rel, ctx.scope)) {
    throw new Error(`scope violation: ${rel} is outside the delegated scope (${ctx.scope.join(", ")})`);
  }
  ```
- [ ] **Step 6: `checkpointBefore` เปิดให้ depth>0** → ลบเงื่อนไข `ctx.depth !== 0` (ให้ตรงกับ Rust ที่ snapshot ทุก depth)
- [ ] **Step 7: state + gate ใน `agentLoopCore`**
  - `ctx.delegated = []` · `ctx.scope = opts.scope || null`
  - จับ `research_subagent` ใน `runTool` → เรียก sub → machine check → อัปเดต state → คืน report
  - จับ `task_verify` → อัปเดต state
  - gate: ก่อนจบรอบ ถ้ามี task ที่ยัง Open → ต่อข้อความกลับเข้า `messages` แล้ววนต่อ
- [ ] **Step 8: `agentLoopCore` รับ option ใหม่** `delegate` (bool) และ `scope` (array|null) · และถ้า `delegate` → `system += DELEGATE_RULES`
- [ ] **Step 9: export ของใหม่** เพิ่มใน `module.exports`: `DELEGATE_RULES`, `SUB_SYSTEM_PROMPT`, `parseAccept`, `checkScope`, `runMachineCheck`
- [ ] **Step 10: เทสต์ JS** — เพิ่มเคสใน `test-tools.js` (parseAccept/checkScope/runMachineCheck) และ `test-tier1.js` (gate ไม่จบรอบถ้ายังมี task Open)
- [ ] **Step 11: รัน JS ทั้งหมด → commit**
  ```powershell
  Set-Location D:\Github\thai-agentic
  foreach($t in 'test-security-guards.js','test-playbook.js','test-evals.js','test-workspace.js','test-codemode.js','test-compress.js','test-server-mock.js','test-affect.js','test-affect-llm.js','test-skills.js','test-tier1.js','test-mock.js','test-tools.js'){ node $t *>&1 | Out-Null; Write-Host ("{0,-24} exit={1}" -f $t, $LASTEXITCODE) }
  git -C D:\Github\thai-agentic add -- research-agent.js test-tools.js test-tier1.js
  git -C D:\Github\thai-agentic commit -m "feat(js): delegation parity - subagent scope/accept, task_verify, gate"
  ```

---

## Task 9 — JS server + ui.html

**Files:**
- Modify: `server.js` (parse `delegate` → ส่งเข้า `agentLoop`)
- Modify: `ui.html` (toggle + payload)

- [ ] **Step 1: `server.js`** → ใน `runTask`: `const useDelegate = parsed.delegate !== false;` → ส่ง `delegate: useDelegate` เข้า `agentLoop`
- [ ] **Step 2: `ui.html`** → เพิ่ม checkbox/ปุ่ม "มอบงานย่อย" ใน `.composer-actions` + ส่ง `delegate` ใน payload ของ `run()`
- [ ] **Step 3: เทสต์** → `node test-server-mock.js` ผ่าน
- [ ] **Step 4: commit**
  ```powershell
  git -C D:\Github\thai-agentic add -- server.js ui.html
  git -C D:\Github\thai-agentic commit -m "feat(js): delegation toggle in server + legacy UI"
  ```

---

## Task 10 — React UI (toggle)

**Files:**
- Modify: `desktop/src/types.ts` · `desktop/src/store.ts` · `desktop/src/api.ts` · `desktop/src/components/InputBar.tsx`

**Interfaces:**
- Produces: `Settings.delegate: boolean` (default `true`) · `AskInput.delegate?: boolean`

- [ ] **Step 1: `types.ts`**
  ```ts
  /** โหมดมอบงานย่อย — main แตกงานแล้วให้ sub-agent ทำชิ้นเล็ก */
  delegate: boolean;
  ```
  + `DEFAULT_SETTINGS.delegate = true`
- [ ] **Step 2: `api.ts`** → `AskInput.delegate?: boolean` + ส่ง `delegate: input.delegate ?? null`
- [ ] **Step 3: `store.ts`** → ใน `send()`: `delegate: this.state.settings.delegate`
- [ ] **Step 4: `InputBar.tsx`** → ปุ่ม toggle ถัดจากปุ่ม "สเปก" (ใช้ pattern เดียวกับ `composer-mode` ของแผน/สเปก)
  ```tsx
  <button className={`composer-mode ${state.settings.delegate ? "on" : ""}`} onClick={() => store.updateSettings({ delegate: !state.settings.delegate })} title="โหมดมอบงานย่อย: main แตกงานเป็นชิ้นเล็กแล้วให้ sub-agent ทำ (ตรวจผ่านแล้วค่อยรวม)">
    <Icon name="clipboard" size={12} /> มอบงาน
    {state.settings.delegate ? "เปิด" : "ปิด"}
  </button>
  ```
- [ ] **Step 5: `npx tsc --noEmit`** → exit 0
- [ ] **Step 6: commit**
  ```powershell
  git -C D:\Github\thai-agentic add -- desktop/src/types.ts desktop/src/store.ts desktop/src/api.ts desktop/src/components/InputBar.tsx
  git -C D:\Github\thai-agentic commit -m "feat(ui): delegation toggle in settings + input bar"
  ```

---

## Task 11 — parity + regression

**Files:**
- Modify: `desktop/tools/parity-check.mjs`

- [ ] **Step 1: เพิ่ม check ใน `parity-check.mjs`** (อย่างน้อย 12 รายการ)
  - `DELEGATE_RULES` อยู่ทั้ง Rust และ JS และ **เนื้อหาตรงกันทุกตัวอักษร** (เทียบจากไฟล์)
  - `SUB_SYSTEM_PROMPT` เหมือนกัน
  - `research_subagent` มี params `brief/goal/scope/accept` ทั้งสองฝั่ง
  - `task_verify` มีในทั้งสองฝั่ง
  - `file_edit` อยู่ใน sub tools ทั้งสองฝั่ง
  - `file_write` **ไม่** อยู่ใน sub tools ทั้งสองฝั่ง
  - tool counts: code 15 / research 13 / sub 7 ทั้งสองฝั่ง
  - ไม่มี `affectModel` ที่ไหนเลย
  - ข้อความ log ของ scope violation ตรงกัน
- [ ] **Step 2: รันทุกอย่าง**
  ```powershell
  $env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"
  Set-Location D:\Github\thai-agentic\desktop\src-tauri
  cargo test --message-format short *>&1 | Out-File -FilePath D:\Github\thai-agentic\desktop\cargo-test.log -Encoding utf8
  Set-Location D:\Github\thai-agentic
  foreach($t in 'test-security-guards.js','test-playbook.js','test-evals.js','test-workspace.js','test-codemode.js','test-compress.js','test-server-mock.js','test-affect.js','test-affect-llm.js','test-skills.js','test-tier1.js','test-mock.js','test-tools.js'){ node $t *>&1 | Out-Null; Write-Host ("{0,-24} exit={1}" -f $t, $LASTEXITCODE) }
  Set-Location D:\Github\thai-agentic\desktop
  node tools\parity-check.mjs
  npx.cmd tsc --noEmit
  ```
  Expected: cargo test 0 failed · JS ทุกชุด exit=0 · parity PASS · tsc exit=0
- [ ] **Step 3: commit**
  ```powershell
  git -C D:\Github\thai-agentic add -- desktop/tools/parity-check.mjs
  git -C D:\Github\thai-agentic commit -m "test: parity checks for delegation (prompt, tool specs, counts)"
  ```

---

## Task 12 — build + ติดตั้ง + verify บนแอปจริง

**Files:** ไม่แก้โค้ด (ยกเว้นที่พบบั๊ก)

- [ ] **Step 1: build**
  ```powershell
  Set-Location D:\Github\thai-agentic\desktop
  npx.cmd tauri build *>&1 | Out-File -FilePath D:\Github\thai-agentic\desktop\tauri-build.log -Encoding utf8
  ```
- [ ] **Step 2: ติดตั้ง (Smart App Control บล็อก exe ใน target\release → ติดตั้งผ่าน NSIS)**
  ```powershell
  Get-Process -Name 'thai-agentic' -ErrorAction SilentlyContinue | Stop-Process -Force
  $ins = "D:\Github\thai-agentic\desktop\src-tauri\target\release\bundle\nsis\Thai Agentic_0.1.0_x64-setup.exe"
  Start-Process -FilePath $ins -ArgumentList "/S" -Wait
  ```
- [ ] **Step 3: รัน verify เฟส "after"**
  ```powershell
  Set-Location D:\Github\thai-agentic\desktop
  node tools\verify-round15.mjs --port 9446 --phase after *>&1 | Tee-Object -FilePath D:\Github\thai-agentic\desktop\r15-verify.log
  ```
  Expected: F1–F3 ผ่านทั้ง 3 · `r15-quality.json` มี `after` · ไม่มีแชทค้าง
- [ ] **Step 4: เทียบ baseline vs after**
  ต้องเขียนสรุปใน `docs/rust-port-plan.md`:
  - F1–F3 ผ่านเหมือนเดิม (หรือดีขึ้น) → ถ้าแย่ลง → **หยุดรอบนี้** และรายงานผู้ใช้
  - จำนวน call / token / เวลาของ main เปลี่ยนไปอย่างไร
- [ ] **Step 5: ตรวจว่าไม่มีแชททิ้ง**
  ```powershell
  Get-Content C:\Users\porchn\AppData\Roaming\thai-agentic\agent_sessions.json -Raw | Select-String -Pattern 'delegate-demo' -Quiet
  ```
  Expected: `False` (สคริปต์ลบแชทตัวเองหมด)

---

## Task 13 — เอกสาร + zip + push

**Files:**
- Modify: `README.md` · `AGENT-ROADMAP.md` · `docs/rust-port-plan.md` (§9.21) · `desktop/tools/pack-deliverable.ps1`

- [ ] **Step 1: `README.md`** → bullet ใหม่ในหัวข้อฟีเจอร์: "มอบงานย่อย (รอบ 15): main แตกงาน → sub ทำ → main ตรวจได้ → รวม"
- [ ] **Step 2: `AGENT-ROADMAP.md`** → §13 สรุปรอบ 15
- [ ] **Step 3: `docs/rust-port-plan.md`** → §9.21 (สถานะ + ตัวเลขที่วัดจริงจาก Task 12)
- [ ] **Step 4: `pack-deliverable.ps1`** → เพิ่มไฟล์รอบ 15 (`delegate.rs`, `verify-round15.mjs`, `fixtures/`)
- [ ] **Step 5: แพ็ค zip**
  ```powershell
  powershell -NoProfile -ExecutionPolicy Bypass -File D:\Github\thai-agentic\desktop\tools\pack-deliverable.ps1
  ```
- [ ] **Step 6: commit + push**
  ```powershell
  git -C D:\Github\thai-agentic add -- README.md AGENT-ROADMAP.md docs/rust-port-plan.md desktop/tools/pack-deliverable.ps1 docs/superpowers/plans/2026-12-08-main-sub-delegation.md
  git -C D:\Github\thai-agentic commit -m "feat(round 15): main/sub delegation - decompose, delegate, verify, merge" -m "Main decomposes the task into small checkable subtasks, delegates to a clean-context sub-agent, verifies with a machine layer first (no main tokens) and merges only what passes. Phase 1: sequential, 1 new tool."
  git -C D:\Github\thai-agentic push origin main
  ```
  ⚠️ ห้ามเพิ่ม `docs/sub-agent-prompt-exp.txt.txt`

---

## ลำดับสรุป (dependency)

```
Task 1 (fixture+baseline) → Task 2 (delegate.rs) → Task 3 (prompt) → Task 4 (tools)
   → Task 5 (scope) → Task 6 (dispatch+gate) → Task 7 (toggle Rust)
   → Task 8 (JS parity) → Task 9 (server/ui) → Task 10 (React)
   → Task 11 (parity+regression) → Task 12 (build+verify) → Task 13 (docs+push)
```
Task 8–10 ทำได้คู่ขนานกับ Task 3–7 (แต่ต้อง copy prompt จาก Rust ให้ตรงกัน) — ให้ทำตามลำดับเพื่อไม่ให้ parity เพี้ยน
