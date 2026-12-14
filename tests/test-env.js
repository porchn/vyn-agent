"use strict";

// Load first in each standalone test process. Both modules capture paths at import time.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

for (const name of ["../research-agent.js", "../server.js"]) {
  if (require.cache[require.resolve(name)]) throw new Error("Load tests/test-env.js before " + name);
}

// Do not start the app if temp setup, path resolution or fixture writes fail.
const tmp = fs.mkdtempSync(path.join(path.resolve(os.tmpdir()), "thai-agentic-test-"));
process.once("exit", () => {
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
});
const project = path.join(tmp, "project");
fs.mkdirSync(project);
fs.realpathSync(project);

Object.assign(process.env, {
  OPENROUTER_API_KEY: "sk-mock-test",
  AGENT_PROJECT_DIR: project,
  AGENT_AGENTS_FILE: path.join(project, "AGENTS.md"),
  AGENT_USERS_FILE: path.join(tmp, "users.json"),
  AGENT_SESSIONS_FILE: path.join(tmp, "sessions.json"),
  AGENT_WORKSPACES_FILE: path.join(tmp, "workspaces.json"),
  AGENT_WORKSPACE_ROOT: path.join(tmp, "workspaces"),
  AGENT_SCOPE_DIR: path.join(tmp, "projects"),
  AGENT_EVENTS_FILE: path.join(tmp, "events.jsonl"),
  AGENT_PLAYBOOK_FILE: path.join(tmp, "playbook.json"),
  AGENT_EVALS_FILE: path.join(tmp, "evals.json"),
  AGENT_SKILLS_FILE: path.join(tmp, "skills", "index.json"),
  AGENT_PLAN_FILE: path.join(tmp, "plan.json"),
  AGENT_CHECKPOINT_DIR: path.join(tmp, "checkpoints"),
  AGENT_CHECKPOINT_FILE: path.join(tmp, "checkpoints.json"),
  AGENT_PORT: "0",
  AGENT_NO_AUTH: "0",
  AGENT_NO_CHECKPOINTS: "0",
  AGENT_NO_DELEGATION: "0",
  AGENT_NO_EVALS: "0",
});
fs.mkdirSync(process.env.AGENT_WORKSPACE_ROOT);
fs.mkdirSync(process.env.AGENT_SCOPE_DIR);
// Don't migrate the developer's legacy memory into a fresh test scope.
fs.writeFileSync(path.join(process.env.AGENT_SCOPE_DIR, "_legacy_migrated"), "test");
// server.js otherwise seeds ws-root with its own source directory.
fs.writeFileSync(process.env.AGENT_WORKSPACES_FILE, JSON.stringify([
  { id: "ws-root", name: "project", dir: project },
]));

function initGitFixture(dir, files) {
  if (path.dirname(fs.realpathSync(dir)) !== fs.realpathSync(tmp)) {
    throw new Error("Git fixtures must be inside the test directory");
  }
  // A test started from a Git hook may inherit paths to the invoking repository.
  for (const key of Object.keys(process.env)) {
    if (key.startsWith("GIT_")) delete process.env[key];
  }
  process.env.GIT_CEILING_DIRECTORIES = tmp;
  const git = (...args) => execFileSync("git", args, { cwd: dir, windowsHide: true });
  git("init", "--quiet");
  if (fs.realpathSync(git("rev-parse", "--show-toplevel").toString().trim()) !== fs.realpathSync(dir)) {
    throw new Error("Git fixture root mismatch");
  }
  for (const [name, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, name), content, { flag: "wx" });
  }
  git("add", "--", ...Object.keys(files));
  git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "--quiet", "-m", "fixture");
}

async function startTestServer() {
  const server = require("../server.js");
  await require("node:events").once(server, "listening");
  return "http://127.0.0.1:" + server.address().port;
}

module.exports = { tmp, project, initGitFixture, startTestServer };
