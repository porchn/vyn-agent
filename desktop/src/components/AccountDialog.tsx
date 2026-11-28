import { useState } from "react";
import { store, type StoreState } from "../store";
import Icon from "./icons";

/**
 * กล่องโปรไฟล์ผู้ใช้ (เทียบ accountDialog ใน ui.html)
 * — โปรไฟล์ · เปลี่ยนรหัสผ่าน · API key · ออกจากระบบ
 */
export default function AccountDialog({ state }: { state: StoreState }) {
  const [name, setName] = useState(state.profile?.name ?? "");
  const [email, setEmail] = useState(state.profile?.email ?? "");
  const [oldPw, setOldPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [key, setKey] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  if (state.dialog !== "account") return null;

  const keyInfo = state.keyInfo;
  const keyStatus = keyInfo?.hasUserKey
    ? `กำลังใช้ key ส่วนตัว ${keyInfo.userKeyTail ? `…${keyInfo.userKeyTail}` : ""}`
    : keyInfo?.hasServerKey
      ? `ใช้ key หลักของเครื่อง${keyInfo.serverKeyTail ? ` …${keyInfo.serverKeyTail}` : ""}${
          keyInfo.keySource ? ` (ที่มา: ${keyInfo.keySource})` : ""
        }`
      : "ยังไม่มี API key — ใส่ด้านล่างเพื่อบันทึก";
  const keyTarget = state.profile
    ? "จะบันทึกเป็น key ส่วนตัวของคุณ (ใช้กับ run ของคุณเท่านั้น)"
    : keyInfo?.dataDir
      ? `จะบันทึกเป็น key ของเครื่องที่ ${keyInfo.dataDir}\\.openrouter_key`
      : "จะบันทึกเป็น key ของเครื่อง";

  const saveProfile = async () => {
    setBusy(true);
    setMsg(await store.saveProfile(name.trim(), email.trim()));
    setBusy(false);
  };

  const savePassword = async () => {
    setBusy(true);
    const res = await store.savePassword(oldPw, newPw);
    setMsg(res);
    setBusy(false);
    if (!res) {
      setOldPw("");
      setNewPw("");
    }
  };

  const saveKey = async () => {
    setBusy(true);
    const res = await store.saveKey(key.trim());
    setMsg(res);
    setBusy(false);
    if (!res) setKey("");
  };

  return (
    <div className="modal-backdrop" onClick={() => store.closeDialog()}>
      <div className="modal wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3>
            <Icon name="user" size={15} /> โปรไฟล์ผู้ใช้
          </h3>
          <button className="icon-btn" onClick={() => store.closeDialog()} aria-label="ปิด">
            <Icon name="close" size={14} />
          </button>
        </div>

        <div className="modal-body">
          {!state.profile && (
            <section>
              <div className="muted">
                โหมด local — ยังไม่ได้เข้าสู่ระบบ (ส่วนโปรไฟล์/รหัสผ่านจึงยังใช้ไม่ได้)
                ส่วน API key ด้านล่างใช้ได้ตามปกติ
              </div>
            </section>
          )}

          {state.profile && (
            <section>
              <h4>โปรไฟล์</h4>
              <label>ชื่อ</label>
              <input
                className="ctl"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <label>อีเมล</label>
              <input
                className="ctl"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
              <button
                className="primary small"
                disabled={busy}
                onClick={() => void saveProfile()}
              >
                บันทึกโปรไฟล์
              </button>
            </section>
          )}

          {state.profile && (
            <section>
              <h4>เปลี่ยนรหัสผ่าน</h4>
              <label>รหัสผ่านเดิม</label>
              <input
                className="ctl"
                type="password"
                value={oldPw}
                onChange={(e) => setOldPw(e.target.value)}
              />
              <label>รหัสผ่านใหม่</label>
              <input
                className="ctl"
                type="password"
                value={newPw}
                onChange={(e) => setNewPw(e.target.value)}
              />
              <button
                className="primary small"
                disabled={busy}
                onClick={() => void savePassword()}
              >
                เปลี่ยนรหัสผ่าน
              </button>
            </section>
          )}

          <section>
            <h4>API key (OpenRouter)</h4>
            <div className="muted">{keyStatus}</div>
            <div className="muted">{keyTarget}</div>
            <input
              className="ctl"
              type="password"
              placeholder="sk-or-v1-…"
              value={key}
              onChange={(e) => setKey(e.target.value)}
            />
            <button className="primary small" disabled={busy} onClick={() => void saveKey()}>
              บันทึก key
            </button>
          </section>

          {msg && <div className="muted">{msg}</div>}
        </div>

        <div className="modal-foot">
          <button className="ghost danger" onClick={() => void store.logout()}>
            ออกจากระบบ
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
