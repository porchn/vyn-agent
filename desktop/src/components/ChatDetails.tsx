import {uiLabel as labelUI} from "../language";
import { useState } from "react";
import { isAgentBusy, store, TOOL_ICONS, TOOL_LABELS } from "../store";
import Icon from "./icons";
import type { ChatEntry } from "../types";
import { formatUsage, TOKEN_USAGE_HINT } from "../lib/tokenBudget";

/** แถวเครื่องมือหนึ่งครั้ง (แยกจาก log แบบเดียวกับ JS: "→ tool(args)") */
export interface ToolCall {
  name: string;
  args: string;
  detail: string;
}

export function parseTools(logs: string[]): ToolCall[] {
  const out: ToolCall[] = [];
  for (let i = 0; i < logs.length; i++) {
    const m = logs[i].match(/→\s*([A-Za-z_][\w]*)\((.*)$/);
    if (!m) continue;
    const detail: string[] = [logs[i]];
    for (let j = i + 1; j < logs.length && detail.length < 8; j++) {
      if (/→\s*[A-Za-z_][\w]*\(/.test(logs[j])) break;
      detail.push(logs[j]);
    }
    out.push({ name: m[1], args: m[2], detail: detail.join("\n") });
  }
  return out;
}

type ActivityEntry = Extract<ChatEntry, { kind: "activity" }>;
type UserEntry = Extract<ChatEntry, { kind: "user" }>;

/**
 * แผง "รายละเอียดรอบนี้" — แสดง **ใต้ข้อความ** ที่กดปุ่ม ⓘ (ไม่ใช่ popup)
 *
 * หน้าตางต่างจากข้อความปกตินิดหน่อย (เส้นขอบซ้าย + พื้นจาง + ตัวอักษรเล็ก)
 * เพื่อให้รู้ว่าเป็นส่วนเสริม แต่ไม่แย่งความสนใจจากคำตอบ
 */
export default function DetailPanel({
  activity,
  question,
  onClose,
}: {
  activity: ActivityEntry | null;
  question: UserEntry | null;
  onClose: () => void;
}) {
  const [openTool, setOpenTool] = useState<number | null>(null);
  const [showLog, setShowLog] = useState(false);

  const tools = parseTools(activity?.logs ?? []);
  const c = activity?.counts;
  const runs = activity?.runs ?? [];
  const logs = activity?.logs ?? [];

  return (
    <div className="answer-detail">
      <div className="detail-head">
        <Icon name="info" size={13} />
        <span className="detail-title">{labelUI(14)}</span>
        {c?.usage || c?.tokens ? (
          <span className="detail-chip" title={TOKEN_USAGE_HINT}>
            <Icon name="chip" size={12} /> {formatUsage(c)}
          </span>
        ) : null}
        {c?.errors ? (
          <span className="detail-chip warn">
            <Icon name="alert" size={12} /> {c.errors} {labelUI(15)}
          </span>
        ) : null}
        <span className="spacer" />
        {question ? (
          <button
            className="mini"
            disabled={isAgentBusy(store.getSnapshot())}
            onClick={() => void store.resend(question.id)}
            title={labelUI(16)}
          >
            <Icon name="refresh" size={12} /> {labelUI(17)}
          </button>
        ) : null}
        <button className="mini" onClick={onClose} title={labelUI(18)}>
          <Icon name="chevronDown" size={12} /> {labelUI(1)}
        </button>
      </div>

      <div className="detail-body">
        {tools.length ? (
          <div className="detail-sec">
            <div className="detail-label">{labelUI(19)}{tools.length})</div>
            <div className="tool-timeline">
              {tools.map((t, i) => (
                <div key={i}>
                  <div
                    className={`tool-row ${openTool === i ? "open" : ""}`}
                    onClick={() => setOpenTool(openTool === i ? null : i)}
                    title={t.args}
                  >
                    <span className="t-caret">
                      <Icon name="chevron" size={11} />
                    </span>
                    <span className="t-ico">
                      <Icon name={TOOL_ICONS[t.name] ?? "tool"} size={13} />
                    </span>
                    <span className="t-name">{TOOL_LABELS[t.name] ?? t.name}</span>
                    <span className="t-args">{t.args.replace(/\}$/, "…}")}</span>
                  </div>
                  {openTool === i && <pre className="tool-detail">{t.detail}</pre>}
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="detail-sec">
            <div className="detail-label">{labelUI(20)}</div>
            <div className="detail-empty">{labelUI(21)}</div>
          </div>
        )}

        {runs.length > 0 && (
          <div className="detail-sec">
            <div className="detail-label">{labelUI(22)}{runs.length})</div>
            <div className="run-dock">
              {runs.map((r, i) => (
                <details className="run-card" key={i} open={i === 0}>
                  <summary>
                    <span className={r.code === 0 ? "run-ok" : "run-fail"}>
                      <Icon name={r.code === 0 ? "check" : "close"} size={11} /> {labelUI(23)} {r.code}
                    </span>{" "}
                    · {r.cmd || "คำสั่ง"}{" "}
                    <span className="pane-caption">({r.ms || 0} {labelUI(24)}</span>
                  </summary>
                  <pre>{r.text || "(ไม่มีผลลัพธ์)"}</pre>
                </details>
              ))}
            </div>
          </div>
        )}

        {logs.length > 0 && (
          <div className="detail-sec">
            <div className="detail-label">
              {labelUI(25)}{logs.length})
              <button
                className="mini"
                onClick={() => setShowLog(!showLog)}
                style={{ marginLeft: 8 }}
              >
                {showLog ? "ซ่อน" : "แสดง"}
              </button>
            </div>
            {showLog && <pre className="detail-log">{logs.join("\n")}</pre>}
          </div>
        )}
      </div>
    </div>
  );
}
