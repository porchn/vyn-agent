import {routeModel} from "./lib/routing";
import {parseLanguage,changeLanguage} from "./language";
/**
 * Store กลางของ UI — ไม่มี import จาก React (ถ้าเปลี่ยน stack ก็ย้ายไปใช้ต่อได้)
 * ใช้ useSyncExternalStore ต่อได้เลย
 */
import * as api from "./api";
import type {
  AgentEvent,
  ChatEntry,
  ChatSession,
  DialogKind,
  EditorTab,
  ModelInfo,
  PlanPayload,
  Profile,
  RunResult,
  Settings,
  TreeNode,
  ViewMode,
  Workspace,
} from "./types";
import { DEFAULT_SETTINGS, DEFAULT_WS_ID } from "./types";
import { tallyTokens } from "./lib/tokenBudget";

const LS_SETTINGS = "ra_set";
const LS_SESSIONS = "ra_sessions";
const LS_SID = "ra_sid";
const LS_THEME = "ra_theme";

/** ข้อความแจ้งว่างานของแชทนี้เข้าคิวรอ */
const QUEUE_LOG = "⏳ งานเข้าคิว — รอรองานก่อนหน้าเสร็จ";

/** แท็บพิเศษของ Project view — เก็บผลการรันคำสั่ง */
export const RUNS_TAB = "__runs__";

/** ไอคอน + ป้ายของแต่ละ tool — ชื่อไอคอน flat (ดูใน components/icons.tsx) */
export const TOOL_ICONS: Record<string, string> = {
  web_search: "search",
  web_fetch: "globe",
  research_subagent: "users",
  get_datetime: "clock",
  calculator: "calculator",
  js_eval: "fileCode",
  file_read: "file",
  file_write: "save",
  file_list: "list",
  file_grep: "grep",
  memory_save: "brain",
  memory_recall: "brain",
  run_command: "terminal",
  file_edit: "write",
  tool_create: "tool",
};

export const TOOL_LABELS: Record<string, string> = {
  web_search: "search",
  web_fetch: "fetch",
  research_subagent: "agents",
  get_datetime: "time",
  calculator: "calc",
  js_eval: "js",
  file_read: "read",
  file_write: "write",
  file_list: "list",
  file_grep: "grep",
  memory_save: "mem",
  memory_recall: "recall",
  run_command: "cmd",
  file_edit: "edit",
  tool_create: "create",
};

function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

/** path นี้อยู่ใต้ path อีกอันหนึ่งหรือเป็นตัวเดียวกัน (ใช้ตอนปิดแท็บไฟล์ที่ถูกลบ) */
function isUnder(path: string, parent: string): boolean {
  const p = path.replace(/\\/g, "/");
  const q = parent.replace(/\\/g, "/").replace(/\/+$/, "");
  if (!q) return false;
  return p === q || p.startsWith(q + "/");
}

function emptyCounts() {
  return {
    tokens: 0,
    errors: 0,
    queued: 0,
    perTool: {} as Record<string, number>,
    contextUsed: 0,
    modelContext: 0,
    model: "",
  };
}

/** ประมาณการใช้ context ของแชท (ตรงกับ sessionContextEstimate ในเวอร์ชัน JS) */
export interface ContextEstimate {
  used: number;
  limit: number;
  model: string;
  measured: boolean;
}

export function formatContextCount(value: number): string {
  const n = Math.max(0, value || 0);
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1) + "m";
  if (n >= 10_000) return Math.round(n / 1000) + "k";
  if (n >= 1000) return (n / 1000).toFixed(1) + "k";
  return String(Math.round(n));
}

export interface StoreState {
  settings: Settings;
  entries: ChatEntry[];
  sessions: ChatSession[];
  currentSessionId: string;
  models: ModelInfo[];
  workspaces: Workspace[];
  /** แชทที่กำลังรันอยู่ (running ของแชทที่เปิดอยู่) */
  running: boolean;
  /** id ของทุกแชทที่กำลังรัน — แชทแยกจากกัน จึงรันพร้อมกันได้ */
  runningSessions: string[];
  activeSubagents: Map<string, Set<string>>;
  stoppingSessionId: string | null;
  /** id ของทุกแชทที่รอคิว (Rust รันได้ทีละงาน + คิวลึก 1) */
  queuedSessions: string[];
  plan: PlanPayload | null;
  error: string | null;
  loaded: boolean;
  // ---- Project view ----
  view: ViewMode;
  tree: TreeNode[];
  treeLoading: boolean;
  treeError: string | null;
  editorTabs: EditorTab[];
  activeTab: string;
  runsTabOpen: boolean;
  // ---- กล่องโต้ตอบ ----
  dialog: DialogKind;
  profile: Profile | null;
  /** session id ของผู้ใช้ที่ล็อกอิน (null = โหมด local/trusted) */
  sid: string | null;
  /** ธีมของแอป (สลับได้จากปุ่ม ☀️/🌙) */
  theme: "dark" | "light";
  /** id ของ activity ที่กำลังดูรายละเอียด (null = ไม่เปิด) */
  detailId: string | null;
  keyInfo: {
    hasUserKey: boolean;
    userKeyTail: string;
    hasServerKey: boolean;
    serverKeyTail: string;
    keySource?: string;
    dataDir?: string;
  } | null;
}

export function isAgentBusy(state: StoreState): boolean {
  return state.runningSessions.length > 0 || state.queuedSessions.length > 0;
}

type Listener = () => void;

class Store {
  private state: StoreState = {
    settings: { ...DEFAULT_SETTINGS },
    entries: [],
    sessions: [],
    currentSessionId: "",
    models: [],
    workspaces: [],
    running: false,
    runningSessions: [],
    activeSubagents: new Map(),
    stoppingSessionId: null,
    queuedSessions: [],
    plan: null,
    error: null,
    loaded: false,
    view: "chat",
    tree: [],
    treeLoading: false,
    treeError: null,
    editorTabs: [],
    activeTab: RUNS_TAB,
    runsTabOpen: true,
    dialog: null,
    profile: null,
    sid: null,
    theme: "dark",
    detailId: null,
    keyInfo: null,
  };

  private listeners = new Set<Listener>();
  private unlisten: (() => void) | null = null;

  /* ------------------------------------------------------------------
   * แยกแชทให้เด็ดขาด
   *
   * agent รันทีละงาน (Rust มีคิวลึก 1) แต่ผู้ใช้สลับแชทได้ระหว่างรอ
   * → ทุก event ต้องผูกกับ "แชทเจ้าของ run" ไม่ใช่แชทที่เปิดอยู่ตอนนั้น
   * ------------------------------------------------------------------ */
  /** runId (จาก UI ตอนส่ง) → session id ที่เป็นเจ้าของ run
   *  ผูกตั้งแต่ตอนส่ง (ก่อน Rust ตอบ) → event แรกก็ถูกผูกถูกแชทเสมอ
   *  เดิมเดาแบบ FIFO → พังเมื่อรันพร้อมกันหลายแชท (runId ของแชท B อาจมาก่อน A) */
  private runOwner = new Map<string, string>();
  private startingRun: Promise<string> | null = null;
  /** activity (ตัวนับสถานะ) ของแต่ละแชท — แยกกัน ไม่ปนข้ามแชท */
  private activityBySession = new Map<string, Extract<ChatEntry, { kind: "activity" }>>();
  /** คำตอบที่กำลัง stream ของแต่ละแชท */
  private liveBySession = new Map<string, Extract<ChatEntry, { kind: "answer" }>>();
  /** แผนที่รออนุมัติ ของแต่ละแชท */
  private planBySession = new Map<string, PlanPayload>();
  /** แชทที่รอให้ AI ตั้งชื่อ (ทำครั้งเดียวหลังได้คำตอบแรก) */
  private pendingAutoTitle = new Set<string>();

