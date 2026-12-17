import {uiLabel as labelUI} from "../language";
import { useCallback, useEffect, useState } from "react";
import * as api from "../api";
import Icon from "./icons";
import type { EvalEntry, Rule, SkillEntry } from "../types";

const TITLES: Record<string, string> = {
  playbook: "Playbook — กฎที่เรียนรู้จากความล้มเหลว",
  skills: "Skill library — tool ที่สร้างเอง",
  evals: "Eval checklists — รูปแบบงานที่ผ่านแล้ว",
  rules: "กฎของฉัน (AGENTS.md)",
  checkpoints: "Checkpoints — ดู diff / ย้อนกลับ",
};

export default function Drawer({
  panel,
  onClose,
  ws,
}: {
  panel: string | null;
  onClose: () => void;
  /** โปรเจคปัจจุบันของแชท — state (กฎ/กลยุทธ์/eval) แยกต่อโปรเจค */
  ws?: string | null;
}) {
  if (!panel) return null;

  return (
    <aside className="drawer">
      <div className="drawer-head">
        <h3>{TITLES[panel] ?? panel}</h3>
        <button className="ghost" onClick={onClose} aria-label={labelUI(1)}>
          <Icon name="close" size={14} />
        </button>
      </div>
      <div className="drawer-body">
        {panel === "playbook" && <PlaybookPanel ws={ws} />}
        {panel === "skills" && <SkillsPanel />}
        {panel === "evals" && <EvalsPanel ws={ws} />}
        {panel === "rules" && <RulesPanel ws={ws} />}
        {panel === "checkpoints" && <CheckpointsPanel />}
      </div>
    </aside>
  );
}

