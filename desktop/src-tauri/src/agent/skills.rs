//! CIRCUIT 2: SKILL LIBRARY — tool ที่ agent สร้างเอง แล้วใช้ซ้ำข้ามรอบ
//!
//! `skills/index.json` = ทะเบียน persist (cap 30) · ไฟล์ tool อยู่ใน `tools/<name>.js`
//! ตัว tool ต้องเป็น JS ที่รันเป็น child process (อ่าน JSON args จาก argv[2] → พิมพ์ 1 JSON object)

use crate::agent::tools::valid_tool_name;
use crate::state::{SkillEntry, Store};

pub const SKILLS_CAP: usize = 30;

pub fn load_skills(store: &Store) -> Vec<SkillEntry> {
    store
        .load_skills()
        .into_iter()
        .filter(|s| !s.name.is_empty() && valid_tool_name(&s.name))
        .collect()
}

/// upsert + cap (ตัวออก = calls น้อยสุด/เก่าสุด) — กันทะเบียนบวมเหมือน playbook
pub fn save_skill(store: &Store, entry: SkillEntry) {
    let mut list = load_skills(store);
    match list.iter_mut().find(|s| s.name == entry.name) {
        Some(slot) => *slot = entry,
        None => list.push(entry),
    }
    if list.len() > SKILLS_CAP {
        list.sort_by(|a, b| b.calls.cmp(&a.calls).then(b.last_used.cmp(&a.last_used)));
        list.truncate(SKILLS_CAP);
    }
    let _ = store.save_skills(&list);
}

/// บันทึกว่า tool ถูกเรียกใช้ (นับครั้ง + เวลาล่าสุด)
pub fn bump_usage(store: &Store, name: &str) {
    let mut list = load_skills(store);
    if let Some(s) = list.iter_mut().find(|s| s.name == name) {
        s.calls += 1;
        s.last_used = super::playbook::now_ms();
        let _ = store.save_skills(&list);
    }
}

/// มี tool นี้อยู่ในทะเบียนไหม
pub fn has_skill(store: &Store, name: &str) -> bool {
    load_skills(store).iter().any(|s| s.name == name)
}

/// SPEC ของ skill (คืนค่าเป็น JSON เหมือน tool spec) — ใช้ตอน skill_load
pub fn skill_spec(entry: &SkillEntry) -> serde_json::Value {
    serde_json::json!({
        "type": "function",
        "function": {
            "name": entry.name,
            "description": format!("[custom tool] {}", entry.description),
            "parameters": if entry.params.get("type").and_then(|v| v.as_str()) == Some("object") {
                entry.params.clone()
            } else {
                serde_json::json!({ "type": "object", "properties": {} })
            }
        }
    })
}

/// Progressive disclosure — skill ที่ "ตรงกับงาน" ควรเต็มทันที
/// (ชื่อ skill ปรากฏในงาน หรือคำสำคัญในคำอธิบายปรากฏในงาน)
///
/// ⚠️ parity: คู่กับ `relevantSkillsForTask` ใน research-agent.js — ต้องตรงกันทุกเคส
/// ⚠️ ห้ามใช้ `char::is_alphanumeric()` ตรง ๆ — มันตัดสระ/วรรณยุกต์ไทยออก
///    (เช่น "เครื่องมือ" → เศษ "อง" 4 ตัวอักษร) → ไป match กับคำอื่นมั่ว
fn is_word_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || ('\u{0E00}'..='\u{0E7F}').contains(&c)
}

pub fn relevant_for_task(task: &str, skills: &[SkillEntry]) -> Vec<SkillEntry> {
    let t = task.to_lowercase();
    skills
        .iter()
        .filter(|s| {
            if t.contains(&s.name.to_lowercase()) {
                return true;
            }
            // คำสำคัญยาว ≥4 ตัวอักษรในคำอธิบายที่ปรากฏในงาน
            s.description
                .split(|c: char| !is_word_char(c))
                .filter(|w| w.chars().count() >= 4)
                .any(|w| t.contains(&w.to_lowercase()))
        })
        .cloned()
        .collect()
}

/// แคตตาล็อกแบบสั้น (1 บรรทัดต่อ skill) — โหลดลง system prompt
/// ต้นทุน ~15 tok/skill แทนที่จะยัด schema เต็มทุกตัว
pub fn catalog(skills: &[SkillEntry]) -> String {
    if skills.is_empty() {
        return String::new();
    }
    let mut s = String::from("== SKILL CATALOG (progressive disclosure) ==\n");
    s.push_str("These tools exist but are NOT loaded yet (full schema is hidden to save context). To use one, call skill_load with its name first — it returns the usage and makes the tool callable in this same run.\n");
    for sk in skills {
        let desc: String = sk.description.chars().take(120).collect();
        s.push_str(&format!("- {} — {}\n", sk.name, desc));
    }
    s
}

/// คำอธิบายย่อของ skill (ตอน skill_load) + ตัวอย่าง args
pub fn usage_text(entry: &SkillEntry) -> String {
    let mut s = String::new();
    s.push_str(&format!("SKILL: {}\n", entry.name));
    s.push_str(&format!("DESCRIPTION: {}\n", entry.description));
    let params = entry.params.get("properties").cloned();
    match params {
        Some(p) if !p.is_null() => {
            s.push_str("ARGUMENTS (JSON schema properties):\n");
            s.push_str(&p.to_string());
            s.push('\n');
        }
        _ => s.push_str("ARGUMENTS: none — call it with an empty object {}\n"),
    }
    s.push_str(&format!(
        "TOOL FILE: tools/{}.js (takes JSON args from argv[2], prints one JSON object)",
        entry.name
    ));
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mk(name: &str, desc: &str) -> SkillEntry {
        SkillEntry {
            name: name.to_string(),
            description: desc.to_string(),
            params: serde_json::json!({}),
            created_at: 0,
            last_used: 0,
            calls: 0,
        }
    }

    #[test]
    fn filters_invalid_names() {
        assert!(valid_tool_name("my_tool"));
        assert!(!valid_tool_name("My-Tool"));
        assert!(!valid_tool_name("ab"));
    }

    #[test]
    fn relevant_by_name() {
        let skills = vec![mk("t10_probe_tool", "คืนค่า ZEBRA-9")];
        assert_eq!(
            relevant_for_task("เรียก t10_probe_tool หน่อย", &skills).len(),
            1
        );
    }

    #[test]
    fn relevant_by_keyword() {
        let skills = vec![mk("my_tool", "คำนวณ ผลรวม ตัวเลข")];
        assert_eq!(relevant_for_task("ช่วยคำนวณ 2+2", &skills).len(), 1);
    }

    #[test]
    fn thai_description_is_not_cut_into_fragments() {
        // เดิมใช้ is_alphanumeric() → "เครื่องมือ" ถูกตัดเหลือ "อง" (4 ตัวอักษร)
        // → ไป match กับคำอื่นมั่ว → skill ถูกโหลดเต็มทั้งที่ไม่ตรงงาน
        let skills = vec![mk("t10_probe_tool", "คืนค่า ZEBRA-9 เพื่อทดสอบตัวโหลดเครื่องมือ")];
        let task =
            "เรียก skill_load ด้วยชื่อเครื่องมือที่อยู่ในรายการ SKILL CATALOG ตัวเดียวในนั้น แล้วเรียกเครื่องมือนั้นต่อ";
        let got = relevant_for_task(task, &skills);
        assert!(got.is_empty(), "skill ที่ไม่ตรงงานต้องไม่ถูกโหลดเต็ม");
    }
}
