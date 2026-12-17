import {uiLabel as labelUI} from "../language";
import {tr} from "../language";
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
  const actionLabel = stopping ? "กำลังหยุด…" : currentRun ? tr(10) : busy ? "Main Agent กำลังทำงานในอีกแชต" : tr(9);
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
    ["folder", tr(17), "สำรวจโครงสร้างโปรเจกต์นี้ อธิบายส่วนสำคัญและวิธีเริ่มรัน โดยยังไม่แก้ไฟล์"],
    ["search", tr(18), "ตรวจโค้ดในโปรเจกต์นี้ หาจุดที่อาจทำงานผิดพลาด พร้อมอธิบายวิธีทดสอบ"],
    ["terminal", tr(19), "ช่วยเขียนเทสต์สำหรับ … โดยใช้รูปแบบเดียวกับเทสต์เดิมของโปรเจกต์"],
  ] : [
    ["globe", tr(20), "ช่วยเสนอแนวทางสำหรับ … พร้อมข้อดีและข้อจำกัด"],
    ["note", tr(21), "สรุปใจความสำคัญและสิ่งที่ควรทำต่อจากเนื้อหาต่อไปนี้\n"],
    ["compare", tr(22), "เปรียบเทียบ … กับ … เป็นตาราง พร้อมข้อดี ข้อจำกัด และคำแนะนำ"],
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
        <h1>{code ? tr(12) : tr(11)}</h1>
      </div>}
      <div className="composer">
        <div className="input-inner">
          <textarea ref={ref} rows={1} aria-label={tr(23)}
            placeholder={busy ? tr(16) :
              code ? tr(14) : tr(13)}
            value={draft} onChange={e => setDraft(e.target.value)}
            onKeyDown={e => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send();
              }
            }} />
        </div>
        <div className="composer-actions">
          <button className="icon-btn" title={labelUI(80)} aria-label={labelUI(81)} onClick={()=>file.current?.click()}><Icon name="plus" size={16}/></button>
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
          {ws && <div className="seg" role="group" aria-label={labelUI(82)}>
            <button aria-pressed={!code} className={code ? "" : "on"} title={labelUI(83)}
              onClick={() => store.updateSettings({ mode: "research" })}>
              <Icon name="globe" size={15} />{labelUI(84)}
            </button>
            <button aria-pressed={code} className={code ? "on" : ""} title={labelUI(85)}
              onClick={() => store.updateSettings({ mode: "code" })}>
              <Icon name="terminal" size={15} />{labelUI(86)}
            </button>
          </div>}
          <ModelPicker state={state} />
          <span className="spacer"/>
          {workers > 0 && (
            <span className="subagent-live" role="status" title={labelUI(87)}>
              {labelUI(88)}{workers > 1 ? " ×" + workers : ""} {labelUI(89)}
            </span>
          )}
          <Popover className="preferences" label="ตัวเลือกการทำงาน"
            button={<><Icon name="sliders" size={17} />{ws && (planMode || specMode) && <span>{planMode ? "วางแผน" : "สเปก"}</span>}</>}>
            <strong>{labelUI(90)}</strong>
            {ws && ([
              ["planMode", "clipboard", "วางแผนก่อนลงมือ", "รอคุณตรวจและอนุมัติแผน"],
              ["specMode", "file", "เขียนสเปก", "ระบุความต้องการ ออกแบบ และแบ่งงาน"],
              ["delegate", "branch", "มอบงานย่อย", "ให้ Agent แบ่งงานและตรวจผล"],
            ] as const).map(([key, icon, label, hint]) =>
              <button key={key} aria-pressed={state.settings[key]} onClick={() => toggle(key)}>
                <Icon name={icon} size={17} /><span>{label}<small>{hint}</small></span><i />
              </button>)}
            <label>{labelUI(91)}
              <select value={state.settings.motion} onChange={e=>store.updateSettings({motion:e.target.value as typeof state.settings.motion})}>
                <option value="off">{labelUI(1)}</option><option value="subtle">{labelUI(92)}</option><option value="dynamic">{labelUI(93)}</option>
              </select>
            </label>
            <label>{labelUI(94)}
              <input type="number" step="0.1" min="0" max="2" value={temp ?? ""} placeholder={tr(25)}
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
      {fresh && <div className="quick-queries" aria-label={labelUI(95)}>
        {ideas.map(([icon,label,prompt]) =>
          <button key={icon} className="quick-query" disabled={!!draft.trim()} title={prompt} onClick={() => start(prompt)}>
            <Icon name={icon} size={16}/>{label}
          </button>)}
      </div>}
    </div>
  );
}
