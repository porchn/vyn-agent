import {uiLabel as labelUI} from "../language";
import { AnswerPreviews } from "./Preview";
import RunHistory from "./RunHistory";
import { useEffect, useRef, useState } from "react";
import { isAgentBusy, store, TOOL_ICONS, TOOL_LABELS, type StoreState } from "../store";
import Markdown from "./Markdown";
import DetailPanel from "./ChatDetails";
import Icon from "./icons";
import type { ChatEntry } from "../types";
import { formatUsage, TOKEN_USAGE_HINT } from "../lib/tokenBudget";

type ActivityEntry = Extract<ChatEntry, { kind: "activity" }>;
type UserEntry = Extract<ChatEntry, { kind: "user" }>;
type RunStatus = "running" | "queued" | "done";

/** สรุปสถานะการทำงานเป็นข้อความบรรทัดเดียว (ไม่ใช้กล่อง) — ไอคอน flat */
function summaryParts(entry: ActivityEntry | null): React.ReactNode[] {
  if (!entry) return [];
  const c = entry.counts;
  const parts: React.ReactNode[] = [];
  for (const key of Object.keys(TOOL_ICONS)) {
    const n = c.perTool?.[key];
    if (n) {
      parts.push(
        <span className="status-part" key={key}>
          <Icon name={TOOL_ICONS[key]} size={11} /> {n} {TOOL_LABELS[key]}
        </span>
      );
    }
  }
  if (c.perTool?.custom) {
    parts.push(
      <span className="status-part" key="custom">
        <Icon name="tool" size={11} /> {c.perTool.custom} {labelUI(26)}
      </span>
    );
  }
  if (c.queued) {
    parts.push(
      <span className="status-part" key="queued">
        <Icon name="queue" size={11} /> {labelUI(27)}
      </span>
    );
  }
  if (c.usage || c.tokens) {
    parts.push(
      <span className="status-part" key="tok" title={TOKEN_USAGE_HINT}>
        <Icon name="chip" size={11} /> {formatUsage(c)}
      </span>
    );
  }
  if (c.errors) {
    parts.push(
      <span className="status-part warn" key="err">
        <Icon name="alert" size={11} /> {c.errors} {labelUI(15)}
      </span>
    );
  }
  return parts;
}

