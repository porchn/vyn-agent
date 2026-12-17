import {uiLabel as labelUI} from "../language";
import { useState } from "react";
import { store, isAgentBusy, type StoreState } from "../store";
import { DEFAULT_WS_ID } from "../types";
import Icon from "./icons";
import Popover from "./Popover";

export default function ProjectPicker({state}:{state:StoreState}) {
  const ws = store.currentWorkspace();
  const fresh = !state.entries.length;
  const [query,setQuery] = useState("");
  const [resume,setResume] = useState(false);
  if (ws && !fresh) return null;
  if (state.running || state.queuedSessions.includes(state.currentSessionId)) return <small>{labelUI(122)}</small>;
  const recent = new Map<string,number>();
  for (const s of state.sessions) {
    if (s.workspaceId && s.entries.length) recent.set(s.workspaceId, Math.max(recent.get(s.workspaceId)??0,s.ts));
  }
  const projects = state.workspaces.filter(w=>w.name.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a,b)=>(recent.get(b.id)??0)-(recent.get(a.id)??0));
  const proceed = !fresh && resume && !isAgentBusy(state);
  return <>
    <Popover className="project-choice" label={ws?.name ?? "เลือกโปรเจกต์"}
      button={<><Icon name="folder" size={16}/><span>{ws?.name ?? (fresh?"เลือกโปรเจกต์":"ย้ายเข้าโปรเจกต์")}</span><Icon name="chevronDown" size={12}/></>}>
      <input type="search" className="ctl" placeholder={labelUI(123)} aria-label={labelUI(123)}
        value={query} onChange={e=>setQuery(e.target.value)}/>
      {fresh ? <button data-close onClick={()=>store.chooseWorkspace(DEFAULT_WS_ID)}>
        <Icon name="chat" size={16}/>{labelUI(122)}<small>{labelUI(124)}</small></button>
        : <label><input type="checkbox" checked={proceed} disabled={isAgentBusy(state)}
            onChange={e=>setResume(e.target.checked)}/> {labelUI(125)}</label>}
      <button data-close onClick={()=>store.openDialog(proceed?"resumeCreate":"create")}>
        <Icon name="folderPlus" size={16}/>{labelUI(126)}</button>
      <button data-close onClick={()=>store.openDialog(proceed?"resumeOpen":"workspace")}>
        <Icon name="folderOpen" size={16}/>{labelUI(127)}</button>
      {projects.length>0 && <small>{labelUI(128)}</small>}
      {projects.map(w=><button data-close key={w.id} title={w.dir} onClick={()=>store.chooseWorkspace(w.id,proceed)}>
        <Icon name="folder" size={15}/><span>{w.name}<small>{w.dir}</small></span></button>)}
    </Popover>
    {ws && <button className="icon-btn" aria-label={labelUI(129)} onClick={()=>store.chooseWorkspace(DEFAULT_WS_ID)}><Icon name="close" size={13}/></button>}
  </>;
}
