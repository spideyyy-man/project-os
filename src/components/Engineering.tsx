import { useCallback, useEffect, useState } from "react";
import { Activity, Bot, Check, Copy, FolderOpen, GitBranch, Play, Plus, RefreshCw, RotateCcw, ShieldCheck, Terminal, Trash2, X } from "lucide-react";
import { api, errorMessage } from "../api";
import type { EngEvent, Evidence, EvidenceSuggestion, GitStatus, Project, Session, Task, TimelineItem } from "../types";
import { formatDate, timeAgo } from "../lib";

type OnError = (s: string) => void;
const CLASS_HELP: Record<string, string> = {
  verified: "Backed by observable evidence (an imported commit or a passed build/test/deploy)",
  inferred: "Evidence suggests it, but is not conclusive",
  unverified: "A claim without supporting evidence",
};
export const ClassBadge = ({ c }: { c: string }) => <span className={`cls cls-${c}`} title={CLASS_HELP[c]}>{c}</span>;

// ---------- Activity tab: Git + build/test/deploy + merged timeline ----------
export function ActivityTab({ project, onError, onChanged }: { project: Project; onError: OnError; onChanged: () => void }) {
  const [git, setGit] = useState<GitStatus | null>(null);
  const [timeline, setTimeline] = useState<TimelineItem[]>([]);
  const [eng, setEng] = useState<EngEvent[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [form, setForm] = useState({ kind: "test", status: "passed", note: "" });
  const load = useCallback(() => Promise.all([api.projectTimeline(project.id), api.listEngEvents(project.id)]).then(([t, e]) => { setTimeline(t); setEng(e); }).catch(e => onError(errorMessage(e))), [project.id, onError]);
  useEffect(() => { void load(); }, [load]);
  const sync = async () => { setSyncing(true); try { setGit(await api.syncGit(project.id)); await load(); onChanged(); } catch (e) { onError(errorMessage(e)); } finally { setSyncing(false); } };
  const record = async (e: React.FormEvent) => { e.preventDefault(); try { await api.recordEngEvent(project.id, form.kind, form.status, form.note); setForm({ ...form, note: "" }); await load(); onChanged(); } catch (err) { onError(errorMessage(err)); } };

  return (
    <div className="detail-grid">
      <div className="panel">
        <div className="panel-heading"><div><h3>Timeline</h3><p>Project OS events, imported commits and linked Claude sessions</p></div></div>
        {timeline.length === 0 ? <div className="panel-empty">No activity yet. Import Git history or link Claude sessions.</div> : timeline.map((i, n) => (
          <div className="event-row" key={n}><i className={`dot-${i.kind}`} /><div><strong>{i.title}</strong><small>{i.kind} · {i.detail} · {formatDate(i.at)}</small></div></div>))}
      </div>
      <div>
        <div className="panel">
          <div className="panel-heading"><div><h3>Git</h3><p>Read-only: log, status and branches</p></div><GitBranch size={17} /></div>
          {git === null ? <div className="panel-empty">Not checked in this session.</div> : !git.available ? <div className="unavailable">Unavailable: {git.reason}</div> : <>
            <div className="attn-row"><span>Current branch</span><strong className="mono">{git.branch ?? "—"}</strong></div>
            <div className="attn-row"><span>Uncommitted changes</span><strong className={git.uncommitted ? "warn" : ""}>{git.uncommitted}</strong></div>
            <div className="attn-row"><span>New commits imported</span><strong>{git.imported}</strong></div>
            {git.branches.length > 0 && <div className="branch-list">{git.branches.map(([b, t]) => <span key={b}><code>{b}</code> {timeAgo(t)}</span>)}</div>}
          </>}
          <button className="secondary-btn small" onClick={sync} disabled={syncing}><RefreshCw size={14} /> {syncing ? "Reading Git…" : "Import Git activity"}</button>
        </div>
        <div className="panel" style={{ marginTop: 12 }}>
          <div className="panel-heading"><div><h3>Build, test & deploy</h3><p>No CI integration yet, so results are recorded manually and labelled as such</p></div></div>
          <form className="task-add" onSubmit={record}>
            <select value={form.kind} onChange={e => setForm({ ...form, kind: e.target.value })} aria-label="Kind"><option value="build">Build</option><option value="test">Test</option><option value="deploy">Deploy</option></select>
            <select value={form.status} onChange={e => setForm({ ...form, status: e.target.value })} aria-label="Result"><option value="passed">Passed</option><option value="failed">Failed</option></select>
            <input value={form.note} onChange={e => setForm({ ...form, note: e.target.value })} placeholder="e.g. cargo test, 40 passed" aria-label="Note" />
            <button className="primary-btn small" type="submit"><Plus size={14} /> Record</button>
          </form>
          {eng.slice(0, 8).map(ev => <div className="attn-row" key={ev.id}><span><span className={`cls cls-${ev.status === "passed" ? "verified" : "failed"}`}>{ev.status}</span> {ev.kind} #{ev.id}{ev.note ? ` · ${ev.note}` : ""}</span><small>{formatDate(ev.occurredAt)} · {ev.source}</small></div>)}
        </div>
      </div>
    </div>
  );
}

// ---------- Sessions tab (per project) ----------
export function SessionsTab({ project, onError }: { project: Project; onError: OnError }) {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [prompt, setPrompt] = useState("");
  const [note, setNote] = useState("");
  const load = useCallback(() => api.listSessions(project.id).then(setSessions).catch(e => onError(errorMessage(e))), [project.id, onError]);
  useEffect(() => { void load(); }, [load]);
  const launch = async (resume: string | null) => {
    try {
      if (prompt.trim()) { await navigator.clipboard.writeText(prompt); setNote("Prompt copied. Paste it into the new Claude Code window."); }
      await api.launchClaude(project.id, resume);
    } catch (e) { onError(errorMessage(e)); }
  };
  return (
    <div>
      <div className="panel">
        <div className="panel-heading"><div><h3>Start Claude Code here</h3><p>Opens a new terminal in {project.primaryPath ?? "the project folder"}. Project OS doesn't control the session after that.</p></div><Terminal size={17} /></div>
        <textarea className="settings-text" rows={2} value={prompt} onChange={e => setPrompt(e.target.value)} placeholder="Optional prompt to prepare (copied to the clipboard, never typed for you)" aria-label="Prepared prompt" />
        <div className="btn-row" style={{ marginTop: 8 }}>
          <button className="primary-btn small" disabled={!project.primaryPath} onClick={() => launch(null)}><Play size={14} /> New session</button>
          <button className="secondary-btn small" disabled={!project.primaryPath} onClick={() => api.openProjectFolder(project.id).catch(e => onError(errorMessage(e)))}><FolderOpen size={14} /> Open folder</button>
          <button className="secondary-btn small" onClick={() => api.projectReport(project.id, new Date().toISOString().slice(0, 10)).then(md => navigator.clipboard.writeText(md)).then(() => setNote("Project context copied as Markdown.")).catch(e => onError(errorMessage(e)))}><Copy size={14} /> Copy project context</button>
          {note && <small className="ok-note">{note}</small>}
        </div>
      </div>
      <SessionList sessions={sessions} projects={[project]} focusProject={project.id} onChanged={load} onError={onError} onResume={id => launch(id)} />
    </div>
  );
}

function SessionList({ sessions, projects, focusProject, onChanged, onError, onResume }: {
  sessions: Session[]; projects: Project[]; focusProject?: string; onChanged: () => void; onError: OnError; onResume?: (id: string, projectId: string) => void;
}) {
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const name = (id: string) => projects.find(p => p.id === id)?.name ?? "Unknown project";
  const act = (fn: () => Promise<unknown>) => fn().then(onChanged).catch(e => onError(errorMessage(e)));
  if (sessions.length === 0) return <div className="empty-state compact"><Bot size={22} /><h3>No sessions</h3><p>Run discovery on the Claude Code page to read transcripts from this computer.</p></div>;
  return (
    <div className="panel" style={{ marginTop: 12 }}>
      {sessions.map(s => {
        const links = s.links.filter(l => l.status !== "rejected");
        const resumeProject = focusProject ?? links.find(l => l.status === "confirmed")?.projectId;
        return (
          <div className="session-row" key={s.id}>
            <div className="session-main">
              <strong>{s.firstPrompt || "Session without a typed prompt"}</strong>
              <small className="mono">{s.cwd ?? "unknown folder"} · {s.userMessages} prompts · {s.startedAt ? formatDate(s.startedAt) : "?"} · transcript last written {timeAgo(s.fileMtime)}</small>
              {s.summary && editing?.id !== s.id && <p className="session-summary"><span className="tag">your summary</span> {s.summary}</p>}
              {editing?.id === s.id && <div className="task-add"><input value={editing.text} onChange={e => setEditing({ ...editing, text: e.target.value })} aria-label="Session summary" /><button className="primary-btn tiny" onClick={() => act(() => api.setSessionSummary(s.id, editing.text)).then(() => setEditing(null))}>Save</button><button className="secondary-btn tiny" onClick={() => setEditing(null)}>Cancel</button></div>}
              <div className="link-chips">{links.map(l => (
                <span key={l.projectId} className={`tag link-${l.status}`}>{name(l.projectId)} · {l.status}{l.method === "manual" ? " (you)" : " (path)"}
                  {l.status === "suggested" && <button aria-label={`Confirm link to ${name(l.projectId)}`} onClick={() => act(() => api.setSessionLink(s.id, l.projectId, "confirmed"))}><Check size={11} /></button>}
                  <button aria-label={`Reject link to ${name(l.projectId)}`} onClick={() => act(() => api.setSessionLink(s.id, l.projectId, "rejected"))}><X size={11} /></button>
                </span>))}
                {!focusProject && <select aria-label="Link to project" value="" onChange={e => e.target.value && act(() => api.setSessionLink(s.id, e.target.value, "confirmed"))}>
                  <option value="">+ link project…</option>{projects.filter(p => !links.some(l => l.projectId === p.id)).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}
              </div>
            </div>
            <div className="row-actions">
              <button className="icon-btn" title="Write your own summary" aria-label="Edit summary" onClick={() => setEditing({ id: s.id, text: s.summary })}>✎</button>
              {onResume && resumeProject && <button className="secondary-btn tiny" onClick={() => onResume(s.id, resumeProject)}><RotateCcw size={13} /> Resume</button>}
            </div>
          </div>);
      })}
    </div>
  );
}

// ---------- Claude Code page (all sessions) ----------
export function ClaudePage({ projects, onError, onNotice }: { projects: Project[]; onError: OnError; onNotice: (s: string) => void }) {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [filter, setFilter] = useState<"all" | "unlinked" | "suggested">("all");
  const load = useCallback(() => api.listSessions(null).then(setSessions).catch(e => onError(errorMessage(e))), [onError]);
  useEffect(() => { void load(); }, [load]);
  const discover = async () => {
    setBusy(true);
    try {
      const r = await api.discoverSessions();
      setStatus(r.available ? `Read ${r.scanned} transcript files in ${r.root}; ${r.updated} new or changed.` : `Unavailable: ${r.reason}`);
      await load();
    } catch (e) { onError(errorMessage(e)); } finally { setBusy(false); }
  };
  const shown = sessions.filter(s => filter === "all" ? true : filter === "unlinked" ? !s.links.some(l => l.status !== "rejected") : s.links.some(l => l.status === "suggested"));
  const resume = (id: string, projectId: string) => api.launchClaude(projectId, id).then(() => onNotice("Opened a terminal resuming the session")).catch(e => onError(errorMessage(e)));
  return (
    <div className="page-wrap">
      <div className="page-heading"><div><div className="eyebrow">CLAUDE CODE</div><h1>Sessions</h1><p>Read from Claude Code's local transcripts (metadata and first prompt only). Nothing is sent anywhere.</p></div>
        <button className="primary-btn" onClick={discover} disabled={busy}><RefreshCw size={16} /> {busy ? "Reading transcripts…" : "Discover sessions"}</button></div>
      {status && <div className="stage-note"><ShieldCheck size={16} /><div><p>{status}</p></div></div>}
      <div className="toolbar" style={{ marginTop: 14 }}>
        <div className="view-switch" role="group" aria-label="Filter sessions">{(["all", "unlinked", "suggested"] as const).map(f => <button key={f} className={filter === f ? "active" : ""} aria-pressed={filter === f} onClick={() => setFilter(f)}>{f === "suggested" ? "Needs confirmation" : f[0].toUpperCase() + f.slice(1)}</button>)}</div>
        <span className="result-count">{shown.length} SESSIONS</span>
      </div>
      <SessionList sessions={shown} projects={projects} onChanged={load} onError={onError} onResume={resume} />
    </div>
  );
}

// ---------- Evidence tab ----------
export function EvidenceTab({ project, tasks, onError, onChanged }: { project: Project; tasks: Task[]; onError: OnError; onChanged: () => void }) {
  const [evidence, setEvidence] = useState<Evidence[]>([]);
  const [suggestions, setSuggestions] = useState<EvidenceSuggestion[]>([]);
  const [form, setForm] = useState({ taskId: "", kind: "commit", reference: "", note: "" });
  const load = useCallback(() => Promise.all([api.listEvidence(project.id), api.suggestEvidence(project.id)]).then(([e, s]) => { setEvidence(e); setSuggestions(s); }).catch(e => onError(errorMessage(e))), [project.id, onError]);
  useEffect(() => { void load(); }, [load]);
  const title = (id: string) => tasks.find(t => t.id === id)?.title ?? "deleted task";
  const accept = async (s: EvidenceSuggestion, complete: boolean) => {
    try {
      await api.attachEvidence(s.taskId, s.kind, s.reference, `Accepted suggestion: ${s.reason}`);
      if (complete) await api.setTaskStatus(s.taskId, "completed");
      await load(); onChanged();
    } catch (e) { onError(errorMessage(e)); }
  };
  const attach = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.taskId) return onError("Choose a task");
    try { await api.attachEvidence(form.taskId, form.kind, form.reference, form.note); setForm({ ...form, reference: "", note: "" }); await load(); onChanged(); } catch (err) { onError(errorMessage(err)); }
  };
  return (
    <div>
      <div className="panel">
        <div className="panel-heading"><div><h3>Proposed evidence</h3><p>From imported commits. Mention a task's short id (e.g. [{tasks[0]?.id.slice(0, 8) ?? "a1b2c3d4"}]) in a commit message for an explicit link. Nothing changes until you accept.</p></div></div>
        {suggestions.length === 0 ? <div className="panel-empty">No proposals. Import Git activity on the Activity tab first.</div> : suggestions.map(s => (
          <div className="session-row" key={s.taskId + s.reference}>
            <div className="session-main"><strong>{s.taskTitle}</strong><small><code>{s.reference.slice(0, 8)}</code> {s.detail}</small><small><ClassBadge c={s.classification} /> {s.reason}</small></div>
            <div className="row-actions">
              <button className="secondary-btn tiny" onClick={() => accept(s, false)}>Attach</button>
              {s.classification === "verified" && s.taskStatus !== "completed" && <button className="primary-btn tiny" onClick={() => accept(s, true)}>Attach & mark complete</button>}
              <button className="icon-btn" aria-label="Dismiss" onClick={() => setSuggestions(x => x.filter(y => y !== s))}><X size={14} /></button>
            </div>
          </div>))}
      </div>
      <div className="panel" style={{ marginTop: 12 }}>
        <div className="panel-heading"><div><h3>Attached evidence</h3><p>Classification is decided by Project OS from what it can observe, not by who attached it</p></div></div>
        <form className="task-add" onSubmit={attach}>
          <select value={form.taskId} onChange={e => setForm({ ...form, taskId: e.target.value })} aria-label="Task"><option value="">Task…</option>{tasks.map(t => <option key={t.id} value={t.id}>{t.title}</option>)}</select>
          <select value={form.kind} onChange={e => setForm({ ...form, kind: e.target.value })} aria-label="Evidence kind"><option value="commit">Commit hash</option><option value="test">Test event #</option><option value="build">Build event #</option><option value="deploy">Deploy event #</option><option value="session">Session id</option><option value="manual">Manual note</option></select>
          <input value={form.reference} onChange={e => setForm({ ...form, reference: e.target.value })} placeholder="Reference" aria-label="Reference" />
          <input value={form.note} onChange={e => setForm({ ...form, note: e.target.value })} placeholder="Note" aria-label="Note" />
          <button className="primary-btn small" type="submit"><Plus size={14} /> Attach</button>
        </form>
        {evidence.length === 0 ? <div className="panel-empty">No evidence attached yet.</div> : evidence.map(ev => (
          <div className="attn-row" key={ev.id}>
            <span><ClassBadge c={ev.classification} /> {title(ev.taskId)} · {ev.kind}{ev.reference ? ` ${ev.reference.slice(0, 12)}` : ""}{ev.note ? ` · ${ev.note}` : ""}</span>
            <span className="row-actions"><small>{formatDate(ev.createdAt)}</small><button className="icon-btn" aria-label="Remove evidence" onClick={() => api.removeEvidence(ev.id).then(load).catch(e => onError(errorMessage(e)))}><Trash2 size={13} /></button></span>
          </div>))}
      </div>
    </div>
  );
}

// ---------- Dashboard widget ----------
export function LiveActivityWidget({ projects, onOpenId, onError }: { projects: Project[]; onOpenId: (id: string) => void; onError: OnError }) {
  const [commits, setCommits] = useState<[string, { hash: string; subject: string; committedAt: number }][]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [eng, setEng] = useState<EngEvent[]>([]);
  useEffect(() => { Promise.all([api.listCommits(null, 6), api.listSessions(null), api.listEngEvents(null)]).then(([c, s, e]) => { setCommits(c); setSessions(s.slice(0, 5)); setEng(e.slice(0, 4)); }).catch(e => onError(errorMessage(e))); }, [onError]);
  const name = (id: string) => projects.find(p => p.id === id)?.name;
  const empty = !commits.length && !sessions.length && !eng.length;
  return (
    <div className="panel">
      <div className="panel-heading"><div><h3>Engineering activity</h3><p>Imported commits, discovered Claude sessions, recorded builds/tests. Shows when data was recorded, not live status.</p></div><Activity size={17} /></div>
      {empty && <div className="panel-empty">Nothing imported yet. Use “Import Git activity” on a project and “Discover sessions” on the Claude Code page.</div>}
      {sessions.map(s => { const pid = s.links.find(l => l.status === "confirmed")?.projectId; return (
        <button className="recent-row" key={s.id} onClick={() => pid && onOpenId(pid)} disabled={!pid}><Bot size={14} /><div className="recent-info"><strong>{s.firstPrompt || "Claude session"}</strong><small>{pid ? name(pid) : "not linked"} · transcript written {timeAgo(s.fileMtime)}</small></div></button>); })}
      {commits.map(([pid, c]) => <button className="recent-row" key={c.hash} onClick={() => onOpenId(pid)}><GitBranch size={14} /><div className="recent-info"><strong>{c.subject}</strong><small>{name(pid)} · {timeAgo(c.committedAt)}</small></div></button>)}
      {eng.map(ev => <button className="recent-row" key={ev.id} onClick={() => onOpenId(ev.projectId)}><Check size={14} /><div className="recent-info"><strong>{ev.kind} {ev.status}</strong><small>{name(ev.projectId)} · {timeAgo(ev.occurredAt)} · {ev.source}</small></div></button>)}
    </div>
  );
}