  // ---- พื้นฐาน ----
  subscribe = (fn: Listener): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getSnapshot = (): StoreState => this.state;

  private set(patch: Partial<StoreState>) {
    this.apply(patch);
    this.persist();
  }

  /**
   * แก้ state + แจ้ง React (ยังไม่ persist)
   *
   * ⚠️ ต้องสร้าง object ใหม่เสมอ — `useSyncExternalStore` เทียบ snapshot ด้วย
   * Object.is ถ้า mutate ใน place React จะไม่ re-render (คำตอบจะไม่โชว์)
   */
  private apply(patch: Partial<StoreState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }

  private revision = 0;
  private ready = false;
  private pending?: string;
  private writing?: Promise<void>;
  private saved?: string;
  private starting?: Promise<void>;

  private persist() {
    if (!this.ready) return;
    try {
      if (this.state.sid) localStorage.setItem(LS_SID, this.state.sid);
      else localStorage.removeItem(LS_SID);
    } catch { /* Session credentials stay outside the database. */ }
    this.pending = JSON.stringify({
      settings: this.state.settings,
      theme: this.state.theme,
      sessions: this.state.sessions.filter(s => s.entries?.length),
    });
    void this.flush().catch(e => this.apply({error: String(e)}));
  }

  async flush(): Promise<void> {
    if (this.writing) return this.writing;
    if (!this.pending) return;
    this.writing = this.drain().finally(() => { this.writing = undefined; });
    await this.writing;
    if (this.pending) await this.flush();
  }

  private async drain() {
    while (this.pending) {
      const value = this.pending;
      this.pending = undefined;
      if (value === this.saved) continue;
      try {
        this.revision = await api.saveLocalData(JSON.parse(value), this.revision);
        this.saved = value;
      } catch (e) {
        this.pending ??= value;
        throw e;
      }
    }
  }

  private async restore() {
      const data = await api.loadLocalData();
      this.revision = data?.revision ?? 0;
      this.state.sid = localStorage.getItem(LS_SID) || null;
      const theme = data ? data.theme : localStorage.getItem(LS_THEME);
      if (theme === "light" || theme === "dark") {
        this.state.theme = theme;
        this.applyTheme(theme);
      }
      const raw = data ? JSON.stringify(data.settings) : localStorage.getItem(LS_SETTINGS);
      if (raw) {
        // Restore only current settings. Older clients persisted per-run limits here.
        const saved = JSON.parse(raw);
        const known = Object.entries(saved ?? {}).filter(([key]) =>
          Object.prototype.hasOwnProperty.call(DEFAULT_SETTINGS, key)
        );
        this.state.settings = { ...DEFAULT_SETTINGS, ...Object.fromEntries(known) };
      }
      const sraw = data ? JSON.stringify(data.sessions) : localStorage.getItem(LS_SESSIONS);
      if (sraw) {
        const list = JSON.parse(sraw);
        if (!Array.isArray(list)) throw Error("Invalid chat history");
        if (list.length) {
          const saved: ChatSession[] = list.filter(s=>s.entries?.length);
          for (const session of saved) {
            const last = [...session.entries].reverse().find(e=>e.kind==="user");
            if (last) session.ts = last.ts;
          }
          saved.sort((a,b)=>b.ts-a.ts);
          if (saved.length) {
            this.state.sessions = saved;
            this.state.currentSessionId = saved[0].id;
            this.state.entries = saved[0].entries;
          }
        }
      }
    if (!this.state.currentSessionId) {
      const s = this.newSession();
      this.state.sessions = [s];
      this.state.currentSessionId = s.id;
      this.state.entries = s.entries;
    }
  }

  // ---- bootstrap ----
  init() { return this.starting ??= this.bootstrap(); }
  private async bootstrap() {
    try {
      await this.restore();
      this.ready = true;
      if (!this.revision) {
        this.persist();
        await this.flush();
      } else {
        this.saved = JSON.stringify({settings:this.state.settings,theme:this.state.theme,sessions:this.state.sessions.filter(s=>s.entries?.length)});
      }
    } catch(e) { this.apply({error: String(e)}); return; }
    // โปรเจกต์/เซสชันต้องพร้อมทันที — ไม่รอรายชื่อโมเดล (ดึงจากเน็ต อาจช้าหรือล้ม)
    // เดิม Promise.all ทำให้เน็ตล่มแล้วทั้งแอปค้างที่ "ยังไม่ได้เลือกโปรเจกต์"
    try {
      const workspaces = await api.getWorkspaces();
      const ws = this.state.sessions.find(s=>s.id===this.state.currentSessionId)?.workspaceId;
      this.set({
        workspaces,
        loaded: true,
        settings: {
          ...this.state.settings,
          workspaceId:
            ws && workspaces.some((w) => w.id === ws)
              ? ws
              : null,
        },
      });
    } catch (e) {
      this.apply({ error: String(e) }); return;
    }

    // โมเดลโหลดแยก — สำเร็จค่อยเติมในเมนูเลือกโมเดล
    api
      .getModels()
      .then((models) => this.set({ models }))
      .catch(() => undefined);

    this.unlisten = await api.onAgentEvent((ev) => this.handleEvent(ev));
  }

  dispose() {
    this.unlisten?.();
    this.unlisten = null;
  }

  // ---- ธีม ----
  private applyTheme(theme: "dark" | "light") {
    document.documentElement.setAttribute("data-theme", theme);
  }

  toggleTheme() {
    const next = this.state.theme === "dark" ? "light" : "dark";
    this.applyTheme(next);
    this.set({ theme: next });
  }

  // ---- settings ----
  updateSettings(patch: Partial<Settings>) {
    const settings = { ...this.state.settings, ...patch };
    this.set({ settings });
  }

  async addWorkspace(dir: string, name?: string, separate = false) {
    const id = this.state.currentSessionId;
    const workspace = name ? await api.createProject(dir,name) : await api.addWorkspace(dir);
    this.set({ workspaces: [...this.state.workspaces,workspace] });
    if (this.state.currentSessionId !== id) return;
    if (separate) this.startChatInWorkspace(workspace.id);
    else this.chooseWorkspace(workspace.id, this.state.dialog==="resumeOpen" || this.state.dialog==="resumeCreate");
  }

