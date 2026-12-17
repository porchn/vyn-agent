import { getCurrentWindow } from "@tauri-apps/api/window";
import Ambient from "./components/Ambient";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { store } from "./store";
import Schedule from "./components/Schedule";
import TopBar from "./components/TopBar";
import ChatPane from "./components/ChatPane";
import InputBar from "./components/InputBar";
import Drawer from "./components/Drawer";
import ProjectView from "./components/ProjectView";
import WorkspaceDialog from "./components/WorkspaceDialog";
import AccountDialog from "./components/AccountDialog";

const LS_SPLIT = "ra_split";
const SPLIT_MIN = 24;
const SPLIT_MAX = 76;

export default function App() {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const [,redraw]=useState(0);
  useEffect(()=>{
    const refresh=()=>redraw(x=>x+1);
    window.addEventListener("vyn-language",refresh);
    return ()=>window.removeEventListener("vyn-language",refresh);
  },[]);
  const [collapsed, setCollapsed] = useState(false);
  const [drawer, setDrawer] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string,string>>({});
  const draft = drafts[state.currentSessionId] ?? "";
  const setDraft = (text:string)=>setDrafts(old=>({...old,[state.currentSessionId]:text}));
  // สัดส่วนความกว้างของแชท (เปอร์เซ็นต์) เมื่อเปิดแผงโปรเจกต์
  const [split, setSplit] = useState<number>(() => {
    const raw = Number(localStorage.getItem(LS_SPLIT));
    return raw >= SPLIT_MIN && raw <= SPLIT_MAX ? raw : 50;
  });
  const benchRef = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);

  useEffect(() => {
    try {
      localStorage.setItem(LS_SPLIT, String(split));
    } catch {
      /* localStorage ใช้ไม่ได้ → ไม่ persist (ไม่ crash) */
    }
  }, [split]);

  useEffect(() => {
    store.init();
    const win = getCurrentWindow();
    const off = win.onCloseRequested(async event => {
      event.preventDefault();
      if (store.hasUnsavedChanges() && !window.confirm("Discard unsaved file edits?")) return;
      try { await store.flush(); await win.destroy(); }
      catch (e) { if (window.confirm(String(e) + "\nClose without saving?")) await win.destroy(); }
    });
    return () => { void off.then(remove => remove()); store.dispose(); };
  }, []);

  // เตือนก่อนปิดแท็บ/สลับแชทถ้ามีไฟล์ที่ยังไม่ได้บันทึก (เหมือนเว็บ)
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (store.hasUnsavedChanges()) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  const onSplitDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragging.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onSplitMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return;
    const el = benchRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width < 1) return;
    const pct = ((e.clientX - rect.left) / rect.width) * 100;
    setSplit(Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, pct)));
  };

  const onSplitUp = (e: React.PointerEvent<HTMLDivElement>) => {
    dragging.current = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* pointer อาจถูกปล่อยไปแล้ว */
    }
  };

  const projectOpen = !!store.currentWorkspace() && state.view === "project";
  const chatSize = "clamp(min(320px, 50%), " + split + "%, 100% - min(338px, 50%))";

  if (!state.loaded) return <main role="status">{state.error || "Opening Vyn Agent…"}</main>;
  return (
    <div className={collapsed ? "app collapsed" : "app"}>
      <Schedule collapsed={collapsed} state={state}/>
      <main className="main">
        {state.dialog==="settings" ? <WorkspaceDialog key="settings" state={state}/> : <>
        <TopBar state={state} onOpenPanel={setDrawer} collapsed={collapsed} onToggle={() => setCollapsed(v => !v)} />
        <div className="bench" ref={benchRef}>
          {/* ---- แชท: อยู่ตลอดเวลา ---- */}
          <section
            className={"pane pane-chat" + (!state.entries.length ? " landing" : "")}
            style={{ flexBasis: projectOpen ? chatSize : "100%" }}
          >
            <Ambient key={state.currentSessionId} state={state} draft={draft}/>
            <ChatPane state={state} />
            <InputBar state={state} draft={draft} setDraft={setDraft} />
          </section>

          {/* ---- แผงโปรเจกต์: เปิดเป็นครึ่งหนึ่งของพื้นที่แอพ ลากปรับขนาดได้ ---- */}
          {projectOpen && (
            <>
              <div
                className="splitter"
                role="separator"
                aria-orientation="vertical"
                aria-label="ปรับขนาดแชทและโปรเจกต์"
                title="ลากเพื่อปรับขนาด · ดับเบิลคลิกเพื่อรีเซ็ต 50/50"
                onPointerDown={onSplitDown}
                onPointerMove={onSplitMove}
                onPointerUp={onSplitUp}
                onPointerCancel={onSplitUp}
                onDoubleClick={() => setSplit(50)}
              />
              <section className="pane pane-project" style={{ flex: "1 1 0" }}>
                <ProjectView state={state} />
              </section>
            </>
          )}
        </div>
        </>}
      </main>
      <Drawer
        panel={drawer}
        onClose={() => setDrawer(null)}
        ws={store.sessionWorkspaceId(state.currentSessionId)}
      />
      {state.dialog!=="settings" && <WorkspaceDialog key={state.dialog} state={state} />}

      <AccountDialog state={state} />
    </div>
  );
}
