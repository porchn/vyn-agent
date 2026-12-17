import {uiLabel as labelUI} from "../language";
import { canPreview, Preview } from "./Preview";
import { useEffect, useMemo, useRef, useState } from "react";
import { RUNS_TAB, store, type StoreState } from "../store";
import Icon from "./icons";
import CodeEditor from "./CodeEditor";
import type { TreeNode } from "../types";

/** โหมดแถวกรอกชื่อในต้นไม้ — สร้างใหม่ / เปลี่ยนชื่อ */
type RowMode =
  | { kind: "none" }
  | { kind: "create"; parent: string }
  | { kind: "rename"; path: string; name: string };

/** เมนูจัดการที่คลิกขวา */
type MenuState = { x: number; y: number; path: string; dir: boolean } | null;

/**
 * แถวต้นไม้ไฟล์ (โฟลเดอร์กดเพื่อขยายแบบ lazy)
 * — คลิกขวาเพื่อเปิดเมนูจัดการ (เปลี่ยนชื่อ / ลบ / สร้างย่อย)
 * — ลากที่แถวไปวางบนโฟลเดอร์อื่น = ย้ายเข้าไปในนั้น
 */
function TreeRow({
  node,
  depth,
  state,
  rowMode,
  onRowMode,
  onMenu,
  onDropOn,
  dropTarget,
  onDragSrc,
  onDragOverDir,
}: {
  node: TreeNode;
  depth: number;
  state: StoreState;
  rowMode: RowMode;
  onRowMode: (m: RowMode) => void;
  onMenu: (m: MenuState) => void;
  onDropOn: (target: string) => void;
  dropTarget: string | null;
  onDragSrc: (path: string) => void;
  onDragOverDir: (path: string | null) => void;
}) {
  const selected =
    state.activeTab === node.path && state.editorTabs.some((t) => t.path === node.path);
  const isDropTarget = dropTarget === node.path;
  // กดปุ่มจัดการแล้วลาก — browser จะเริ่มลากแทนที่จะคลิก ต้องกันไว้
  const actDown = useRef(false);

  return (
    <>
      <div
        className={`file-row-wrap ${isDropTarget ? "drop-target" : ""}`}
        draggable
        onDragStart={(e) => {
          // ถ้าเริ่มจากปุ่มจัดการ (สร้างย่อย / เปลี่ยนชื่อ) ให้ยกเลิกลาก
          // ไม่งั้นการคลิกปุ่มจะกลายเป็นการลากแล้วกดไม่ทำงาน
          if (actDown.current) {
            e.preventDefault();
            actDown.current = false;
            return;
          }
          e.dataTransfer.setData("text/plain", node.path);
          e.dataTransfer.effectAllowed = "move";
          onDragSrc(node.path);
        }}
        onDragOver={(e) => {
          if (!node.dir) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
          onDragOverDir(node.path);
        }}
        onDragLeave={() => {
          if (dropTarget === node.path) onDragOverDir(null);
        }}
        onDrop={(e) => {
          if (!node.dir) return;
          e.preventDefault();
          e.stopPropagation();
          const src = e.dataTransfer.getData("text/plain");
          if (src && src !== node.path) onDropOn(node.path);
        }}
        onMouseUp={() => {
          // กันค้างธง (เผื่อปล่อยเมาส์นอกปุ่ม) ไม่งั้นแถวนี้ลากไม่ได้ตลอดไป
          actDown.current = false;
        }}
      >
        <button
          className={`file-row ${selected ? "selected" : ""}`}
          style={{ paddingLeft: 8 + depth * 12 }}
          onClick={() => {
            if (node.dir) void store.toggleDir(node.path);
            else void store.openFile(node.path);
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            onMenu({ x: e.clientX, y: e.clientY, path: node.path, dir: node.dir });
          }}
          title={node.path}
        >
          <span className="file-icon">
            {node.dir ? (
              <>
                {/* ลูกศรชี้ขวาตอนยังไม่ขยาย · ชี้ลงตอนขยายแล้ว */}
                <Icon name={node.open ? "chevronDown" : "chevron"} size={11} strokeWidth={2} />
                <Icon
                  name={node.open ? "folderOpen" : "folder"}
                  size={14}
                  strokeWidth={1.9}
                />
              </>
            ) : (
              <Icon name="file" size={14} strokeWidth={1.9} />
            )}
          </span>
          <span className="file-name">{node.name}</span>
        </button>
        {/* ขนาดไฟล์ — อยู่นอกปุ่มแถว เพื่อไม่ให้ถูกปุ่มจัดการทับ */}
        {!node.dir && node.size != null && (
          <span className="file-size">
            {node.size > 1024 ? Math.round(node.size / 1024) + " KB" : node.size + " B"}
          </span>
        )}
        {/* ปุ่มจัดการแถว — เห็นจางๆ เสมอ (คลิกได้เสมอ ไม่ต้อง hover ก่อน) */}
        <span
          className="file-row-acts"
          onMouseDown={() => {
            actDown.current = true;
          }}
          onMouseUp={() => {
            actDown.current = false;
          }}
        >
          {node.dir && (
            <button
              className="icon-btn mini"
              title={labelUI(130)}
              aria-label={labelUI(131)}
              onClick={(e) => {
                e.stopPropagation();
                onRowMode({ kind: "create", parent: node.path });
              }}
            >
              <Icon name="folderPlus" size={12} strokeWidth={2} />
            </button>
          )}
          <button
            className="icon-btn mini"
            title={labelUI(132)}
            aria-label={labelUI(132)}
            onClick={(e) => {
              e.stopPropagation();
              onRowMode({ kind: "rename", path: node.path, name: node.name });
            }}
          >
            <Icon name="pencil" size={12} strokeWidth={2} />
          </button>
        </span>
      </div>

      {/* แถวกรอกชื่อ (สร้างย่อย / เปลี่ยนชื่อ) */}
      {rowMode.kind === "rename" && rowMode.path === node.path && (
        <NameRow
          depth={depth}
          initial={rowMode.name}
          placeholder={labelUI(133)}
          onCancel={() => onRowMode({ kind: "none" })}
          onSubmit={async (name) => {
            const res = await store.renameEntry(node.path, name);
            if (!res.ok) return res.error ?? "เปลี่ยนชื่อไม่สำเร็จ";
            onRowMode({ kind: "none" });
            return null;
          }}
        />
      )}
      {rowMode.kind === "create" && rowMode.parent === node.path && (
        <NameRow
          depth={depth + 1}
          initial=""
          placeholder={labelUI(134)}
          onCancel={() => onRowMode({ kind: "none" })}
          onSubmit={async (name) => {
            const res = await store.createFolder(name, node.path);
            if (!res.ok) return res.error ?? "สร้างโฟลเดอร์ไม่สำเร็จ";
            onRowMode({ kind: "none" });
            return null;
          }}
        />
      )}

      {node.dir &&
        node.open &&
        (node.children ?? []).map((child) => (
          <TreeRow
            key={child.path}
            node={child}
            depth={depth + 1}
            state={state}
            rowMode={rowMode}
            onRowMode={onRowMode}
            onMenu={onMenu}
            onDropOn={onDropOn}
            dropTarget={dropTarget}
            onDragSrc={onDragSrc}
            onDragOverDir={onDragOverDir}
          />
        ))}
    </>
  );
}