  chooseWorkspace(workspaceId: string, resume = false) {
    const id = this.state.currentSessionId;
    if (this.statusOf(id) || (this.state.entries.length && this.currentWorkspace())) return;
    if (workspaceId !== DEFAULT_WS_ID && !this.state.workspaces.some(w=>w.id===workspaceId)) return;
    const last = [...this.state.entries].reverse().find(e=>e.kind==="user");
    this.set({
      sessions:this.state.sessions.map(s=>s.id===id ? {...s,workspaceId}:s),
      settings:{...this.state.settings,workspaceId}, dialog:null, view:"chat",
      tree:[], editorTabs:[],activeTab:RUNS_TAB
    });
    if (resume && last && workspaceId!==DEFAULT_WS_ID) void this.resend(last.id);
  }

  // ---- Project view ----

  /**
   * โปรเจกต์ของแชทที่ระบุ — แชทผูกกับโปรเจกต์ได้ **โปรเจกต์เดียว** และเปลี่ยนไม่ได้
   * ถ้าไม่ผูก (หรือโปรเจกต์ถูกลบ) → แชตทั่วไปที่ไม่มีสิทธิ์เข้าถึงไฟล์
   */
  sessionWorkspaceId(sessionId: string): string {
    const s = this.state.sessions.find((x) => x.id === sessionId);
    const id = s?.workspaceId ?? null;
    if (!id) return DEFAULT_WS_ID;
    const exists = this.state.workspaces.some((w) => w.id === id);
    return exists ? id : DEFAULT_WS_ID;
  }

  /** โปรเจกต์ที่แชทปัจจุบันอยู่ใต้ (แผงไฟล์จะตามแชทนี้เสมอ) */
  currentWorkspace(): Workspace | null {
    const id = this.sessionWorkspaceId(this.state.currentSessionId);
    return (
      this.state.workspaces.find((w) => w.id === id) ??
      null
    );
  }

  setView(view: ViewMode) {
    this.set({ view });
    if (view === "project" && !this.state.tree.length) {
      void this.loadTree();
    }
  }

  /** เปิด/ปิดแผงโปรเจกต์ — หน้าแชทอยู่ตลอดเวลา โปรเจกต์เป็นแผงคู่ข้าง */
  toggleProject() {
    this.setView(this.state.view === "project" ? "chat" : "project");
  }

  /** เปิด/ปิดหน้าต่างรายละเอียดของรอบสนทนา */
  openDetails(id: string | null) {
    this.apply({ detailId: id });
  }

  openDialog(kind: DialogKind) {
    this.set({ dialog: kind });
    if (kind === "account") void this.loadAccount();
  }

  closeDialog() {
    this.set({ dialog: null });
  }

  /** เปิดหน้าต่างเลือกโฟลเดอร์แบบ native */
  async browseDirectory(): Promise<string | null> {
    try {
      return await api.pickDirectory(this.currentWorkspace()?.dir);
    } catch {
      return null;
    }
  }

  /** โหลดรายการไฟล์ระดับบนสุดของโปรเจกต์ปัจจุบัน (คงสถานะเปิด/ปิดของโฟลเดอร์ไว้) */
  async loadTree() {
    const ws = this.currentWorkspace();
    if (!ws) {
      this.set({ tree: [], treeError: null });
      return;
    }
    // โฟลเดอร์ที่เปิดอยู่ก่อนหน้านี้ (เก็บไว้ให้เปิดค้างหลัง rename/move/refresh)
    const openPaths = new Set<string>();
    const collectOpen = (nodes: TreeNode[]) => {
      for (const n of nodes) {
        if (n.dir && n.open) openPaths.add(n.path);
        if (n.children) collectOpen(n.children);
      }
    };
    collectOpen(this.state.tree);

    this.set({ treeLoading: true, treeError: null });
    try {
      // สร้างต้นไม้ใหม่ โดยไล่เปิดโฟลเดอร์ที่เคยเปิดไว้
      const build = async (
        parentPath: string,
        entries: { name: string; dir: boolean; size: number }[]
      ): Promise<TreeNode[]> => {
        const out: TreeNode[] = [];
        for (const e of entries) {
          const path = parentPath ? `${parentPath}/${e.name}` : e.name;
          const node: TreeNode = { ...e, path, loaded: false, open: false };
          if (e.dir && openPaths.has(path)) {
            try {
              const res = await api.listTree(ws.id, path);
              const kids = (res.entries ?? []).map((k) => ({
                ...k,
                path: `${path}/${k.name}`,
                loaded: false,
                open: false,
              }));
              node.open = true;
              node.loaded = true;
              node.children = await build(path, kids);
            } catch {
              /* โฟลเดอร์หายไประหว่างเปิด — ข้ามไป */
            }
          }
          out.push(node);
        }
        return out;
      };
      const res = await api.listTree(ws.id, "");
      const nodes = await build("", res.entries ?? []);
      this.set({ tree: nodes, treeLoading: false });
    } catch (e) {
      this.set({ tree: [], treeLoading: false, treeError: String(e) });
    }
  }

  /** ขยาย/ยุบโฟลเดอร์ใน tree (โหลดลูกแบบ lazy เหมือนเว็บ) */
  async toggleDir(path: string) {
    const ws = this.currentWorkspace();
    if (!ws) return;
    const map = (nodes: TreeNode[]): TreeNode[] =>
      nodes.map((n) => {
        if (n.path === path) {
          return { ...n, open: !n.open };
        }
        if (n.children) return { ...n, children: map(n.children) };
        return n;
      });
    const target = this.findNode(this.state.tree, path);
    let next = map(this.state.tree);
    if (target && !target.loaded) {
      try {
        const res = await api.listTree(ws.id, path);
        const children: TreeNode[] = (res.entries ?? []).map((e) => ({
          ...e,
          path: path ? `${path}/${e.name}` : e.name,
          loaded: false,
          open: false,
        }));
        // อัปเดตบน next (ที่ toggle open ไว้แล้ว) — ถ้าอัปเดตบน state เดิม
        // สถานะ open จะหายไป = คลิกครั้งแรกไม่ขยาย
        next = this.replaceNode(next, path, (n) => ({
          ...n,
          loaded: true,
          children,
        }));
      } catch (e) {
        this.set({ treeError: String(e) });
        return;
      }
    }
    this.set({ tree: next });
  }

  private findNode(nodes: TreeNode[], path: string): TreeNode | null {
    for (const n of nodes) {
      if (n.path === path) return n;
      if (n.children) {
        const hit = this.findNode(n.children, path);
        if (hit) return hit;
      }
    }
    return null;
  }

  private replaceNode(
    nodes: TreeNode[],
    path: string,
    fn: (n: TreeNode) => TreeNode
  ): TreeNode[] {
    return nodes.map((n) => {
      if (n.path === path) return fn(n);
      if (n.children) return { ...n, children: this.replaceNode(n.children, path, fn) };
      return n;
    });
  }

  /** เปิดไฟล์ใน editor (แท็บใหม่ถ้ายังไม่เปิด) */
  async openFile(path: string) {
    const ws = this.currentWorkspace();
    if (!ws) return;
    const existing = this.state.editorTabs.find((t) => t.path === path);
    if (existing) {
      this.set({ activeTab: path });
      return;
    }
    try {
      const res = await api.readFile(ws.id, path);
      const content = res.content ?? "";
      this.set({
        editorTabs: [...this.state.editorTabs, { path, content, original: content }],
        activeTab: path,
        runsTabOpen: this.state.runsTabOpen,
      });
    } catch (e) {
      this.set({ error: String(e) });
    }
  }

