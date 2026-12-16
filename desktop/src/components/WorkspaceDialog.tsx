import DataPanel from "./DataPanel";
import MemoryPanel from "./MemoryPanel";
import RunHistory from "./RunHistory";
import { version } from "../../src-tauri/tauri.conf.json";
import { useEffect, useState } from "react";
import { store, type StoreState } from "../store";
import { pickDirectory, projectBase, setProjectBase } from "../api";
import Icon from "./icons";

export default function WorkspaceDialog({state}:{state:StoreState}) {
  const create = ["create","newProject","resumeCreate"].includes(state.dialog ?? "");
  const [saved,setSaved]=useState(false);
  const [initial,setInitial] = useState("");
  const [dir,setDir] = useState("");
  const [name,setName] = useState("");
  const settings=state.dialog==="settings";
  const [loading,setLoading] = useState(create || settings);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  useEffect(()=>{
    if (!create && !settings) return;
    let live=true;
    projectBase().then(path=>{
      if (live) {setDir(path);setInitial(path);}
    }).catch(e=>{ if(live) setError(String(e)); })
      .finally(()=>{ if(live) setLoading(false); });
    return ()=>{live=false};
  },[create,settings]);
  if (!create && !settings && state.dialog!=="workspace" && state.dialog!=="resumeOpen") return null;
  const close=()=>{if(!busy) store.closeDialog()};
  const browse=async()=>{
    setBusy(true);
    try {
      const picked=await pickDirectory();
      if (picked) {setSaved(false);setDir(picked);setError("");}
    } catch(e) {setError(String(e));}
    finally {setBusy(false);}
  };
  const folder=dir.trim();
  const title=name.trim();
  const ready=(!settings || folder!==initial) && !!folder && (!create || !!title) && !loading && !busy;
  const submit=async()=>{
    if(!ready) return;
    setBusy(true);
    setError("");
    try {
      if(settings) { await setProjectBase(folder);setInitial(folder);setSaved(true);return; }
      else await store.addWorkspace(folder,create?title:undefined,state.dialog==="newProject");
      store.closeDialog();
    } catch(e) {setError(String(e));}
    finally {setBusy(false);}
  };
  if(settings) return <div className="settings-page" onKeyDown={e=>{if(e.key==="Escape")close()}}>
    <div className="settings-content">
      <button type="button" className="settings-back" onClick={close} disabled={busy}>
        <Icon name="chevron" size={14}/> กลับไปที่แชต
      </button>
      <h1>Settings</h1>
      <section aria-labelledby="settings-projects">
        <h2 id="settings-projects">Projects</h2>
        <form onSubmit={e=>{e.preventDefault();void submit()}}>
          <label htmlFor="workspace-folder">App Dir</label>
          <p>โปรเจกต์ใหม่จะสร้างในโฟลเดอร์นี้ โปรเจกต์เดิมจะอยู่ที่เดิม</p>
          <div className="folder-line">
            <input id="workspace-folder" className="ctl" readOnly value={dir} title={dir}
              placeholder={loading?"กำลังอ่านตำแหน่ง…":"เลือกโฟลเดอร์"}/>
            <button type="button" className="ghost" disabled={loading||busy} onClick={browse}>
              <Icon name="folderOpen" size={16}/>เลือกโฟลเดอร์</button>
          </div>
          {error && <div role="alert" className="err-text">{error}</div>}
          <footer>
            <span role="status">{saved?"บันทึกแล้ว":""}</span>
            {folder!==initial && <button type="button" className="ghost" disabled={busy}
              onClick={()=>{setDir(initial);setError("")}}>ยกเลิก</button>}
            <button className="primary" type="submit" disabled={!ready}>บันทึก</button>
          </footer>
        </form>
      </section>
      <MemoryPanel projects={state.workspaces}/>
      <section aria-labelledby="settings-history">
        <h2 id="settings-history">Agent activity</h2>
        <small>20 รอบล่าสุด · เก็บในเครื่องนี้</small>
        <RunHistory />
      </section>
      <DataPanel/>
      <footer className="settings-version">{"Vyn Agent v" + version}</footer>
    </div>
  </div>;
  return <div className="modal-backdrop" onClick={close}>
    <form className="modal project-form" role="dialog" aria-modal="true" aria-labelledby="project-title"
      onClick={e=>e.stopPropagation()} onSubmit={e=>{e.preventDefault();void submit()}}
      onKeyDown={e=>{if(e.key==="Escape")close()}}>
      <div className="modal-head">
        <h3 id="project-title">{create?"สร้างโปรเจกต์":"เปิดโฟลเดอร์ที่มีอยู่"}</h3>
        <button className="icon-btn" type="button" disabled={busy} onClick={close} aria-label="ปิด"><Icon name="close" size={14}/></button>
      </div>
      <div className="modal-body">
        {create && <label>ชื่อโปรเจกต์
          <input className="ctl" autoFocus required disabled={busy} value={name}
            onChange={e=>{setName(e.target.value);setError("")}}/>
        </label>}
        {create ? <>
          <div className="destination" aria-live="polite">{loading?"กำลังอ่าน App Dir…":folder ?
            <>{title?"จะสร้างที่":"App Dir"}<b>{title?folder.replace(/[\\/]+$/,"")+"\\"+title:folder}</b></> : "ยังไม่ได้เลือก App Dir"}</div>
          <small>เปลี่ยนโฟลเดอร์หลักได้ที่ Settings ในแถบด้านข้าง</small>
        </> : <>
          <label htmlFor="workspace-folder">โฟลเดอร์โปรเจกต์</label>
          <div className="folder-line">
            <input id="workspace-folder" className="ctl" autoFocus required disabled={loading||busy}
              placeholder={loading?"กำลังอ่านตำแหน่ง…":"เลือกโฟลเดอร์"} value={dir}
              onChange={e=>{setDir(e.target.value);setError("")}}/>
            <button type="button" className="ghost" disabled={loading||busy} onClick={browse}>
              <Icon name="folderOpen" size={15}/>เลือกโฟลเดอร์</button>
          </div>
          <small>Agent จะอ่านและแก้ไขไฟล์ภายในโฟลเดอร์ที่เลือกได้</small>
        </>}
        {error && <div role="alert" className="err-text">{error}</div>}
      </div>
      <div className="modal-foot">
        <span className="spacer"/>
        <button type="button" disabled={busy} className="ghost" onClick={close}>ยกเลิก</button>
        <button className="primary" type="submit" disabled={!ready}>{busy?"กำลังดำเนินการ…":create?"สร้างโปรเจกต์":"เปิดโฟลเดอร์"}</button>
      </div>
    </form>
  </div>;
}
