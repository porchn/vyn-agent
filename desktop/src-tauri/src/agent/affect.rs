//! AFFECT — เข้าใจอารมณ์ผู้ใช้ + บริบทจริงของแชท
//!
//! ปัญหาที่แก้: ผู้ใช้คุยเรื่องเขียนโค้ด แล้วด่า agent → agent กลับมาอธิบายคำด่า
//! เพราะ (1) โมเดลไม่รู้ว่าต้องแยก "อารมณ์" ออกจาก "เนื้อหางาน"
//!         (2) คำหยาบยังอยู่ในข้อความ → โมเดลเอาไป "ค้นความหมาย" แทนที่จะทำงาน
//!
//! วิธีแก้ (ไม่กิน LLM call เพิ่ม — token thrift):
//! 1. ตัดคำหยาบออกจากข้อความ (เก็บ code span ไว้) → โมเดลไม่เห็นคำที่จะไปอธิบาย
//! 2. ตรวจอารมณ์ (โกรธ/หงุดหงิด/งง/เร่งด่วน/ขอบคุณ) → แปลงเป็นคำสั่งใน system prompt
//!    "รับอารมณ์ 1 ประโยค แล้วทำงานต่อทันที" (ไม่อธิบาย ไม่ทะเลาะ ไม่ขอโทษซ้ำ)
//! 3. เก็บ anchor ของแชท (เป้าหมายเดิม) + ข้อความล่าสุด → inject เป็น SESSION FOCUS
//!    เพื่อให้โมเดลรู้ว่ากำลังคุยเรื่องอะไรจริง ๆ
//!
//! ⚠️ parity: คู่กับฟังก์ชันชุดเดียวกันใน `research-agent.js` (ฝั่ง JS)
//!    — ค่า/คำ/ลำดับต้องเหมือนกันทุกจุด

/// (role, content)
pub type Msg = (String, String);

/// อารมณ์ของผู้ใช้ที่ตรวจจับได้ (เรียงตามลำดับความสำคัญ)
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Tone {
    Neutral,
    Frustrated,
    Angry,
    Confused,
    Urgent,
    Grateful,
}

impl Tone {
    pub fn label(self) -> &'static str {
        match self {
            Tone::Neutral => "neutral",
            Tone::Frustrated => "frustrated",
            Tone::Angry => "angry",
            Tone::Confused => "confused",
            Tone::Urgent => "urgent",
            Tone::Grateful => "grateful",
        }
    }
}

// ---------------------------------------------------------------------
// คำหยาบ / คำด่า (ตัดออกจากข้อความก่อนส่งให้โมเดล)
// ---------------------------------------------------------------------

/// คำหยาบภาษาไทย (match แบบ substring — เหมือน JS)
pub const PROFANITY_THAI: &[&str] = &[
    "เหี้ย",
    "สัส",
    "ควาย",
    "ควย",
    "โง่",
    "ปัญญาอ่อน",
    "ห่วย",
    "ไร้ประโยชน์",
    "โหดหมา",
    "มึง",
];

/// คำหยาบภาษาอังกฤษ (match แบบ whole-word แบบ ASCII — เหมือน JS)
pub const PROFANITY_EN: &[&str] = &[
    "fuck", "fucking", "shit", "idiot", "stupid", "moron", "useless", "dumb", "asshole", "bitch",
];

// ---------------------------------------------------------------------
// คำที่บอกว่า "มีคำขอจริง" (actionable) — เหมือน PROJECT_ACTION_RE ใน JS
// ---------------------------------------------------------------------

pub const ACTION_THAI: &[&str] = &[
    "แก้",
    "ทำ",
    "ช่วย",
    "เพิ่ม",
    "เปลี่ยน",
    "ปรับ",
    "สร้าง",
    "ลบ",
    "ย้าย",
    "แยก",
    "โฟกัส",
    "สนใจ",
    "ตรวจ",
    "ทดสอบ",
    "รัน",
    "เปิด",
    "ปิด",
    "ต่อ",
    "พัฒนา",
    "ต้อง",
    "ควร",
    "อยาก",
    "ปัญหา",
    "บั๊ก",
    "พัง",
    "ผิด",
    "ไม่ผ่าน",
    // คำขอที่พบบ่อยที่รายการเดิมพลาด (เช่น "คำนวณ 7*6 ให้ฉัน")
    "คำนวณ",
    "ใช้",
    "อ่าน",
    "เขียน",
    "ค้นหา",
    "สรุป",
    "แสดง",
    "บอก",
    "อธิบาย",
    "วิเคราะห์",
    "ออกแบบ",
    "ติดตั้ง",
    "แปลง",
    "เช็ค",
    "เรียก",
    "เครื่องมือ",
    "รีวิว",
    "ดึง",
    "บันทึก",
    "วาง",
    "ให้ฉัน",
    "ให้แก้",
    "ให้ทำ",
    "ให้หน่อย",
    "ให้ด้วย",
    "รบกวน",
    "ขอให้",
];