/** แถวกรอกชื่อในต้นไม้ (Enter = ยืนยัน · Esc = ยกเลิก) */
function NameRow({
  depth,
  initial,
  placeholder,
  onCancel,
  onSubmit,
}: {
  depth: number;
  initial: string;
  placeholder: string;
  onCancel: () => void;
  onSubmit: (name: string) => Promise<string | null>;
}) {
  const [value, setValue] = useState(initial);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const name = value.trim();
    if (!name) {
      setErr("กรอกชื่อก่อน");
      return;
    }
    setBusy(true);
    const error = await onSubmit(name);
    setBusy(false);
    if (error) setErr(error);
  };

  return (
    <div className="name-row" style={{ paddingLeft: 8 + depth * 12 }}>
      <Icon name="folderPlus" size={13} />
      <input
        autoFocus
        value={value}
        placeholder={placeholder}
        disabled={busy}
        onChange={(e) => {
          setValue(e.target.value);
          setErr("");
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") void submit();
          if (e.key === "Escape") onCancel();
        }}
      />
      <button
        className="icon-btn mini"
        title={labelUI(135)}
        aria-label={labelUI(135)}
        disabled={busy}
        onClick={() => void submit()}
      >
        <Icon name="check" size={12} strokeWidth={2.2} />
      </button>
      <button
        className="icon-btn mini"
        title={labelUI(108)}
        aria-label={labelUI(108)}
        onClick={onCancel}
      >
        <Icon name="close" size={12} strokeWidth={2.2} />
      </button>
      {err && <span className="name-row-err">{err}</span>}
    </div>
  );
}

