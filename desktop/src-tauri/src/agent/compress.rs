//! บีบอัดงาน (task) ก่อนส่งให้โมเดล — ประหยัด token โดยไม่ทำให้โมเดลเข้าใจผิด
//!
//! หลักการ (เรียงจาก "ไม่เสียความหมาย" → "เสียน้อยที่สุด"):
//! 1. ตัดสิ่งที่ไม่จำเป็นทิ้งก่อน: ช่องว่างท้ายบรรทัด · บรรทัดว่างซ้ำ ·
//!    บรรทัดที่ซ้ำกันเป๊ะ · บรรทัดยาวผิดปกติ (log/dump/base64)
//! 2. ถ้ายังยาวเกินเพดาน → ตัด "หัว + ท้าย" แล้วใส่ marker กลางข้อความเสมอ
//!    → โมเดลเห็นว่ามีส่วนที่ถูกยุบ (ไม่เข้าใจผิดว่างานครบ) และรู้ว่าจะถามเพิ่มได้
//!
//! หมายเหตุ: เวอร์ชัน JS ไม่เคยจำกัดความยาวงาน (ไม่มีลิมิต 8000) —
//! โมดูลนี้คือส่วนที่ทำให้ทั้งสองฝั่งประหยัด token เท่ากัน

use std::collections::{HashMap, HashSet};

/// เพดานสุดท้ายของงานหลังบีบอัด (ตัวอักษร) — ใหญ่กว่าเดิม (8000) มาก
/// แต่ยังกัน context ระเบิดเมื่อผู้ใช้วาง log/dump ยาว ๆ
pub const MAX_TASK_CHARS: usize = 40_000;

/// บรรทัดที่ยาวผิดปกติ (เกินนี้ถือว่าเป็น log/dump/base64) → ตัดหัว+ท้าย
const LINE_MAX_CHARS: usize = 700;
/// บรรทัดที่ซ้ำกันจริง ๆ (สั้นเกินไปอาจเป็นคำสั่งที่ตั้งใจเขียนซ้ำ)
const DEDUPE_MIN_CHARS: usize = 24;

/// ผลลัพธ์การบีบอัด + สถิติ (ให้ UI แสดงว่าประหยัดได้เท่าไร)
#[derive(Debug, Clone)]
pub struct Compressed {
    /// ข้อความที่จะส่งให้โมเดล
    pub text: String,
    /// ความยาวเดิม (ตัวอักษร)
    pub original_chars: usize,
    /// ความยาวหลังบีบอัด (ตัวอักษร)
    pub new_chars: usize,
    /// จำนวนบรรทัดที่ถูกตัดทิ้ง (ว่างซ้ำ / ซ้ำกัน)
    pub removed_lines: usize,
    /// มีการตัดกลางข้อความหรือไม่ (มี marker ใน text)
    pub truncated: bool,
}

impl Compressed {
    /// % ที่ประหยัดได้
    pub fn saved_pct(&self) -> u32 {
        if self.original_chars == 0 {
            return 0;
        }
        let saved = self.original_chars.saturating_sub(self.new_chars) * 100 / self.original_chars;
        saved.min(100) as u32
    }

    /// ข้อความสรุปสำหรับ log ให้ผู้ใช้เห็น (ว่าง = ไม่มีอะไรถูกตัด)
    pub fn note(&self) -> String {
        if self.new_chars >= self.original_chars {
            return String::new();
        }
        let mut s = format!(
            "📦 บีบอัดงาน {} → {} ตัวอักษร (ลด {}%)",
            self.original_chars,
            self.new_chars,
            self.saved_pct()
        );
        if self.removed_lines > 0 {
            s.push_str(&format!(" · ตัดบรรทัดเปล่า/ซ้ำ {} บรรทัด", self.removed_lines));
        }
        if self.truncated {
            s.push_str(" · ตัดกลางบางส่วน (มี marker บอกในข้อความ)");
        }
        s
    }
}

