import {uiLabel as labelUI} from "../language";
import { useEffect, useRef, useState } from "react";
import { store, type StoreState } from "../store";
import Icon from "./icons";

/**
 * เลือกโมเดล AI (ใต้แชท)
 *
 * เดิมใช้ <select> ของเบราว์เซอร์ — ชื่อโมเดลยาว (เช่น "NVIDIA: Nemotron 3.5 Super VL (free)")
 * ทำให้กินความกว้างแถวล่างจนดูอึดอัด จึงเปลี่ยนเป็นปุ่มตัดข้อความแบบ ellipsis
 * + เมนูแบบ listbox ที่เลื่อนได้ และตัดคำว่า "(free)" ท้ายชื่อออก
 * (OpenRouter ใส่ "(free)" มาในชื่ออยู่แล้ว — เดิมโค้ดเติม " · free" ทับ จึงซ้ำสองครั้ง)
 */
export default function ModelPicker({ state }: { state: StoreState }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const toolModels = state.models.filter((m) => m.tools);
  const current = state.models.find((m) => m.id === state.settings.model) ?? null;
  const label = state.settings.model
    ? current
      ? cleanName(current.name)
      : state.settings.model
    : "โมเดลเริ่มต้น";

  // ปิดเมนูเมื่อคลิกที่อื่น หรือกด Esc
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const pick = (id: string) => {
    store.updateSettings({ model: id });
    setOpen(false);
  };

  return (
    <div className="model-pick" ref={ref}>
      <button
        className={"model-trigger" + (open ? " open" : "")}
        onClick={() => setOpen((v) => !v)}
        title={current ? `โมเดล: ${current.name}` : "โมเดลเริ่มต้น"}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={labelUI(111)}
      >
        <Icon name="chip" size={13} />
        <span className="model-label">{label}</span>
        <Icon name="chevronDown" size={10} className="model-caret" />
      </button>

      {open && (
        <div className="model-menu" role="listbox" aria-label={labelUI(112)}>
          <button
            className={"model-item" + (!state.settings.model ? " sel" : "")}
            role="option"
            aria-selected={!state.settings.model}
            onClick={() => pick("")}
          >
            <span className="model-item-name">{labelUI(113)}</span>
            {!state.settings.model && <Icon name="check" size={13} />}
          </button>

          {toolModels.map((m) => (
            <button
              key={m.id}
              className={"model-item" + (m.id === state.settings.model ? " sel" : "")}
              role="option"
              aria-selected={m.id === state.settings.model}
              onClick={() => pick(m.id)}
              title={m.name}
            >
              <span className="model-item-name">{cleanName(m.name)}</span>
              {m.free && <span className="model-free">{labelUI(114)}</span>}
              {m.id === state.settings.model && <Icon name="check" size={13} />}
            </button>
          ))}

          {toolModels.length === 0 && (
            <div className="model-empty">
              {state.models.length === 0
                ? "กำลังโหลดรายชื่อโมเดล…"
                : "ยังไม่พบโมเดลที่รองรับ tool calling"}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** ตัดป้าย "(free)" ท้ายชื่อโมเดลออก เพื่อไม่ให้ซ้ำกับป้าย free ของเราเอง */
function cleanName(name: string): string {
  return name.replace(/\s*\(free\)\s*$/i, "").trim() || name;
}
