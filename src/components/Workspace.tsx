import { useEffect, useRef, useState } from "react";
import { Bot, ChevronDown, Code2, Folder, GitBranch, Play, Plus, RotateCcw, SlidersHorizontal, SquareTerminal, Timer } from "lucide-react";
import { api, errorMessage } from "../api";
import type { Progress, Project, ProjectSummary, RunConfig, Session, Tool } from "../types";
import { formatPercent, timeAgo } from "../lib";
import { terminals } from "../terminals";
import { useTerminals } from "./TerminalDock";
import { LineChart } from "./Charts";

/** Linked Claude sessions for the Work tab; Resume opens the session in a real terminal (Windows Terminal when installed). */
export function ClaudeSessions({ project, onError, onNotice, onAll }: { project: Project; onError: (s: string) => void; onNotice: (s: string) => void; onAll: () => void }) {
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    api.listSessions(project.id).then(s => setSessions(s.filter(x => x.links.some(l => l.projectId === project.id && l.status === "confirmed")))).catch(e => { setFailed(true); onError(errorMessage(e)); });
  }, [project.id, onError]);
  const resume = (id: string) => api.launchClaude(project.id, id).then(() => onNotice("Claude opened in a terminal")).catch(e => onError(errorMessage(e)));
  return (
    <div className="panel">
      <div className="panel-heading"><div><h3>Claude sessions</h3><p>{sessions === null ? (failed ? "Could not load sessions" : "Loading…") : sessions.length ? "Most recent first" : "None linked to this project yet"}</p></div>{!!sessions?.length && <button className="link-btn" onClick={onAll}>All</button>}</div>
      {sessions?.slice(0, 5).map(s => (
        <div key={s.id} className="session-row">
          <span className="session-main"><strong>{(s.summary || s.firstPrompt || "Untitled session").slice(0, 90)}</strong><small>{s.userMessages} prompts{s.endedAt ? ` · ${timeAgo(s.endedAt)}` : ""}</small></span>
          <button className="secondary-btn tiny" disabled={!project.primaryPath} onClick={() => void resume(s.id)}><RotateCcw size={12} /> Resume</button>
        </div>))}
    </div>
  );
}

/** Remembers which editor this project was last opened in (per viewer; falls back to the first detected editor). */
const editorKey = (id: string) => `open.with.${id}`;
const readEditor = (id: string) => { try { return localStorage.getItem(editorKey(id)); } catch { return null; } };
const saveEditor = (id: string, tool: string) => { try { localStorage.setItem(editorKey(id), tool); } catch { /* storage unavailable: the choice lasts this visit */ } };

/**
 * Project header: where it lives, its branch and last activity, and the actions for working in it. Claude and the
 * editors open as real applications; only the dev server runs inside Project OS (Preview tab).
 */
