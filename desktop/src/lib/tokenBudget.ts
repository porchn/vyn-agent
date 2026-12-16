import type { ActivityCounts } from "../types";

export const TOKEN_USAGE_HINT =
  "โทเคนที่ใช้ในลูป Main และ Sub รวมค่าประมาณเมื่อโมเดลไม่รายงานยอด";

/** Final main-loop totals replace all estimates, even for a zero-token run. */
export function tallyTokens(counts: ActivityCounts, line: string) {
  const summary = line.trim().match(/^⛁ usage main=(\d+) sub=(\d+) total=(\d+) budget=(\d+)$/);
  if (summary) {
    const [main, sub, total] = summary.slice(1, 4).map(Number);
    counts.usage = { main, sub, total };
    counts.tokens = total;
  } else if (!counts.usage && line.includes("⛁") && !/total/i.test(line)) {
    const estimate = line.match(/~?([\d,]+)\s*tok/);
    if (estimate) counts.tokens += Number(estimate[1].replace(/,/g, ""));
  }
}

export function formatUsage(c: ActivityCounts): string {
  if (!c.usage) return c.tokens.toLocaleString() + " tok";
  const { main, sub, total } = c.usage;
  return `Main ${main.toLocaleString()} · Sub ${sub.toLocaleString()} · รวม ${total.toLocaleString()} tok`;
}