pub const ACTION_EN: &[&str] = &[
    "error",
    "fail",
    "bug",
    "issue",
    "fix",
    "add",
    "change",
    "update",
    "build",
    "create",
    "remove",
    "move",
    "check",
    "test",
    "run",
    "need",
    "should",
    "please",
    "want",
    "broken",
    // เพิ่มเติม: คำสั่งที่พบบ่อยในงานจริง (ไม่ตรงกับคำเดียวในไทย)
    "calculate",
    "compute",
    "search",
    "summarize",
    "translate",
    "convert",
    "analyze",
    "install",
    "download",
    "display",
    "show",
    "help",
    "describe",
    "explain",
    "review",
    "deploy",
    "commit",
    "merge",
    "refactor",
    "debug",
    "generate",
    "fetch",
    "parse",
    "optimize",
];

// ---------------------------------------------------------------------
// คำบอกอารมณ์
// ---------------------------------------------------------------------

pub const FRUSTRATION_THAI: &[&str] = &[
    "โกรธ",
    "หงุดหงิด",
    "ใช้ไม่ได้",
    "ไม่ทำงาน",
    "พัง",
    "ยังไม่",
    "อีกแล้ว",
    "เบื่อ",
    "โหด",
    "ปวดหัว",
    "เสียความ",
];

pub const FRUSTRATION_EN: &[&str] = &[
    "still not",
    "not working",
    "doesn't work",
    "broken",
    "frustrat",
    "annoying",
    "ridiculous",
];

pub const CONFUSION_THAI: &[&str] = &["งง", "ไม่เข้าใจ", "สงสัย", "ไม่รู้ว่า", "เข้าใจไหม"];

pub const CONFUSION_EN: &[&str] = &[
    "confused",
    "don't understand",
    "not sure",
    "unclear",
    "how does",
    "how do i",
];

pub const URGENT_THAI: &[&str] = &["ด่วน", "เดี๋ยวนี้", "ด่วนๆ", "เร็ว", "รีบ", "ตอนนี้", "ทันที"];

pub const URGENT_EN: &[&str] = &[
    "asap",
    "urgent",
    "quickly",
    "right now",
    "hurry",
    "immediately",
];

pub const GRATITUDE_THAI: &[&str] = &["ขอบคุณ", "ขอบใจ", "ดีมาก"];

pub const GRATITUDE_EN: &[&str] = &["thanks", "thank you", "appreciate"];

// ---------------------------------------------------------------------
// ผลลัพธ์
// ---------------------------------------------------------------------

/// สิ่งที่รู้เกี่ยวกับข้อความของผู้ใช้ล่าสุด
#[derive(Debug, Clone)]
pub struct UserState {
    /// อารมณ์ที่ตรวจจับได้
    pub tone: Tone,
    /// มีคำหยาบในข้อความเดิมไหม
    pub profanity: bool,
    /// มี "คำขอที่ลงมือทำได้" ไหม (ไม่ใช่แค่บ่น/อ้อฟ)
    pub actionable: bool,
    /// ข้อความที่ตัดคำหยาบแล้ว (ส่งให้โมเดลตัวนี้)
    pub cleaned: String,
    /// งาน/คำขอที่สกัดมา — จาก LLM (รอบ #11) หรือ = cleaned (ตอน fallback เป็น regex)
    pub task: String,
    /// ข้อความเดิม
    pub original: String,
    /// ที่มาของคำตัดสิน: "llm" | "regex" (ใช้ debug/log)
    pub source: &'static str,
    /// เป้าหมายของแชท (มาจาก LLM — ว่าง = ยังไม่มีเป้าหมายชัด)
    pub goal: String,
    /// งานที่ยังค้างอยู่ (รอบ #12)
    pub pending: Vec<String>,
    /// เป้าหมายหลักเสร็จแล้วหรือยัง (รอบ #12)
    pub done: bool,
}

