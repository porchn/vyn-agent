import { store, type StoreState } from "../store";
import Icon from "./icons";

/**
 * กล่องเลือกโปรเจกต์ก่อนเริ่มแชทใหม่ (เทียบ projectPickerDialog ใน ui.html)
 * — เลือกโปรเจกต์ → แชทใหม่ผูกกับโปรเจกต์นั้น
 */
export default function ProjectPicker({ state }: { state: StoreState }) {
  if (state.dialog !== "picker") return null;

  return (
    <div className="modal-backdrop" onClick={() => store.closeDialog()}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3>เริ่มแชทใหม่ในโปรเจกต์ไหน?</h3>
          <button className="icon-btn" onClick={() => store.closeDialog()} aria-label="ปิด">
            <Icon name="close" size={14} />
          </button>
        </div>

        <div className="modal-body">
          <p className="muted">
            แชทใหม่จะผูกกับโปรเจกต์ที่เลือก <b>ถาวร</b> — เปลี่ยนโปรเจกต์ของแชทหลังสร้างไม่ได้
            (ข้อมูลการคุยผูกกับโปรเจกต์) · โฟลเดอร์ "ทั่วไป" = แชททั่วไป ไม่มีโปรเจกต์
          </p>
          <div className="picker-list">
            {state.workspaces.length === 0 && (
              <div className="empty-note">ยังไม่มีโฟลเดอร์โปรเจกต์</div>
            )}
            {state.workspaces.map((w) => (
              <button
                key={w.id}
                className="picker-item"
                onClick={() => store.startChatInWorkspace(w.id)}
              >
                <span className="txt">
                  <b>{w.name}</b>
                  <span>{w.dir}</span>
                </span>
                <span className="go">แชทใหม่ ›</span>
              </button>
            ))}
          </div>
        </div>

        <div className="modal-foot">
          <button
            className="ghost"
            onClick={() => {
              store.closeDialog();
              store.openDialog("workspace");
            }}
          >
            <Icon name="folderPlus" size={14} />
            เพิ่มโฟลเดอร์โปรเจกต์
          </button>
          <span className="spacer" />
          <button className="ghost" onClick={() => store.closeDialog()}>
            ปิด
          </button>
        </div>
      </div>
    </div>
  );
}