/** นาฬิกานับเวลาที่กำลังรัน (Manus: แสดงเวลาที่กำลังทำงาน) */
function RunningTimer({ since }: { since: number }) {
  const [sec, setSec] = useState(0);
  useEffect(() => {
    const tick = () => setSec(Math.max(0, Math.round((Date.now() - since) / 1000)));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [since]);
  return <span className="mono-dim">{sec}{labelUI(28)}</span>;
}

const taskLabels: Record<string, string> = {
  "pending": "รอเริ่ม",
  "running": "กำลังทำงาน",
  "verifying": "ส่งให้ตรวจ",
  "passed": "ผ่านการตรวจ",
  "failed": "ไม่ผ่าน",
  "escalated": "ส่งต่อให้ Main Agent",
  "reverting": "กำลังย้อนกลับ",
  "reverted": "ย้อนกลับแล้ว"
};
function taskHistory(lines: string[]) {
  const tasks = new Map<string, string[]>();
  for (const line of lines) {
    const match = /^🧩 task (.+) · (running|pending|verifying|passed|failed|escalated|reverting|reverted)$/.exec(line);
    if (!match) continue;
    const [, id, state] = match;
    const states = tasks.get(id) || [];
    if (states[states.length - 1] !== state) states.push(state);
    tasks.set(id, states);
  }
  return Array.from(tasks, ([id, states]) => {
    const last = states[states.length - 1];
    const complete = ["passed", "failed", "escalated", "reverted"].includes(last);
    return { id, complete, passed: last === "passed", path: states.map(s => s === "running" ? "เริ่มทำงาน" : taskLabels[s]).join(" → ") };
  });
}

const STATUS_TEXT: Record<RunStatus, string> = {
  running: "กำลังทำงาน…",
  queued: "รอคิว…",
  done: "ทำงานเสร็จแล้ว",
};

/** บรรทัดสถานะ (ตัวอักษร + ไอคอน) — ใช้ทั้งตอนรันและใต้คำตอบ */
function StatusLine({
  activity,
  status,
  since,
}: {
  activity: ActivityEntry | null;
  status: RunStatus;
  since: number;
}) {
  const c = activity?.counts;
  const budgetStopped = c?.budgetStopped;
  const running = status === "running";
  const tasks = taskHistory(c?.taskEvents ?? activity?.logs ?? []);
  const passed = tasks.filter(t => t.passed).length;
  const label = budgetStopped ? "หยุดก่อนจบงาน" : running ? c?.phase || STATUS_TEXT.running
    : c?.check?.startsWith("ยัง") || tasks.some(t => !t.complete) ? "ตรวจได้บางส่วน" : STATUS_TEXT[status];
  return (<>
    {activity && c && (tasks.length > 0 || c.goal || c.check || activity.runs.length > 0) &&
      <div className="work-note">
        {c.goal && <div><b>{labelUI(29)}</b> {c.goal}</div>}
        {c.reviewed && <div>{labelUI(30)}</div>}
        {c.check && <div className={c.check.startsWith("ยัง") ? "gap" : ""}>{c.check}</div>}
        {tasks.length > 0 && <details className="task-history">
          <summary>{labelUI(31)} {tasks.length} {labelUI(32)} {passed}</summary>
          {tasks.map(t => <div key={t.id}><b>{t.id}</b> · {t.path}
            {!running && !t.complete && <span className="gap"> {labelUI(33)}</span>}
          </div>)}
        </details>}
        {activity.runs.length > 0 && <details>
          <summary>{labelUI(34)} {activity.runs.length} {labelUI(35)}</summary>
          {activity.runs.map((r, i) => <pre key={i} className={r.code ? "gap" : ""}>
            {r.cmd + "\nexit " + r.code + " · " + r.ms + " ms\n" + r.text}
          </pre>)}
        </details>}
      </div>}
    <div className={"status-line" + (budgetStopped ? " budget-stopped" : "")}>
      <span className={"status-dot" + (status === "running" ? " busy" : "")} />
      <span className="status-text">{label}</span>
      {summaryParts(activity)}
      {status === "running" && <RunningTimer since={since} />}
    </div>
  </>);
}

function PlanCard({
  entry,
  state,
}: {
  entry: Extract<ChatEntry, { kind: "plan" }>;
  state: StoreState;
}) {
  const done = entry.plan.steps.filter((s) => s.done).length;
  return (
    <div className="plan-card">
      <h4>
        <Icon name="clipboard" size={14} /> {entry.plan.title || "แผนงาน"}
      </h4>
      <ol>
        {entry.plan.steps.map((s, i) => (
          <li key={i} className={s.done ? "done" : ""}>
            <Icon name={s.done ? "check" : "circle"} size={12} /> {s.text}
          </li>
        ))}
      </ol>
      <div className="row">
        <span className="badge">
          {done}/{entry.plan.steps.length} {labelUI(36)}
        </span>
        {state.plan && (
          <button className="primary" disabled={isAgentBusy(state)} onClick={() => void store.approvePlan()}>
            <Icon name="check" size={13} /> {labelUI(37)}
          </button>
        )}
      </div>
    </div>
  );
}

/** คำตอบของ agent + สถานะใต้ข้อความ + ปุ่มจัดการ + แผงรายละเอียดแบบ inline */
function AnswerBubble({
  runId,
  entryId,
  text,
  activity,
  userEntry,
  busy,
  running,
  detailOpen,
}: {
  runId?: string;
  entryId: string;
  text: string;
  activity: ActivityEntry | null;
  userEntry: UserEntry | null;
  busy: boolean;
  running: boolean;
  detailOpen: boolean;
}) {
  const [copied, setCopied] = useState(false);

  const copy = () => {
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    });
  };

  return (
    <div className="msg-answer">
      <div className="agent-head">
        <img src="/agent.svg" alt="" width={25} height={25} />
        <span className="answer-name">{labelUI(38)}</span>
      </div>

      <Markdown text={text} />
      {!running && <AnswerPreviews text={text}/> }

      {/* ---- สถานะการทำงาน: ข้อความ + ไอคอน ไม่แยกกล่อง ---- */}
      {activity && <StatusLine activity={activity} status={running ? "running" : "done"} since={activity.ts} />}

      {/* ---- ปุ่มจัดการคำตอบ ---- */}
      <div className="answer-actions">
        <button className="mini" onClick={copy} title={labelUI(39)}>
          <Icon name={copied ? "check" : "copy"} size={12} />
          {copied ? "คัดลอกแล้ว" : "คัดลอก"}
        </button>
        <button
          className="mini"
          onClick={() => userEntry && void store.resend(userEntry.id)}
          disabled={!userEntry || busy}
          title={labelUI(16)}
        >
          <Icon name="refresh" size={12} /> {labelUI(17)}
        </button>
        <button
          className={"mini" + (detailOpen ? " on" : "")}
          onClick={() => store.openDetails(detailOpen ? null : entryId)}
          title={labelUI(40)}
          aria-expanded={detailOpen}
        >
          <Icon name="info" size={12} /> {labelUI(41)}
        </button>
      </div>

      {/* ---- รายละเอียด: แสดงใต้ข้อความ (ไม่ใช่ popup) ---- */}
      {detailOpen && runId && <RunHistory id={runId} />}
      {detailOpen && (
        <DetailPanel
          activity={activity}
          question={userEntry}
          onClose={() => store.openDetails(null)}
        />
      )}
    </div>
  );
}