// ---------------------------------------------------------------------
// ตัวช่วย: หา whole-word แบบ ASCII (เหมือน \b ของ JS ที่ใช้ [A-Za-z0-9_])
// ---------------------------------------------------------------------

fn is_word_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

/// หาคำแบบ whole-word (ASCII) — คืน (start, end) เป็น byte offset
fn find_ascii_word(hay: &str, needle_lower: &str) -> Option<(usize, usize)> {
    let hb = hay.as_bytes();
    let n = needle_lower.len();
    if n == 0 || hb.len() < n {
        return None;
    }
    let mut i = 0usize;
    while i + n <= hb.len() {
        if hb[i..i + n].eq_ignore_ascii_case(needle_lower.as_bytes())
            && (i == 0 || !is_word_byte(hb[i - 1]))
            && (i + n == hb.len() || !is_word_byte(hb[i + n]))
        {
            return Some((i, i + n));
        }
        i += 1;
    }
    None
}

/// หาคำไทยแบบ substring
fn find_sub(hay: &str, needle: &str) -> Option<(usize, usize)> {
    hay.find(needle).map(|i| (i, i + needle.len()))
}

// ---------------------------------------------------------------------
// แยก code span ออกจากข้อความธรรมดา (เก็บไว้ไม่ให้ถูกตัดคำหยาบ)
// ---------------------------------------------------------------------

/// คืนรายการส่วนของข้อความ: (เป็น code span หรือไม่, ข้อความ)
///
/// ⚠️ ต้อง slice ที่ char boundary เท่านั้น — backtick เป็น ASCII จึงสแกนบนไบต์ได้
///    (ถ้าไล่ทุกไบต์แล้ว slice จะพังตอนเจอภาษาไทย)
pub fn split_code_spans(text: &str) -> Vec<(bool, &str)> {
    let mut parts: Vec<(bool, &str)> = Vec::new();
    let bytes = text.as_bytes();
    let mut i = 0usize;
    let mut last = 0usize;
    while i < bytes.len() {
        if bytes[i] != b'`' {
            i += 1;
            continue;
        }
        // ```...``` (fenced)
        if bytes.len() >= i + 3 && &bytes[i..i + 3] == b"```" {
            let mut j = i + 3;
            let mut close = None;
            while j + 3 <= bytes.len() {
                if &bytes[j..j + 3] == b"```" {
                    close = Some(j);
                    break;
                }
                j += 1;
            }
            if let Some(c) = close {
                let end = c + 3;
                if last < i {
                    parts.push((false, &text[last..i]));
                }
                parts.push((true, &text[i..end]));
                last = end;
                i = end;
                continue;
            }
        }
        // `...` (inline)
        if let Some(rel) = bytes[i + 1..].iter().position(|&b| b == b'`') {
            let end = i + 1 + rel + 1;
            if last < i {
                parts.push((false, &text[last..i]));
            }
            parts.push((true, &text[i..end]));
            last = end;
            i = end;
            continue;
        }
        i += 1;
    }
    if last < text.len() {
        parts.push((false, &text[last..]));
    }
    if parts.is_empty() {
        parts.push((false, text));
    }
    parts
}

// ---------------------------------------------------------------------
// ตัดคำหยาบออกจากข้อความ
// ---------------------------------------------------------------------

/// ตัดคำหยาบออกจากส่วนที่ไม่ใช่ code → คืน (ข้อความใหม่, เจอคำหยาบไหม)
pub fn strip_profanity_segment(seg: &str) -> (String, bool) {
    let mut s = seg.to_string();
    let mut hit = false;
    loop {
        let mut best: Option<(usize, usize, bool)> = None; // (start, end, is_thai)
        for t in PROFANITY_THAI {
            if let Some((i, j)) = find_sub(&s, t) {
                if best.map_or(true, |(b, _, _)| i < b) {
                    best = Some((i, j, true));
                }
            }
        }
        for t in PROFANITY_EN {
            if let Some((i, j)) = find_ascii_word(&s, t) {
                if best.map_or(true, |(b, _, _)| i < b) {
                    best = Some((i, j, false));
                }
            }
        }
        let Some((i, j, is_thai)) = best else { break };
        hit = true;
        let mut start = i;
        if is_thai {
            // JS: `(?:ไอ้\s*)?(?:เหี้ย|...)` → ตัดคำนำหน้า "ไอ้" ติดไปด้วย
            let before = &s[..start];
            let trimmed = before.trim_end();
            if trimmed.ends_with("ไอ้") {
                start = trimmed.len() - "ไอ้".len();
            }
        }
        s.replace_range(start..j, " ");
    }
    (s, hit)
}