  /** เก็บเนื้อหาที่แก้ในแท็บ (ยังไม่บันทึกลงดิสก์) */
  setEditorContent(path: string, content: string) {
    this.set({
      editorTabs: this.state.editorTabs.map((t) =>
        t.path === path ? { ...t, content } : t
      ),
    });
  }

  closeTab(path: string) {
    const tabs = this.state.editorTabs.filter((t) => t.path !== path);
    const activeTab =
      this.state.activeTab === path
        ? tabs[tabs.length - 1]?.path ?? (this.state.runsTabOpen ? RUNS_TAB : "")
        : this.state.activeTab;
    this.set({ editorTabs: tabs, activeTab });
  }

  isDirty(path: string): boolean {
    const tab = this.state.editorTabs.find((t) => t.path === path);
    return !!tab && tab.content !== tab.original;
  }

  hasUnsavedChanges(): boolean {
    return this.state.editorTabs.some((t) => t.content !== t.original);
  }

  /** บันทึกไฟล์ลงดิสก์ */
  async saveFile(path: string): Promise<boolean> {
    const ws = this.currentWorkspace();
    const tab = this.state.editorTabs.find((t) => t.path === path);
    if (!ws || !tab) return false;
    try {
      await api.writeFile(ws.id, path, tab.content);
      this.set({
        editorTabs: this.state.editorTabs.map((t) =>
          t.path === path ? { ...t, original: t.content } : t
        ),
      });
      return true;
    } catch (e) {
      this.set({ error: String(e) });
      return false;
    }
  }

  /** เลือกแท็บที่กำลังดู (path ของไฟล์ หรือ RUNS_TAB) */
  setActiveTab(path: string) {
    this.set({ activeTab: path });
  }

  /** เปิดแท็บผลการรันคำสั่ง */
  openRunsTab(select = true) {
    if (select) this.set({ activeTab: RUNS_TAB, runsTabOpen: true });
    else this.set({ runsTabOpen: true });
  }

  closeRunsTab() {
    const activeTab =
      this.state.activeTab === RUNS_TAB
        ? this.state.editorTabs[this.state.editorTabs.length - 1]?.path ?? ""
        : this.state.activeTab;
    this.set({ runsTabOpen: false, activeTab });
  }

  /** รีเฟรชโปรเจกต์ (ต้นไม้ + ผลรัน) */
  async refreshProject() {
    await this.loadTree();
  }

  /**
   * สร้างโฟลเดอร์ใหม่ **ภายในโปรเจกต์ที่กำลังทำงานอยู่** (ปุ่ม + ในแผงไฟล์)
   * ไม่เปิดให้เลือกโปรเจกต์ — สร้างตรงที่โฟลเดอร์ของโปรเจกต์ปัจจุบันเสมอ
   * @param parent โฟลเดอร์แม่ ("" = รากโปรเจกต์) — รองรับสร้างซ้อนกันหลายชั้น
   */
  async createFolder(
    name: string,
    parent = ""
  ): Promise<{ ok: boolean; error?: string }> {
    const ws = this.currentWorkspace();
    if (!ws) return { ok: false, error: "ยังไม่มีโปรเจกต์ที่ใช้งานอยู่" };
    const clean = name.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
    if (!clean) return { ok: false, error: "กรอกชื่อโฟลเดอร์ก่อน" };
    const p = parent ? `${parent.replace(/\/+$/, "")}/${clean}` : clean;
    try {
      await api.createDir(ws.id, p);
    } catch (e) {
      return { ok: false, error: String(e) };
    }
    await this.loadTree();
    return { ok: true };
  }

  /** เปลี่ยนชื่อไฟล์/โฟลเดอร์ในโปรเจกต์ปัจจุบัน */
  async renameEntry(path: string, name: string): Promise<{ ok: boolean; error?: string }> {
    const ws = this.currentWorkspace();
    if (!ws) return { ok: false, error: "ยังไม่มีโปรเจกต์ที่ใช้งานอยู่" };
    const clean = name.trim();
    if (!clean) return { ok: false, error: "กรอกชื่อใหม่ก่อน" };
    try {
      await api.renamePath(ws.id, path, clean);
    } catch (e) {
      return { ok: false, error: String(e) };
    }
    await this.loadTree();
    return { ok: true };
  }

  /** ลบไฟล์/โฟลเดอร์ในโปรเจกต์ปัจจุบัน */
  async deleteEntry(path: string): Promise<{ ok: boolean; error?: string }> {
    const ws = this.currentWorkspace();
    if (!ws) return { ok: false, error: "ยังไม่มีโปรเจกต์ที่ใช้งานอยู่" };
    try {
      await api.deletePath(ws.id, path);
    } catch (e) {
      return { ok: false, error: String(e) };
    }
    // ปิดแท็บที่เปิดไฟล์ที่ถูกลบ
    this.set({
      editorTabs: this.state.editorTabs.filter((t) => !isUnder(t.path, path)),
    });
    await this.loadTree();
    return { ok: true };
  }

  /** ย้ายไฟล์/โฟลเดอร์เข้าโฟลเดอร์อื่น (to = "" = รากโปรเจกต์) */
  async moveEntry(path: string, to: string): Promise<{ ok: boolean; error?: string }> {
    const ws = this.currentWorkspace();
    if (!ws) return { ok: false, error: "ยังไม่มีโปรเจกต์ที่ใช้งานอยู่" };
    try {
      await api.movePath(ws.id, path, to);
    } catch (e) {
      return { ok: false, error: String(e) };
    }
    await this.loadTree();
    return { ok: true };
  }

  /** เริ่มแชทใหม่ผูกกับโปรเจกต์ที่เลือก */
  startChatInWorkspace(workspaceId: string) {
    if (this.hasUnsavedChanges() && !confirm("ทิ้งการแก้ไขที่ยังไม่ได้บันทึก?")) return;
    const s = this.newSession(workspaceId);
    this.set({
      sessions: [s, ...this.state.sessions.filter(x=>x.entries?.length)],
      currentSessionId: s.id,
      entries: [],
      plan: null,
      dialog: null,
      view: "chat",
      running: false,
      editorTabs: [],
      activeTab: RUNS_TAB,
      runsTabOpen: true,
      settings: { ...this.state.settings, workspaceId },
    });
    void this.loadTree();
  }

  /** ผลการรันคำสั่งทั้งหมดของแชทปัจจุบัน (ใช้แสดงในแท็บ "ผลรัน") */
  currentRuns(): RunResult[] {
    const runs: RunResult[] = [];
    for (const e of this.state.entries) {
      if (e.kind === "activity") runs.push(...e.runs);
    }
    return runs;
  }

