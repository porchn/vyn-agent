import {uiLabel as labelUI} from "../language";
import {routes} from "../lib/routing";
import {invoke} from "@tauri-apps/api/core";
import {tr,language,languages,changeLanguage} from "../language";
import DataPanel from "./DataPanel";
import MemoryPanel from "./MemoryPanel";
import RunHistory from "./RunHistory";
import { version } from "../../src-tauri/tauri.conf.json";
import { useEffect, useState } from "react";
import { store, type StoreState } from "../store";
import { pickDirectory, projectBase, setProjectBase } from "../api";
import Icon from "./icons";

export default function WorkspaceDialog({state}:{state:StoreState}) {
  const settings=state.dialog==="settings";
  const create = ["create","newProject","resumeCreate"].includes(state.dialog ?? "");
  const [newLang,setNewLang]=useState("");
  const [translating,setTranslating]=useState(false);
  const [notice,setNotice]=useState("");
  async function switchTo(target:string) {
    setTranslating(true); setNotice("");
    try {await changeLanguage(target.trim(),state.settings.model,state.sid);setNewLang("");}
    catch(e){setNotice(String(e));}
    finally {setTranslating(false);}
  }
  const [docker,setDocker]=useState("");
  const [web,setWeb]=useState<boolean|null>(null);
  useEffect(()=>{
    if(!settings || typeof window==="undefined" || !("__TAURI_INTERNALS__" in window))return;
    let live=true;
    void invoke<boolean>("web_access",{enabled:null}).then(v=>{if(live)setWeb(v)}).catch(()=>{});
    return ()=>{live=false};
  },[settings]);
  const [saved,setSaved]=useState(false);
  const [initial,setInitial] = useState("");
  const [dir,setDir] = useState("");
  const [name,setName] = useState("");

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
        <Icon name="chevron" size={14}/> {tr(6)}
      </button>
      <h1>{tr(5)}</h1>
      <section>
        <h2>{tr(7)}</h2>
        <div className="language-row"><select disabled={translating} aria-label={tr(7)} value={language()} onChange={e=>void switchTo(e.target.value)}>
          {languages().map(l=><option key={l}>{l}</option>)}
        </select>
        <input aria-label={labelUI(184)} maxLength={48} value={newLang} onChange={e=>setNewLang(e.target.value)} placeholder={labelUI(185)}/>
        <button type="button" disabled={translating||!newLang.trim()} onClick={()=>void switchTo(newLang)}>{translating?"…":tr(8)}</button></div>
        {notice&&<p role="alert">{notice}</p>}
      </section>
      <section>
        <h2>{labelUI(186)}</h2>
        {routes.map(kind=><label key={kind} className="language-row">{kind}
          <select style={{maxWidth:"75%"}} value={state.settings?.routes?.[kind]||""}
            onChange={e=>store.updateSettings({routes:{...state.settings.routes,[kind]:e.target.value}})}>
            <option value="">{labelUI(187)}</option>
            {(state.models||[]).filter(m=>m.tools).map(m=><option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </label>)}
      </section>
      <section className="runtime-options">
        <h2>{labelUI(188)}</h2>
        <button type="button" onClick={()=>{setDocker("…");void invoke<string>("sandbox_status").then(setDocker).catch(e=>setDocker(String(e)))}}>{labelUI(189)}</button>
        <output>{docker}</output>
        <p>{labelUI(190)}</p>
        {[true,false].map(enabled=><button key={String(enabled)} type="button" aria-pressed={enabled===web}
          onClick={()=>void invoke<boolean>("web_access",{enabled}).then(setWeb).catch(e=>window.alert(String(e)))}>{enabled?"Allow":"Disable"}</button>)}
        <output>{web===null?"":web?" · On":" · Off"}</output>
      </section>
      <section aria-labelledby="settings-projects">
        <h2 id="settings-projects">{tr(2)}</h2>
        <form onSubmit={e=>{e.preventDefault();void submit()}}>
          <label htmlFor="workspace-folder">{labelUI(191)}</label>
          <p>{labelUI(192)}</p>
          <div className="folder-line">
            <input id="workspace-folder" className="ctl" readOnly value={dir} title={dir}
              placeholder={loading?"กำลังอ่านตำแหน่ง…":"เลือกโฟลเดอร์"}/>
            <button type="button" className="ghost" disabled={loading||busy} onClick={browse}>
              <Icon name="folderOpen" size={16}/>{labelUI(193)}</button>
          </div>
          {error && <div role="alert" className="err-text">{error}</div>}
          <footer>
            <span role="status">{saved?"บันทึกแล้ว":""}</span>
            {folder!==initial && <button type="button" className="ghost" disabled={busy}
              onClick={()=>{setDir(initial);setError("")}}>{labelUI(108)}</button>}
            <button className="primary" type="submit" disabled={!ready}>{labelUI(78)}</button>
          </footer>
        </form>
      </section>
      <MemoryPanel projects={state.workspaces}/>
      <section aria-labelledby="settings-history">
        <h2 id="settings-history">{labelUI(194)}</h2>
        <small>{labelUI(195)}</small>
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
        <button className="icon-btn" type="button" disabled={busy} onClick={close} aria-label={labelUI(1)}><Icon name="close" size={14}/></button>
      </div>
      <div className="modal-body">
        {create && <label>{labelUI(196)}
          <input className="ctl" autoFocus required disabled={busy} value={name}
            onChange={e=>{setName(e.target.value);setError("")}}/>
        </label>}
        {create ? <>
          <div className="destination" aria-live="polite">{loading?"กำลังอ่าน App Dir…":folder ?
            <>{title?"จะสร้างที่":"App Dir"}<b>{title?folder.replace(/[\\/]+$/,"")+"\\"+title:folder}</b></> : "ยังไม่ได้เลือก App Dir"}</div>
          <small>{labelUI(197)}</small>
        </> : <>
          <label htmlFor="workspace-folder">{labelUI(198)}</label>
          <div className="folder-line">
            <input id="workspace-folder" className="ctl" autoFocus required disabled={loading||busy}
              placeholder={loading?"กำลังอ่านตำแหน่ง…":"เลือกโฟลเดอร์"} value={dir}
              onChange={e=>{setDir(e.target.value);setError("")}}/>
            <button type="button" className="ghost" disabled={loading||busy} onClick={browse}>
              <Icon name="folderOpen" size={15}/>{labelUI(193)}</button>
          </div>
          <small>{labelUI(199)}</small>
        </>}
        {error && <div role="alert" className="err-text">{error}</div>}
      </div>
      <div className="modal-foot">
        <span className="spacer"/>
        <button type="button" disabled={busy} className="ghost" onClick={close}>{labelUI(108)}</button>
        <button className="primary" type="submit" disabled={!ready}>{busy?"กำลังดำเนินการ…":create?"สร้างโปรเจกต์":"เปิดโฟลเดอร์"}</button>
      </div>
    </form>
  </div>;
}
