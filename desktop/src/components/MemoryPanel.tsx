import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { Workspace } from "../types";

type Note={id:string;scope:string;kind:string;key:string;note:string;updated:number};
const labels:Record<string,string>={personal:"Personal",project:"Project",decision:"Decision history",lesson:"Lessons learned"};
export default function MemoryPanel({projects}:{projects:Workspace[]}) {
  const [scope,select]=useState("");
  return <section className="local-panel">
    <h2>Agent memory</h2>
    <select className="ctl" aria-label="ขอบเขตความจำ" value={scope} onChange={e=>select(e.target.value)}>
      <option value="">Personal · ทุกแชต</option>
      {projects.map(p=><option value={p.id} key={p.id}>{p.name}</option>)}
    </select>
    <MemoryList scope={scope} key={scope}/>
  </section>;
}
function MemoryList({scope}:{scope:string}){
  const [rows,set]=useState<Note[]>([]);
  const [draft,edit]=useState<Note|null>(null);
  const [search,filter]=useState("");
  const [busy,wait]=useState(false);
  const [error,fail]=useState("");
  async function refresh(save:Note|null=null,remove:string|null=null){
    wait(true);fail("");
    try{set(await invoke<Note[]>("memories",{scope,save,remove}));edit(null)}
    catch(e){fail(String(e))}finally{wait(false)}
  }
  useEffect(()=>{void refresh()},[scope]);
  const visible=rows.filter(n=>[n.key,n.note,labels[n.kind]].join(" ").toLowerCase().includes(search.toLowerCase()));
  return <>
    <p>{scope?"ใช้เฉพาะโปรเจกต์นี้ เพิ่มการตัดสินใจด้วยชื่อเดิมเพื่อเก็บประวัติ ระบบจะเลือกใช้รายการล่าสุด":"ใช้ได้ทุกแชต เพิ่มข้อมูลที่ต้องการให้จำเองได้ที่นี่"} ข้อมูลที่เลือกใช้อาจส่งไปยังโมเดล หลีกเลี่ยงรหัสผ่านและคีย์</p>
    <div className="local-row"><input className="ctl" placeholder="ค้นหาความจำ" value={search} onChange={e=>filter(e.target.value)}/>
    <button className="ghost" disabled={busy||!!draft} onClick={()=>edit({id:"",scope,kind:scope?"project":"personal",key:"",note:"",updated:0})}>+ เพิ่มความจำ</button></div>
    {draft&&<form onSubmit={e=>{e.preventDefault();void refresh(draft)}}>
      {scope&&<select className="ctl" aria-label="ประเภท" value={draft.kind} onChange={e=>edit({...draft,kind:e.target.value})}>{["project","decision","lesson"].map(k=><option key={k} value={k}>{labels[k]}</option>)}</select>}
      <input className="ctl" required maxLength={100} placeholder="หัวข้อ" value={draft.key} onChange={e=>edit({...draft,key:e.target.value})}/>
      <textarea className="ctl" required maxLength={2000} rows={4} placeholder="รายละเอียดและเหตุผล" value={draft.note} onChange={e=>edit({...draft,note:e.target.value})}/>
      <footer><button className="ghost" type="button" disabled={busy} onClick={()=>edit(null)}>ยกเลิก</button><button className="primary" disabled={busy}>บันทึก</button></footer>
    </form>}
    {error&&<p role="alert">{error}</p>}
    <div className="local-list">{!busy&&!visible.length&&!error&&<small>ไม่พบรายการ</small>}{visible.map(n=><article key={n.id}>
      <small>{labels[n.kind]} · {new Date(n.updated).toLocaleString("th-TH")}</small>
      <div><b>{n.key}</b></div><p>{n.note}</p>
      <button className="mini" disabled={busy||!!draft} onClick={()=>edit(n)}>แก้ไข</button>
      <button className="mini" disabled={busy||!!draft} onClick={()=>{if(confirm("ลบความจำนี้?"))void refresh(null,n.id)}}>ลบ</button>
    </article>)}</div>
  </>;
}
