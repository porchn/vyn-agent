import { useMemo, useState } from "react";
import { formatContextCount, store, type StoreState } from "../store";
import { DEFAULT_WS_ID } from "../types";
import Icon from "./icons";

export default function Sidebar({ state }: { state: StoreState }) {
  const [filter, setFilter] = useState("");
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
    for (const s of sessions) {
      const raw = s.workspaceId ?? DEFAULT_WS_ID;
      const key = state.workspaces.some((w) => w.id === raw) ? raw : DEFAULT_WS_ID;
      if (!byWs.has(key)) byWs.set(key, []);
      byWs.get(key)!.push(s);
    }
    // เรียงตามลำดับโปรเจกต์ที่แสดง (โฟลเดอร์เริ่มต้นมาก่อนเสมอ)
    const order = state.workspaces.map((w) => w.id);
    const keys = [...byWs.keys()].sort(
      (a, b) =>
        order.indexOf(a) - order.indexOf(b) ||
        (byWs.get(a)![0]?.ts ?? 0) - (byWs.get(b)![0]?.ts ?? 0)
    );
    return keys.map((k) => {
      const all = byWs.get(k)!;
      return {
        id: k,
        visible: all.filter((s) => !s.hidden),
        hidden: all.filter((s) => s.hidden),
      };
    });
  }, [sessions, state.workspaces]);

  const hiddenTotal = state.sessions.filter((s) => s.hidden).length;

  return (
    <aside className="sidebar">
      <div className="sidebar-head">
        <div className="brand">
          <span className="brand-mark" aria-hidden>
            <Icon name="sparkle" size={16} />
          </span>
          <span className="brand-text">
            <b>Thai Agentic</b>
            <span>agent workspace</span>
          </span>
        </div>
        <button
          className="icon-btn on"
          onClick={() => store.openDialog("picker")}
          title="แชทใหม่ในโปรเจกต์"
          aria-label="แชทใหม่ในโปรเจกต์"
        >
          <Icon name="plus" size={15} />
        </button>
      </div>

      <div className="sidebar-search">
        <input
          type="search"
          placeholder="ค้นหาแชท…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      </div>

      <div className="session-list">
        {sessions.length === 0 && (
          <div className="empty">{q ? "ไม่พบแชทที่ค้นหา" : "ยังไม่มีแชท"}</div>
        )}
        {groups.map((g) => {
          const gws = state.workspaces.find((w) => w.id === g.id);
          const gDefault = g.id === DEFAULT_WS_ID;
          const openHidden = !!showHidden[g.id];
          return (
            <div className="session-group" key={g.id}>
              <div className="group-label ws-group" title={gws?.dir ?? ""}>
                <Icon name={gDefault ? "chat" : "folder"} size={12} />
                <span className="gname">{gws?.name ?? "ทั่วไป"}</span>
                <span className="gcount">{g.visible.length}</span>
                {/* เพิ่มแชทใหม่ในโปรเจกต์นี้ */}
                <button
                  className="icon-btn mini group-act"
                  title={`แชทใหม่ใน ${gws?.name ?? "ทั่วไป"}`}
                  aria-label={`แชทใหม่ใน ${gws?.name ?? "ทั่วไป"}`}
                  onClick={() => store.startChatInWorkspace(g.id)}
                >
                  <Icon name="plus" size={12} strokeWidth={2.2} />
                </button>
              </div>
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
          );
        })}
        {hiddenTotal > 0 && groups.every((g) => g.hidden.length === 0) && (
          <div className="empty-note">{hiddenTotal} แชทที่ซ่อนไว้</div>
        )}
      </div>

      {/* ไม่มีปุ่มเลือก dir ที่ด้านล่างอีกแล้ว — แชทผูกโปรเจกต์ถาวร เปลี่ยนไม่ได้
          ย้ายการเพิ่มโปรเจกต์ไปไว้ที่ปุ่ม + ด้านบน (เลือกโปรเจกต์ → เพิ่มโฟลเดอร์โปรเจกต์) */}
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
      title={s.title}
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
            <span className="title">{s.title}</span>
            <span
              className="icon"
              title="export .md"
              onClick={(e) => {
                e.stopPropagation();
                store.exportSession(s.id);
              }}
            >
              <Icon name="download" size={13} />
            </span>
            {/* ซ่อน / โชว์ */}
            <span
              className="icon"
              title={s.hidden ? "แสดงแชทนี้" : "ซ่อนแชทนี้"}
              onClick={(e) => {
                e.stopPropagation();
                store.hideSession(s.id, !s.hidden);
              }}
            >
              <Icon name={s.hidden ? "eyeOpen" : "eyeOff"} size={13} />
            </span>
            <span
              className="icon"
              title="ลบ"
              onClick={(e) => {
                e.stopPropagation();
                if (!confirm(`ลบแชท "${s.title}" ?`)) return;
                store.deleteSession(s.id);
              }}
            >
              <Icon name="close" size={13} />
            </span>
          </>
        )}
      </div>
      <div className="sess-meta">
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
        {new Date(s.ts).toLocaleString()}
      </div>
      <div className="ctx-row" title={ctxTitle}>
        <span
          className={"ctx-donut" + donutClass}
          style={{ ["--ctx-used" as string]: ratio.toFixed(1) + "%" }}
        />
        <span>
          <Icon name="chip" size={10} /> {ctxLabel}
        </span>
      </div>
    </div>
  );
}
