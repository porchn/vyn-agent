import { useEffect, useId, useMemo, useState } from "react";
import { formatContextCount, store, type StoreState } from "../store";
import { DEFAULT_WS_ID } from "../types";
import Icon from "./icons";

const COLLAPSED_PROJECTS_KEY = "ra_collapsed_projects";

function readCollapsedProjects(): Set<string> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(COLLAPSED_PROJECTS_KEY) ?? "[]");
    return new Set(Array.isArray(saved) ? saved.filter((id): id is string => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

export default function Sidebar({ state }: { state: StoreState }) {
  const [filter, setFilter] = useState("");
  const groupIdPrefix = useId();
  const [collapsed, setCollapsed] = useState(readCollapsedProjects);
  useEffect(() => {
    try {
      localStorage.setItem(COLLAPSED_PROJECTS_KEY, JSON.stringify([...collapsed]));
    } catch { /* ยังพับแชตในหน้าต่างนี้ได้ */ }
  }, [collapsed]);
  const [renaming, setRenaming] = useState<string | null>(null);
  // โปรเจกต์ที่กำลัง "ซ่อนไว้" ขยายดูรายการแชทที่ถูกซ่อน
  const [showHidden, setShowHidden] = useState<Record<string, boolean>>({});

  const q = filter.trim().toLowerCase();
  // ค้นหาได้ทั้งชื่อแชทและเนื้อหาในแชท (ตรงกับเว็บ)
  const sessions = q
    ? state.sessions.filter(
        (s) =>
          (s.title || "").toLowerCase().includes(q) ||
          (s.entries ?? []).some((e) =>
            ("text" in e ? e.text : "").toLowerCase().includes(q)
          )
      )
    : state.sessions;

  /**
   * จัดกลุ่มแชทตามโปรเจกต์ — แชทหนึ่งอันอยู่ใต้โปรเจกต์เดียวเท่านั้น (เปลี่ยนไม่ได้)
   * แชทที่ไม่ผูกโปรเจกต์ (หรือโปรเจกต์ถูกลบ) → กลุ่ม "ทั่วไป" (โฟลเดอร์เริ่มต้น)
   * แยกแชทที่ถูกซ่อนไว้ในกลุ่มย่อย "ซ่อนไว้" ของแต่ละโปรเจกต์
   */
  const groups = useMemo(() => {
    const byWs = new Map<string, typeof sessions>();
    if (!q) for (const ws of state.workspaces) byWs.set(ws.id, []);
    for (const s of sessions) {
      const raw = s.workspaceId ?? DEFAULT_WS_ID;
      const key = state.workspaces.some((w) => w.id === raw) ? raw : DEFAULT_WS_ID;
      if (!byWs.has(key)) byWs.set(key, []);
      byWs.get(key)!.push(s);
    }
    return [...byWs.keys()].sort((a,b) => {
      if (a === DEFAULT_WS_ID) return -1;
      if (b === DEFAULT_WS_ID) return 1;
      return state.workspaces.findIndex(w => w.id === a) - state.workspaces.findIndex(w => w.id === b);
    }).map((k) => {
      const all = byWs.get(k)!;
      return {
        id: k,
        visible: all.filter((s) => !s.hidden),
        hidden: all.filter((s) => s.hidden),
      };
    });
  }, [q, sessions, state.workspaces]);

  const allCollapsed = groups.length > 0 && groups.every((group) => collapsed.has(group.id));
  const setProjectExpanded = (id: string, expanded: boolean) => {
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (expanded) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <aside className="sidebar">
      <div className="sidebar-head">
        <div className="brand"><img src="/agent.svg" alt="" width="32" height="32" />
          <b>Vyn Agent</b>
        </div>
      </div>
      <button className="new-chat" onClick={() => store.openDialog("picker")}>
        <Icon name="plus" size={18} strokeWidth={2}/> แชทใหม่
      </button>
      <div className="sidebar-search">
        <Icon name="search" size={16}/>
        <input type="search" aria-label="ค้นหาแชท" placeholder="ค้นหาแชท"
          value={filter} onChange={(e) => setFilter(e.target.value)} />
      </div>
      <div className="sessions-heading">
        <span>{q ? "ผลการค้นหา" : "โปรเจกต์"}</span>
        {!q && groups.length > 0 && (
          <button type="button" className="group-all" onClick={() =>
            setCollapsed(allCollapsed ? new Set() : new Set(groups.map((group) => group.id)))
          }>{allCollapsed ? "ขยายทั้งหมด" : "พับทั้งหมด"}</button>
        )}
      </div>
      <div className="session-list">
        {groups.length === 0 && (
          <div className="empty">{q ? "ไม่พบแชทที่ค้นหา" : "ยังไม่มีแชท"}</div>
        )}
        {groups.map((g, index) => {
          const gws = state.workspaces.find((w) => w.id === g.id);
          const gDefault = g.id === DEFAULT_WS_ID;
          const openHidden = !!q || !!showHidden[g.id];
          const expanded = !!q || !collapsed.has(g.id);
          const chatsId = groupIdPrefix + "-project-" + index;
          const name = gws?.name ?? "ทั่วไป";
          const hasCurrent = [...g.visible, ...g.hidden].some((s) => s.id === state.currentSessionId);
          return (
            <div className="session-group" key={g.id}>
              <div className={"group-label ws-group" + (!expanded && hasCurrent ? " current-project" : "")} title={gws?.dir ?? ""}>
                <button type="button" className="project-fold" disabled={!!q}
                  aria-expanded={expanded} aria-controls={chatsId}
                  onClick={() => setProjectExpanded(g.id, !expanded)}>
                  <Icon name={expanded ? "chevronDown" : "chevron"} size={12} />
                  <Icon name={gDefault ? "chat" : expanded ? "folderOpen" : "folder"} size={16} />
                  <span className="gname">{name}</span>
                  <span className="gcount" aria-label={g.visible.length + " แชต"}>{g.visible.length}</span>
                </button>
                <button type="button" className="icon-btn mini group-act"
                  title={"แชตใหม่ใน " + name} aria-label={"แชตใหม่ใน " + name}
                  onClick={() => {
                    store.startChatInWorkspace(g.id);
                    setProjectExpanded(g.id, true);
                  }}>
                  <Icon name="plus" size={14} strokeWidth={2} />
                </button>
              </div>
              <div id={chatsId} className="project-chats" hidden={!expanded}>
                {g.visible.length === 0 && g.hidden.length === 0 && <div className="project-empty">ยังไม่มีแชต</div>}
                {g.visible.map((s) => (
                  <SessionRow
                    key={s.id}
                    s={s}
                    state={state}
                    renaming={renaming === s.id}
                    onRenameStart={() => setRenaming(s.id)}
                    onRenameEnd={() => setRenaming(null)}
                  />
                ))}

                {/* แชทที่ถูกซ่อนไว้ในโปรเจกต์นี้ */}
                {g.hidden.length > 0 && (
                  <>
                    <button
                      className={`hidden-toggle ${openHidden ? "open" : ""}`}
                      aria-expanded={openHidden} disabled={!!q}
                      onClick={() =>
                        setShowHidden((prev) => ({ ...prev, [g.id]: !openHidden }))
                      }
                      title={openHidden ? "ซ่อนรายการที่ซ่อนไว้" : "ดูแชทที่ซ่อนไว้"}
                    >
                      <Icon name={openHidden ? "chevronDown" : "chevron"} size={10} strokeWidth={2} />
                      <span>ซ่อนไว้</span>
                      <span className="gcount">{g.hidden.length}</span>
                    </button>
                    {openHidden &&
                      g.hidden.map((s) => (
                        <SessionRow
                          key={s.id}
                          s={s}
                          state={state}
                          renaming={renaming === s.id}
                          onRenameStart={() => setRenaming(s.id)}
                          onRenameEnd={() => setRenaming(null)}
                        />
                      ))}
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <button className="account-link" onClick={() => store.openDialog("account")} title="บัญชีและ API key">
        <span className="profile-mark">{state.profile?.name?.trim().slice(0, 1).toUpperCase() || <Icon name="user" size={18}/>}</span>
        <span>{state.profile?.name || "บัญชีของฉัน"}<small>จัดการบัญชีและ API key</small></span>
        <Icon name="chevron" size={14} />
      </button>
    </aside>
  );
}

/** แถวแชทหนึ่งอัน — พร้อมปุ่มจัดการ: เปลี่ยนชื่อ / ซ่อน / ลบ */
function SessionRow({
  s,
  state,
  renaming,
  onRenameStart,
  onRenameEnd,
}: {
  s: StoreState["sessions"][number];
  state: StoreState;
  renaming: boolean;
  onRenameStart: () => void;
  onRenameEnd: () => void;
}) {
  const ctx = store.sessionContext(s);
  const remaining = ctx.limit ? Math.max(0, ctx.limit - ctx.used) : null;
  const ratio = ctx.limit
    ? Math.min(100, Math.max(0, (ctx.used / ctx.limit) * 100))
    : 0;
  const donutClass = ratio >= 95 ? " full" : ratio >= 80 ? " high" : "";
  const ctxLabel =
    remaining == null
      ? `~${formatContextCount(ctx.used)} ใช้`
      : `~${formatContextCount(ctx.used)} · ${formatContextCount(remaining)} เหลือ`;
  const ctxTitle =
    "ประมาณการ input context รอบล่าสุด" +
    (ctx.model ? " · " + ctx.model : "") +
    (ctx.measured
      ? " · รวม system prompt, tools และประวัติที่ส่งให้โมเดล"
      : " · ประเมินจากข้อความแชท ยังไม่มีค่ารอบรันจริง");
  // แชทแต่ละอันมีสถานะของตัวเอง — ไม่ปนกับแชทอื่น
  const isRunning = state.runningSessions.includes(s.id);
  const isQueued = state.queuedSessions.includes(s.id);

  return (
    <div
      className={`session-item ${s.id === state.currentSessionId ? "active" : ""} ${
        s.hidden ? "is-hidden" : ""
      }`}
      data-sid={s.id}
      onClick={() => store.selectSession(s.id)}
      onDoubleClick={() => onRenameStart()}
      title={s.title + " · " + new Date(s.ts).toLocaleString() + " · " + ctxLabel + "\n" + ctxTitle}
      tabIndex={renaming ? -1 : 0}
      onKeyDown={e => { if (e.target === e.currentTarget && e.key === "Enter") store.selectSession(s.id); }}
    >
      <div className="sess-row">
        {renaming ? (
          <input
            autoFocus
            defaultValue={s.title}
            onClick={(e) => e.stopPropagation()}
            onBlur={(e) => {
              store.renameSession(s.id, e.target.value);
              onRenameEnd();
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") (e.target as HTMLInputElement).blur();
              if (e.key === "Escape") onRenameEnd();
            }}
          />
        ) : (
          <>
            <Icon name="chat" size={15} />
            <span className="title">{s.title}</span>
            <button type="button"
              className="icon"
              title="ส่งออกเป็น Markdown" aria-label="ส่งออกแชท"
              onClick={(e) => {
                e.stopPropagation();
                store.exportSession(s.id);
              }}
            >
              <Icon name="download" size={13} />
            </button>
            {/* ซ่อน / โชว์ */}
            <button type="button"
              className="icon"
              title={s.hidden ? "แสดงแชทนี้" : "ซ่อนแชทนี้"}
              onClick={(e) => {
                e.stopPropagation();
                store.hideSession(s.id, !s.hidden);
              }}
            >
              <Icon name={s.hidden ? "eyeOpen" : "eyeOff"} size={13} />
            </button>
            <button type="button"
              className="icon"
              title="ลบแชท" aria-label="ลบแชท" disabled={isRunning || isQueued}
              onClick={(e) => {
                e.stopPropagation();
                if (!confirm(`ลบแชท "${s.title}" ?`)) return;
                store.deleteSession(s.id);
              }}
            >
              <Icon name="trash2" size={13} />
            </button>
          </>
        )}
      </div>
      {(isRunning || isQueued) && <div className="sess-meta">
        {isRunning && (
          <span className="sess-status running">
            <span className="pulse" /> กำลังทำงาน
          </span>
        )}
        {isQueued && (
          <span className="sess-status queued">
            <Icon name="queue" size={10} /> รอคิว
          </span>
        )}
      </div>}
      {ctx.limit > 0 && ratio >= 80 && <span title={ctxLabel} className={"ctx-donut" + donutClass}
        style={{ ["--ctx-used" as string]: ratio.toFixed(1) + "%" }} />}
    </div>
  );
}
