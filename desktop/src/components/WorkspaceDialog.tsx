import { useState } from "react";
import { store, type StoreState } from "../store";
import Icon from "./icons";

/**
 * กล่องเพิ่มโฟลเดอร์โปรเจกต์ (เทียบ workspaceDialog ใน ui.html)
 * — พิมพ์ path เอง หรือกด "เลือกจากเครื่อง" เพื่อเปิด native folder picker
 */
export default function WorkspaceDialog({ state }: { state: StoreState }) {
  const [dir, setDir] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [browsing, setBrowsing] = useState(false);

  if (state.dialog !== "workspace") return null;

  const browse = async () => {
    setBrowsing(true);
    setError("");
    try {
      const picked = await store.browseDirectory();
      if (picked) setDir(picked);
    } catch (e) {
      setError(String(e));
    } finally {
      setBrowsing(false);
    }
  };

  const add = async () => {
    const value = dir.trim();
    if (!value) {
      setError("กรอกที่อยู่โฟลเดอร์ก่อน");
      return;
    }
    setBusy(true);
    setError("กำลังตรวจสอบโฟลเดอร์…");
    try {
      await store.addWorkspace(value);
      store.closeDialog();
      setDir("");
      setError("");
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={() => store.closeDialog()}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3>เพิ่มโฟลเดอร์โปรเจกต์</h3>
          <button className="icon-btn" onClick={() => store.closeDialog()} aria-label="ปิด">
            <Icon name="close" size={14} />
          </button>
        </div>

        <div className="modal-body">
          <p className="muted">
            agent จะใช้โฟลเดอร์นี้เป็นพื้นที่ทำงาน — อ่าน/แก้ไฟล์
            และรันคำสั่งใน Docker sandbox
            <br />
            แชทใหม่ที่สร้างต่อจากนี้จะผูกกับโปรเจกต์นี้ถาวร (เปลี่ยนไม่ได้)
          </p>
          <input
            className="ctl"
            autoFocus
            placeholder="D:\Github\my-project"
            value={dir}
            onChange={(e) => setDir(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void add();
            }}
          />
          {error && <div className="err-text">{error}</div>}
        </div>

        <div className="modal-foot">
          <button className="ghost" disabled={browsing} onClick={() => void browse()}>
            <Icon name="folderOpen" size={14} />
            {browsing ? "กำลังเปิด…" : "เลือกจากเครื่อง"}
          </button>
          <span className="spacer" />
          <button className="ghost" onClick={() => store.closeDialog()}>
            ยกเลิก
          </button>
          <button className="primary" disabled={busy} onClick={() => void add()}>
            {busy ? "กำลังเพิ่ม…" : "เพิ่ม"}
          </button>
        </div>
      </div>
    </div>
  );
}