// ---------------------------------------------------------------------
function CheckpointsPanel() {
  const [list, setList] = useState<api.CheckpointInfo[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [diff, setDiff] = useState<
    { rel: string; diff: api.DiffLine[] }[] | null
  >(null);
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    try {
      setList(await api.getCheckpoints());
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const open = async (id: string) => {
    setOpenId(id);
    setDiff(null);
    try {
      const r = await api.diffCheckpoint(id);
      setDiff(r.files);
    } catch (e) {
      setMsg(String(e));
    }
  };

  const restore = async (id: string) => {
    try {
      const r = await api.restoreCheckpoint(id);
      setMsg(`ย้อนกลับ ${r.restored.length} ไฟล์แล้ว`);
      setDiff(null);
      setOpenId(null);
    } catch (e) {
      setMsg(String(e));
    }
  };

  return (
    <>
      {msg && <div className="badge" style={{ marginBottom: 8 }}>{msg}</div>}
      {openId && diff === null && <div className="empty">{labelUI(54)}</div>}
      {openId && diff && (
        <button className="ghost" onClick={() => (setOpenId(null), setDiff(null))}>
          <Icon name="back" size={12} /> {labelUI(55)}
        </button>
      )}
      {openId &&
        diff?.map((f) => (
          <div className="card" key={f.rel}>
            <div style={{ fontFamily: "var(--mono)", fontSize: 12 }}>
              {f.rel}
            </div>
            <div
              style={{
                fontFamily: "var(--mono)",
                fontSize: 11.5,
                marginTop: 6,
                whiteSpace: "pre-wrap",
              }}
            >
              {f.diff.map((l, i) => (
                <div
                  key={i}
                  style={{
                    color:
                      l.t === "add"
                        ? "var(--green)"
                        : l.t === "del"
                          ? "var(--red)"
                          : l.t === "mod"
                            ? "var(--yellow)"
                            : "var(--text-dim)",
                  }}
                >
                  {l.t === "add" ? "+ " : l.t === "del" ? "- " : "  "}
                  {l.text}
                </div>
              ))}
            </div>
          </div>
        ))}
      {!openId &&
        list.map((c) => (
          <div className="card" key={c.id}>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <span style={{ flex: 1 }}>
                {c.kind === "run" ? "run" : "file"} · {c.fileCount} {labelUI(56)}
              </span>
              <button className="ghost" onClick={() => void open(c.id)}>
                {labelUI(57)}
              </button>
              <button className="ghost" onClick={() => void restore(c.id)}>
                <Icon name="refresh" size={12} /> {labelUI(58)}
              </button>
            </div>
            <div className="meta">
              {new Date(c.ts).toLocaleString("th-TH")} · {c.root}
            </div>
          </div>
        ))}
      {!openId && list.length === 0 && (
        <div className="empty">
          {labelUI(59)}
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------------
function PlaybookPanel({ ws }: { ws?: string | null }) {
  const [rules, setRules] = useState<Rule[]>([]);
  const [events, setEvents] = useState<unknown[]>([]);

  const load = useCallback(async () => {
    try {
      const r = await api.getPlaybook(ws);
      setRules(r.rules ?? []);
      setEvents(r.events ?? []);
    } catch {
      /* ignore */
    }
  }, [ws]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <>
      <h4>{labelUI(60)}{rules.length})</h4>
      {rules.map((r) => (
        <div className="card" key={r.id}>
          <div>{r.rule}</div>
          <div className="meta">
            [{r.tag}{labelUI(61)} {r.usage_count} {labelUI(62)} {new Date(r.last_seen).toLocaleString("th-TH")}
          </div>
        </div>
      ))}

      <h4>{labelUI(63)}{events.length})</h4>
      {events.map((ev, i) => {
        const e = ev as {
          run_id: string;
          task: string;
          outcome: string;
          tok: number;
        };
        return (
          <div className="card" key={i}>
            <div>{e.task}</div>
            <div className="meta">
              {e.outcome} · {e.tok} {labelUI(64)}
            </div>
          </div>
        );
      })}
    </>
  );
}

function SkillsPanel() {
  const [tools, setTools] = useState<SkillEntry[]>([]);
  useEffect(() => {
    api
      .getSkills()
      .then((r) => setTools(r.tools ?? []))
      .catch(() => {});
  }, []);

  if (!tools.length)
    return <div className="empty">{labelUI(65)}</div>;

  return (
    <>
      {tools.map((t) => (
        <div className="card" key={t.name}>
          <div>
            <b>{t.name}</b>
          </div>
          <div style={{ color: "var(--text-dim)", fontSize: 12.5 }}>{t.description}</div>
          <div className="meta">
            {labelUI(66)} {t.calls} {labelUI(67)}{" "}
            {new Date(t.created_at).toLocaleString("th-TH")}
          </div>
        </div>
      ))}
    </>
  );
}

function EvalsPanel({ ws }: { ws?: string | null }) {
  const [evals, setEvals] = useState<EvalEntry[]>([]);
  const [runs, setRuns] = useState({ ok: 0, avgTok: 0 });

  useEffect(() => {
    api
      .getEvals(ws)
      .then((r) => {
        setEvals(r.evals ?? []);
        setRuns(r.runs);
      })
      .catch(() => {});
  }, [ws]);

  return (
    <>
      <h4>{labelUI(68)}</h4>
      <div className="card">
        {labelUI(69)} <b>{runs.ok}</b> {labelUI(70)} <b>{runs.avgTok}</b>
      </div>

      <h4>{labelUI(71)}{evals.length})</h4>
      {evals.map((e) => (
        <div className="card" key={e.id}>
          <ol style={{ margin: "0 0 6px", paddingLeft: 18 }}>
            {e.check.map((c, i) => (
              <li key={i}>{c}</li>
            ))}
          </ol>
          <div className="meta">
            {labelUI(72)} {e.keywords.join(", ")} {labelUI(73)} {e.usage_count} {labelUI(74)}
          </div>
        </div>
      ))}
    </>
  );
}

function RulesPanel({ ws }: { ws?: string | null }) {
  const [content, setContent] = useState("");
  const [project, setProject] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    api
      .getAgentsRules(ws)
      .then((r) => {
        setContent(r.content ?? "");
        setProject(r.project ?? "");
      })
      .catch(() => {});
  }, [ws]);

  const save = async () => {
    try {
      await api.setAgentsRules(content, ws);
      setSaved(true);
      setTimeout(() => setSaved(false), 1800);
    } catch {
      setSaved(false);
    }
  };

  return (
    <>
      <p style={{ color: "var(--text-dim)", fontSize: 12.5, marginTop: 0 }}>
        {labelUI(75)}
      </p>
      {project && (
        <div className="card" style={{ marginBottom: 9 }}>
          <div className="meta" style={{ marginBottom: 4 }}>
            {labelUI(76)}
          </div>
          <div style={{ whiteSpace: "pre-wrap", fontSize: 12.5 }}>{project}</div>
        </div>
      )}
      <textarea
        className="editor"
        value={content}
        onChange={(e) => setContent(e.target.value)}
        placeholder={labelUI(77)}
      />
      <div style={{ display: "flex", gap: 8, marginTop: 9 }}>
        <button className="primary" onClick={() => void save()}>
          {labelUI(78)}
        </button>
        {saved && (
          <span className="badge">
            <Icon name="check" size={12} /> {labelUI(79)}
          </span>
        )}
      </div>
    </>
  );
}
