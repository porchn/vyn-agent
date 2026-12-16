/**
 * ชุดไอคอน Flat Design (เส้นบาง ไม่มีกรอบ) — ใช้แทน emoji เดิมทั้งหมด
 *
 * ข้อดี: สีเดียว (currentColor) จึงเข้ากับธีมมืด/สว่างอัตโนมัติ · ขนาดคงที่ · ไม่มีฟอนต์ emoji
 * ที่ต่างกันตามเครื่อง · อ่านชัดทั้งบนจอ 100% และ 125%
 */
import type { ReactNode } from "react";

const P: Record<string, ReactNode> = {
  panel: <><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/></>,
  panelRight: <><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M15 4v16"/></>,
  up: <path d="M12 20V4m-7 7 7-7 7 7"/>,
  upRight: <path d="M5 19 19 5M6 5h13v13"/>,
  sliders: <><path d="M3 7h3m5 0h10M3 17h10m5 0h3"/><circle cx="8.5" cy="7" r="2.5"/><circle cx="15.5" cy="17" r="2.5"/></>,
  compare: <><path d="M8 4v16M16 4v16M4 8l4-4 4 4m0 8 4 4 4-4"/></>,
  branch: <><circle cx="6" cy="5" r="2.5"/><circle cx="6" cy="19" r="2.5"/><circle cx="18" cy="6" r="2.5"/><path d="M6 7.5v9M18 8.5Q18 15 6 15"/></>,
  /* ---- โครงสร้าง ---- */
  /* โฟลเดอร์: แท็บ (ซ้ายบน) ต้องเด่นพอให้อ่านออกที่ขนาด 14px —
     เดิมแท็บสูงแค่ 2 หน่วย บวกกับถูก flex ยืดหด (13px → 10.7px) ทำให้เหลือแต่กรอบสี่เหลี่ยม */
  folder: (
    <path d="M2.9 19.6V6.4a1.9 1.9 0 0 1 1.9-1.9h4.1c.72 0 1.4.36 1.81.96l1.2 1.72c.4.6 1.08.96 1.81.96H18.4a1.9 1.9 0 0 1 1.9 1.9v7.66a1.9 1.9 0 0 1-1.9 1.9H4.8a1.9 1.9 0 0 1-1.9-1.9Z" />
  ),
  folderOpen: (
    <>
      {/* ฝาหลัง (แท็บ + ขอบบน) — จบที่มุมขวาบนตรงกับขอบขวาของฝาหน้า จะได้เป็นเส้นเดียวกัน */}
      <path d="M2.9 19.6V6.4a1.9 1.9 0 0 1 1.9-1.9h4.1c.72 0 1.4.36 1.81.96l1.2 1.72c.4.6 1.08.96 1.81.96H18.4a1.9 1.9 0 0 1 1.9 1.9v1.46" />
      {/* ฝาหน้า (เปิดออก) — ขอบบนเป็นช่องเปิด ขอบซ้ายเฉียงลง
          ต้องมีกรอบเท่ากับโฟลเดอร์ปิด (x 2.9-20.3, y 4.5-19.6) ไม่งั้นตอนขยายแล้วไอคอนจะเตี้ยลง */}
      <path d="M3.3 19.6h15.1a1.9 1.9 0 0 0 1.9-1.9V11.5H8.1a1.9 1.9 0 0 0-1.81 1.27L4.6 17.6A1.9 1.9 0 0 0 3.3 19.6Z" />
    </>
  ),
  folderPlus: (
    <>
      <path d="M2.9 19.6V6.4a1.9 1.9 0 0 1 1.9-1.9h4.1c.72 0 1.4.36 1.81.96l1.2 1.72c.4.6 1.08.96 1.81.96H18.4a1.9 1.9 0 0 1 1.9 1.9v7.66a1.9 1.9 0 0 1-1.9 1.9H4.8a1.9 1.9 0 0 1-1.9-1.9Z" />
      <path d="M11.6 10.6v4.8M9.2 13h4.8" />
    </>
  ),
  file: (
    <>
      <path d="M6.5 3h7L19 8.5V21H6.5Z" />
      <path d="M13.5 3v5.5H19" />
    </>
  ),
  fileCode: (
    <>
      <path d="M6.5 3h7L19 8.5V21H6.5Z" />
      <path d="M13.5 3v5.5H19" />
      <path d="m10.5 13-2 2.5 2 2.5M14.5 13l2 2.5-2 2.5" />
    </>
  ),
  terminal: (
    <>
      <rect x="3" y="4.5" width="18" height="15" rx="2" />
      <path d="m7.5 10 2.5 2-2.5 2M13 14h4" />
    </>
  ),
  list: (
    <>
      <path d="M9 6h11M9 12h11M9 18h11" />
      <path d="M4.5 6h.01M4.5 12h.01M4.5 18h.01" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4.5 4.5" />
    </>
  ),
  grep: (
    <>
      <circle cx="10.5" cy="10.5" r="6" />
      <path d="m15 15 4.5 4.5M8 8.5h5M8 11.5h3.5" />
    </>
  ),
  globe: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M3.5 12h17M12 3.5c2.2 2.3 3.4 5.3 3.4 8.5S14.2 18.2 12 20.5c-2.2-2.3-3.4-5.3-3.4-8.5S9.8 5.8 12 3.5Z" />
    </>
  ),
  calculator: (
    <>
      <rect x="4.5" y="3" width="15" height="18" rx="2" />
      <path d="M8 7h8M8.5 12h.01M12 12h.01M15.5 12h.01M8.5 16.5h.01M12 16.5h.01M15.5 16.5h.01" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  users: (
    <>
      <circle cx="9.5" cy="8.5" r="3" />
      <path d="M3.5 19a6 6 0 0 1 12 0" />
      <path d="M16 6.2a3 3 0 0 1 0 5.6M17.5 14.4A6 6 0 0 1 20.5 19" />
    </>
  ),
  brain: (
    <>
      <path d="M9.5 4.5A2.5 2.5 0 0 0 7 7a2.5 2.5 0 0 0-1.5 4.5A2.5 2.5 0 0 0 6 16a2.5 2.5 0 0 0 3.5 2.2V4.5Z" />
      <path d="M14.5 4.5A2.5 2.5 0 0 1 17 7a2.5 2.5 0 0 1 1.5 4.5A2.5 2.5 0 0 1 18 16a2.5 2.5 0 0 1-3.5 2.2V4.5Z" />
      <path d="M12 3.5v17" />
    </>
  ),
  save: (
    <>
      <path d="M5 4.5h11L19 7.5V20H5Z" />
      <path d="M8.5 4.5v5h7v-5M8.5 20v-5.5h7V20" />
    </>
  ),
  write: (
    <>
      <path d="M4 20h4l11-11-4-4L4 16v4Z" />
      <path d="m13.5 6.5 4 4" />
    </>
  ),
  wrench: (
    <path d="M15.5 4.2a5.2 5.2 0 0 0-4.3 8L4.5 19a2 2 0 0 0 2.8 2.8l6.9-6.7a5.2 5.2 0 0 0 6.6-6.8l-2.9 2.9-2.6-2.6 2.9-2.9a5.2 5.2 0 0 0-2.7-1.5Z" />
  ),
  tool: (
    <>
      <path d="M12 3.5 14.6 9l5.9.3-4.5 3.8 1.5 5.8L12 15.7 6.5 18.9 8 13.1 3.5 9.3 9.4 9Z" />
    </>
  ),

  /* ---- ระบบ / สถานะ ---- */
  gauge: (
    <>
      <path d="M4 17a9 9 0 1 1 16 0" />
      <path d="m12 13 4-4" />
      <circle cx="12" cy="14" r="1.4" />
    </>
  ),
  chip: (
    <>
      <rect x="7" y="7" width="10" height="10" rx="1.5" />
      <path d="M10 3.5v3M14 3.5v3M10 17.5v3M14 17.5v3M3.5 10h3M3.5 14h3M17.5 10h3M17.5 14h3" />
    </>
  ),
  bolt: <path d="M13.5 3 5.5 13.5H12l-1.5 7.5 8-10.5h-6.5Z" />,
  alert: (
    <>
      <path d="M12 4.5 21 19.5H3Z" />
      <path d="M12 10v4.5M12 17.2h.01" />
    </>
  ),
  check: <path d="m5 12.5 4.5 4.5L19 7" />,
  clockSmall: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  queue: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),

  /* ---- ผู้ใช้ / ธีม ---- */
  user: (
    <>
      <circle cx="12" cy="8.5" r="3.5" />
      <path d="M5 19.5a7 7 0 0 1 14 0" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.2 5.2l1.6 1.6M17.2 17.2l1.6 1.6M18.8 5.2l-1.6 1.6M6.8 17.2l-1.6 1.6" />
    </>
  ),
  moon: <path d="M20 14.8A8.6 8.6 0 0 1 9.2 4 8.6 8.6 0 1 0 20 14.8Z" />,

  /* ---- ปุ่ม ---- */
  plus: <path d="M12 5v14M5 12h14" />,
  copy: (
    <>
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5.5 15H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v.5" />
    </>
  ),
  refresh: (
    <>
      <path d="M20 12a8 8 0 1 1-2.4-5.7" />
      <path d="M20 4v4.5h-4.5" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 11v5M12 8h.01" />
    </>
  ),
  send: <path d="M12 19V5.5M6.5 11 12 5.5 17.5 11" />,
  stop: <rect x="6.5" y="6.5" width="11" height="11" rx="1.5" />,
  clipboard: (
    <>
      <rect x="5" y="4.5" width="14" height="16" rx="2" />
      <path d="M9 4.5V3.8A.8.8 0 0 1 9.8 3h4.4a.8.8 0 0 1 .8.8v.7Z" />
      <path d="M8.5 11h7M8.5 15h4" />
    </>
  ),
  download: (
    <>
      <path d="M12 4v10.5M7.5 11 12 15.5 16.5 11" />
      <path d="M4.5 19.5h15" />
    </>
  ),
  trash: (
    <>
      <path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13" />
      <path d="M10.5 11v5.5M13.5 11v5.5" />
    </>
  ),
  close: <path d="m6.5 6.5 11 11M17.5 6.5l-11 11" />,
  chevron: <path d="m9.5 5.5 6.5 6.5-6.5 6.5" />,
  chevronDown: <path d="m5.5 9.5 6.5 6.5 6.5-6.5" />,
  sparkle: (
    <path d="M12 3.2 14 9.3l6.1 2-6.1 2L12 19.4 10 13.3 3.9 11.3 10 9.3Z" />
  ),
  book: (
    <>
      <path d="M5 4.5h8.5a3 3 0 0 1 3 3V20H8a3 3 0 0 1-3-3Z" />
      <path d="M16.5 7.5H19V20h-2.5" />
    </>
  ),
  blocks: (
    <>
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="1.5" />
    </>
  ),
  target: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <circle cx="12" cy="12" r="4.5" />
      <circle cx="12" cy="12" r="1" />
    </>
  ),
  note: (
    <>
      <path d="M6.5 3h7L19 8.5V21H6.5Z" />
      <path d="M13.5 3v5.5H19" />
      <path d="M9.5 13h6M9.5 16.5h4" />
    </>
  ),
  shield: (
    <>
      <path d="M12 3.2 19.5 6v6.2c0 4.4-3 7.8-7.5 9.3-4.5-1.5-7.5-4.9-7.5-9.3V6Z" />
      <path d="m9 12 2.2 2.2L15.5 10" />
    </>
  ),
  lock: (
    <>
      <rect x="4.5" y="10.5" width="15" height="10" rx="2" />
      <path d="M8 10.5V7.8a4 4 0 0 1 8 0v2.7" />
    </>
  ),
  circle: <circle cx="12" cy="12" r="8.5" />,
  chat: (
    <path d="M4 6.5A1.5 1.5 0 0 1 5.5 5h13A1.5 1.5 0 0 1 20 6.5v7A1.5 1.5 0 0 1 18.5 15H10l-6 4.5V6.5Z" />
  ),
  /** ตา — ใช้กับปุ่ม "แสดง" */
  eyeOpen: (
    <>
      <path d="M2.6 12S6 5.8 12 5.8 21.4 12 21.4 12 18 18.2 12 18.2 2.6 12 2.6 12Z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  /** ตาปิด — ใช้กับปุ่ม "ซ่อน" */
  eyeOff: (
    <>
      <path d="M9.6 6.2A8.7 8.7 0 0 1 12 5.8c6 0 9.4 6.2 9.4 6.2a17 17 0 0 1-2.6 3.3M6.3 8.1A16.6 16.6 0 0 0 2.6 12S6 18.2 12 18.2a8.9 8.9 0 0 0 3.3-.6" />
      <path d="m4 4 16 16" />
    </>
  ),
  /** ดินสอ — ใช้กับปุ่ม "เปลี่ยนชื่อ" */
  pencil: (
    <>
      <path d="M4 20h4l11-11-4-4L4 16v4Z" />
      <path d="m13.5 6.5 4 4" />
    </>
  ),
  /** ถังขยะ — ใช้กับปุ่ม "ลบ" */
  trash2: (
    <>
      <path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13" />
      <path d="M10.5 11v5.5M13.5 11v5.5" />
    </>
  ),
  /** มือจับ (6 จุด) — ใช้บอกว่า "ลากย้ายได้" */
  grip: (
    <>
      <path d="M9.5 6h.01M9.5 12h.01M9.5 18h.01M14.5 6h.01M14.5 12h.01M14.5 18h.01" />
    </>
  ),
  back: <path d="M14.5 5.5 8 12l6.5 6.5" />,
};

export type IconName = keyof typeof P;

/** ไอคอนแบบ flat (เส้น) — สีตาม currentColor ของปุ่ม/ข้อความที่อยู่รอบๆ */
export default function Icon({
  name,
  size = 16,
  className,
  strokeWidth = 1.7,
  title,
  flip,
}: {
  name: IconName | string;
  size?: number;
  className?: string;
  strokeWidth?: number;
  title?: string;
  /** พลิกไปแนวนอน (ใช้กับลูกศร chevron ให้ชี้ซ้าย) */
  flip?: boolean;
}) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : "true"}
      focusable="false"
      style={flip ? { transform: "scaleX(-1)" } : undefined}
    >
      {title ? <title>{title}</title> : null}
      {P[name] ?? P.circle}
    </svg>
  );
}
