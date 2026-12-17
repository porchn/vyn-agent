import ui from "./ui-labels.json";
import {invoke} from "@tauri-apps/api/core";
const english=["New chat","Search chats","Projects","New Project","Recents","Settings","Back to chat","Language","Generate with AI","Send","Stop","What can I help with today?","What would you like to build?","Ask a question or describe a task…","Describe what to build or change…","Schedule","Draft while the agent works…","Explore project","Find bugs","Write tests","Brainstorm","Summarize","Compare","Message Vyn Agent","Choose folder","Automatic"];
const thai=["แชตใหม่","ค้นหาแชต","โปรเจกต์","สร้างโปรเจกต์","ล่าสุด","ตั้งค่า","กลับไปที่แชต","ภาษา","สร้างด้วย AI","ส่ง","หยุด","วันนี้ให้ช่วยอะไรดี?","วันนี้อยากพัฒนาอะไร?","ถามคำถาม หรือบอกงานที่อยากให้ช่วย…","อธิบายสิ่งที่ต้องการสร้างหรือแก้ไข…","ตั้งเวลางาน","พิมพ์ร่างไว้ได้ระหว่างรอ Main Agent…","สำรวจโปรเจกต์","ตรวจหาบั๊ก","เขียนเทสต์","ระดมความคิด","สรุปเนื้อหา","เปรียบเทียบ","ข้อความถึง Vyn Agent","เลือกโฟลเดอร์","อัตโนมัติ"];
const baseCount=english.length;
english.push(...ui.en);
thai.push(...ui.th);
export const uiLabel=(index:number)=>tr(index+baseCount);
const key="vyn.ui.languages.v1";
const packs=new Map<string,string[]>([["English",english],["ไทย",thai]]);
const valid=(v:unknown):v is string[]=>Array.isArray(v)&&v.length===english.length&&v.every(x=>typeof x==="string"&&x.trim()&&x.length<=500&&!/[<>\u0000-\u001f\u202a-\u202e]/.test(x));
let current="ไทย";
try {
 const data=JSON.parse(localStorage.getItem(key)||"{}");
 for(const [name,labels] of Object.entries(data.packs||{})) if(valid(labels)&&!packs.has(name))packs.set(name,labels);
 if(packs.has(data.current))current=data.current;
} catch { /* use built-ins */ }
export const languages=()=>Array.from(packs.keys());
export const language=()=>current;
export const tr=(i:number)=>packs.get(current)?.[i]||english[i];
export function parseLanguage(input:string){
 return input.trim().match(/^(?:เปลี่ยนภาษา(?:โปรแกรม|ระบบ|แอป)?เป็น|ตั้งภาษาเป็น|สร้างภาษาใหม่|(?:switch|change|set) (?:the )?(?:app |ui )?language to |\/language )\s*([\p{L}\p{M} -]{1,48})$/iu)?.[1]?.trim();
}
let generating=false;
export async function changeLanguage(name:string,model:string,sid:string|null) {
 if(generating)throw Error("Translation in progress");
 const target=({en:"English",english:"English","อังกฤษ":"English","ภาษาอังกฤษ":"English",thai:"ไทย",th:"ไทย","ภาษาไทย":"ไทย"} as Record<string,string>)[name.toLowerCase()] || name;
 if(typeof target!=="string"||!/^([\p{L}\p{M} -]{1,48})$/u.test(target)||!target.trim())throw Error("Invalid language");
 generating=true;
 try {
   let labels=packs.get(target);
   if(!labels){
     const complete:string[]=[];
     for(let i=0;i<english.length;i+=60){
     const chunk=english.slice(i,i+60);
     const raw=await invoke<string>("translate_ui",{language:target,labels:chunk,model,sid});
     const parsed=JSON.parse(raw.trim().replace(/^\x60\x60\x60(?:json)?|\x60\x60\x60$/gi,""));
     if(!Array.isArray(parsed)||parsed.length!==chunk.length)throw Error("Incomplete translation");
     complete.push(...parsed);
     }
     if(!valid(complete))throw Error("Invalid pack");
     labels=complete;
   }
   const next=new Map(packs).set(target,labels);
   localStorage.setItem(key,JSON.stringify({current:target,packs:Object.fromEntries([...next].slice(2))}));
   packs.set(target,labels); current=target;
   window.dispatchEvent(new Event("vyn-language"));
 } finally { generating=false; }
}