/// ตัดคำหยาบออกจากข้อความทั้งข้อความ (เก็บ code span ไว้) → (ข้อความใหม่, เจอคำหยาบไหม)
///
/// ⚠️ code span ต้องไม่ถูกแตะเลย (แตะ whitespace ในบล็อกโค้ด = ทำลาย indentation)
/// → เก็บพื้นที่ให้สะอาดแยกเป็น "เฉพาะส่วนที่ไม่ใช่โค้ด"
pub fn strip_profanity(text: &str) -> (String, bool) {
    let mut out = String::new();
    let mut hit = false;
    for (is_code, seg) in split_code_spans(text) {
        if is_code {
            out.push_str(seg);
        } else {
            let (cleaned, h) = strip_profanity_segment(seg);
            hit = hit || h;
            out.push_str(&collapse_spaces(&cleaned));
        }
    }
    (out, hit)
}

/// รวมช่องว่าง + เอา space หน้าเครื่องหมายวรรคตอนออก (เหมือน JS)
pub fn collapse_spaces(s: &str) -> String {
    let mut t = String::with_capacity(s.len());
    let mut prev_space = false;
    for ch in s.chars() {
        if ch == ' ' || ch == '\t' {
            if !prev_space {
                t.push(' ');
            }
            prev_space = true;
        } else {
            t.push(ch);
            prev_space = false;
        }
    }
    // space ก่อน , . ! ? ; : → ตัด
    let mut out = String::with_capacity(t.len());
    let chars: Vec<char> = t.chars().collect();
    let mut i = 0usize;
    while i < chars.len() {
        let c = chars[i];
        if c == ' '
            && i + 1 < chars.len()
            && matches!(chars[i + 1], ',' | '.' | '!' | '?' | ';' | ':')
        {
            i += 1;
            continue;
        }
        out.push(c);
        i += 1;
    }
    out.trim().to_string()
}

// ---------------------------------------------------------------------
// ตรวจคำขอจริง (actionable)
// ---------------------------------------------------------------------

/// ข้อความนี้มี "คำขอที่ลงมือทำได้" ไหม
///
/// ⚠️ parity: ฝั่ง JS ใช้ regex ที่ไม่มี word boundary → match แบบ substring ทั้งไทยและอังกฤษ
///    (เช่น "fixing" มี "fix" · "running" มี "run") — ฝั่ง Rust ต้องตรงกัน
pub fn has_actionable_request(text: &str) -> bool {
    for k in ACTION_THAI {
        if text.contains(k) {
            return true;
        }
    }
    let lower = text.to_lowercase();
    for k in ACTION_EN {
        if lower.contains(&k.to_lowercase()) {
            return true;
        }
    }
    false
}

// ---------------------------------------------------------------------
// ตรวจอารมณ์
// ---------------------------------------------------------------------

fn contains_th(text: &str, list: &[&str]) -> bool {
    list.iter().any(|k| text.contains(k))
}

fn contains_en(text: &str, list: &[&str]) -> bool {
    list.iter().any(|k| find_ascii_word(text, k).is_some())
}

/// ตรวจอารมณ์จากข้อความ (โกรธ > งง > เร่งด่วน > ขอบคุณ > หงุดหงิด > ปกติ)
pub fn detect_tone(text: &str, profanity: bool) -> Tone {
    if profanity {
        return Tone::Angry;
    }
    if contains_th(text, CONFUSION_THAI) || contains_en(text, CONFUSION_EN) {
        return Tone::Confused;
    }
    if contains_th(text, URGENT_THAI) || contains_en(text, URGENT_EN) {
        return Tone::Urgent;
    }
    if contains_th(text, GRATITUDE_THAI) || contains_en(text, GRATITUDE_EN) {
        return Tone::Grateful;
    }
    if contains_th(text, FRUSTRATION_THAI) || contains_en(text, FRUSTRATION_EN) {
        return Tone::Frustrated;
    }
    Tone::Neutral
}

