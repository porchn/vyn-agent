import {uiLabel as labelUI} from "../language";
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";

type EventRow = {
  kind: string; name: string; status: string; ms: number; at: number; child?: string;
  extra: null | number | {source?: string; passed?: number; failed?: number; prompt_tokens?: number; completion_tokens?: number};
};
type Run = {id: string; task: string; started: string; duration: string; status: string; rating: string; events: EventRow[]};
const duration = (ms: number) => ms < 1000 ? ms+" ms" : (ms/1000).toFixed(1)+" s";
const labels: Record<string,string> = {model:"Model",tool:"Tool",command:"Command",verification:"Verify",error:"Error",subagent:"Subagent"};
const statuses: Record<string,string> = {completed:"เสร็จแล้ว",failed:"ไม่ผ่าน",stopped:"หยุดแล้ว",running:"ยังไม่มีผลสรุป",passed:"ผ่าน",escalated:"ส่งต่อ",cached:"ใช้ผลเดิม",ok:"สำเร็จ"};

function RunBody({run}:{run:Run}) {
  const [issuesOnly,setIssuesOnly]=useState(false);
  const issues = run.events.filter(e => e.kind==="error" || ["failed","escalated","error"].includes(e.status)
    || (typeof e.extra==="object" && (e.extra?.failed ?? 0)>0));
  const [rating,setRating]=useState(Number(run.rating));
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(false);
  async function vote(value:number) {
    const next = rating===value ? 0 : value;
    setBusy(true);setError(false);
    try { await invoke("rate_run",{id:run.id,rating:next});setRating(next); }
    catch { setError(true); }
    finally { setBusy(false); }
  }
  return <div className="run-body">
    <small>{labelUI(149)} {run.task.slice(0,8)} {labelUI(150)} {run.id}</small>
    {issues.length>0 && <button type="button" aria-pressed={issuesOnly} onClick={()=>setIssuesOnly(!issuesOnly)}>
      {issuesOnly ? "แสดงทั้งหมด" : "ดูเฉพาะปัญหา ("+issues.length+")"}
    </button>}
    {(issuesOnly && issues.length ? issues : run.events).map((e,i)=>{
      const meta = typeof e.extra==="object" ? e.extra : null;
      return <div className="run-line" key={i}>
        <span>{labels[e.kind] ?? e.kind}</span>
        <span>{e.name}{e.child && " · "+e.child}
          {e.kind==="model" && <small>{meta ? "เข้า "+(meta.prompt_tokens??"—")+" · ออก "+(meta.completion_tokens??"—")+" tokens" : "โมเดลไม่ได้รายงานจำนวน tokens"}</small>}
          {e.kind==="verification" && <small>{meta?.source==="machine" ? "ตรวจอัตโนมัติ · ผ่าน "+meta.passed+" · ไม่ผ่าน "+meta.failed : "Main Agent"}</small>}
          {e.kind==="command" && " "+String(e.extra)}
        </span>
        <span data-state={e.status}>{statuses[e.status]??e.status}{e.ms>0 && " · "+duration(e.ms)}</span>
      </div>;
    })}
    {run.status!=="running" && <div className="run-vote">
      <span>{labelUI(151)}</span>
      {[1,-1].map(v=><button className="mini" key={v} disabled={busy} aria-pressed={rating===v} onClick={()=>void vote(v)}>{v===1?"ช่วยได้":"ยังไม่ตรง"}</button>)}
      {error ? <small role="alert">{labelUI(152)}</small> : rating!==0 && <small role="status">{labelUI(153)}</small>}
    </div>}
  </div>;
}

export default function RunHistory({id}:{id?:string}) {
  const [rows,setRows]=useState<Run[]>();
  const [error,setError]=useState(false);
  useEffect(()=>{
    let active=true;
    const refresh=()=>{
    setRows(undefined);setError(false);
    invoke<Run[]>("run_history",{id:id??null}).then(r=>{if(active)setRows(r)}).catch(()=>{if(active)setError(true)});
    };refresh();
    if(typeof window!=="undefined")window.addEventListener("vyn-history-changed",refresh);
    return ()=>{active=false;window.removeEventListener("vyn-history-changed",refresh)};
  },[id]);
  return <div className="run-history">
    {error ? <span role="alert">{labelUI(154)}</span> : !rows ? "กำลังโหลด…" : !rows.length ? "ยังไม่มีประวัติการทำงาน" :
      rows.map(r=><details key={r.id} open={id ? true : undefined}>
        <summary><time>{new Date(Number(r.started)).toLocaleString("th-TH",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit",second:"2-digit"})}</time>
        {" · "+statuses[r.status]}{r.status!=="running" && " · "+duration(Number(r.duration))}
        {" · "+r.events.filter(e=>e.kind==="tool").length+" tools"}
        </summary>
        <RunBody run={r}/>
      </details>)}
  </div>;
}
