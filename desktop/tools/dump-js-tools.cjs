// ดูชุด tool ปัจจุบันของเวอร์ชัน JS (ใช้เทียบ parity กับ Rust)
const fs = require("fs");
const path = require("path");
const src = fs.readFileSync(path.join(__dirname, "..", "..", "research-agent.js"), "utf8");
const grab = (name) => {
  const i = src.indexOf("const " + name + " = [");
  const j = src.indexOf("\n];", i);
  const body = src.slice(i, j);
  return [...body.matchAll(/name:\s*"([a-z_]+)"/g)].map((m) => m[1]);
};
console.log("TOOL_SPECS         =", grab("TOOL_SPECS").join(", "));
console.log("PROJECT_READ_TOOLS =", grab("PROJECT_READ_TOOLS").join(", "));
console.log("CODE_TOOLS         =", grab("CODE_TOOLS").join(", "));
