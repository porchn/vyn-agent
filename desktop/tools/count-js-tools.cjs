process.env.AGENT_NO_AUTH = "1";
const { getTools } = require("../../research-agent.js");
const code = getTools("code");
const res = getTools("research");
console.log("code mode    =", code.length, "->", code.map((t) => t.function.name).join(", "));
console.log("research mode=", res.length, "->", res.map((t) => t.function.name).join(", "));
