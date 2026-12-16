import { useEffect, useRef } from "react";
import { isAgentBusy, store, type StoreState } from "../store";
import Icon from "./icons";
import Popover from "./Popover";
import ProjectPicker from "./ProjectPicker";
import Signal from "./Signal";
import ModelPicker from "./ModelPicker";

export default function InputBar({
  state,
  draft,
  setDraft,
}: {
  state: StoreState;
  draft: string;
  setDraft: (v: string) => void;
}) {
  const file = useRef<HTMLInputElement>(null);
  const ref = useRef<HTMLTextAreaElement>(null);

  // ส่งด้วย Enter · ขึ้นบรรทัดใหม่ด้วย Shift+Enter
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const auto = () => {
      el.style.height = "auto";
      el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
    };
    auto();
    return auto;
  }, [draft]);

  const busy = isAgentBusy(state);
  const workers = state.activeSubagents.get(state.currentSessionId)?.size ?? 0;
  const currentRun = state.running || state.queuedSessions.includes(state.currentSessionId);
  const stopping = state.stoppingSessionId === state.currentSessionId;
  const actionLabel = stopping ? "กำลังหยุด…" : currentRun ? "หยุด" : busy ? "Main Agent กำลังทำงานในอีกแชต" : "ส่ง";
  const send = async () => {
    const t = draft.trim();
    if (!t || isAgentBusy(store.getSnapshot())) return;
    setDraft("");
    await store.send(t);
  };

  const fresh = !state.entries.length;
  const ws = store.currentWorkspace();
  useEffect(()=>{if (!state.dialog) ref.current?.focus();},[state.currentSessionId,ws?.id,state.dialog]);
  const code = !!ws && state.settings.mode === "code";
  const { planMode, specMode, delegate, temp } = state.settings;
  const ideas = code ? [
    ["folder", "สำรวจโปรเจกต์", "สำรวจโครงสร้างโปรเจกต์นี้ อธิบายส่วนสำคัญและวิธีเริ่มรัน โดยยังไม่แก้ไฟล์"],
    ["search", "ตรวจหาบั๊ก", "ตรวจโค้ดในโปรเจกต์นี้ หาจุดที่อาจทำงานผิดพลาด พร้อมอธิบายวิธีทดสอบ"],
    ["terminal", "เขียนเทสต์", "ช่วยเขียนเทสต์สำหรับ … โดยใช้รูปแบบเดียวกับเทสต์เดิมของโปรเจกต์"],
  ] : [
    ["globe", "ระดมความคิด", "ช่วยเสนอแนวทางสำหรับ … พร้อมข้อดีและข้อจำกัด"],
    ["note", "สรุปเนื้อหา", "สรุปใจความสำคัญและสิ่งที่ควรทำต่อจากเนื้อหาต่อไปนี้\n"],
    ["compare", "เปรียบเทียบ", "เปรียบเทียบ … กับ … เป็นตาราง พร้อมข้อดี ข้อจำกัด และคำแนะนำ"],
  ];
  const start = (prompt: string) => {
    setDraft(prompt);
    requestAnimationFrame(() => {
      const at = prompt.indexOf("…");
      ref.current?.focus();
      if (at >= 0) ref.current?.setSelectionRange(at, at+1);
      else ref.current?.setSelectionRange(prompt.length, prompt.length);
    });
  };
  const toggle = (key: "planMode" | "specMode" | "delegate") => {
    if (key === "delegate") store.updateSettings({ delegate: !delegate });
    else if (key === "planMode") store.updateSettings({ planMode: !planMode, specMode: false });
    else store.updateSettings({ specMode: !specMode, planMode: false });
  };
  return (
    <div className="input-wrap">
      {fresh && <div className="welcome-screen">
        <Signal />
        <h1>{code ? "วันนี้อยากพัฒนาอะไร?" : "วันนี้ให้ช่วยอะไรดี?"}</h1>
      </div>}
      <div className="composer">
        <div className="input-inner">
          <textarea ref={ref} rows={1} aria-label="ข้อความถึง Vyn Agent"
            placeholder={busy ? "พิมพ์ร่างไว้ได้ระหว่างรอ Main Agent…" :
              code ? "อธิบายสิ่งที่ต้องการสร้างหรือแก้ไข…" : "ถามคำถาม หรือบอกงานที่อยากให้ช่วย…"}
            value={draft} onChange={e => setDraft(e.target.value)}
            onKeyDown={e => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send();
              }
            }} />
        </div>
        <div className="composer-actions">
          <button className="icon-btn" title="แนบข้อความจากไฟล์ UTF-8 (สูงสุด 24 KB)" aria-label="แนบไฟล์ข้อความ" onClick={()=>file.current?.click()}><Icon name="plus" size={16}/></button>
          <input type="file" hidden ref={file} accept="text/*,.md,.json,.csv,.ts,.tsx,.py,.rs" onChange={async e=>{
            const item=e.target.files?.[0];
            e.target.value="";
            if (!item) return;
            if (item.size>24576) return alert("เลือกไฟล์ข้อความขนาดไม่เกิน 24 KB");
            try {
              const content=new TextDecoder("utf-8",{fatal:true}).decode(await item.arrayBuffer());
              if (content.includes("\0")) throw Error();
              if (store.getSnapshot().currentSessionId===state.currentSessionId && ref.current)
                setDraft([ref.current.value,"["+item.name+"]",content].filter(Boolean).join("\n"));
            } catch {alert("เปิดได้เฉพาะไฟล์ข้อความ UTF-8");}
          }}/>
          <ProjectPicker key={state.currentSessionId} state={state}/>
          {ws && <div className="seg" role="group" aria-label="โหมดการทำงาน">
            <button aria-pressed={!code} className={code ? "" : "on"} title="ค้นคว้าและสรุปข้อมูล"
              onClick={() => store.updateSettings({ mode: "research" })}>
              <Icon name="globe" size={15} />วิจัย
            </button>
            <button aria-pressed={code} className={code ? "on" : ""} title="อ่านและแก้ไฟล์ในโปรเจกต์"
              onClick={() => store.updateSettings({ mode: "code" })}>
              <Icon name="terminal" size={15} />โค้ด
            </button>
          </div>}
          <ModelPicker state={state} />
          <span className="spacer"/>
          {workers > 0 && (
            <span className="subagent-live" role="status" title="Subagent กำลังทำงาน">
              Subagent{workers > 1 ? " ×" + workers : ""} กำลังทำงาน
            </span>
          )}
          <Popover className="preferences" label="ตัวเลือกการทำงาน"
            button={<><Icon name="sliders" size={17} />{ws && (planMode || specMode) && <span>{planMode ? "วางแผน" : "สเปก"}</span>}</>}>
            <strong>ตัวเลือกการทำงาน</strong>
            {ws && ([
              ["planMode", "clipboard", "วางแผนก่อนลงมือ", "รอคุณตรวจและอนุมัติแผน"],
              ["specMode", "file", "เขียนสเปก", "ระบุความต้องการ ออกแบบ และแบ่งงาน"],
              ["delegate", "branch", "มอบงานย่อย", "ให้ Agent แบ่งงานและตรวจผล"],
            ] as const).map(([key, icon, label, hint]) =>
              <button key={key} aria-pressed={state.settings[key]} onClick={() => toggle(key)}>
                <Icon name={icon} size={17} /><span>{label}<small>{hint}</small></span><i />
              </button>)}
            <label>การเคลื่อนไหวพื้นหลัง
              <select value={state.settings.motion} onChange={e=>store.updateSettings({motion:e.target.value as typeof state.settings.motion})}>
                <option value="off">ปิด</option><option value="subtle">นุ่มนวล</option><option value="dynamic">ชัดเจน</option>
              </select>
            </label>
            <label>ความคิดสร้างสรรค์
              <input type="number" step="0.1" min="0" max="2" value={temp ?? ""} placeholder="อัตโนมัติ"
                onChange={e => store.updateSettings({temp: e.target.value === "" ? null : Number(e.target.value)})} />
            </label>
          </Popover>
          <button type="button"
            className={"send-btn" + (currentRun ? " stop-btn" : " primary")}
            onClick={() => currentRun ? void store.stop() : void send()}
            disabled={currentRun ? stopping : busy || !draft.trim()}
            aria-label={actionLabel} title={actionLabel}>
            <Icon name={stopping ? "clock" : currentRun ? "stop" : "up"} size={currentRun ? 16 : 20} strokeWidth={2.2}/>
          </button>
        </div>
      </div>
      {fresh && <div className="quick-queries" aria-label="ตัวอย่างงาน">
        {ideas.map(([icon,label,prompt]) =>
          <button key={icon} className="quick-query" disabled={!!draft.trim()} title={prompt} onClick={() => start(prompt)}>
            <Icon name={icon} size={16}/>{label}
          </button>)}
      </div>}
    </div>
  );
}
