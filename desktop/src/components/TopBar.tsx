import {uiLabel as labelUI} from "../language";
import { useEffect, useState } from "react";
import { store, type StoreState } from "../store";
import * as api from "../api";
import Popover from "./Popover";
import Icon from "./icons";

export default function TopBar({
  state,
  onOpenPanel,
  collapsed,
  onToggle,
}: {
  state: StoreState;
  collapsed: boolean;
  onToggle: () => void;
  onOpenPanel: (p: string) => void;
}) {
  const [counts, setCounts] = useState({ rules: 0, skills: 0, evals: 0, checkpoints: 0 });
  const ws = store.currentWorkspace();

  useEffect(() => {
    let alive = true;
    const refresh = async () => {
      try {
        const [pb, sk, ev, ck] = await Promise.all([
          api.getPlaybook(),
          api.getSkills(),
          api.getEvals(),
          api.getCheckpoints(),
        ]);
        if (!alive) return;
        setCounts({
          rules: pb.rules?.length ?? 0,
          skills: sk.tools?.length ?? 0,
          evals: ev.evals?.length ?? 0,
          checkpoints: ck.length ?? 0,
        });
      } catch {
        /* ยังไม่พร้อม — ไม่ต้องแสดง */
      }
    };
    refresh();
    const t = setInterval(refresh, 15000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  // ⛁ context ของรันล่าสุด
  const lastActivity = [...state.entries]
    .reverse()
    .find((e) => e.kind === "activity");
  const ctxUsed = lastActivity?.kind === "activity" ? lastActivity.counts.contextUsed : 0;
  const ctxLimit = lastActivity?.kind === "activity" ? lastActivity.counts.modelContext : 0;
  const fmt = (n: number) => (n >= 1024 ? (n / 1024).toFixed(1) + "k" : String(n));
  const pct = ctxLimit ? Math.min(100, Math.round((ctxUsed / ctxLimit) * 100)) : 0;
  const ctxLevel = pct >= 95 ? " full" : pct >= 80 ? " high" : "";

  const projectOpen = state.view === "project";
  const current = state.sessions.find(s => s.id === state.currentSessionId);
  const panels = [
    ["playbook", "book", "บทเรียนของ Agent", counts.rules],
    ["skills", "blocks", "ทักษะของ Agent", counts.skills],
    ["evals", "target", "ชุดตรวจคุณภาพ", counts.evals],
    ["rules", "note", "คำสั่งส่วนตัว", null],
    ["checkpoints", "shield", "จุดคืนค่า", counts.checkpoints],
  ] as const;
  return (
    <header className="topbar">
      <button className="icon-btn" aria-label={collapsed ? "เปิดแถบข้าง" : "ปิดแถบข้าง"}
        aria-expanded={!collapsed} title={collapsed ? "เปิดแถบข้าง" : "ปิดแถบข้าง"} onClick={onToggle}>
        <Icon name="panel" size={18} />
      </button>
      <div className="crumbs">
        <span className="ws-pill" title={ws?.dir}>
          <Icon name={ws?"folder":"chat"} size={16} /><b>{ws?.name ?? "ทั่วไป"}</b>
        </span>
        <Icon name="chevron" size={12} />
        <span className="crumb-current">{current?.title || "แชทใหม่"}</span>
      </div>
      <div className="sys-group">
        {ctxUsed > 0 && <span className="ctx-badge" title={labelUI(178)}>
          {ctxLimit > 0 && <span className={"ctx-bar" + ctxLevel}><i style={{ width: pct + "%" }} /></span>}
          {fmt(ctxUsed)}{ctxLimit ? " / " + fmt(ctxLimit) : ""}
        </span>}
        {ws && <><Popover label="เครื่องมือของ Agent" className="toolbox"
          button={<><Icon name="blocks" size={17}/><span>{labelUI(179)}</span><Icon name="chevronDown" size={12}/></>}>
          {panels.map(([panel, icon, label, count]) => (
            <button key={panel} data-close onClick={() => onOpenPanel(panel)}>
              <Icon name={icon} size={16}/>{label}{count !== null && <small>{count}</small>}
            </button>
          ))}
        </Popover>
        <button className={"proj-btn" + (projectOpen ? " on" : "")}
          onClick={() => store.toggleProject()}
          title={projectOpen ? "ปิดแผงโปรเจกต์" : "เปิดไฟล์และโค้ดข้างแชท"}
          aria-label={labelUI(180)} aria-pressed={projectOpen}>
          <Icon name="panelRight" size={16} /><span>{labelUI(181)}</span>
        </button>
        </>}
        <button className="icon-btn" onClick={() => store.toggleTheme()}
          title={state.theme === "dark" ? "ใช้ธีมสว่าง" : "ใช้ธีมมืด"} aria-label={labelUI(182)}>
          <Icon name={state.theme === "dark" ? "sun" : "moon"} size={18} />
        </button>
        {collapsed && <button className="icon-btn" onClick={() => store.openDialog("account")}
          title={labelUI(171)} aria-label={labelUI(183)}><Icon name="user" size={17}/></button>}
      </div>
    </header>
  );
}
