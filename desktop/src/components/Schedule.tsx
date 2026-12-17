import {useEffect, useRef, useState} from "react";
import {store, isAgentBusy, type StoreState} from "../store";
import {consume, dueJob, type Job} from "../lib/schedule";
import Sidebar from "./Sidebar";
import "./schedule.css";

function context(s: StoreState) {
  const ws = store.currentWorkspace();
  const {mode,model,delegate,planMode,specMode} = s.settings;
  return JSON.stringify([s.sid,s.profile?.email,ws?.id,ws?.dir,mode,model,delegate,planMode,specMode]);
}

export default function Schedule({state,collapsed}:{state:StoreState;collapsed:boolean}) {
  const panel = useRef<HTMLDialogElement>(null);
  const queue = useRef<Job[]>([]);
  const [jobs,setJobs] = useState<Job[]>([]);
  const [clock,setClock] = useState(Date.now);
  const [error,setError] = useState("");
  function update(next:Job[]) { queue.current=next; setJobs(next); }
  useEffect(()=>{
    const timer = window.setInterval(()=>{
      if (!queue.current.length) return;
      const now = Date.now();
      const s = store.getSnapshot();
      const id = s.currentSessionId;
      if (panel.current?.open) setClock(now);
      if (!s.loaded || s.dialog || !s.sessions.some(item=>item.id===id)) return;
      const job = dueJob(queue.current,now,id,context(s),isAgentBusy(s));
      if (!job) return;
      update(consume(queue.current,job,now));
      void store.send(job.task).catch(e=>setError(String(e)));
    },2000);
    return ()=>window.clearInterval(timer);
  },[]);
  useEffect(()=>{ update([]); panel.current?.close(); },[state.sid,state.profile?.email]);
  const current = state.sessions.find(item=>item.id===state.currentSessionId);
  const token = context(state);
  const button = <button className="sidebar-settings" onClick={()=>{setClock(Date.now());panel.current?.showModal();}}>
    <span aria-hidden="true">◷</span> ตั้งเวลางาน {jobs.length || ""}
  </button>;
  return <>
    {!collapsed && <Sidebar state={state} schedule={button}/>}
    <dialog ref={panel} className="vyn-schedule" aria-label="ตั้งเวลางาน">
      <header><strong>ตั้งเวลางาน</strong><button onClick={()=>panel.current?.close()}>ปิด</button></header>
      <p>ทำงานเมื่อแอปเปิดอยู่และแชตเดิมว่าง ใช้โมเดลและสิทธิ์ของแชตนี้ อาจมีค่าใช้จ่ายและแก้ไขไฟล์ตามคำสั่ง</p>
      <p>ถ้าเปลี่ยนแชตหรือการตั้งค่า งานจะรอได้นาน 1 ชั่วโมง เมื่อปิดแอปงานที่ตั้งไว้จะถูกยกเลิก</p>
      <form key={state.currentSessionId} onSubmit={e=>{
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        const task = String(data.get("task")).trim();
        const due = new Date(String(data.get("due"))).getTime();
        const interval = Number(data.get("interval"))*60000;
        if (!current || !task || !Number.isFinite(due) || due<=Date.now()) {
          setError("ระบุงานและเลือกเวลาในอนาคตในแชตที่บันทึกแล้ว");return;
        }
        const job = {id:crypto.randomUUID(),session:current.id,title:current.title,
          context:token,task,due,interval,left:interval?Number(data.get("count")):1};
        update([...queue.current,job].sort((a,b)=>a.due-b.due));
        setError("");e.currentTarget.reset();
      }}>
        <label>แชต · {current?.title || "เริ่มแชตก่อนตั้งเวลา"}
          <textarea required name="task" maxLength={4000} placeholder="งานที่จะให้ Vyn ทำ" />
        </label>
        <label>เริ่มตามเวลาในเครื่อง<input required type="datetime-local" name="due"/></label>
        <label>ทำซ้ำ<select name="interval"><option value="0">ครั้งเดียว</option>
          <option value="60">ทุกชั่วโมง</option><option value="1440">ทุก 24 ชั่วโมง</option>
        </select></label>
        <label>จำนวนรอบถ้าทำซ้ำ<input type="number" min="2" max="30" name="count" defaultValue="2" required/></label>
        <button disabled={!current || jobs.length>=20}>อนุญาตให้ทำตามเวลา</button>
      </form>
      {error && <p role="alert">{error}</p>}
      {jobs.map(j=><article key={j.id}>
        <strong>{j.title}</strong> · {new Date(j.due).toLocaleString("th-TH")} · เหลือ {j.left} รอบ
        <p>{j.task}</p>
        {clock-j.due>=3600000?"หมดเวลา":j.context!==token || j.session!==current?.id?"รอแชตและการตั้งค่าเดิม":clock>=j.due?"รอเริ่มงาน":"ตั้งเวลาแล้ว"}
        <button onClick={()=>update(queue.current.filter(item=>item.id!==j.id))}>ยกเลิก</button>
      </article>)}
    </dialog>
  </>;
}
