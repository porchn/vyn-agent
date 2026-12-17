import {uiLabel as labelUI} from "../language";
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { Workspace } from "../types";

type Note={id:string;scope:string;kind:string;key:string;note:string;updated:number};
const labels:Record<string,string>={personal:"Personal",project:"Project",decision:"Decision history",lesson:"Lessons learned"};
export default function MemoryPanel({projects}:{projects:Workspace[]}) {
  const [scope,select]=useState("");
  return <section className="local-panel">
    <h2>{labelUI(96)}</h2>
    <select className="ctl" aria-label={labelUI(97)} value={scope} onChange={e=>select(e.target.value)}>
      <option value="">{labelUI(98)}</option>
      {projects.map(p=><option value={p.id} key={p.id}>{p.name}</option>)}
    </select>
    <MemoryList scope={scope} key={scope}/>
  </section>;
}
function MemoryList({scope}:{scope:string}){
  const [rows,set]=useState<Note[]>([]);
  const [draft,edit]=useState<Note|null>(null);
  const [search,filter]=useState("");
  const [kind,setKind]=useState("");
  const [history,showHistory]=useState(false);
  const [busy,wait]=useState(false);
  const [error,fail]=useState("");
  async function refresh(save:Note|null=null,remove:string|null=null){
    wait(true);fail("");
    try{set(await invoke<Note[]>("memories",{scope,save,remove}));edit(null)}
    catch(e){fail(String(e))}finally{wait(false)}
  }
  useEffect(()=>{void refresh()},[scope]);
  const current=new Set<string>();
  const archived=new Set<string>();
  for(const n of rows){
    if(n.kind!=="decision")continue;
    const key=n.key.toLowerCase();
    if(current.has(key))archived.add(n.id);
    current.add(key);
  }
  const terms=search.trim().toLowerCase().split(/\s+/);
  const visible=rows.filter(n=>{
    if((kind && kind!==n.kind)||(!history && archived.has(n.id)))return false;
    const text=[n.key,n.note,labels[n.kind]].join(" ").toLowerCase();
    return terms.every(term=>text.includes(term));
  });
  return <>
    <p>{scope?"ใช้เฉพาะโปรเจกต์นี้ เพิ่มการตัดสินใจด้วยชื่อเดิมเพื่อเก็บประวัติ ระบบจะเลือกใช้รายการล่าสุด":"ใช้ได้ทุกแชต เพิ่มข้อมูลที่ต้องการให้จำเองได้ที่นี่"} {labelUI(99)}</p>
    <div className="local-row"><input className="ctl" placeholder={labelUI(100)} value={search} onChange={e=>filter(e.target.value)}/>
    <button className="ghost" disabled={busy||!!draft} onClick={()=>edit({id:"",scope,kind:scope?"project":"personal",key:"",note:"",updated:0})}>{labelUI(101)}</button></div>
    {scope&&<div className="local-row">
      <select className="ctl" aria-label={labelUI(102)} value={kind} onChange={e=>setKind(e.target.value)}>
        <option value="">{labelUI(103)}</option>
        {["project","decision","lesson"].map(k=><option key={k} value={k}>{labels[k]}</option>)}
      </select>
      {archived.size>0&&<label><input type="checkbox" checked={history} onChange={e=>showHistory(e.target.checked)}/> {labelUI(104)}{archived.size})</label>}
    </div>}
    {draft&&<form onSubmit={e=>{e.preventDefault();void refresh(draft)}}>
      {scope&&<select className="ctl" aria-label={labelUI(105)} value={draft.kind} onChange={e=>edit({...draft,kind:e.target.value})}>{["project","decision","lesson"].map(k=><option key={k} value={k}>{labels[k]}</option>)}</select>}
      <input className="ctl" required maxLength={100} placeholder={labelUI(106)} value={draft.key} onChange={e=>edit({...draft,key:e.target.value})}/>
      <textarea className="ctl" required maxLength={2000} rows={4} placeholder={labelUI(107)} value={draft.note} onChange={e=>edit({...draft,note:e.target.value})}/>
      <footer><button className="ghost" type="button" disabled={busy} onClick={()=>edit(null)}>{labelUI(108)}</button><button className="primary" disabled={busy}>{labelUI(78)}</button></footer>
    </form>}
    {error&&<p role="alert">{error}</p>}
    <div className="local-list">{!busy&&!visible.length&&!error&&<small>{labelUI(109)}</small>}{visible.map(n=><article key={n.id}>
      <small>{labels[n.kind]} · {new Date(n.updated).toLocaleString("th-TH")}{archived.has(n.id)?" · ประวัติเดิม ไม่ส่งให้โมเดล":""}</small>
      <div><b>{n.key}</b></div><p>{n.note}</p>
      <button className="mini" disabled={busy||!!draft} onClick={()=>edit(n.kind==="decision"?{...n,id:""}:n)}>{n.kind==="decision"?"สร้างฉบับใหม่":"แก้ไข"}</button>
      <button className="mini" disabled={busy||!!draft} onClick={()=>{if(confirm("ลบความจำนี้?"))void refresh(null,n.id)}}>{labelUI(110)}</button>
    </article>)}</div>
  </>;
}