/// วิเคราะห์ข้อความผู้ใช้ล่าสุด → อารมณ์ + เนื้อหาที่สะอาดแล้ว
pub fn analyze(text: &str) -> UserState {
    let (cleaned, profanity) = strip_profanity(text);
    let actionable = has_actionable_request(&cleaned);
    let tone = detect_tone(text, profanity);
    UserState {
        tone,
        profanity,
        actionable,
        cleaned: cleaned.clone(),
        task: cleaned,
        original: text.to_string(),
        source: "regex",
        goal: String::new(),
        pending: Vec::new(),
        done: false,
    }
}

// ---------------------------------------------------------------------
// ทำความสะอาดข้อความ (คู่กับ cleanProjectContext ใน JS)
// ---------------------------------------------------------------------

/// ตัดคำหยาบออก + ถ้าเป็นแค่คำบ่น (ไม่มีคำขอจริง) → คืนค่าว่าง (ทิ้งข้อความนั้น)
/// ⚠️ parity: คู่กับ cleanProjectContext ใน research-agent.js (ผลลัพธ์เหมือนกันทุกเคส)
pub fn clean_project_context(text: &str) -> String {
    let (cleaned, hit) = strip_profanity(text);
    if hit && !has_actionable_request(&cleaned) {
        return String::new();
    }
    cleaned
}

// ---------------------------------------------------------------------
// SESSION GOAL & PENDING WORK — เป้าหมายของแชท + งานที่ค้าง (รอบ #12)
// ---------------------------------------------------------------------

/// ตัดข้อความให้เหลือ n ตัวอักษร (ตัดท้าย)
fn clip(s: &str, n: usize) -> String {
    if s.chars().count() <= n {
        return s.to_string();
    }
    let cut: String = s.chars().take(n).collect();
    format!("{cut}…")
}

/// สร้างบล็อก SESSION GOAL & PENDING WORK (เป้าหมายของแชท + งานที่ค้าง + สถานะ)
/// → Option<ยังไม่มีเป้าหมายชัด = ไม่ต้อง inject>
/// ⚠️ เป้าหมายมาจาก AFFECT LLM (อ่านประวัติแชท) — ไม่ใช่ "ข้อความผู้ใช้คนแรก"
///    (เพราะข้อความแรกมักเป็นคำบ่น เช่น "ฮ่วย" → โมเดลเลยคิดว่าไม่รู้ว่าทำอะไรอยู่)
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

/// fallback เมื่อ LLM พัง/ไม่มีเป้าหมาย — หา anchor ที่เป็น "งานจริง"
/// (ข้อความผู้ใช้แรกที่ actionable) · ถ้าไม่มีเลย = ว่าง (ปลอดภัย — ไม่เดา)
/// `current` = ข้อความที่ผู้ใช้เพิ่งส่ง → ใช้ตอนแชทใหม่ (ยังไม่มีประวัติให้หา anchor)
/// ⚠️ parity: คู่กับ fallbackGoal ใน affect.js
pub fn fallback_goal(prepared: &[Msg], current: &str) -> String {
    if let Some((_, c)) = prepared
        .iter()
        .find(|(role, content)| role == "user" && analyze(content).actionable)
    {
        return c.clone();
    }
    let cur = current.trim();
    if !cur.is_empty() && analyze(cur).actionable {
        return cur.to_string();
    }
    String::new()
}

// ---------------------------------------------------------------------
// ข้อความสั่งโมเดล (คู่กับฝั่ง JS)
// ---------------------------------------------------------------------

/// ข้อความที่ส่งแทนงาน เมื่อผู้ใช้บ่นแต่ไม่ได้บอกว่าจะให้ทำอะไร
pub const REFRAMED_TASK: &str = "(The user's latest message carried emotion but contained no concrete request. Reply in the SAME language the user used (Thai message -> reply in Thai), in 1-3 short sentences: first acknowledge the emotion naturally and briefly — do not repeat the profanity, do not lecture, do not apologise repeatedly — then ask ONE specific question about what to do next, grounded in the SESSION GOAL & PENDING WORK block below. Do not call any tools.)";