export function ProjectActions({ project, goTab, onError, onNotice, onTimer }: { project: Project; goTab: (tab: string) => void; onError: (s: string) => void; onNotice: (s: string) => void; onTimer: () => void }) {
  const [summary, setSummary] = useState<ProjectSummary | null>(null);
  const [configs, setConfigs] = useState<RunConfig[]>([]);
  const [session, setSession] = useState<Session | null>(null);
  const [tools, setTools] = useState<Tool[]>([]);
  const [editor, setEditor] = useState<string | null>(() => readEditor(project.id));
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const terms = useTerminals();
  useEffect(() => {
    api.projectSummaries(project.id).then(s => setSummary(s[0] ?? null)).catch(e => onError(errorMessage(e)));
    api.listRunConfigs(project.id).then(setConfigs).catch(e => onError(errorMessage(e)));
    api.listSessions(project.id).then(s => setSession(s.find(x => x.links.some(l => l.projectId === project.id && l.status === "confirmed")) ?? null)).catch(e => onError(errorMessage(e)));
    api.detectTools().then(setTools).catch(() => setTools([]));
  }, [project.id, onError]);
  useEffect(() => {
    if (!menu) return;
    const away = (e: MouseEvent) => { if (!menuRef.current?.contains(e.target as Node)) setMenu(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setMenu(false); };
    window.addEventListener("mousedown", away); window.addEventListener("keydown", esc);
    return () => { window.removeEventListener("mousedown", away); window.removeEventListener("keydown", esc); };
  }, [menu]);
  const run = (p: Promise<unknown>, ok: string) => p.then(() => onNotice(ok)).catch(e => onError(errorMessage(e)));
  const hasFolder = !!project.primaryPath && summary?.folderExists !== false;
  const approved = configs.find(c => c.approved);
  const runningPreview = terms.find(t => t.kind === "preview" && t.projectId === project.id && t.running);
  const ides = tools.filter(t => t.kind === "ide");
  const current = ides.find(t => t.id === editor) ?? ides[0];
  const open = (t: Tool) => { setMenu(false); if (t.kind === "ide") { setEditor(t.id); saveEditor(project.id, t.id); } void run(api.openWith(project.id, t.id), `Opened in ${t.name}`); };
  const claude = (resume: string | null) => run(api.launchClaude(project.id, resume), resume ? "Resuming Claude in a terminal" : "Claude opened in a terminal");

  return (
    <div className="project-actions-wrap">
      <div className="project-meta">
        <span className="mono" title={project.primaryPath ?? ""}>{project.primaryPath ? (summary?.folderExists === false ? "Folder missing: edit the project to relink it" : project.primaryPath) : "No local folder linked"}</span>
        {summary?.branch && <span className="mono"><GitBranch size={11} /> {summary.branch}</span>}
        <span>{summary?.lastActivity ? `Last worked ${timeAgo(summary.lastActivity)}` : "No recorded activity"}</span>
      </div>
      {hasFolder && <div className="project-actions">
        <button className="primary-btn tiny" title={session ? session.summary || session.firstPrompt : "Start Claude Code in this folder"} onClick={() => void claude(session?.id ?? null)}><Bot size={14} /> {session ? "Resume Claude" : "Open Claude"}</button>
        {session && <button className="secondary-btn tiny" title="New Claude session" aria-label="New Claude session" onClick={() => void claude(null)}><Plus size={13} /></button>}
        {tools.length > 0 && <div className="split-btn" ref={menuRef}>
          {current && <button className="secondary-btn tiny" onClick={() => open(current)}><Code2 size={13} /> {current.name}</button>}
          <button className="secondary-btn tiny" aria-haspopup="menu" aria-expanded={menu} aria-label="Open with another app" onClick={() => setMenu(m => !m)}><ChevronDown size={13} />{!current && " Open with"}</button>
          {menu && <div className="pop-menu" role="menu">
            {tools.map(t => <button key={t.id} role="menuitem" onClick={() => open(t)}>{t.kind === "ide" ? <Code2 size={13} /> : <SquareTerminal size={13} />} {t.name}</button>)}
            <button role="menuitem" onClick={() => { setMenu(false); void run(api.openProjectFolder(project.id), "Folder opened"); }}><Folder size={13} /> File Explorer</button>
          </div>}
        </div>}
        {runningPreview ? <button className="secondary-btn tiny" onClick={() => goTab("preview")}><Play size={13} /> {runningPreview.title} running</button>
          : approved && <button className="secondary-btn tiny" onClick={() => void run(terminals.preview(approved.id), `Started ${approved.name}`)}><Play size={13} /> Run</button>}
        <button className="secondary-btn tiny" title="Open folder" aria-label="Open folder" onClick={() => void run(api.openProjectFolder(project.id), "Folder opened")}><Folder size={13} /></button>
        <button className="secondary-btn tiny" title="Start work timer" aria-label="Start work timer" onClick={onTimer}><Timer size={13} /></button>
      </div>}
    </div>
  );
}

/** Explains every number behind the displayed progress and lets the user set weights or a manual override. */
export function ProgressPanel({ project, progress, onChanged, onError }: { project: Project; progress: Progress | null; onChanged: () => void; onError: (s: string) => void }) {
  const [open, setOpen] = useState(false);
  const [tw, setTw] = useState("");
  const [ov, setOv] = useState("");
  const [hist, setHist] = useState<[string, number | null, number | null][]>([]);
  useEffect(() => { api.progressHistory(project.id).then(setHist).catch(() => undefined); }, [project.id, progress]);
  useEffect(() => { if (progress) { setTw(String(Math.round(progress.taskWeight * 100))); setOv(progress.overridePercent === null ? "" : String(progress.overridePercent)); } }, [progress]);
  if (!progress) return null;
  const save = () => api.setProgressConfig(project.id, tw === "" ? null : Number(tw) / 100, ov === "" ? null : Number(ov)).then(() => { setOpen(false); onChanged(); }).catch(e => onError(errorMessage(e)));
  const series = [...hist].reverse();
  return (
    <div className="panel" style={{ marginTop: 12 }}>
      <div className="panel-heading"><div><h3>How progress is calculated</h3><p>Displayed {formatPercent(progress.percent)} · automatic {formatPercent(progress.automatic)}{progress.overridePercent !== null ? " · manual override active" : ""}</p></div>
        <button className="secondary-btn tiny" aria-expanded={open} onClick={() => setOpen(!open)}><SlidersHorizontal size={12} /> Configure</button></div>
      <ul className="hint" style={{ margin: 0, paddingLeft: 16 }}>{progress.explanation.map(x => <li key={x}>{x}</li>)}</ul>
      {open && <div className="field-grid" style={{ marginTop: 12 }}>
        <label className="setting-field">Task share of automatic progress (%)<input type="number" min={0} max={100} value={tw} onChange={e => setTw(e.target.value)} placeholder="global default" /></label>
        <label className="setting-field">Manual override (%) — blank = automatic<input type="number" min={0} max={100} value={ov} onChange={e => setOv(e.target.value)} placeholder="automatic" /></label>
        <p className="hint" style={{ gridColumn: "1/-1", margin: 0 }}>Milestones get the rest of the weight. Individual task and milestone weights are set on the Tasks and Roadmap tabs. The override changes only what is displayed; the automatic value is still recorded.</p>
        <div className="btn-row"><button className="primary-btn tiny" onClick={() => void save()}>Save</button><button className="secondary-btn tiny" onClick={() => { setTw(""); setOv(""); }}>Reset to defaults</button></div>
      </div>}
      {series.length > 1 && <div style={{ marginTop: 12 }}><LineChart label="Progress history" labels={series.map(h => h[0])} series={[{ name: "Displayed", color: "var(--accent-strong)", values: series.map(h => Math.round(h[2] ?? 0)) }, { name: "Automatic", color: "var(--accent-2)", values: series.map(h => Math.round(h[1] ?? 0)) }]} /><p className="hint">History has a point for each day the project's progress was calculated.</p></div>}
    </div>
  );
}