/// บีบอัดงาน — ไม่ตัดทิ้งเนื้อหาที่ "มีความหมาย" เว้นแต่จำเป็นจริง ๆ
pub fn compress_task(task: &str) -> Compressed {
    let original_chars = task.chars().count();
    let mut removed_lines = 0usize;
    let mut truncated = false;

    // ---- 1) ทำความสะอาดบรรทัด (ลบช่องว่างท้าย + บรรทัดว่างซ้ำ) ----
    let normalized = task.replace("\r\n", "\n").replace('\r', "\n");
    let mut lines: Vec<String> = Vec::new();
    let mut blank_run = false;
    for raw in normalized.split('\n') {
        let line = raw.trim_end();
        if line.trim().is_empty() {
            if blank_run {
                removed_lines += 1;
                continue;
            }
            blank_run = true;
            lines.push(String::new());
            continue;
        }
        blank_run = false;
        lines.push(line.to_string());
    }

    // ---- 2) ตัดบรรทัดที่ซ้ำกันเป๊ะ (เก็บครั้งแรกไว้) ----
    // เกณฑ์: บรรทัดยาว (≥ DEDUPE_MIN_CHARS) ซ้ำเมื่อไรก็ตัด · บรรทัดสั้นซ้ำ ≥ 3 ครั้งถึงตัด
    // (ซ้ำ 2 ครั้งอาจเป็นคำสั่งที่ตั้งใจเขียนซ้ำ → เก็บไว้)
    let mut occurrences: HashMap<String, usize> = HashMap::new();
    for line in &lines {
        let key = line.trim().to_string();
        if key.is_empty() {
            continue;
        }
        *occurrences.entry(key).or_insert(0) += 1;
    }
    let mut seen: HashSet<String> = HashSet::new();
    let mut kept: Vec<String> = Vec::with_capacity(lines.len());
    for line in lines {
        let key = line.trim();
        if key.is_empty() {
            kept.push(line);
            continue;
        }
        let count = occurrences.get(key).copied().unwrap_or(1);
        let is_dup = !seen.insert(key.to_string());
        if is_dup && (key.chars().count() >= DEDUPE_MIN_CHARS || count >= 3) {
            removed_lines += 1;
            continue;
        }
        kept.push(line);
    }

    // ตัดบรรทัดว่างท้ายทิ้ง (newline ท้ายไฟล์ไม่ควรสร้างบรรทัดว่างเปล่า)
    while kept.last().map(|l| l.trim().is_empty()).unwrap_or(false) {
        kept.pop();
    }

    // ---- 3) บรรทัดยาวผิดปกติ → เก็บหัว+ท้าย พร้อม marker ----
    let mut out: Vec<String> = Vec::with_capacity(kept.len());
    for line in kept {
        let n = line.chars().count();
        if n > LINE_MAX_CHARS {
            truncated = true;
            let head_n = LINE_MAX_CHARS * 6 / 10;
            let tail_n = LINE_MAX_CHARS * 3 / 10;
            let head: String = line.chars().take(head_n).collect();
            let tail: String = line.chars().skip(n - tail_n).collect();
            out.push(format!("{head} …[ตัดกลางบรรทัด {n} ตัวอักษร]… {tail}"));
        } else {
            out.push(line);
        }
    }
    let mut text = out.join("\n");

    // ---- 4) ยังยาวเกินเพดาน → ตัดหัว+ท้าย พร้อม marker กลาง ----
    if text.chars().count() > MAX_TASK_CHARS {
        truncated = true;
        text = head_tail(&text, MAX_TASK_CHARS);
    }

    let new_chars = text.chars().count();
    Compressed {
        text,
        original_chars,
        new_chars,
        removed_lines,
        truncated,
    }
}

