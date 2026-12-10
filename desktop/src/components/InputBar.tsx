import { useEffect, useRef } from "react";
import { store, type StoreState } from "../store";
import Icon from "./icons";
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

  const queued = state.queuedSessions.includes(state.currentSessionId);

  // ส่งงานของแชทนี้: ถ้าแชทกำลังรัน → งานนี้เข้าคิวของแชทนี้ (ไม่กระทบแชทอื่น)
  // ถ้าคิวของแชทเต็มแล้ว (มี 1 งานรอ) → ไม่รับเพิ่ม
  const send = async () => {
    const t = draft.trim();
    if (!t || queued) return;
    setDraft("");
    await store.send(t);
  };

  const placeholder =
    state.settings.mode === "code"
      ? "ส่งงาน dev … อ่าน/แก้ไฟล์, รันคำสั่ง, สร้าง tool ใหม่"
      : "ส่งงานวิจัยให้ agent …";

  return (
    <div className="input-wrap">
      <div className="composer">
        <div className="input-inner">
          <textarea
            ref={ref}
            rows={1}
            placeholder={placeholder}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void send();
              }
            }}
          />
          {state.running ? (
            <div className="input-actions">
              <button
                className="stop-btn"
                onClick={() => void store.stop()}
                title="หยุดการทำงานของแชทนี้"
                aria-label="หยุด"
              >
                <Icon name="stop" size={14} />
              </button>
              <button
                className="primary send-btn"
                onClick={() => void send()}
                disabled={!draft.trim()}
                title="ส่งต่อคิว — แชทนี้จะรันต่อเมื่องานก่อนหน้าจบ"
                aria-label="ส่งต่อคิว"
              >
                <Icon name="send" size={15} />
              </button>
            </div>
          ) : queued ? (
            <span className="queued-chip" title="งานของแชทนี้รอคิวอยู่">
              <Icon name="queue" size={13} /> รอคิว
            </span>
          ) : (
            <button
              className="primary send-btn"
              onClick={() => void send()}
              disabled={!draft.trim()}
              title="ส่ง (Enter)"
              aria-label="ส่ง"
            >
              <Icon name="send" size={15} />
            </button>
          )}
        </div>
      </div>

      <div className="composer-actions">
        <button
          className={`composer-mode ${state.settings.planMode ? "on" : ""}`}
          onClick={() => {
            const on = !state.settings.planMode;
            store.updateSettings({
              planMode: on,
              // แผนกับสเปกเป็นคนละโหมด — เปิดแผนต้องปิดสเปก
              ...(on ? { specMode: false } : {}),
            });
          }}
          title="โหมดวางแผน: agent เสนอแผนก่อน → คุณกดอนุมัติในแชต → agent ลงมือตามแผน"
        >
          <Icon name="clipboard" size={12} /> แผน
          {state.settings.planMode ? "เปิด" : "ปิด"}
        </button>
        <button
          className={`composer-mode ${state.settings.specMode ? "on" : ""}`}
          onClick={() => {
            const on = !state.settings.specMode;
            store.updateSettings({
              specMode: on,
              // แผนกับสเปกเป็นคนละโหมด — เปิดสเปกต้องปิดแผน
              ...(on ? { planMode: false } : {}),
            });
          }}
          title="โหมดสเปก (Kiro): agent เขียน requirements → design → tasks ก่อนลงมือ → คุณอนุมัติ"
        >
          <Icon name="clipboard" size={12} /> สเปก
          {state.settings.specMode ? "เปิด" : "ปิด"}
        </button>
        <button
          className={`composer-mode ${state.settings.delegate ? "on" : ""}`}
          onClick={() => {
            store.updateSettings({ delegate: !state.settings.delegate });
          }}
          title="โหมดมอบงานย่อย: main แตกงานเป็นชิ้นเล็กที่ตรวจได้ → ให้ sub-agent ทำ → main ตรวจผ่านแล้วค่อยรวม"
        >
          <Icon name="clipboard" size={12} /> มอบงาน
          {state.settings.delegate ? "เปิด" : "ปิด"}
        </button>
        <span className="hint">
          Enter เพื่อส่ง · Shift+Enter เพื่อขึ้นบรรทัดใหม่
        </span>
        <span className="spacer" />

        {/* ---- เลือกโมเดล: อยู่ใต้แชท (ปุ่มตัดข้อความ + เมนูเลือก) ---- */}
        {/* AFFECT ใช้โมเดลหลักเสมอ (รอบ 14) — ไม่มีตัวเลือกโมเดลที่ 2 */}
        <ModelPicker state={state} />
      </div>
    </div>
  );
}
