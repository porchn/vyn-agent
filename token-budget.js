"use strict";

// Same fallback as llm::est_tok. This estimates payload size, not provider charges.
const estTok = text => Math.ceil(Array.from(String(text || "")).length / 4);

function parseTokenBudget(value) {
  if (value == null || value === "") return 0;
  if (typeof value === "string" && /^\d+$/.test(value)) value = Number(value);
  if (!Number.isSafeInteger(value) || value < 0) throw new Error("tokenBudget must be a non-negative integer");
  return value;
}

// One per root run. Siblings reserve input + maximum completion before fetch.
// Wait only when settling a sibling request may free enough capacity.
class TokenBudget {
  constructor(limit) {
    this.limit = parseTokenBudget(limit);
    this.used = 0;
    this.held = 0;
    this.waiters = new Set();
    this.exhausted = false;
  }

  reached(percent) {
    return this.limit > 0 && this.used * 100 >= this.limit * percent;
  }

  get stopped() { return this.exhausted || this.reached(95); }
  get canDelegate() { return !this.exhausted && !this.reached(80); }

  async reserve(input, signal) {
    while (!this.stopped) {
      signal?.throwIfAborted();
      const available = this.limit - this.used - input;
      if (this.limit && available < 64) {
        this.exhausted = true;
        return null;
      }
      const maxTokens = this.limit ? Math.min(4096, available - this.held) : undefined;
      if (maxTokens === undefined || maxTokens >= 64) {
        const held = this.limit ? input + maxTokens : 0;
        this.held += held;
        let open = true;
        return {
          maxTokens,
          settle: (charged = 0) => {
            if (!open) return;
            open = false;
            this.held -= held;
            this.used += charged;
            for (const wake of this.waiters) wake();
          },
        };
      }
      await new Promise(resolve => {
        const wake = () => {
          this.waiters.delete(wake);
          signal?.removeEventListener("abort", wake);
          resolve();
        };
        this.waiters.add(wake);
        signal?.addEventListener("abort", wake, { once: true });
      });
    }
    return null;
  }
}

function usageFor(estimatedInput, message, usage) {
  const valid = n => Number.isSafeInteger(n) && n >= 0;
  const hasIn = valid(usage?.prompt_tokens);
  const hasOut = valid(usage?.completion_tokens);
  const input = hasIn ? usage.prompt_tokens : estimatedInput;
  const output = hasOut ? usage.completion_tokens : estTok(message.content)
    + (message.tool_calls?.length ? estTok(JSON.stringify(message.tool_calls)) : 0);
  return { input, output, hasIn, hasOut, estimated: !hasIn || !hasOut };
}

// Keep the whole latest tool batch (including parallel results) and every ID.
// Compact only older content, leaving instructions, user history and calls intact.
function trimToolResults(messages, tight, oldLimit) {
  let i = messages.length - 1;
  while (i >= 0 && messages[i].role !== "tool") i--;
  const latest = new Map();
  while (i >= 0 && messages[i].role === "tool") {
    const { content, tool_call_id } = messages[i--];
    if (!latest.has(content)) latest.set(content, tool_call_id);
  }
  let recent = true;
  const marker = "…[trimmed]…";
  for (; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== "tool") continue;
    const limit = tight ? 120 : recent ? 600 : oldLimit;
    recent = false;
    const reference = "[same as tool_call_id=" + latest.get(m.content) + "]";
    if (latest.has(m.content) && reference.length < m.content.length) {
      m.content = reference;
    } else if (m.content.length > limit) {
      const chars = Array.from(m.content);
      if (chars.length <= limit) continue;
      const usable = Math.max(0, limit - marker.length);
      const tail = Math.floor(usable / 3);
      m.content = chars.slice(0, usable - tail).join("") + marker + chars.slice(chars.length - tail).join("");
    }
  }
}

module.exports = { TokenBudget, parseTokenBudget, estTok, usageFor, trimToolResults };
