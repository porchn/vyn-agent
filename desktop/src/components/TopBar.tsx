import { useEffect, useState } from "react";
import { store, type StoreState } from "../store";
import * as api from "../api";
import Icon from "./icons";

export default function TopBar({
  state,
  onOpenPanel,
}: {
  state: StoreState;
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

  return (
    <>
      {/* ---------- ชั้นที่ 1: อยู่ที่ไหน · ทำงานกับอะไร ---------- */}
      <header className="topbar">
        {/* ชื่อโปรเจกต์ — ไม่มีกรอบ (เป็นข้อความล้วน) */}
        <span className="ws-pill" title={ws?.dir ?? "ยังไม่ได้เลือกโปรเจกต์"}>
          <Icon name="folder" size={14} className="ico" />
          <b>{ws?.name ?? "ไม่มีโปรเจกต์"}</b>
        </span>

        <span className="spacer" />

        {/* กลุ่มข้อมูลระบบ (ด้านขวา) — ปุ่มโปรเจกต์เด่นที่สุด */}
        <div className="sys-group">
          <button
            className={"proj-btn" + (projectOpen ? " on" : "")}
            onClick={() => store.toggleProject()}
            title={
              projectOpen
                ? "ปิดแผงโปรเจกต์"
                : "เปิดแผงโปรเจกต์ (ไฟล์/โค้ด) ข้างแชท"
            }
            aria-label="เปิดแผงโปรเจกต์"
            aria-pressed={projectOpen}
          >
            <Icon name={projectOpen ? "folderOpen" : "folder"} size={15} />
            <span>โปรเจกต์</span>
          </button>

          <span
            className="ctx-badge"
            title={
              ctxLimit
                ? `ประมาณ input context สูงสุดของรันล่าสุด · model ${fmt(ctxLimit)} tok`
                : "ประมาณ input context สูงสุดของรันล่าสุด"
            }
          >
            <span className={"ctx-bar" + ctxLevel}>
              <i style={{ width: pct + "%" }} />
            </span>
            <Icon name="chip" size={12} />
            {ctxUsed ? fmt(ctxUsed) : "—"}
            {ctxLimit ? ` / ${fmt(ctxLimit)}` : ""}
          </span>

          <button
            className="icon-btn"
            onClick={() => store.toggleTheme()}
            title={state.theme === "dark" ? "สลับเป็นธีมสว่าง" : "สลับเป็นธีมมืด"}
            aria-label="สลับธีม"
          >
            <Icon name={state.theme === "dark" ? "sun" : "moon"} size={15} />
          </button>

          <button
            className="icon-btn"
            onClick={() => store.openDialog("account")}
            title={state.profile?.name ? `บัญชี: ${state.profile.name}` : "บัญชี / API key"}
            aria-label="บัญชี"
          >
            <Icon name="user" size={15} />
          </button>
        </div>
      </header>

      {/* ---------- ชั้นที่ 2: ทำงานยังไง + เครื่องมือของระบบ ---------- */}
      <div className="toolbar">
        <div className="seg" role="group" aria-label="โหมดการทำงาน">
          <button
            className={state.settings.mode === "research" ? "on" : ""}
            onClick={() => store.updateSettings({ mode: "research" })}
            title="โหมดวิจัย: ค้นเว็บ · อ่านหน้าเว็บ · สรุปผลพร้อมแหล่งอ้างอิง"
          >
            <Icon name="search" size={13} /> วิจัย
          </button>
          <button
            className={state.settings.mode === "code" ? "on" : ""}
            onClick={() => store.updateSettings({ mode: "code" })}
            title="โหมดโค้ด: อ่าน/แก้ไฟล์ · รันคำสั่ง · สร้าง tool ใหม่"
          >
            <Icon name="terminal" size={13} /> โค้ด
          </button>
        </div>

        <span className="sep" />
        <label className="field" title="temperature (ว่าง = ใช้ค่าเริ่มต้นของโมเดล)">
          temp
          <input
            type="number"
            step="0.1"
            min="0"
            max="2"
            value={state.settings.temp ?? ""}
            placeholder="auto"
            onChange={(e) =>
              store.updateSettings({
                temp: e.target.value === "" ? null : Number(e.target.value),
              })
            }
          />
        </label>

        <label className="field" title="จำนวนขั้นตอนสูงสุดต่อ run">
          steps
          <input
            type="number"
            min="4"
            max="24"
            value={state.settings.maxSteps}
            onChange={(e) =>
              store.updateSettings({
                maxSteps: Number(e.target.value) || 12,
              })
            }
          />
        </label>

        <span className="spacer" />

        <span className="label">ระบบ</span>
        <button
          className="icon-btn counted"
          onClick={() => onOpenPanel("playbook")}
          title={`playbook — กฎที่ agent เรียนรู้ (${counts.rules})`}
        >
          <Icon name="book" size={14} />
          <span className="badge tiny-num">{counts.rules}</span>
        </button>
        <button
          className="icon-btn counted"
          onClick={() => onOpenPanel("skills")}
          title={`skills — tool ที่ agent สร้างเอง (${counts.skills})`}
        >
          <Icon name="blocks" size={14} />
          <span className="badge tiny-num">{counts.skills}</span>
        </button>
        <button
          className="icon-btn counted"
          onClick={() => onOpenPanel("evals")}
          title={`evals — ชุดตรวจคุณภาพงาน (${counts.evals})`}
        >
          <Icon name="target" size={14} />
          <span className="badge tiny-num">{counts.evals}</span>
        </button>
        <button
          className="icon-btn"
          onClick={() => onOpenPanel("rules")}
          title="กฎของฉัน — กฎส่วนตัวที่คุณเขียนเอง"
        >
          <Icon name="note" size={14} />
        </button>
        <button
          className="icon-btn counted"
          onClick={() => onOpenPanel("checkpoints")}
          title={`checkpoints — จุดคืนค่าก่อนแก้ไฟล์ (${counts.checkpoints})`}
        >
          <Icon name="shield" size={14} />
          <span className="badge tiny-num">{counts.checkpoints}</span>
        </button>
      </div>
    </>
  );
}
