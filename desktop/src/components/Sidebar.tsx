import {uiLabel as labelUI} from "../language";
import {tr} from "../language";
import { version } from "../../src-tauri/tauri.conf.json";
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

export default function Sidebar({ state, schedule }: { state: StoreState; schedule?: React.ReactNode }) {
  const [filter, setFilter] = useState("");
  const groupIdPrefix = useId();
  const [collapsed, setCollapsed] = useState(readCollapsedProjects);
  useEffect(() => {
    try {
      localStorage.setItem(COLLAPSED_PROJECTS_KEY, JSON.stringify([...collapsed]));
    } catch { /* ยังพับแชตในหน้าต่างนี้ได้ */ }
  }, [collapsed]);
  const selected = store.currentWorkspace()?.id ?? DEFAULT_WS_ID;
  useEffect(()=>{setCollapsed(prev=>{ const next=new Set(prev); next.delete(selected); return next; });},[selected,state.currentSessionId]);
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
   * แชทที่ไม่ผูกโปรเจกต์ (หรือโปรเจกต์ถูกลบ) → กลุ่ม "ทั่วไป"
   * แยกแชทที่ถูกซ่อนไว้ในกลุ่มย่อย "ซ่อนไว้" ของแต่ละโปรเจกต์
   */
  const groups = useMemo(() => {
    const byWs = new Map<string, typeof sessions>();
    if (!q) for (const ws of state.workspaces) byWs.set(ws.id, []);
    for (const s of sessions) {
      if (!s.entries?.length) continue;
      const raw = s.workspaceId ?? DEFAULT_WS_ID;
      const key = state.workspaces.some((w) => w.id === raw) ? raw : DEFAULT_WS_ID;
      if (!byWs.has(key)) byWs.set(key, []);
      byWs.get(key)!.push(s);
    }
    if (!q) byWs.set(DEFAULT_WS_ID,byWs.get(DEFAULT_WS_ID) ?? []);
    for (const list of byWs.values()) list.sort((a,b)=>b.ts-a.ts);
    return [...byWs.keys()].sort((a,b) => {
      if (a===DEFAULT_WS_ID) return 1;
      if (b===DEFAULT_WS_ID) return -1;
      return (byWs.get(b)?.[0]?.ts??0)-(byWs.get(a)?.[0]?.ts??0);
    }).map((k) => {
      const all = byWs.get(k)!;
      return {
        id: k,
        visible: all.filter((s) => !s.hidden),
        hidden: all.filter((s) => s.hidden),
      };
    });
  }, [q, sessions, state.workspaces]);

  const setProjectExpanded = (id: string, expanded: boolean) => {
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (expanded) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const projects = groups.filter(g=>g.id!==DEFAULT_WS_ID);
  const recent = groups.find(g=>g.id===DEFAULT_WS_ID);
  return (
    <aside className="sidebar">
      <div className="sidebar-head">
        <div className="brand"><img src="/agent.svg" alt="" width="32" height="32" />
          <b>{labelUI(38)}</b>
        </div>
      </div>
      <button className="new-chat" onClick={() => { setFilter(""); store.newChat(); }}>
        <Icon name="plus" size={18} strokeWidth={2}/> {tr(0)}
      </button>
      <div className="sidebar-search">
        <Icon name="search" size={16}/>
        <input type="search" aria-label={tr(1)} placeholder={tr(1)}
          value={filter} onChange={(e) => setFilter(e.target.value)} />
      </div>
      <div className="session-list">
        {!groups.length && <div className="empty">{labelUI(168)}</div>}
        {(!q || projects.length>0) && <section aria-labelledby="projects-label">
          <div className="sessions-heading">
            <h2 id="projects-label">{tr(2)}</h2>
            <button className="add-project" title={labelUI(169)} onClick={()=>{setFilter("");store.openDialog("newProject")}}>
              <Icon name="plus" size={14}/>{tr(3)}
            </button>
          </div>
          {!projects.length && <div className="project-empty">{labelUI(170)}</div>}
          {projects.map((g,index)=>renderGroup(g,index))}
        </section>}
        {recent && <section aria-labelledby="recents-label">
          <div className="sessions-heading"><h2 id="recents-label">{tr(4)}</h2></div>
          {renderGroup(recent,projects.length)}
        </section>}
      </div>

      {schedule}
      <button className="sidebar-settings" aria-current={state.dialog==="settings"?"page":undefined} onClick={()=>store.openDialog("settings")}>
        <Icon name="sliders" size={17}/> {tr(5)}
        <span className="sidebar-version">{"v" + version}</span>
        <Icon name="chevron" size={13}/>
      </button>
      <button className="account-link" onClick={() => store.openDialog("account")} title={labelUI(171)}>
        <span className="profile-mark">{state.profile?.name?.trim().slice(0, 1).toUpperCase() || <Icon name="user" size={18}/>}</span>
        <span>{state.profile?.name || "บัญชีของฉัน"}<small>{labelUI(172)}</small></span>
        <Icon name="chevron" size={14} />
      </button>
    </aside>
  );

  function renderGroup(g: typeof groups[number], index:number) {
          const gws = state.workspaces.find((w) => w.id === g.id);
          const gDefault = g.id === DEFAULT_WS_ID;
          const openHidden = !!q || !!showHidden[g.id];
          const expanded = gDefault || !!q || !collapsed.has(g.id);
          const chatsId = groupIdPrefix + "-project-" + index;
          const name = gws?.name ?? "ทั่วไป";
          const hasCurrent = [...g.visible, ...g.hidden].some((s) => s.id === state.currentSessionId);
          return (
            <div className={gDefault?"recent-list":"session-group"} key={g.id}>
              {!gDefault && <div className={"group-label ws-group" + (!expanded && hasCurrent ? " current-project" : "")} title={gws?.dir ?? ""}>
                <button type="button" className="project-fold" disabled={!!q}
                  aria-expanded={expanded} aria-controls={chatsId}
                  onClick={() => setProjectExpanded(g.id, !expanded)}>
                  <Icon name={expanded ? "chevronDown" : "chevron"} size={12} />
                  <Icon name={expanded ? "folderOpen" : "folder"} size={16} />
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
              </div>}
              <div id={chatsId} className={gDefault?"recent-chats":"project-chats"} hidden={!expanded}>
                {gDefault && g.visible.length === 0 && g.hidden.length === 0 && <div className="project-empty">{labelUI(173)}</div>}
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
                      <span>{labelUI(174)}</span>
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
  }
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
      className={`session-item ${state.dialog!=="settings" && s.id === state.currentSessionId ? "active" : ""} ${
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
              title={labelUI(175)} aria-label={labelUI(176)}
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
              title={labelUI(177)} aria-label={labelUI(177)} disabled={isRunning || isQueued}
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
            <span className="pulse" /> {labelUI(89)}
          </span>
        )}
        {isQueued && (
          <span className="sess-status queued">
            <Icon name="queue" size={10} /> {labelUI(27)}
          </span>
        )}
      </div>}
      {ctx.limit > 0 && ratio >= 80 && <span title={ctxLabel} className={"ctx-donut" + donutClass}
        style={{ ["--ctx-used" as string]: ratio.toFixed(1) + "%" }} />}
    </div>
  );
}
