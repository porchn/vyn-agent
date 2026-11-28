import {
  forwardRef,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { detectLang, highlight } from "../lib/highlight";
import "../lib/highlight.css";

export interface CodeEditorProps {
  value: string;
  path: string;
  onChange: (next: string) => void;
  onCursor?: (pos: { line: number; col: number }) => void;
  className?: string;
}

const INDENT = "  ";

/** 1-based line / column of a caret offset inside `value` */
function lineCol(value: string, offset: number): { line: number; col: number } {
  const before = value.slice(0, Math.max(0, offset));
  const lastBreak = before.lastIndexOf("\n");
  return { line: before.length - lastBreak, col: offset - lastBreak };
}

/**
 * Code editor with syntax highlighting.
 *
 * The highlighted markup lives in a <pre> layer behind the textarea, the
 * textarea itself only provides the caret, the selection and the editing.
 * Both layers must keep the same font metrics (see highlight.css).
 */
const CodeEditor = forwardRef<HTMLTextAreaElement, CodeEditorProps>(
  function CodeEditor(props, ref) {
    const { value, path, onChange, onCursor, className } = props;

    const taRef = useRef<HTMLTextAreaElement | null>(null);
    const preRef = useRef<HTMLPreElement | null>(null);

    const lang = useMemo(() => detectLang(path), [path]);
    const html = useMemo(() => highlight(value, lang), [value, lang]);

    const setRef = useCallback(
      (el: HTMLTextAreaElement | null) => {
        taRef.current = el;
        if (typeof ref === "function") ref(el);
        else if (ref) ref.current = el;
      },
      [ref]
    );

    const emitCursor = useCallback(() => {
      const el = taRef.current;
      if (!el || !onCursor) return;
      onCursor(lineCol(el.value, el.selectionStart ?? 0));
    }, [onCursor]);

    const syncScroll = useCallback(() => {
      const ta = taRef.current;
      const pre = preRef.current;
      if (!ta || !pre) return;
      pre.scrollTop = ta.scrollTop;
      pre.scrollLeft = ta.scrollLeft;
    }, []);

    // keep the highlighted layer aligned after a re-render
    useEffect(() => {
      syncScroll();
    }, [html, syncScroll]);

    const onKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key !== "Tab" || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      const el = e.currentTarget;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const next = el.value.slice(0, start) + INDENT + el.value.slice(end);
      onChange(next);
      const caret = start + INDENT.length;
      requestAnimationFrame(() => {
        el.selectionStart = caret;
        el.selectionEnd = caret;
        emitCursor();
      });
    };

    const fileName = path.replace(/\\/g, "/").split("/").pop() ?? path;

    return (
      <div
        className={"code-editor-wrap " + (className ?? "")}
        title={path}
        data-file={fileName}
      >
        <pre className="code-editor-hl" aria-hidden="true" ref={preRef}>
          <code dangerouslySetInnerHTML={{ __html: html }} />
        </pre>
        <textarea
          className="code-editor"
          ref={setRef}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          onKeyUp={emitCursor}
          onClick={emitCursor}
          onSelect={emitCursor}
          onScroll={syncScroll}
          spellCheck={false}
        />
      </div>
    );
  }
);

export default CodeEditor;