  // ---- บัญชีผู้ใช้ ----
  async loadAccount() {
    const sid = this.state.sid;
    const [profile, keyInfo] = await Promise.all([
      api.whoami(sid).catch(() => null),
      api.getApiKeyInfo(sid).catch(() => null),
    ]);
    this.set({
      profile: profile as Profile | null,
      keyInfo: keyInfo as StoreState["keyInfo"],
    });
  }

  async saveProfile(name: string, email: string): Promise<string> {
    try {
      const res = await api.updateProfile(this.state.sid ?? "", name, email);
      this.set({ profile: { ...(this.state.profile ?? ({} as Profile)), ...res } });
      return "บันทึกโปรไฟล์แล้ว";
    } catch (e) {
      return String(e);
    }
  }

  async savePassword(oldPw: string, nextPw: string): Promise<string> {
    try {
      await api.changePassword(this.state.sid ?? "", oldPw, nextPw);
      return "เปลี่ยนรหัสผ่านแล้ว";
    } catch (e) {
      return String(e);
    }
  }

  async saveKey(key: string): Promise<string> {
    try {
      await api.setApiKey(this.state.sid ?? "", key);
      await this.loadAccount();
      return "บันทึก key แล้ว";
    } catch (e) {
      return String(e);
    }
  }

  async logout() {
    try {
      await api.logout(this.state.sid ?? undefined);
    } catch {
      /* ไม่มี session อยู่แล้ว */
    }
    this.set({ profile: null, sid: null });
  }

  // ---- ประมาณ context ของแชท (donut ใน sidebar) ----
  sessionContext(session: ChatSession): ContextEstimate {
    const lastRun = [...(session.entries ?? [])]
      .reverse()
      .find(
        (e) =>
          e.kind === "activity" &&
          Number.isFinite(e.counts.contextUsed) &&
          e.counts.contextUsed > 0
      );
    if (lastRun && lastRun.kind === "activity") {
      return {
        used: lastRun.counts.contextUsed,
        limit: lastRun.counts.modelContext || 0,
        model: lastRun.counts.model || "",
        measured: true,
      };
    }
    const recentText = (session.entries ?? [])
      .filter(
        (e): e is Extract<ChatEntry, { kind: "user" | "answer" }> =>
          e.kind === "user" || e.kind === "answer"
      )
      .filter((e) => (e.kind === "user" ? true : !!e.text))
      .slice(-8)
      .reduce((n, e) => n + e.text.length, 0);
    const current = this.state.models.find((m) => m.id === this.state.settings.model);
    return {
      used: Math.ceil(recentText / 4),
      limit: current?.context ?? 0,
      model: this.state.settings.model || "",
      measured: false,
    };
  }

  // ---- sessions ----
  /**
   * สร้างแชทใหม่ — ผูกกับโปรเจกต์ที่เลือก (ถ้าไม่ระบุ = โฟลเดอร์เริ่มต้น)
   * โปรเจกต์ของแชท **เปลี่ยนไม่ได้** หลังสร้าง (ข้อมูลการคุยผูกกับโปรเจกต์)
   */
  private newSession(workspaceId?: string | null): ChatSession {
    const id =
      workspaceId ?? DEFAULT_WS_ID;
    return {
      id: uid("s"),
      title: "แชทใหม่",
      ts: Date.now(),
      entries: [],
      workspaceId: id ?? DEFAULT_WS_ID,
    };
  }

  newChat() {
    this.startChatInWorkspace(DEFAULT_WS_ID);
  }

  selectSession(id: string) {
    const s = this.state.sessions.find((x) => x.id === id);
    if (!s) return;
    const targetWs = this.sessionWorkspaceId(id);
    const curWs = this.sessionWorkspaceId(this.state.currentSessionId);
    const wsChanged = targetWs !== curWs;
    if (wsChanged && this.hasUnsavedChanges() && !confirm("ทิ้งการแก้ไขที่ยังไม่ได้บันทึก?")) return;
    this.set({
      currentSessionId: id,
      dialog: null,
      view: targetWs===DEFAULT_WS_ID ? "chat" : this.state.view,
      entries: s.entries ?? [],
      running: this.statusOf(id) === "running",
      plan: this.planBySession.get(id) ?? null,
      // โปรเจกต์ที่ "กำลังดู" ตามแชท (แต่ตัวแชทเองเปลี่ยนโปรเจกต์ไม่ได้)
      settings: { ...this.state.settings, workspaceId: targetWs },
    });
    if (wsChanged) {
      this.set({ editorTabs: [], activeTab: RUNS_TAB, tree: [] });
      void this.loadTree();
    }
  }

  deleteSession(id: string) {
    if (this.statusOf(id)) return;
    if (id === this.state.currentSessionId && this.hasUnsavedChanges() && !confirm("ทิ้งการแก้ไขที่ยังไม่ได้บันทึก?")) return;
    const sessions = this.state.sessions.filter((s) => s.id !== id);
    const list = sessions.length ? sessions : [this.newSession()];
    // ล้างสถานะของแชทที่ลบออกด้วย (ไม่ให้ event ค้างวิ่งเข้าแชทที่ไม่มีแล้ว)
    this.runOwner.forEach((owner, runId) => {
      if (owner === id) this.runOwner.delete(runId);
    });
    this.activityBySession.delete(id);
    this.liveBySession.delete(id);
    this.planBySession.delete(id);
    this.setRunning(id, false);
    this.setQueued(id, false);
    const active = this.state.currentSessionId === id;
    this.set({sessions:list});
    if (active) {
      this.set({view:"chat",tree:[],editorTabs:[],activeTab:RUNS_TAB});
      this.selectSession(list[0].id);
    }
  }

  renameSession(id: string, title: string) {
    const sessions = this.state.sessions.map((s) =>
      s.id === id ? { ...s, title: title.slice(0, 80) } : s
    );
    this.set({ sessions });
  }

  /** ซ่อนแชท (ยังไม่ลบ — เอากลับมาได้จากกลุ่ม "ซ่อนไว้") */
  hideSession(id: string, hidden = true) {
    const sessions = this.state.sessions.map((s) =>
      s.id === id ? { ...s, hidden } : s
    );
    this.set({ sessions });
  }

  /** เปิดแชทที่ถูกซ่อนกลับมา */
  unhideSession(id: string) {
    this.hideSession(id, false);
  }