/// กฎใน system prompt เมื่อผู้ใช้มีอารมณ์
pub fn tone_block(state: &UserState) -> Option<String> {
    if state.tone == Tone::Neutral && !state.profanity {
        return None;
    }
    let mut b = String::from("== USER TONE & REAL CONTEXT ==\n");
    b.push_str(&format!(
        "- The user's latest message carries emotion: {} (profanity present: {}).\n",
        state.tone.label(),
        if state.profanity { "yes" } else { "no" }
    ));
    b.push_str("- That emotion is NOT a request and NOT feedback about the project. Never explain, translate, define, quote or repeat the profanity. Never scold the user and never lecture them about their tone.\n");
    b.push_str("- Reply in the SAME language the user used (Thai message -> answer in Thai; English message -> answer in English).\n");
    if state.actionable {
        b.push_str("- The message DOES contain a concrete request: acknowledge the emotion in ONE short sentence (max ~12 words), then do the work immediately. One acknowledgement only, no repeated apologies.\n");
    } else {
        b.push_str("- The message contains NO concrete request: reply in 1-3 short sentences — acknowledge briefly, then ask ONE specific question about what to do next, grounded in the SESSION GOAL & PENDING WORK block below. Do not call tools.\n");
    }
    b.push_str("- Whatever the mood, the work itself still matters more than the mood.");
    Some(b)
}

// ---------------------------------------------------------------------
// เตรียมประวัติแชท (anchor + ท้าย + งบตัวอักษร) — เหมือน prepareSessionHistory ใน JS
// ---------------------------------------------------------------------

/// เตรียมประวัติแชท: เก็บ anchor (ข้อความผู้ใช้แรก) + ข้อความท้าย ภายใต้งบตัวอักษร
pub fn prepare_session_history(
    history: &[Msg],
    max_msgs: usize,
    max_chars: usize,
    max_total_chars: usize,
) -> Vec<Msg> {
    let valid: Vec<Msg> = history
        .iter()
        .filter(|(role, content)| (role == "user" || role == "assistant") && !content.is_empty())
        .map(|(role, content)| {
            let cleaned = clean_project_context(content);
            (role.clone(), clip(&cleaned, max_chars))
        })
        .filter(|(_, content)| !content.is_empty())
        .collect();
    if valid.is_empty() {
        return Vec::new();
    }

    let anchor_idx = valid.iter().position(|(role, _)| role == "user");
    let recent_start = valid.len().saturating_sub(max_msgs);
    let recent: Vec<usize> = (recent_start..valid.len()).collect();

    // anchor + ข้อความท้าย (ใหม่สุด) — ต้องเก็บ "ใหม่สุด" ไว้เสมอ
    // (เดิม insert anchor หน้าแล้ว truncate → ทิ้งข้อความใหม่สุดซึ่งสำคัญที่สุด)
    let mut ordered: Vec<usize> = Vec::new();
    if let Some(a) = anchor_idx {
        if !recent.contains(&a) {
            ordered.push(a);
            let keep = max_msgs.saturating_sub(1);
            let start = recent.len().saturating_sub(keep);
            ordered.extend(recent[start..].iter().copied());
        } else {
            ordered = recent.clone();
        }
    } else {
        ordered = recent.clone();
    }

    let mut selected: Vec<Msg> = Vec::new();
    let mut budget = max_total_chars;
    if let Some(a) = anchor_idx {
        let c = valid[a].1.clone();
        budget = budget.saturating_sub(c.chars().count());
        selected.push(valid[a].clone());
    }

    let mut tail: Vec<Msg> = Vec::new();
    for &i in ordered.iter().rev() {
        if Some(i) == anchor_idx {
            continue;
        }
        if budget == 0 {
            break;
        }
        let room = max_chars.min(budget);
        let content: String = valid[i].1.chars().take(room).collect();
        if content.is_empty() {
            continue;
        }
        budget = budget.saturating_sub(content.chars().count());
        tail.insert(0, (valid[i].0.clone(), content));
    }
    selected.extend(tail);
    selected
}

#[cfg(test)]
mod tests {
    use super::*;

    fn m(role: &str, content: &str) -> Msg {
        (role.to_string(), content.to_string())
    }

    #[test]
    fn strips_thai_profanity_but_keeps_request() {
        let (out, hit) = strip_profanity("โหดหมา แก้บั๊กนี้ให้หน่อย");
        assert!(hit);
        assert!(!out.contains("โหดหมา"));
        assert!(out.contains("แก้บั๊กนี้ให้หน่อย"));
    }

    #[test]
    fn strips_english_profanity_whole_word_only() {
        let (out, hit) = strip_profanity("this shit is broken");
        assert!(hit);
        assert!(!out.contains("shit"));
        assert!(out.contains("broken"));
        // คำที่มี shit เป็นส่วนหนึ่งของคำอื่น → ไม่ต้องถูกตัด
        let (out2, hit2) = strip_profanity("shitload");
        assert!(!hit2);
        assert_eq!(out2, "shitload");
    }