export default function ProjectView({ state }: { state: StoreState }) {
  // โปรเจกต์ของแชทปัจจุบัน (แผงไฟล์ตามแชทเสมอ)
  const ws = store.currentWorkspace();
  const [saving, setSaving] = useState(false);
  const [pos, setPos] = useState({ line: 1, col: 1 });
  // แถวกรอกชื่อในต้นไม้ (สร้าง/เปลี่ยนชื่อ)
  const [rowMode, setRowMode] = useState<RowMode>({ kind: "none" });
  const [menu, setMenu] = useState<MenuState>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [treeErr, setTreeErr] = useState("");
  // รายการที่กำลังลาก (เก็บไว้ให้ drop handler รู้ว่าอะไรกำลังถูกลาก)
  const dragSrc = useRef<string | null>(null);

  const [previewPath,setPreviewPath] = useState<string | null>(null);
  const activeTab = state.editorTabs.find((t) => t.path === state.activeTab);
  const dirty = activeTab ? activeTab.content !== activeTab.original : false;
  const runs = useMemo(
    () =>
      state.entries
        .filter((e) => e.kind === "activity")
        .flatMap((e) => (e.kind === "activity" ? e.runs : [])),
    [state.entries]
  );
  const showingRuns = state.activeTab === RUNS_TAB && state.runsTabOpen && runs.length > 0;

  // โหลดต้นไม้ไฟล์เมื่อเข้าโปรเจกต์ครั้งแรก
  useEffect(() => {
    if (!state.tree.length && ws && !state.treeLoading) void store.loadTree();
  }, [ws, state.tree.length, state.treeLoading]);

  // รีเฟรชต้นไม้เมื่อสลับโปรเจกต์
  useEffect(() => {
    void store.loadTree();
  }, [state.settings.workspaceId]);

  // Ctrl+S บันทึกไฟล์
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (activeTab && dirty) void doSave();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // ปิดเมนูคลิกขวาเมื่อคลิกที่อื่น
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener("click", close);
    window.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [menu]);

  const doSave = async () => {
    if (!activeTab) return;
    setSaving(true);
    const ok = await store.saveFile(activeTab.path);
    setSaving(false);
    if (ok) updatePos();
  };

  const updatePos = (p?: { line: number; col: number }) => {
    if (p) setPos(p);
  };

  /** สร้างโฟลเดอร์ใหม่ในรากโปรเจกต์ (ปุ่ม + ในหัวแผงไฟล์) */
  const doCreateRoot = async () => {
    setRowMode({ kind: "create", parent: "" });
    setTreeErr("");
  };

  /** จำว่ากำลังลากรายการไหนอยู่ */
  const onDragSrc = (path: string) => {
    dragSrc.current = path;
  };
  /** ไฮไลต์โฟลเดอร์ที่จะเป็นปลายทาง */
  const onDragOverDir = (path: string | null) => setDropTarget(path);

  /** ลากย้าย: ย้าย src เข้าโฟลเดอร์ target */
  const onDropOn = async (target: string) => {
    setDropTarget(null);
    const src = dragSrc.current;
    dragSrc.current = null;
    if (!src || src === target) return;
    const res = await store.moveEntry(src, target);
    if (!res.ok) setTreeErr(res.error ?? "ย้ายไม่สำเร็จ");
  };

  return (
    <div className="project-view">
      {/* ---- แถบซ้าย: ต้นไม้ไฟล์ ---- */}
      <div className="file-pane">
        <div className="file-pane-head">
          <span className="file-count">
            {state.treeLoading ? "กำลังโหลด…" : `${countTree(state.tree)} รายการ`}
          </span>
          <button
            className="icon-btn"
            title={labelUI(136)}
            aria-label={labelUI(136)}
            onClick={() => void store.refreshProject()}
          >
            <Icon name="refresh" size={14} />
          </button>
          <button
            className="icon-btn"
            title={labelUI(137)}
            aria-label={labelUI(137)}
            onClick={() => void doCreateRoot()}
          >
            <Icon name="folderPlus" size={14} />
          </button>
        </div>
        <div
          className="project-tree"
          onDragOver={(e) => {
            // วางที่พื้นที่ว่าง = ย้ายกลับไปรากโปรเจกต์
            if (dragSrc.current) e.preventDefault();
          }}
          onDrop={(e) => {
            if (dragSrc.current) {
              e.preventDefault();
              void onDropOn("");
            }
          }}
        >
          {rowMode.kind === "create" && rowMode.parent === "" && (
            <NameRow
              depth={0}
              initial=""
              placeholder={labelUI(138)}
              onCancel={() => setRowMode({ kind: "none" })}
              onSubmit={async (name) => {
                const res = await store.createFolder(name, "");
                if (!res.ok) return res.error ?? "สร้างโฟลเดอร์ไม่สำเร็จ";
                setRowMode({ kind: "none" });
                return null;
              }}
            />
          )}
          {treeErr && <div className="empty-note err">{treeErr}</div>}
          {!ws && <div className="empty-note">{labelUI(139)}</div>}
          {ws && !state.tree.length && !state.treeLoading && (
            <div className="empty-note">{labelUI(140)}</div>
          )}
          {state.treeError && <div className="empty-note err">{state.treeError}</div>}
          {state.tree.map((n) => (
            <TreeRow
              key={n.path}
              node={n}
              depth={0}
              state={state}
              rowMode={rowMode}
              onRowMode={setRowMode}
              onMenu={setMenu}
              onDropOn={onDropOn}
              dropTarget={dropTarget}
              onDragSrc={onDragSrc}
              onDragOverDir={onDragOverDir}
            />
          ))}
        </div>
      </div>

      {/* ---- แถบขวา: แท็บไฟล์ + editor / ผลรัน ---- */}
      <div className="work-area">
        <div className="ws-tabs">
          {state.editorTabs.map((tab) => (
            <div
              key={tab.path}
              className={`ws-tab ${state.activeTab === tab.path ? "active" : ""}`}
            >
              <button
                className="ws-tab-select"
                title={tab.path}
                onClick={() => store.setActiveTab(tab.path)}
              >
                <Icon name="file" size={13} />
                {tab.content !== tab.original && (
                  <span className="tab-dirty" title={labelUI(141)} />
                )}
                <span className="ws-tab-title">{tab.path.split(/[\\/]/).pop()}</span>
              </button>
              <button
                className="ws-tab-close"
                title={`ปิด ${tab.path}`}
                aria-label={`ปิด ${tab.path}`}
                onClick={() => {
                  if (tab.content !== tab.original) {
                    if (!confirm("ไฟล์นี้ยังไม่ได้บันทึก ปิดแท็บและทิ้งการแก้ไขหรือไม่?")) return;
                  }
                  store.closeTab(tab.path);
                }}
              >
                <Icon name="close" size={11} strokeWidth={2} />
              </button>
            </div>
          ))}
          {runs.length > 0 &&
            (state.runsTabOpen ? (
              <div
                className={`ws-tab ${state.activeTab === RUNS_TAB ? "active" : ""}`}
              >
                <button
                  className="ws-tab-select"
                  onClick={() => store.openRunsTab(true)}
                  title={labelUI(142)}
                >
                  <span aria-hidden="true">
                    <Icon name="chevron" size={11} strokeWidth={2} />
                  </span>
                  <span className="ws-tab-title">{labelUI(143)}</span>
                </button>
                <button
                  className="ws-tab-close"
                  title={labelUI(144)}
                  aria-label={labelUI(144)}
                  onClick={() => store.closeRunsTab()}
                >
                  <Icon name="close" size={11} strokeWidth={2} />
                </button>
              </div>
            ) : (
              <button
                className="ws-tab-add"
                onClick={() => store.openRunsTab(true)}
                title={labelUI(145)}
              >
                <Icon name="plus" size={12} strokeWidth={2} /> {labelUI(143)}
              </button>
            ))}
        </div>

        {showingRuns ? (
          <div className="run-dock">
            {runs
              .slice()
              .reverse()
              .map((run, i) => (
                <details className="run-card" key={i} open={i === 0}>
                  <summary>
                    <span className={run.code === 0 ? "run-ok" : "run-fail"}>
                      <Icon name={run.code === 0 ? "check" : "close"} size={11} /> {labelUI(23)} {run.code}
                    </span>{" "}
                    · {run.cmd || "คำสั่ง"}{" "}
                    <span className="pane-caption">({run.ms || 0} {labelUI(24)}</span>
                  </summary>
                  <pre>{run.text || "(ไม่มีผลลัพธ์)"}</pre>
                </details>
              ))}
          </div>
        ) : (
          <div className="editor-pane">
            {!activeTab ? (
              <div className="editor-empty">
                <div style={{ marginBottom: 8, opacity: 0.5 }}>
                  <Icon name="file" size={28} />
                </div>
                <div>{labelUI(146)}</div>
              </div>
            ) : (
              <>
                <div className="editor-head">
                  <span className="editor-file" title={activeTab.path}>
                    {activeTab.path}
                  </span>
                  <span className="spacer" />
                  {canPreview(activeTab.path) && <button className="small" type="button"
                    aria-pressed={previewPath === activeTab.path}
                    onClick={() => setPreviewPath(previewPath === activeTab.path ? null : activeTab.path)}>
                    {previewPath === activeTab.path ? "แก้ไข" : "ดูตัวอย่าง"}
                  </button>}
                  <span className="editor-status">
                    {saving
                      ? "กำลังบันทึก…"
                      : dirty
                        ? "ยังไม่บันทึก"
                        : "บันทึกแล้ว"}
                  </span>
                  <button
                    className="primary small"
                    disabled={!dirty || saving}
                    onClick={() => void doSave()}
                  >
                    {labelUI(78)}
                  </button>
                </div>
                {previewPath === activeTab.path ? <Preview key={activeTab.path} path={activeTab.path} text={activeTab.content}/> : <>
                <CodeEditor
                  value={activeTab.content}
                  path={activeTab.path}
                  onChange={(next) => store.setEditorContent(activeTab.path, next)}
                  onCursor={updatePos}
                />
                <div className="editor-foot">
                  {labelUI(147)} {pos.line} {labelUI(148)} {pos.col}
                  {dirty ? " · ยังไม่บันทึก" : ""}
                </div>
                </>}
              </>
            )}
          </div>
        )}
      </div>

      {/* ---- เมนูจัดการ (คลิกขวาในต้นไม้) ---- */}
      {menu && (
        <div
          className="ctx-menu"
          style={{ left: menu.x, top: menu.y }}
          onClick={(e) => e.stopPropagation()}
        >
          {menu.dir && (
            <button
              onClick={() => {
                setRowMode({ kind: "create", parent: menu.path });
                setMenu(null);
              }}
            >
              <Icon name="folderPlus" size={13} />
              {labelUI(131)}
            </button>
          )}
          <button
            onClick={() => {
              const name = menu.path.split("/").pop() ?? "";
              setRowMode({ kind: "rename", path: menu.path, name });
              setMenu(null);
            }}
          >
            <Icon name="pencil" size={13} />
            {labelUI(132)}
          </button>
          <button
            className="danger"
            onClick={async () => {
              const path = menu.path;
              setMenu(null);
              const label = path.split("/").pop() ?? path;
              if (!confirm(`ลบ "${label}" ?${menu.dir ? " (โฟลเดอร์และไฟล์ข้างในจะถูกลบทั้งหมด)" : ""}`))
                return;
              const res = await store.deleteEntry(path);
              if (!res.ok) setTreeErr(res.error ?? "ลบไม่สำเร็จ");
            }}
          >
            <Icon name="trash2" size={13} />
            {labelUI(110)}
          </button>
        </div>
      )}
    </div>
  );
}

/** นับรายการทั้งหมดในต้นไม้ (รวมที่ยังไม่ได้ขยาย) */
function countTree(nodes: TreeNode[]): number {
  let n = 0;
  for (const node of nodes) {
    n += 1;
    if (node.children) n += countTree(node.children);
  }
  return n;
}
