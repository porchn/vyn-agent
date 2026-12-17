//! Run-local observations, shared with workers. Mirror EditReview in research-agent.js.
use std::collections::HashSet;

pub const GOAL: &str = r#"For multi-tool work, include one user-facing line "🎯 <observable goal and acceptance criterion>" in the first tool-call message, in the user’s language. No extra turn. After edits, run relevant checks separately if allowed. Report gaps."#;
pub const RETRY: &str = "[verify-edits] ยังไม่มีผลรันหลังแก้ล่าสุดหรือมีคำสั่งที่ไม่ผ่าน ตรวจผลเดิม แก้สาเหตุในขอบเขตงานถ้าจำเป็น แล้วรันคำสั่งตรวจที่เกี่ยวข้องแยกจากการแก้ไฟล์ ตรวจซ้ำรายการที่ล้มเหลวถ้าปลอดภัย เคารพข้อห้ามของผู้ใช้ หากทำไม่ได้ให้บอกข้อจำกัด ห้ามอ้างว่าผ่าน";
pub const PHASES: &[(&str, &str)] = &[
    ("run_command", "กำลังรันคำสั่ง"),
    ("file_edit", "กำลังแก้ไขไฟล์"),
    ("file_write", "กำลังเขียนไฟล์"),
    ("task_verify", "กำลังตรวจงานย่อย"),
    ("research_subagent", "กำลังมอบหมายงานย่อย"),
    ("web_search", "กำลังค้นหาแหล่งข้อมูล"),
    ("web_fetch", "กำลังอ่านแหล่งข้อมูล"),
    ("file_grep", "กำลังค้นหาในโปรเจกต์"),
    ("file_read", "กำลังอ่านไฟล์"),
    ("save_plan", "กำลังบันทึกแผน"),
];

#[derive(Default)]
pub struct EditReview {
    edited: bool,
    pub changed: bool,
    fresh: bool,
    failed: HashSet<String>,
    batch: Vec<(String, i32)>,
}

impl EditReview {
    pub fn record(&mut self, cmd: &str, code: i32) {
        // Mirror EditReview.record in research-agent.js.
        static INSPECTION: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
        if !INSPECTION.get_or_init(|| regex::Regex::new(r"(?i)^(?:(?:echo|printf|pwd|ls|cat|head|tail|whoami|which|true|env|dir|cd)(?:\s|$)|git\s+(?:status|log|branch)(?:\s|$)|\S+\s+(?:--version|-v)$)").unwrap()).is_match(cmd.trim()) {
            let command = cmd.trim();
            if !command.is_empty() {
                self.batch.push((command.to_string(), code));
            }
        }
    }

    pub fn gap(&self) -> Option<&'static str> {
        if !self.edited {
            return None;
        }
        if !self.failed.is_empty() {
            return Some("ยังมีคำสั่งที่ไม่ผ่านและยังไม่ได้รันซ้ำจนสำเร็จ");
        }
        (!self.fresh).then_some("ยังไม่มีผลรันคำสั่งตรวจหลังแก้ไฟล์ล่าสุด")
    }

    // A concurrent command may have seen pre-edit files, even if it finished last.
    pub fn finish_batch(&mut self) -> Option<&'static str> {
        if !self.changed && self.batch.is_empty() {
            return None;
        }
        if self.changed {
            self.edited = true;
            self.fresh = false;
        } else {
            self.fresh = self.edited;
            for (cmd, code) in &self.batch {
                if *code == 0 {
                    self.failed.remove(cmd);
                }
            }
        }
        for (cmd, code) in self.batch.drain(..) {
            if code != 0 {
                self.failed.insert(cmd);
            }
        }
        self.changed = false;
        self.edited
            .then(|| self.gap().unwrap_or("คำสั่งหลังแก้ไฟล์จบด้วย exit 0"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn empty_command_is_not_evidence() {
        let mut review = EditReview::default();
        review.changed = true;
        review.finish_batch();
        review.record("   ", 0);
        review.finish_batch();
        assert!(review.gap().is_some());
    }

    #[test]
    fn same_batch_or_stale_success_is_not_evidence() {
        let mut r = EditReview::default();
        r.batch.push(("test".into(), 0));
        assert!(r.finish_batch().is_none());
        r.changed = true;
        r.batch.push(("test".into(), 0));
        r.finish_batch();
        assert!(r.gap().is_some());
        r.record("echo PASS", 0);
        r.finish_batch();
        assert!(r.gap().is_some());
        r.record("test", 0);
        r.finish_batch();
        assert!(r.gap().is_none());
        r.changed = true;
        r.finish_batch();
        assert!(r.gap().is_some());
    }
    #[test]
    fn unrelated_success_does_not_clear_failure() {
        let mut r = EditReview::default();
        r.changed = true;
        r.finish_batch();
        for (cmd, code) in [("test", 1), ("lint", 0)] {
            r.batch.push((cmd.into(), code));
            r.finish_batch();
            assert!(r.gap().is_some());
        }
        r.batch.push(("test".into(), 0));
        r.finish_batch();
        assert!(r.gap().is_none());
    }
}
