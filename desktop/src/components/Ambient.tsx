import { useEffect, useRef, useState } from "react";
import type { StoreState } from "../store";

export default function Ambient({state,draft}:{state:StoreState;draft:string}) {
  const root = useRef<HTMLDivElement>(null);
  const [typing,setTyping] = useState(false);
  const [done,setDone] = useState(false);
  const wasRunning = useRef(state.running);
  const last = state.entries[state.entries.length-1];
  const workers = state.activeSubagents.get(state.currentSessionId)?.size ?? 0;
  const motion = state.settings.motion;
  useEffect(()=>{
    setTyping(!!draft);
    const timer = setTimeout(()=>setTyping(false),1400);
    return ()=>clearTimeout(timer);
  },[draft]);
  useEffect(()=>{
    setDone(wasRunning.current && !state.running);
    wasRunning.current=state.running;
    const timer=setTimeout(()=>setDone(false),1900);
    return ()=>clearTimeout(timer);
  },[state.running]);
  useEffect(()=>{
    const el=root.current;
    const pane=el?.parentElement;
    if (!el || !pane || motion==="off") return;
    const reduced=matchMedia("(prefers-reduced-motion: reduce)");
    let frame=0;
    const move=(e:PointerEvent)=>{
      if (frame || reduced.matches || document.hidden) return;
      frame=requestAnimationFrame(()=>{
        frame=0;
        const rect=pane.getBoundingClientRect();
        el.style.setProperty("--x",((e.clientX-rect.left)/rect.width-.5)*22+"px");
        el.style.setProperty("--y",((e.clientY-rect.top)/rect.height-.5)*16+"px");
      });
    };
    const visibility=()=>el.classList.toggle("paused",document.hidden);
    visibility();
    pane.addEventListener("pointermove",move);
    document.addEventListener("visibilitychange",visibility);
    return ()=>{
      cancelAnimationFrame(frame);
      pane.removeEventListener("pointermove",move);
      document.removeEventListener("visibilitychange",visibility);
    };
  },[motion]);
  const phase = state.running ? last?.kind==="answer" ? "reply" :
    workers || (last?.kind==="activity" && (last.runs.length || last.logs.length>2)) ? "work" : "think"
    : done ? last?.kind==="error" ? "error" : "done" : typing ? "type" : "idle";
  return <div ref={root} aria-hidden="true" className={"ambient "+motion+" "+phase+(workers?" workers":"")}>
    <div><i/><i/><i/><i/></div>
  </div>;
}
