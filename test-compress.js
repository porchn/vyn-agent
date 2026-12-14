// เทสต์การบีบอัดงาน (task) — ต้องตรงกับ compress.rs ฝั่ง Rust
// เป้าหมาย: รับงานยาวได้โดยไม่ตัดทิ้งเนื้อหาสำคัญ และประหยัด token ที่ไม่จำเป็น
require("./tests/test-env.js");
const { compressTask } = require("./research-agent.js");

let pass = 0;
let fail = 0;
function check(name, cond, extra = "") {
  if (cond) {
    pass++;
    console.log("  ok  -", name);
  } else {
    fail++;
    console.log("  FAIL-", name, extra);
  }
}

console.log("== บีบอัดงาน (compressTask) ==");

// 1. งานสั้น → ไม่แตะ
{
  const c = compressTask("ทดสอบงานสั้น ๆ");
  check("งานสั้นไม่เปลี่ยน", c.text === "ทดสอบงานสั้น ๆ", c.text);
  check("งานสั้นไม่มีโน้ต", c.note === "");
}

// 2. ตัดช่องว่างท้ายบรรทัด + บรรทัดว่างซ้ำ
{
  const c = compressTask("บรรทัดแรก   \n\n\n\nบรรทัดสอง\t\n");
  check("รวมบรรทัดว่างซ้ำ", c.text === "บรรทัดแรก\n\nบรรทัดสอง", JSON.stringify(c.text));
  check("นับบรรทัดที่ถูกตัด", c.removedLines >= 2, String(c.removedLines));
}

// 3. ตัดบรรทัดซ้ำ (ยาว)
{
  const dup = "นี่คือบรรทัดที่ซ้ำกันและยาวพอสมควรจะถูกตัดออกไปหนึ่งครั้ง";
  const c = compressTask(`หัว\n${dup}\nกลาง\n${dup}\nท้าย`);
  check("เหลือบรรทัดซ้ำ 1 บรรทัด", c.text.split(dup).length - 1 === 1, c.text);
}

// 4. บรรทัดสั้นที่ซ้ำ 2 ครั้ง → เก็บไว้ (อาจตั้งใจเขียนซ้ำ)
{
  const c = compressTask("- ข้อ 1\n- ข้อ 1\n- ข้อ 2");
  check("บรรทัดสั้นซ้ำ 2 ครั้งยังอยู่", c.text === "- ข้อ 1\n- ข้อ 1\n- ข้อ 2", c.text);
}

// 5. บรรทัดสั้นซ้ำเยอะ → ตัด (เป็นสัญญาณรบกวน)
{
  const c = compressTask("ซ้ำกัน\n".repeat(20));
  check("บรรทัดสั้นซ้ำ 20 ครั้งถูกยุบ", c.text === "ซ้ำกัน", c.text);
}

// 6. บรรทัดยาวผิดปกติ → หัว+ท้าย + marker
{
  const line = `HEAD_MARKER${"x".repeat(2000)}`;
  const c = compressTask(`${line}TAIL_MARKER`);
  check("บรรทัดยาวถูกตัด", c.truncated === true);
  check("เก็บหัวไว้", c.text.includes("HEAD_MARKER"));
  check("เก็บท้ายไว้", c.text.includes("TAIL_MARKER"));
  check("มี marker กลาง", c.text.includes("ตัดกลางบรรทัด"));
}

// 7. งานยาวมาก → ตัดหัว+ท้าย + marker กลาง
{
  const lines = [];
  for (let i = 0; i < 4000; i++) lines.push(`บรรทัดข้อมูลหมายเลข ${i} สำหรับทดสอบระบบบีบอัดงาน`);
  const c = compressTask(lines.join("\n"));
  check("งานยาวถูกตัดกลาง", c.truncated === true);
  check("เหลือไม่เกิน 40,000 ตัวอักษร", c.newChars <= 40200, String(c.newChars));
  check("มี marker กลาง", c.text.includes("ตัดกลางออก"));
  check("หัวยังอยู่", c.text.startsWith("บรรทัดข้อมูลหมายเลข 0"));
  check("ท้ายยังอยู่", c.text.trimEnd().endsWith("บีบอัดงาน"));
  check("โน้ตบอก % ที่ประหยัด", c.note.includes("%"));
}

// 8. งานว่าง → ปลอดภัย
{
  const c = compressTask("");
  check("งานว่างปลอดภัย", c.text === "" && c.originalChars === 0);
}

console.log(`\nผ่าน ${pass} · ไม่ผ่าน ${fail}`);
process.exit(fail ? 1 : 0);
