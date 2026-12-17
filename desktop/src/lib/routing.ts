import type {Settings, ModelInfo} from "../types";
export const routes = ["planning","coding","research","general"] as const;
export function routeModel(task:string,s:Settings,models:ModelInfo[],project:boolean) {
 const kind = s.planMode || s.specMode || /วางแผน|ออกแบบระบบ|\b(plan|architect|design a system)\b/i.test(task) ? "planning"
   : project && (s.mode==="code" || /แก้บั๊ก|โค้ด|เขียนเทสต์|\b(debug|refactor|compile|code)\b/i.test(task)) ? "coding"
   : /ค้นหา|ค้นคว้า|หาข้อมูล|แหล่งอ้างอิง|https?:|\b(search|research|look up|sources)\b/i.test(task) ? "research" : "general";
 const selected=s.routes?.[kind];
 return selected && models.some(m=>m.tools && m.id===selected) ? selected : s.model;
}
