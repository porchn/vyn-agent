"use strict";

// The parent has already isolated all state. Never launch standalone.
if (!process.send || process.env.AGENT_PORT !== "0") throw new Error("Run via test-smoke.js");
if (process.argv.includes("--offline")) {
  global.fetch = async url => {
    if (url !== "https://openrouter.ai/api/v1/models") throw new Error("Unexpected request: " + url);
    return Response.json({ data: [{
      id: "fixture/model", name: "Mock model", context_length: 8192,
      pricing: { prompt: "0", completion: "0" }, supported_parameters: ["tools"],
    }] });
  };
}
const server = require("../server.js");
server.once("listening", () => process.send("http://127.0.0.1:" + server.address().port));
process.once("disconnect", () => server.close());