    #[test]
    fn keeps_code_spans_intact() {
        // คำหยาบที่อยู่ใน code = ผู้ใช้กำลังโชว์โค้ด ไม่ใช่ด่า agent → ไม่นับเป็นคำหยาบ
        let (out, hit) = strip_profanity("ดูโค้ดนี้ `const x = shit;` แล้วแก้ให้");
        assert!(!hit);
        assert!(out.contains("const x = shit;"));

        // คำหยาบนอก code ถูกตัด · ใน code ยังอยู่
        let (out2, hit2) = strip_profanity("โหดหมา ดู `const x = shit;` แล้วแก้ให้");
        assert!(hit2);
        assert!(!out2.contains("โหดหมา"));
        assert!(out2.contains("const x = shit;"));
    }

    #[test]
    fn strips_dai_prefix_with_insult() {
        let (out, hit) = strip_profanity("ไอ้เหี้ยทำงานไม่ได้");
        assert!(hit);
        assert!(!out.contains("เหี้ย"));
        assert!(out.contains("ทำงานไม่ได้"));
    }

    #[test]
    fn detects_angry_when_profanity_present() {
        let st = analyze("โหดหมา ทำไมมันพัง");
        assert_eq!(st.tone, Tone::Angry);
        assert!(st.profanity);
        assert!(st.actionable);
    }

    #[test]
    fn detects_neutral_for_plain_request() {
        let st = analyze("ช่วยสรุปบทความนี้ให้หน่อย");
        assert_eq!(st.tone, Tone::Neutral);
        assert!(!st.profanity);
        assert!(st.actionable);
    }

    #[test]
    fn detects_confusion_before_frustration() {
        let st = analyze("งง ไม่เข้าใจว่าทำไมถึงพัง");
        assert_eq!(st.tone, Tone::Confused);
    }

    #[test]
    fn detects_urgent_and_grateful() {
        assert_eq!(analyze("ด่วนๆ ช่วยเดี๋ยวนี้").tone, Tone::Urgent);
        assert_eq!(analyze("ขอบคุณครับ ดีมาก").tone, Tone::Grateful);
    }

    #[test]
    fn vent_without_request_is_not_actionable() {
        let st = analyze("โหดหมา");
        assert!(!st.actionable);
        assert!(st.profanity);
    }

    #[test]
    fn tone_block_absent_for_neutral() {
        let st = analyze("ช่วยเช็คโค้ดหน่อย");
        assert!(tone_block(&st).is_none());
    }

    #[test]
    fn tone_block_present_for_angry() {
        let st = analyze("โหดหมา แก้ให้เร็ว");
        let b = tone_block(&st).expect("tone block");
        assert!(b.contains("angry"));
        assert!(b.contains("Never explain"));
        assert!(b.contains("do the work immediately"));
    }

    #[test]
    fn history_keeps_anchor() {
        let hist = vec![
            m("user", "สร้างระบบล็อกอินให้หน่อย"),
            m("assistant", "เริ่มแล้ว"),
            m("user", "ทำต่อ"),
            m("assistant", "เสร็จส่วนแรก"),
        ];
        let p = prepare_session_history(&hist, 8, 1200, 8000);
        assert_eq!(p.len(), 4);
        assert!(p[0].1.contains("สร้างระบบล็อกอิน"));
        assert!(p.iter().any(|(_, c)| c.contains("ทำต่อ")));
    }

    /// ข้อความใหม่สุดต้องไม่โดน anchor ดันออกไป (เดิม insert anchor + truncate → ทิ้งของใหม่สุด)
    #[test]
    fn history_keeps_newest_message() {
        let mut hist = vec![m("user", "เป้าหมายเดิมของแชทนี้คือการพอร์ตระบบทั้งหมด")];
        for i in 0..20 {
            hist.push(m("user", &format!("ข้อความเก่า {i} ยาวพอสมควร")));
            hist.push(m("assistant", &format!("คำตอบเก่า {i} ยาวพอสมควร")));
        }
        hist.push(m("user", "ข้อความใหม่สุดที่ต้องเห็น"));
        let p = prepare_session_history(&hist, 8, 1200, 8000);
        assert!(p[0].1.contains("เป้าหมายเดิม"), "ต้องมี anchor");
        assert!(
            p.iter().any(|(_, c)| c.contains("ข้อความใหม่สุด")),
            "ต้องมีข้อความใหม่สุด"
        );
    }