/// ตัดหัว+ท้าย (ตัดตามขอบเส้น) พร้อม marker กลางบอกว่าตัดอะไรทิ้ง
fn head_tail(text: &str, max: usize) -> String {
    let chars: Vec<char> = text.chars().collect();
    let total = chars.len();
    let head_budget = max * 65 / 100;
    let tail_budget = max - head_budget;

    // หัว: ถอยกลับหา newline ล่าสุด (ไม่ตัดกลางบรรทัด) — ถ้าไม่เจอใช้งบตรงๆ
    let mut head_end = head_budget.min(total);
    let mut cut = head_end;
    while cut > 0 && chars[cut - 1] != '\n' {
        cut -= 1;
    }
    if cut > 0 {
        head_end = cut;
    }
    let head: String = chars[..head_end].iter().collect();

    // ท้าย: เดินหน้าหา newline แรก (ไม่ขึ้นต้นด้วยบรรทัดครึ่ง)
    let mut tail_start = total.saturating_sub(tail_budget);
    let mut probe = tail_start;
    while probe < total && chars[probe] != '\n' {
        probe += 1;
    }
    if probe < total {
        tail_start = probe + 1;
    } else {
        tail_start = total.saturating_sub(tail_budget);
    }
    let tail: String = chars[tail_start..].iter().collect();

    let removed_chars = total
        .saturating_sub(head.chars().count())
        .saturating_sub(tail.chars().count());
    let removed_lines = chars[head_end..tail_start]
        .iter()
        .filter(|c| **c == '\n')
        .count();

    format!(
        "{head}\n… [ตัดกลางออก {removed_lines} บรรทัด / {removed_chars} ตัวอักษร — ถ้าต้องการส่วนที่ถูกตัดให้ถามเพิ่ม] …\n{tail}"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn short_task_untouched() {
        let c = compress_task("ทดสอบงานสั้น ๆ");
        assert_eq!(c.text, "ทดสอบงานสั้น ๆ");
        assert_eq!(c.original_chars, c.new_chars);
        assert!(c.note().is_empty());
        assert!(!c.truncated);
    }

    #[test]
    fn strips_trailing_space_and_blank_runs() {
        let c = compress_task("บรรทัดแรก   \n\n\n\nบรรทัดสอง\t\n");
        assert_eq!(c.text, "บรรทัดแรก\n\nบรรทัดสอง");
        assert!(c.removed_lines >= 2);
        assert!(c.new_chars < c.original_chars);
    }

    #[test]
    fn removes_duplicate_long_lines() {
        let dup = "นี่คือบรรทัดที่ซ้ำกันและยาวพอสมควรจะถูกตัดออกไปหนึ่งครั้ง";
        let task = format!("หัว\n{dup}\nกลาง\n{dup}\nท้าย");
        let c = compress_task(&task);
        assert_eq!(c.text.matches(dup).count(), 1);
        assert_eq!(c.removed_lines, 1);
    }

    #[test]
    fn keeps_short_repeated_lines() {
        // บรรทัดสั้นที่ซ้ำ 2 ครั้ง อาจเป็นคำสั่งที่ตั้งใจเขียนซ้ำ → เก็บไว้
        let c = compress_task("- ข้อ 1\n- ข้อ 1\n- ข้อ 2");
        assert_eq!(c.text, "- ข้อ 1\n- ข้อ 1\n- ข้อ 2");
    }

    #[test]
    fn short_line_repeated_many_times_is_noise() {
        let c = compress_task(&"ซ้ำกัน\n".repeat(20));
        assert_eq!(c.text, "ซ้ำกัน");
        assert!(c.removed_lines >= 19);
    }

    #[test]
    fn truncates_absurdly_long_line_but_keeps_head_and_tail() {
        let line = format!("HEAD_MARKER{}", "x".repeat(2000));
        let task = format!("{line}TAIL_MARKER");
        let c = compress_task(&task);
        assert!(c.truncated);
        assert!(c.text.contains("HEAD_MARKER"));
        assert!(c.text.contains("TAIL_MARKER"));
        assert!(c.text.contains("ตัดกลางบรรทัด"));
        assert!(c.new_chars < c.original_chars);
    }

    #[test]
    fn huge_task_is_capped_with_marker_in_the_middle() {
        // บรรทัดไม่ซ้ำกัน (ถ้าซ้ำจะถูก dedupe ทิ้งก่อน) → ทดสอบการตัดกลางจริง
        let task = (0..4000)
            .map(|i| format!("บรรทัดข้อมูลหมายเลข {i} สำหรับทดสอบระบบบีบอัดงาน\n"))
            .collect::<String>();
        let c = compress_task(&task);
        assert!(c.truncated);
        assert!(c.new_chars <= MAX_TASK_CHARS + 200);
        assert!(c.text.contains("ตัดกลางออก"));
        // หัวและท้ายต้องยังอยู่
        assert!(c.text.starts_with("บรรทัดข้อมูลหมายเลข 0"));
        assert!(c.text.trim_end().ends_with("บีบอัดงาน"));
        assert!(c.saved_pct() > 50);
    }

    #[test]
    fn note_reports_savings() {
        let task = "บรรทัดที่ซ้ำกันและยาวพอสมควรจะถูกตัดออกไปหนึ่งครั้ง\n".repeat(500);
        let c = compress_task(&task);
        let note = c.note();
        assert!(note.contains("บีบอัดงาน"));
        assert!(note.contains('%'));
    }

    #[test]
    fn empty_task_is_safe() {
        let c = compress_task("");
        assert_eq!(c.text, "");
        assert_eq!(c.original_chars, 0);
        assert_eq!(c.saved_pct(), 0);
    }
}
