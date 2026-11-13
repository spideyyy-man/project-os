import { useEffect, useState } from "react";
import { Bot, Camera, Code2, ExternalLink, Film, Folder, GitBranch, Play, SlidersHorizontal, SquareTerminal, Timer } from "lucide-react";
import { api, errorMessage } from "../api";
import type { Progress, Project, ProjectSummary, RunConfig, Session, Tool } from "../types";
import { formatPercent, timeAgo } from "../lib";
import { terminals } from "../terminals";
import { TerminalPane, useTerminals } from "./TerminalDock";
import { LineChart } from "./Charts";
import { Empty } from "./ui";

/** Claude sessions + launchers for the project overview: resume in the integrated terminal or externally, IDEs, terminals. */
export function LaunchBar({ project, onError, onNotice, onTimer }: { project: Project; onError: (s: string) => void; onNotice: (s: string) => void; onTimer: () => void }) {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [tools, setTools] = useState<Tool[]>([]);
  useEffect(() => {
    api.listSessions(project.id).then(s => setSessions(s.filter(x => x.links.some(l => l.projectId === project.id && l.status === "confirmed")))).catch(e => onError(errorMessage(e)));
    api.detectTools().then(setTools).catch(() => setTools([]));
  }, [project.id, onError]);
  const run = (p: Promise<unknown>, ok: string) => p.then(() => onNotice(ok)).catch(e => onError(errorMessage(e)));
  const noFolder = !project.primaryPath;
  return (
    <div className="panel" style={{ marginTop: 12 }}>
      <div className="panel-heading"><div><h3>Open with</h3><p>{noFolder ? "Link a local folder to enable terminals, Claude Code, Git and previews" : "Your installed editors and terminals, the work timer, and linked Claude sessions"}</p></div></div>
      <div className="btn-row">
        <button className="secondary-btn tiny" disabled={noFolder} onClick={onTimer}><Timer size={13} /> Start timer</button>
        {tools.map(t => <button key={t.id} className="secondary-btn tiny" disabled={noFolder} onClick={() => run(api.openWith(project.id, t.id), `Opened in ${t.name}`)}>{t.kind === "ide" ? <Code2 size={13} /> : <ExternalLink size={13} />} {t.name}</button>)}
      </div>
      {sessions.length > 0 && <div style={{ marginTop: 12 }}>
        <small className="eyebrow">LINKED CLAUDE SESSIONS</small>
        {sessions.slice(0, 5).map(s => <div key={s.id} className="attn-row"><span style={{ minWidth: 0 }}><strong style={{ fontSize: 11 }}>{(s.summary || s.firstPrompt || "Untitled session").slice(0, 90)}</strong><small> · {s.userMessages} prompts · {s.endedAt ? timeAgo(s.endedAt) : ""} · <span className="mono">{s.id.slice(0, 8)}</span></small></span>
          <span className="row-actions"><button className="secondary-btn tiny" onClick={() => run(terminals.claude(project.id, s.id), "Resuming in the terminal panel")}>Resume here</button>
            <button className="secondary-btn tiny" onClick={() => run(api.launchClaude(project.id, s.id), "Opened in an external terminal")}>External</button></span></div>)}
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
        <button className="secondary-btn tiny" onClick={() => setOpen(!open)}><SlidersHorizontal size={12} /> Configure</button></div>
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

/** The project's own terminals, shown inline in the workspace (the same processes appear in the bottom panel). */
export function ProjectTerminals({ project, onError }: { project: Project; onError: (s: string) => void }) {
  const list = useTerminals().filter(t => t.projectId === project.id);
  const [sel, setSel] = useState<string | null>(null);
  const cur = list.find(t => t.id === sel) ?? list[list.length - 1];
  if (!project.primaryPath) return <Empty icon={<SquareTerminal size={20} />} title="No local folder" body="Terminals open in the project's folder; link one to this project first." />;
  return (
    <div>
      <div className="toolbar-row">
        <button className="primary-btn tiny" onClick={() => terminals.shell("powershell", project.id).catch(e => onError(errorMessage(e)))}><SquareTerminal size={13} /> PowerShell</button>
        <button className="secondary-btn tiny" onClick={() => terminals.shell("cmd", project.id).catch(e => onError(errorMessage(e)))}>Command Prompt</button>
        <button className="secondary-btn tiny" onClick={() => terminals.claude(project.id, null).catch(e => onError(errorMessage(e)))}><Bot size={13} /> Claude Code</button>
        {list.map(t => <button key={t.id} className={`dock-tab${t.id === cur?.id ? " active" : ""}`} onClick={() => setSel(t.id)}><span className={`dot ${t.running ? "ok" : ""}`} /> {t.title}</button>)}
      </div>
      {cur ? <div style={{ height: "55vh", border: "1px solid var(--border)", borderRadius: 10, overflow: "hidden", display: "flex" }}><TerminalPane key={cur.id} info={cur} onError={onError} /></div>
        : <Empty icon={<SquareTerminal size={20} />} title="No terminals for this project" body="Start one above. It keeps running when you leave this page." />}
    </div>
  );
}

/**
 * Workspace header strip: where the project lives, its branch and last real activity, and the primary actions that
 * apply to it right now. Actions that are unavailable for this project are not shown.
 */
export function WorkspaceBar({ project, goTab, onError, onNotice }: { project: Project; goTab: (tab: string) => void; onError: (s: string) => void; onNotice: (s: string) => void }) {
  const [summary, setSummary] = useState<ProjectSummary | null>(null);
  const [configs, setConfigs] = useState<RunConfig[]>([]);
  const [session, setSession] = useState<Session | null>(null);
  const [shell, setShell] = useState("powershell");
  const [capturing, setCapturing] = useState(false);
  const [render, setRender] = useState(false);
  const terms = useTerminals();
  useEffect(() => {
    api.projectSummaries(project.id).then(s => setSummary(s[0] ?? null)).catch(e => onError(errorMessage(e)));
    api.listRunConfigs(project.id).then(setConfigs).catch(e => onError(errorMessage(e)));
    api.listSessions(project.id).then(s => setSession(s.find(x => x.links.some(l => l.projectId === project.id && l.status === "confirmed")) ?? null)).catch(e => onError(errorMessage(e)));
    api.getSetting("terminal.default_shell").then(v => v && setShell(v)).catch(() => undefined);
    api.listPreviews(project.id).then(c => setRender(["video-frame", "generated-image"].includes(c.find(x => x.isValid)?.captureType ?? ""))).catch(() => setRender(false));
  }, [project.id, onError]);
  const run = (p: Promise<unknown>, ok: string) => p.then(() => onNotice(ok)).catch(e => onError(errorMessage(e)));
  const hasFolder = !!project.primaryPath && summary?.folderExists !== false;
  const approved = configs.find(c => c.approved);
  const runningPreview = terms.find(t => t.kind === "preview" && t.projectId === project.id && t.running);
  const capture = () => { setCapturing(true); api.capturePreview(project.id).then(c => c.isValid ? onNotice(`Preview captured: ${c.sourceDescription}`) : onError(`Capture failed: ${c.error ?? "unknown reason"}`)).catch(e => onError(errorMessage(e))).finally(() => setCapturing(false)); };
  return (
    <div className="workspace-bar">
      <div className="workspace-meta">
        <span title={project.primaryPath ?? ""}><small>LOCATION</small><b className="mono">{project.primaryPath ? (summary?.folderExists === false ? "Folder missing — edit the project to relink it" : project.primaryPath) : "No local folder linked"}</b></span>
        <span><small>BRANCH</small><b className="mono">{summary?.branch ?? (hasFolder ? "No Git repository" : "—")}</b></span>
        <span><small>LAST ACTIVITY</small><b>{summary?.lastActivity ? `${timeAgo(summary.lastActivity)} · ${summary.lastActivityKind}` : "Nothing recorded yet"}</b></span>
      </div>
      {hasFolder && <div className="workspace-actions">
        {runningPreview ? <button className="primary-btn tiny" onClick={() => goTab("preview")}><Play size={13} /> {runningPreview.title} running</button>
          : approved && <button className="primary-btn tiny" onClick={() => run(terminals.preview(approved.id), `Started ${approved.name}`)}><Play size={13} /> Run {approved.name}</button>}
        {session ? <button className={approved || runningPreview ? "secondary-btn tiny" : "primary-btn tiny"} title={session.summary || session.firstPrompt} onClick={() => run(terminals.claude(project.id, session.id), "Resuming the latest Claude session")}><Bot size={13} /> Resume Claude</button>
          : <button className="secondary-btn tiny" onClick={() => run(terminals.claude(project.id, null), "Claude Code started in the terminal panel")}><Bot size={13} /> Start Claude</button>}
        <button className="secondary-btn tiny" onClick={() => run(terminals.shell(shell, project.id), "Terminal opened")}><SquareTerminal size={13} /> Terminal</button>
        <button className="secondary-btn tiny" disabled={capturing} onClick={capture}><Camera size={13} /> {capturing ? "Capturing…" : "Capture preview"}</button>
        {render && <button className="secondary-btn tiny" onClick={() => api.openLatestRender(project.id).then(f => onNotice(`Opened ${f}`)).catch(e => onError(errorMessage(e)))}><Film size={13} /> Open latest render</button>}
        <button className="secondary-btn tiny" onClick={() => run(api.openProjectFolder(project.id), "Folder opened")}><Folder size={13} /> Open folder</button>
        <button className="secondary-btn tiny" onClick={() => goTab("git")}><GitBranch size={13} /> {summary?.branch ? "Commit changes" : "Set up Git"}</button>
        {!approved && !runningPreview && <button className="secondary-btn tiny" onClick={() => goTab("preview")}><Play size={13} /> Set up a run command</button>}
      </div>}
    </div>
  );
}