    /// ข้อความคำบ่นล้วนถูกทิ้ง (ไม่ปลอมเป็นงานให้โมเดลไปทำ)
    #[test]
    fn history_drops_vent_only_message() {
        let hist = vec![
            m("user", "โหดหมา"),
            m("assistant", "เริ่มแล้ว"),
            m("user", "ทำต่อ"),
        ];
        let p = prepare_session_history(&hist, 8, 1200, 8000);
        assert!(!p.iter().any(|(_, c)| c.contains("โหดหมา")));
    }

    #[test]
    fn history_respects_char_budget() {
        let mut hist = vec![m("user", "เป้าหมายเดิมของแชทนี้คือการพอร์ตระบบทั้งหมด")];
        for i in 0..20 {
            hist.push(m("user", &format!("ข้อความทดสอบลำดับที่ {i} ยาวพอสมควร")));
            hist.push(m("assistant", &format!("คำตอบลำดับที่ {i} ยาวพอสมควร")));
        }
        let p = prepare_session_history(&hist, 8, 1200, 8000);
        let total: usize = p.iter().map(|(_, c)| c.chars().count()).sum();
        assert!(total <= 8000, "budget exceeded: {total}");
        assert!(p[0].1.contains("เป้าหมายเดิม"));
        assert!(p.len() <= 9);
    }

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

    #[test]
    fn fallback_goal_skips_vent_and_finds_actionable() {
        let hist = vec![
            m("user", "ฮ่วย"),
            m("assistant", "อะไรผิดพลาดครับ"),
            m("user", "ช่วยแก้บั๊กในเกมให้ฉันด้วย"),
        ];
        let p = prepare_session_history(&hist, 8, 1200, 8000);
        let g = fallback_goal(&p, "ทำต่อ");
        assert!(g.contains("แก้บั๊ก"), "fallback ต้องข้ามคำบ่น: {g}");
        assert!(!g.contains("ฮ่วย"), "fallback ต้องไม่ใช้คำบ่น: {g}");
    }

    #[test]
    fn fallback_goal_empty_without_actionable_user_message() {
        let hist = vec![m("assistant", "สวัสดี")];
        let p = prepare_session_history(&hist, 8, 1200, 8000);
        assert!(fallback_goal(&p, "สวัสดี").is_empty());
    }

    #[test]
    fn fallback_goal_complaint_with_request_word_is_the_goal() {
        // "แล้ว" อยู่ในลิสต์คำขอ → "มันพังอีกแล้ว" ถือเป็นงาน (ผู้ใช้บ่น = สั่งให้แก้)
        let p = prepare_session_history(&[], 8, 1200, 8000);
        assert!(fallback_goal(&p, "มันพังอีกแล้ว").contains("พัง"));
        assert!(fallback_goal(&p, "หวัดดี").is_empty());
    }

    #[test]
    fn fallback_goal_uses_current_message_in_new_chat() {
        // แชทใหม่ = ยังไม่มีประวัติ → ข้อความที่เพิ่งส่งคือเป้าหมายเอง (รอบ 14)
        let p = prepare_session_history(&[], 8, 1200, 8000);
        let g = fallback_goal(&p, "ช่วยแก้บั๊กในเกมให้ฉันด้วย");
        assert!(g.contains("แก้บั๊ก"), "แชทใหม่ต้องได้ goal จากข้อความปัจจุบัน: {g}");
    }

    #[test]
    fn fallback_goal_prefers_history_over_current() {
        // ประวัติมี anchor เก่า → ใช้ของเก่า (เป้าหมายเดิมของแชท) ไม่ใช่ข้อความล่าสุด
        let hist = vec![
            m("user", "ช่วยแก้บั๊กในเกมให้ฉันด้วย"),
            m("assistant", "แก้แล้วครับ"),
            m("user", "ทำต่อ"),
        ];
        let p = prepare_session_history(&hist, 8, 1200, 8000);
        let g = fallback_goal(&p, "ทำต่อ");
        assert!(g.contains("แก้บั๊ก"), "ต้องยึดเป้าหมายเดิม: {g}");
    }

    #[test]
    fn code_span_split_keeps_fences() {
        let parts = split_code_spans("a `b` c ```d``` e");
        let codes: Vec<&str> = parts.iter().filter(|(c, _)| *c).map(|(_, s)| *s).collect();
        assert_eq!(codes, vec!["`b`", "```d```"]);
    }
}