export default function ChatPane({ state }: { state: StoreState }) {
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [state.entries.length, state.entries]);

  const queued = state.queuedSessions.includes(state.currentSessionId);
  const busy = isAgentBusy(state);

  // เวลาเริ่มของรอบที่กำลังรัน
  const lastActivity = [...state.entries]
    .reverse()
    .find((e) => e.kind === "activity" || e.kind === "user");
  const runSince = lastActivity?.ts ?? Date.now();

  if (!state.entries.length) return null;

  // เดินผ่าน entries: activity จะถูกผูกกับคำตอบถัดไป (ย้ายไปใต้ข้อความ AI)
  const blocks: React.ReactNode[] = [];
  let pendingActivity: ActivityEntry | null = null;
  let pendingUser: UserEntry | null = null;

  for (const e of state.entries) {
    if (e.kind === "user") {
      // สถานะของรอบก่อนที่ไม่มีคำตอบต่อท้าย → แสดงเป็นบรรทัดเดี่ยวก่อนข้อความใหม่
      if (pendingActivity) {
        blocks.push(
          <StatusLine
            key={pendingActivity.id + "-orphan"}
            activity={pendingActivity}
            status="done"
            since={runSince}
          />
        );
        pendingActivity = null;
      }
      pendingUser = e;
      blocks.push(
        <div key={e.id} className="msg-user">
          {e.text}
        </div>
      );
      continue;
    }
    if (e.kind === "activity") {
      pendingActivity = e;
      continue;
    }
    if (e.kind === "answer") {
      blocks.push(
        <AnswerBubble
          key={e.id}
          entryId={e.id}
          runId={e.runId}
          text={e.text}
          activity={pendingActivity}
          userEntry={pendingUser}
          busy={busy}
          running={state.running && pendingActivity?.id === lastActivity?.id && !!pendingActivity}
          detailOpen={state.detailId === e.id}
        />
      );
      pendingActivity = null;
      continue;
    }
    if (e.kind === "error") {
      blocks.push(
        <div key={e.id} className="msg-error">
          <span className="ico">
            <Icon name="alert" size={13} />
          </span>
          <span>{e.text}</span>
        </div>
      );
      if (pendingActivity) {
        blocks.push(
          <StatusLine
            key={e.id + "-act"}
            activity={pendingActivity}
            status="done"
            since={runSince}
          />
        );
      }
      pendingActivity = null;
      continue;
    }
    if (e.kind === "plan") {
      blocks.push(<PlanCard key={e.id} entry={e} state={state} />);
    }
  }

  // activity ที่ยังไม่มีคำตอบ (กำลังรัน / รอคิว / รอบที่ค้าง)
  if (pendingActivity) {
    blocks.push(
      <StatusLine
        key={pendingActivity.id}
        activity={pendingActivity}
        status={state.running ? "running" : queued ? "queued" : "done"}
        since={runSince}
      />
    );
  } else if (state.running || queued) {
    blocks.push(
      <StatusLine
        key="running"
        activity={null}
        status={state.running ? "running" : "queued"}
        since={runSince}
      />
    );
  }

  return (
    <div className="chat">
      <div className="chat-inner">
        {blocks}
        <div ref={endRef} />
      </div>
    </div>
  );
}
