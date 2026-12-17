/**
 * รูปแบบข้อมูลที่ส่งข้าม Rust ↔ TypeScript
 * ต้องตรงกับ serde ใน desktop/src-tauri/src/state.rs และ commands.rs
 */

export interface ModelInfo {
  id: string;
  name: string;
  context: number;
  free: boolean;
  tools: boolean;
}

export interface Workspace {
  id: string;
  name: string;
  dir: string;
  owner?: string | null;
}

export interface Rule {
  id: string;
  tag: string;
  rule: string;
  usage_count: number;
  last_seen: number;
  created: number;
}

export interface RunEvent {
  run_id: string;
  ts: number;
  task: string;
  steps: number;
  tools: Record<string, number>;
  outcome: string;
  errors: string[];
  tok: number;
  model: string;
}

export interface EvalEntry {
  id: string;
  keywords: string[];
  check: string[];
  usage_count: number;
  last_seen: number;
}

export interface SkillEntry {
  name: string;
  description: string;
  params: unknown;
  created_at: number;
  last_used: number;
  calls: number;
}

export interface PlanStep {
  text: string;
  done: boolean;
}

export interface PlanFile {
  id: string;
  ts: number;
  title: string;
  steps: PlanStep[];
}

export interface PlanPayload {
  title: string;
  steps: PlanStep[];
}

export interface RunResult {
  cmd: string;
  code: number;
  ms: number;
  text: string;
}

export interface TreeEntry {
  name: string;
  dir: boolean;
  size: number;
}

export interface Profile {
  name: string;
  email: string;
  role: string;
  hasKey: boolean;
  keyTail: string;
}

/** event จาก Rust — type เดียวกับ SSE ของเวอร์ชัน JS */
export type AgentEventType =
  | "log"
  | "answer"
  | "answer-delta"
  | "answer-reset"
  | "error"
  | "run"
  | "plan"
  | "queued";

export interface AgentEvent<T = unknown> {
  type: AgentEventType;
  data: T;
  runId?: string;
}

// ---------------------------------------------------------------------
// โมเดลข้อความในแชท (ฝั่ง UI)
// ---------------------------------------------------------------------

/** จำนวนการเรียกแต่ละ tool — นับจากบรรทัด log (ตรงกับ TOOL_ICONS ในเวอร์ชัน JS) */
export type ToolCounts = Record<string, number>;

export interface ActivityCounts {
  goal?: string;
  phase?: string;
  check?: string;
  reviewed?: boolean;
  taskEvents?: string[];
  tokens: number;
  usage?: { main: number; sub: number; total: number };
  budgetStopped?: boolean;
  errors: number;
  queued: number;
  /** จำนวนต่อ tool (web_search, calculator, …) + custom สำหรับ tool ที่ agent สร้างเอง */
  perTool: ToolCounts;
  /** input context สูงสุดของรันล่าสุด (อ่านจาก log "⛁ ~N tok in") */
  contextUsed: number;
  /** ความจุ context ของโมเดลที่เลือก */
  modelContext: number;
  /** id ของโมเดลที่ใช้รันนี้ */
  model: string;
}

export type ChatEntry =
  | { kind: "user"; id: string; ts: number; text: string }
  | { kind: "answer"; runId?: string; id: string; ts: number; text: string }
  | { kind: "activity"; id: string; ts: number; counts: ActivityCounts; logs: string[]; runs: RunResult[] }
  | { kind: "error"; id: string; ts: number; text: string }
  | { kind: "plan"; id: string; ts: number; plan: PlanPayload };

export interface ChatSession {
  id: string;
  title: string;
  ts: number;
  entries: ChatEntry[];
  workspaceId: string | null;
  /** ซ่อนแชทไว้ (ยังไม่ลบ — เอากลับมาได้จากกลุ่ม "ซ่อนไว้") */
  hidden?: boolean;
}

/** แท็บไฟล์ที่เปิดใน editor ของ Project view */
export interface EditorTab {
  path: string;
  content: string;
  original: string;
}

/** ชนิดข้อมูลใน file tree (โฟลเดอร์หรือไฟล์) */
export interface TreeNode extends TreeEntry {
  path: string;
  children?: TreeNode[];
  loaded: boolean;
  open: boolean;
}

/** มุมที่กำลังดูอยู่: แชท หรือ โปรเจกต์ */
export type ViewMode = "chat" | "project";

/** กล่องโต้ตอบที่เปิดได้ */
export type DialogKind = "settings" | "workspace" | "create" | "newProject" | "resumeOpen" | "resumeCreate" | "account" | null;

export interface Settings {
  routes?:Partial<Record<"planning"|"coding"|"research"|"general",string>>;
  motion: "off" | "subtle" | "dynamic";
  temp: number | null;
  mode: "research" | "code";
  model: string;
  workspaceId: string | null;
  /** โหมดวางแผน — agent เสนอแผนก่อน รอผู้ใช้อนุมัติ */
  planMode: boolean;
  /** โหมดสเปก (Kiro) — requirements → design → tasks ก่อนลงมือ (งานใหญ่) */
  specMode: boolean;
  /** โหมดมอบงานย่อย (รอบ 15) — main แตกงานเป็นชิ้นเล็กแล้วให้ sub-agent ทำ */
  delegate: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  routes:{},
  motion: "subtle",
  temp: null,
  mode: "research",
  model: "",
  workspaceId: null,
  planMode: false,
  specMode: false,
  delegate: true,
};

/**
 * Legacy ID for general chat. It does not resolve to a directory.
 * ต้องตรงกับ `WS_DEFAULT_ID` ใน Rust (desktop/src-tauri/src/state.rs)
 */
export const DEFAULT_WS_ID = "ws-default";
