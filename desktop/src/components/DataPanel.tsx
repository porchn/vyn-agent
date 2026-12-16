import {useState,useEffect} from "react";
import {invoke} from "@tauri-apps/api/core";
import {store} from "../store";

type Summary={size:number;days:number;chats:string;notes:string;runs:string;result:string;cancelled?:boolean};
export default function DataPanel(){
 const [state,set]=useState<Summary>();
 const [busy,wait]=useState(false);
 const [message,show]=useState("");
 const [error,fail]=useState("");
 const [period,select]=useState(0);
 async function run(action:string){
   if((action==="restore"||action==="import")&&store.hasUnsavedChanges()){fail("กรุณาบันทึกไฟล์ที่แก้ไขไว้ก่อน");return}
   if(action==="restore"&&!confirm("แทนที่ฐานข้อมูลทั้งหมดด้วยสำเนาที่คุณเชื่อถือเท่านั้น ระบบจะสำรองข้อมูลปัจจุบันก่อนและโหลดแอปใหม่ ดราฟต์ที่ยังไม่ส่งจะหายไป ดำเนินการต่อไหม?"))return;
   if(action==="import"&&!confirm("เพิ่มแชตจากไฟล์ใน Recents แล้วโหลดแอปใหม่ ดราฟต์ที่ยังไม่ส่งจะหายไป ดำเนินการต่อไหม?"))return;
   if(action==="retention"&&period>0&&!confirm("ลบประวัติรอบงานและคะแนนที่เก่ากว่า "+period+" วันทันทีและทุกครั้งที่เปิดแอป?"))return;
   wait(true);show("");fail("");
   try{
     if(action!=="status")await store.flush();
     const s=await invoke<Summary>("manage_data",{action,retention:period});
     if(s.cancelled)return;
     if(action==="restore"||action==="import"){
       window.alert(action==="restore"?"กู้คืนแล้ว สำเนาก่อนกู้คืนอยู่ที่ "+s.result:"เพิ่ม "+s.result+" แชตใน Recents แล้ว");
       window.location.reload();return;
     }
     set(s);select(s.days);
     if(action==="maintain")show("ตรวจสอบและจัดพื้นที่ฐานข้อมูลแล้ว");
     else if(action==="retention"){show("บันทึกระยะเวลาแล้ว");window.dispatchEvent(new Event("vyn-history-changed"))}
     else if(s.result)show("บันทึกแล้ว "+s.result);
   }catch(e){fail(String(e))}finally{wait(false)}
 }
 useEffect(()=>{void run("status")},[]);
 const button=(action:string,title:string)=><button type="button" className="ghost" disabled={busy} onClick={()=>void run(action)}>{title}</button>;
 return <section className="local-panel">
   <h2>Data management</h2>
   {state&&<p><b>{(state.size/1048576).toFixed(2)} MB</b> ในฐานข้อมูล · {state.chats} แชต · {state.notes} ความจำ · {state.runs} รอบงาน</p>}
   <div className="local-row">{button("backup","สำรองฐานข้อมูล")}{button("restore","กู้คืน")}</div>
   <small>ไฟล์ .vynbackup รวมข้อมูลใน SQLite เท่านั้น ไม่รวมไฟล์งานและการตั้งค่าคีย์ ใช้ชื่อไฟล์ใหม่ทุกครั้ง ไฟล์ไม่ได้เข้ารหัส เก็บไว้ในที่ปลอดภัย</small>
   <div className="local-row">{button("export","ส่งออกแชต")}{button("import","นำเข้าแชต")}</div>
   <small>JSON รวมคำถามและคำตอบทุกแชต รวมแชตที่ซ่อน นำเข้าเป็นแชตทั่วไปแยกใหม่โดยไม่ให้สิทธิ์เข้าถึงโฟลเดอร์</small>
   <p>เก็บประวัติ Agent และคะแนน</p>
   <div className="local-row">
     <select aria-label="อายุประวัติ" className="ctl" disabled={busy} value={period} onChange={e=>select(Number(e.target.value))}>
       {[0,30,90,365].map(d=><option key={d} value={d}>{d?d+" วัน":"ไม่จำกัด"}</option>)}
     </select>
     <button className="ghost" disabled={busy||!state||period===state.days} onClick={()=>void run("retention")}>บันทึกระยะเวลา</button>
     {button("maintain","ตรวจสอบและคืนพื้นที่")}{button("status","รีเฟรช")}
   </div>
   <small>ไม่ลบแชต ความจำ หรือไฟล์สำรองตามอายุ</small>
   {error&&<p role="alert">{error}</p>}
   <p role="status" style={{overflowWrap:"anywhere"}}>{busy?"กำลังดำเนินการ…":message}</p>
 </section>
}
