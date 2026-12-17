import { useState } from "react";
import Markdown from "./Markdown";

export function canPreview(path: string) {
  return /\.(md|markdown|json|csv|tsv)$/i.test(path);
}

// Parse a bounded sample. Spreadsheet formulas remain inert text.
export function sampleTable(text: string, separator: string) {
  const rows: string[][] = [];
  let row: string[] = [], field = "", quoted = false, limited = false;
  const push = () => {
    if (row.length < 32) row.push(field);
    else limited = true;
    field = "";
  };
  const end = () => { push(); rows.push(row); row = []; };
  for (let i = text.startsWith("\uFEFF") ? 1 : 0; i < text.length; i++) {
    if (rows.length >= 101) { limited = true; break; }
    const c = text[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') { field += '"'; i++; }
      else quoted = false;
    } else if (!field && c === '"') quoted = true;
    else if (c === separator) push();
    else if (c === "\r" || c === "\n") {
      if (c === "\r" && text[i+1] === "\n") i++;
      end();
    } else field += c;
  }
  if (quoted) throw new Error("เครื่องหมายคำพูดไม่ครบ");
  if (field || row.length || text.endsWith('"')) end();
  return {rows, limited};
}

function Content({path,text}:{path:string; text:string}) {
  if (text.length > 256000) return <p>ไฟล์ใหญ่เกินขนาดตัวอย่าง 256,000 ตัวอักษร</p>;
  if (!text.trim()) return <p>ยังไม่มีเนื้อหา</p>;
  if (/\.markdown$|\.md$/i.test(path)) return <Markdown text={text}/>;
  if (/\.json$/i.test(path)) {
    try {
      JSON.parse(text);
      // Format the original tokens to preserve long integer IDs and duplicate keys.
      let depth = 0;
      const indent = () => "\n" + "  ".repeat(Math.min(depth, 32));
      const formatted = text.replace(/"(?:[^"\\]|\\.)*"|\s+|[{}[\],:]/g, token => {
        if (token.startsWith('"')) return token;
        if (token === "{" || token === "[") { depth++; return token + indent(); }
        if (token === "}" || token === "]") { depth--; return indent() + token; }
        return token === "," ? "," + indent() : token === ":" ? ": " : "";
      });
      return <pre>{formatted}</pre>;
    } catch { return <p role="alert">JSON ไม่ถูกต้อง กรุณาตรวจต้นฉบับ</p>; }
  }
  try {
    const { rows, limited } = sampleTable(text, /\.tsv$/i.test(path) ? "\t" : ",");
    return <>
      {limited && <small>แสดงสูงสุด 101 แถวและ 32 คอลัมน์</small>}
      <table><tbody>{rows.map((row,i) => <tr key={i}>
        {row.map((value,j) => <td key={j}>{value}</td>)}
      </tr>)}</tbody></table>
    </>;
  } catch { return <p role="alert">อ่านตารางไม่ได้ โปรดตรวจเครื่องหมายคำพูด</p>; }
}

export function Preview(props: {path:string; text:string}) {
  return <section className="artifact-preview" tabIndex={0} aria-label="ตัวอย่างผลงาน"><Content {...props}/></section>;
}

function Fence({lang,text}:{lang:string;text:string}) {
  const [open,setOpen] = useState(false);
  return <details onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>ดูตัวอย่าง {lang.toUpperCase()}</summary>
    {open && <Preview path={"answer."+lang} text={text}/>}
  </details>;
}

export function AnswerPreviews({text}:{text:string}) {
  const blocks = [];
  for (const m of text.matchAll(/^```(csv|tsv|json|md|markdown)[ \t]*\r?\n([\s\S]*?)^```[ \t]*\r?$/gim)) {
    blocks.push(<Fence key={m.index} lang={m[1]} text={m[2]}/>);
    if (blocks.length === 5) break;
  }
  return <>{blocks}</>;
}