  exportSession(id: string) {
    const s = this.state.sessions.find((x) => x.id === id);
    if (!s) return;
    let out = `# ${s.title}\n\n`;
    for (const e of s.entries) {
      if (e.kind === "user") out += `## 🧑 ผู้ใช้\n\n${e.text}\n\n`;
      else if (e.kind === "answer")
        out += `## 🤖 Agent\n\n${e.text}\n\n`;
      else if (e.kind === "error") out += `> ❌ ${e.text}\n\n`;
    }
    const blob = new Blob([out], { type: "text/markdown;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${s.title.replace(/[\\/:*?"<>|]/g, "_")}.md`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  /** รายการข้อความของแชทที่ระบุ (เสมออ่านจาก sessions — ไม่ใช้ state.entries ที่เป็นแค่ mirror) */
  private entriesOf(sessionId: string): ChatEntry[] {
    return this.state.sessions.find((s) => s.id === sessionId)?.entries ?? [];
  }

  /**
   * ให้ AI ตั้งชื่อแชทจากบริบทการคุย + ชื่อโปรเจกต์ (ทำครั้งเดียวต่อแชท)
   * — ถ้าล้มเหลว (ไม่มี key / เน็ตล่ม) ชื่อเดิมที่ตั้งจากข้อความแรกยังอยู่
   */
  private async autoTitle(sessionId: string) {
    if (!this.pendingAutoTitle.has(sessionId)) return;
    this.pendingAutoTitle.delete(sessionId);

    const s = this.state.sessions.find((x) => x.id === sessionId);
    if (!s) return;
    const entries = s.entries ?? [];
    const firstUser = entries.find((e) => e.kind === "user");
    if (!firstUser || firstUser.kind !== "user") return;

    // ชื่อโปรเจกต์ของแชทนี้ (แชทผูกโปรเจกต์เดียว) → ชื่อจะได้ตรงบริบท
    const wsId = this.sessionWorkspaceId(sessionId);
    const ws = this.state.workspaces.find((w) => w.id === wsId);

    // บริบท: ข้อความแรก + คำตอบแรก (ตัดให้สั้น)
    const firstAnswer = entries.find((e) => e.kind === "answer");
    const context = firstAnswer && firstAnswer.kind === "answer"
      ? firstAnswer.text.slice(0, 400)
      : "";

    try {
      const title = await api.suggestTitle({
        task: firstUser.text.slice(0, 600),
        context,
        project: ws?.name,
        model: this.state.settings.model || undefined,
        sid: this.state.sid,
      });
      const clean = title.trim();
      if (!clean) return;
      // อย่าทับชื่อที่ผู้ใช้แก้เองระหว่างรอ
      const cur = this.state.sessions.find((x) => x.id === sessionId);
      if (!cur) return;
      if (cur.title !== "แชทใหม่" && cur.title !== firstUser.text.slice(0, 48)) return;
      this.renameSession(sessionId, clean);
    } catch {
      /* ตั้งชื่อไม่สำเร็จ → คงชื่อเดิม */
    }
  }

  /**
   * เพิ่มข้อความลง **แชทที่ระบุ** (ไม่ใช่แชทที่เปิดอยู่)
   * → state.entries ถูกอัปเดตเฉพาะตอนที่แชทนั้นคือแชทที่เปิดอยู่
   */
  private pushEntry(sessionId: string, entry: ChatEntry) {
    const sessions = this.state.sessions.map((s) =>
      s.id === sessionId ? { ...s, ts: entry.kind==="user" ? entry.ts : s.ts, entries: [...(s.entries ?? []), entry] } : s
    );
    const patch: Partial<StoreState> = { sessions };
    if (sessionId === this.state.currentSessionId) {
      patch.entries = sessions.find((s) => s.id === sessionId)?.entries ?? [];
    }
    this.apply(patch);
  }

  /** แก้ entry ตาม id ของแชทที่ระบุ (คู่แบบ updateEntry ใน ui.html) */
  private updateEntryIn(
    sessionId: string,
    id: string,
    fn: (e: ChatEntry) => ChatEntry
  ) {
    const entries = this.entriesOf(sessionId).map((e) => (e.id === id ? fn(e) : e));
    const sessions = this.state.sessions.map((s) =>
      s.id === sessionId ? { ...s, entries } : s
    );
    const patch: Partial<StoreState> = { sessions };
    if (sessionId === this.state.currentSessionId) patch.entries = entries;
    this.apply(patch);
  }

  /* ------------------------------------------------------------------
   * ผูก event → แชทเจ้าของ run
   * ------------------------------------------------------------------ */

  /**
   * ผูก event → แชทเจ้าของ run
   *
   * runId ถูกผูกตั้งแต่ตอนส่ง (ดู runAgent) → ไม่ต้องเดาว่า event นี้ของแชทไหน
   * → รันหลายแชทพร้อมกันได้โดยไม่มี event หลุดข้ามแชท
   */
  private resolveSession(runId?: string): string {
    if (runId) {
      const known = this.runOwner.get(runId);
      if (known) return known;
    }
    return this.state.currentSessionId;
  }

  /**
   * สถานะของแชท: running | queued | null
   * — "กำลังรัน" สำคัญกว่า "รอคิว" (แชทหนึ่งอาจรันอยู่และมีงานรอคิวพร้อมกัน)
   */
  statusOf(sessionId: string): "running" | "queued" | null {
    if (this.state.runningSessions.includes(sessionId)) return "running";
    if (this.state.queuedSessions.includes(sessionId)) return "queued";
    return null;
  }

  /** ตั้ง/ล้างธง "กำลังรัน" ของแชท (ไม่แตะธง "รอคิว") */
  private setRunning(sessionId: string, on: boolean) {
    const running = new Set(this.state.runningSessions);
    if (on) running.add(sessionId);
    else running.delete(sessionId);
    const patch: Partial<StoreState> = { runningSessions: [...running] };
    if (sessionId === this.state.currentSessionId) patch.running = on;
    if (!on && this.state.activeSubagents.has(sessionId)) {
      patch.activeSubagents = new Map(this.state.activeSubagents);
      patch.activeSubagents.delete(sessionId);
    }
    if (!on && this.state.stoppingSessionId === sessionId) patch.stoppingSessionId = null;
    this.apply(patch);
  }

  /** ตั้ง/ล้างธง "รอคิว" ของแชท (ไม่แตะธง "กำลังรัน") */
  private setQueued(sessionId: string, on: boolean) {
    const queued = new Set(this.state.queuedSessions);
    if (on) queued.add(sessionId);
    else queued.delete(sessionId);
    this.apply({ queuedSessions: [...queued] });
  }

  /** ล้างการผูก run ของรอบที่ส่งไม่สำเร็จ (เช่น Rust ตอบว่าคิวเต็ม) */
  private dropPending(runId: string) {
    this.runOwner.delete(runId);
  }

  // ---- ส่งงาน ----
  /** เริ่มรอบใหม่ของแชทนี้ — สถานะการทำงานของรอบก่อนหน้าต้องไม่ปนมา (แยกต่อแชท) */
  private beginTurn(sessionId: string) {
    this.activityBySession.delete(sessionId);
    this.liveBySession.delete(sessionId);
  }

  /** ส่งงานใหม่เมื่อ Main Agent ว่าง */
  async send(task: string) {
    const trimmed = task.trim();
    if (!trimmed || isAgentBusy(this.state)) return;
    const target=parseLanguage(trimmed);
    if(target){
      try { await changeLanguage(target,this.state.settings.model,this.state.sid); }
      catch(e){window.alert(String(e));}
      return;
    }

    const sessionId = this.state.currentSessionId;
    this.beginTurn(sessionId);
    const userEntry: ChatEntry = {
      kind: "user",
      id: uid("e"),
      ts: Math.max(Date.now(), (this.state.sessions[0]?.ts ?? 0) + 1),
      text: trimmed,
    };
    this.pushEntry(sessionId, userEntry);
    this.set({sessions:[...this.state.sessions].sort((a,b)=>b.ts-a.ts)});

    // ไตเติลแชทจากงานแรก (ชื่อชั่วคราว — AI จะมาเปลี่ยนเป็นชื่อที่ตรงบริบทหลังได้คำตอบแรก)
    const cur = this.state.sessions.find((s) => s.id === sessionId);
    if (cur && cur.title === "แชทใหม่") {
      this.renameSession(cur.id, trimmed.slice(0, 48));
      this.pendingAutoTitle.add(sessionId);
    }

    const history = this.entriesOf(sessionId)
      .filter((e): e is Extract<ChatEntry, { kind: "user" | "answer" }> =>
        e.kind === "user" || e.kind === "answer"
      )
      .map((e) => ({ role: e.kind === "user" ? "user" : "assistant", content: e.text }));

    // ไม่ต้องส่งข้อความล่าสุดซ้ำ (agent เติมเอง)
    await this.runAgent(sessionId, trimmed, history.slice(0, -1));
  }

  /**
   * "ตอบใหม่" — ถามคำถามเดิมอีกครั้ง โดยไม่เพิ่มข้อความผู้ใช้ซ้ำ
   * (ประวัติที่ส่งไป = ทุกบทสนทนาก่อนหน้าคำถามนี้)
   */
  async resend(userEntryId: string) {
    const sessionId = this.state.currentSessionId;
    if (isAgentBusy(this.state)) return;
    const idx = this.entriesOf(sessionId).findIndex((e) => e.id === userEntryId);
    if (idx < 0) return;
    const userEntry = this.entriesOf(sessionId)[idx];
    if (userEntry.kind !== "user") return;
    const task = userEntry.text.trim();
    if (!task) return;

    this.beginTurn(sessionId);

    const history = this.entriesOf(sessionId)
      .slice(0, idx)
      .filter((e): e is Extract<ChatEntry, { kind: "user" | "answer" }> =>
        e.kind === "user" || e.kind === "answer"
      )
      .map((e) => ({ role: e.kind === "user" ? "user" : "assistant", content: e.text }));

    await this.runAgent(sessionId, task, history);
  }

  /** ตัวกลางของ send/resend — ยิงงานให้ agent พร้อมประวัติที่เตรียมไว้ */
  private async runAgent(
    sessionId: string,
    task: string,
    history: { role: string; content: string }[]
  ) {
    this.setRunning(sessionId, true);
    // ผูก runId → แชท **ก่อน** ยิงงาน → event แรกก็เข้าแชทที่ถูกต้องเสมอ
    // (เดิมเดาแบบ FIFO → พังตอนรันหลายแชทพร้อมกัน)
    const runId = uid("run");
    this.runOwner.set(runId, sessionId);
    try {
      const request = api.ask({
        task,
        model: routeModel(task,this.state.settings,this.state.models,!!this.currentWorkspace()) || undefined,
        temp: this.state.settings.temp,
        history,
        mode: this.state.settings.mode,
        planMode: this.state.settings.planMode,
        specMode: this.state.settings.specMode,
        delegate: this.state.settings.delegate,
        ws: this.sessionWorkspaceId(sessionId),
        sid: this.state.sid,
        chat: sessionId,
        runId,
      });
      this.startingRun = request;
      let res: string;
      try {
        res = await request;
      } finally {
        if (this.startingRun === request) this.startingRun = null;
      }
      if (!this.runOwner.has(runId)) return;
      if (res === "queued") {
        // Rust รับเข้าคิวของแชทนี้แล้ว (รอบก่อนหน้าของแชทเดียวกันยังไม่จบ)
        this.setQueued(sessionId, true);
        this.markQueued(sessionId);
      } else {
        // เริ่มรันทันที → ไม่มีงานรอคิวของแชทนี้
        this.setQueued(sessionId, false);
      }
    } catch (e) {
      this.dropPending(runId);
      this.pushEntry(sessionId, {
        kind: "error",
        id: uid("e"),
        ts: Date.now(),
        text: String(e),
      });
      this.setRunning(sessionId, false);
      this.setQueued(sessionId, false);
    }
  }

  /** ทำเครื่องหมายว่าแชทนี้รอคิว (แยกแชท จึงแสดงเฉพาะในแชทนั้น) */
  private markQueued(sessionId: string) {
    const entry = this.activityBySession.get(sessionId);
    if (entry) {
      this.updateEntryIn(sessionId, entry.id, (e) =>
        e.kind === "activity"
          ? { ...e, counts: { ...e.counts, queued: 1 }, logs: [...e.logs, QUEUE_LOG] }
          : e
      );
      return;
    }
    const act: Extract<ChatEntry, { kind: "activity" }> = {
      kind: "activity",
      id: uid("e"),
      ts: Date.now(),
      counts: { ...emptyCounts(), queued: 1 },
      logs: [QUEUE_LOG],
      runs: [],
    };
    this.activityBySession.set(sessionId, act);
    this.pushEntry(sessionId, act);
  }

  async stop() {
    const sessionId = this.state.currentSessionId;
    if (!this.statusOf(sessionId) || this.state.stoppingSessionId) return;
    this.apply({ stoppingSessionId: sessionId });
    try {
      // The request may be checking its model before it owns a backend slot.
      if (this.startingRun) await this.startingRun;
      if (this.state.stoppingSessionId !== sessionId || !this.statusOf(sessionId)) return;
      await api.stopRun(sessionId);
    } catch (e) {
      if (this.state.stoppingSessionId !== sessionId) return;
      this.apply({ stoppingSessionId: null });
      this.pushEntry(sessionId, { kind: "error", id: uid("e"), ts: Date.now(), text: String(e) });
    }
  }

  /** อนุมัติแผน → รันตามแผน */
  async approvePlan() {
    if (isAgentBusy(this.state)) return;
    const sessionId = this.state.currentSessionId;
    try {
      const plan = await api.approvePlan();
      if (sessionId !== this.state.currentSessionId) return;
      this.planBySession.set(sessionId, plan);
      this.set({ plan });
      await this.send(
        `ทำตามแผนนี้:\n${plan.steps
          .map((s, i) => `${i + 1}. ${s.text}`)
          .join("\n")}\n\nเรียก plan_done ทีละขั้นตอนเมื่อเสร็จ`
      );
    } catch (e) {
      this.pushEntry(sessionId, {
        kind: "error",
        id: uid("e"),
        ts: Date.now(),
        text: String(e),
      });
    }
  }

  // ---- event จาก agent ----
  /** ทุก event ถูกส่งไปยัง "แชทเจ้าของ run" เสมอ ไม่ใช่แชทที่เปิดอยู่ */
  private handleEvent(ev: AgentEvent) {
    const sessionId = this.resolveSession(ev.runId);
    switch (ev.type) {
      case "log": {
        const line = String(ev.data ?? "");
        // งานที่รอคิวเพิ่งเริ่มรัน → สถานะของแชทนั้นเปลี่ยนจาก "รอคิว" เป็น "กำลังรัน"
        if (this.statusOf(sessionId) === "queued") {
          this.setRunning(sessionId, true);
          this.setQueued(sessionId, false);
          // รอบใหม่เริ่ม → ล้างการ์ดของรอบก่อนหน้า (เหมือนส่งงานใหม่)
          this.beginTurn(sessionId);
        }
        // Display only. Count distinct tasks until they leave the worker.
        const task = /^🧩 task (.+) · (running|pending|verifying|passed|failed|escalated|reverting|reverted)$/.exec(line);
        if (task && this.state.runningSessions.includes(sessionId)) {
          const activeSubagents = new Map(this.state.activeSubagents);
          const ids = new Set(activeSubagents.get(sessionId));
          if (task[2] === "running") ids.add(task[1]);
          else ids.delete(task[1]);
          if (ids.size) activeSubagents.set(sessionId, ids);
          else activeSubagents.delete(sessionId);
          this.apply({ activeSubagents });
        }
        this.tallyLog(sessionId, line, !!task);
        break;
      }
      case "answer-delta": {
        const chunk = String(ev.data ?? "");
        let live = this.liveBySession.get(sessionId);
        if (!live) {
          live = {
            kind: "answer",
            id: uid("e"),
            ts: Date.now(),
            text: "",
          };
          this.liveBySession.set(sessionId, live);
          this.pushEntry(sessionId, live);
        }
        const liveId = live.id;
        this.updateEntryIn(sessionId, liveId, (e) =>
          e.kind === "answer" ? { ...e, text: e.text + chunk } : e
        );
        break;
      }
      case "answer-reset": {
        // โมเดลสลับไปเรียก tool → ล้างข้อความที่ stream ค้าง (เหมือน ui.html)
        const live = this.liveBySession.get(sessionId);
        if (live) {
          const liveId = live.id;
          this.updateEntryIn(sessionId, liveId, (e) =>
            e.kind === "answer" ? { ...e, text: "" } : e
          );
        }
        break;
      }
      case "answer": {
        const text = String(ev.data ?? "");
        const live = this.liveBySession.get(sessionId);
        if (live) {
          // อัปเดตบับเบิลที่ stream อยู่ (ไม่สร้างซ้ำ — เหมือน ui.html)
          const liveId = live.id;
          this.updateEntryIn(sessionId, liveId, (e) =>
            e.kind === "answer" ? { ...e, text, runId:ev.runId } : e
          );
        } else {
          this.pushEntry(sessionId, {
            kind: "answer",
            runId: ev.runId,
            id: uid("e"),
            ts: Date.now(),
            text,
          });
        }
        this.liveBySession.delete(sessionId);
        // รอบนี้จบ → ปลดธง "กำลังรัน" (ถ้ายังมีงานรอคิวของแชทนี้ ธง "รอคิว" ยังอยู่)
        this.setRunning(sessionId, false);
        if (ev.runId) this.runOwner.delete(ev.runId);
        this.persist();
        // ได้คำตอบแรกแล้ว → ให้ AI ตั้งชื่อแชทให้ตรงกับบริบทที่คุย
        void this.autoTitle(sessionId);
        break;
      }
      case "error": {
        this.pushEntry(sessionId, {
          kind: "error",
          id: uid("e"),
          ts: Date.now(),
          text: String(ev.data ?? ""),
        });
        this.setRunning(sessionId, false);
        if (ev.runId) this.runOwner.delete(ev.runId);
        this.persist();
        break;
      }
      case "run": {
        const r = ev.data as RunResult;
        const actId = this.activityBySession.get(sessionId)?.id;
        if (actId) {
          this.updateEntryIn(sessionId, actId, (e) =>
            e.kind === "activity" ? { ...e, runs: [...e.runs, r] } : e
          );
        }
        // เปิดแผงโปรเจกต์ให้เฉพาะตอนที่ผู้ใช้ดูแชทนั้นอยู่ (แชทอื่นไม่ถูกกวน)
        if (sessionId === this.state.currentSessionId) {
          this.openRunsTab(true);
          if (this.state.view !== "project") this.set({ view: "project" });
        }
        break;
      }
      case "plan": {
        const p = ev.data as PlanPayload;
        this.planBySession.set(sessionId, p);
        this.pushEntry(sessionId, {
          kind: "plan",
          id: uid("e"),
          ts: Date.now(),
          plan: p,
        });
        if (sessionId === this.state.currentSessionId) this.set({ plan: p });
        break;
      }
      case "queued": {
        // จัดการตอน runAgent ได้ผลเป็น "queued" แล้ว (ไม่ต้องทำซ้ำที่นี่)
        break;
      }
      default:
        break;
    }
  }

  /** นับ activity chips จากบรรทัด log (ตรรกะเดียวกับ UI เวอร์ชัน JS) — แยกต่อแชท */
  private tallyLog(sessionId: string, line: string, isTask = false) {
    let activity = this.activityBySession.get(sessionId);
    if (!activity) {
      const model = this.state.settings.model || "";
      activity = {
        kind: "activity",
        id: uid("e"),
        ts: Date.now(),
        counts: {
          ...emptyCounts(),
          model,
          modelContext: this.state.models.find((m) => m.id === model)?.context ?? 0,
        },
        logs: [],
        runs: [],
      };
      this.activityBySession.set(sessionId, activity);
      this.pushEntry(sessionId, activity);
    }
    const counts = activity.counts;
    const logs = activity.logs;
    if (isTask) counts.taskEvents = [...(counts.taskEvents ?? []), line];
    const progress = /^◈ (goal|phase|check) (.+)$/.exec(line);
    if (progress) {
      const [, key, value] = progress;
      if (key === "goal") counts.goal = value;
      if (key === "phase") {
        counts.phase = value;
        if (value.startsWith("กำลังทบทวน")) counts.reviewed = true;
      }
      if (key === "check") {
        counts.check = value;
        counts.phase = "กำลังสรุปผลตรวจ";
      }
    }

    // จำนวนการเรียกต่อ tool (ตรงกับ TOOL_ICONS ในเว็บ)
    const toolMatch = line.match(/→\s+(\w+)\(/);
    if (toolMatch) {
      const name = toolMatch[1];
      if (TOOL_ICONS[name]) {
        counts.perTool[name] = (counts.perTool[name] ?? 0) + 1;
      } else if (name !== "FINAL") {
        counts.perTool.custom = (counts.perTool.custom ?? 0) + 1;
      }
    }

    if (/(?:^|\s)Error|✗/i.test(line)) counts.errors++;

    // context ที่ใช้จริงในรอบล่าสุด (⛁ ~N tok in) — เก็บค่าสูงสุด
    const ctxMatch = line.match(/⛁\s*~?([\d,]+)\s*tok in/i);
    if (ctxMatch) {
      const n = parseInt(ctxMatch[1].replace(/,/g, ""), 10);
      counts.contextUsed = Math.max(counts.contextUsed, n);
    }

    tallyTokens(counts, line);

    logs.push(line);
    if (logs.length > 400) logs.splice(0, logs.length - 400);

    this.updateEntryIn(sessionId, activity.id, (e) =>
      e.kind === "activity"
        ? { ...e, counts: { ...counts }, logs: [...logs], runs: e.runs }
        : e
    );
  }
}

export const store = new Store();
