import { useCallback, useEffect, useState } from "react";
import { Activity, ExternalLink, Folder, Github, ListChecks, Plus, Sparkles, X } from "lucide-react";
import { api, errorMessage } from "../api";
import type { Phase, Priority, Progress, Project, ProjectEvent, Task, TaskStatus } from "../types";
import { TASK_STATUSES, emptyTaskInput, formatDate, formatPercent, validateTask } from "../lib";

type Tab = "overview" | "tasks" | "activity";
interface Props { project: Project; workspaceName: string; onBack: () => void; onEdit: () => void; onChanged: () => void; onError: (s: string) => void }

const Field = ({ label, value }: { label: string; value: string | null }) => <div className="field"><small>{label}</small><strong>{value || "Not set"}</strong></div>;

export function ProjectDetail({ project: p, workspaceName, onBack, onEdit, onChanged, onError }: Props) {
  const [tab, setTab] = useState<Tab>("overview");
  const [events, setEvents] = useState<ProjectEvent[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [phases, setPhases] = useState<Phase[]>([]);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [suggestion, setSuggestion] = useState<string[] | null>(null);

  const load = useCallback(async () => {
    try {
      const [ev, t, ph, pr] = await Promise.all([api.projectEvents(p.id), api.listTasks(p.id), api.listPhases(p.id), api.projectProgress(p.id)]);
      setEvents(ev); setTasks(t); setPhases(ph); setProgress(pr);
    } catch (e) { onError(errorMessage(e)); }
  }, [p.id, onError]);
  useEffect(() => { void load(); }, [load]);

  const changed = async () => { await load(); onChanged(); };

  return (
    <div className="page-wrap">
      <button className="back-btn" onClick={onBack}>← All projects</button>
      <div className="detail-heading">
        <div><div className="eyebrow">{workspaceName.toUpperCase()} · {p.projectType.toUpperCase()}</div><h1>{p.name}</h1><p>{p.description || "No project description yet."}</p></div>
        <div className="detail-actions"><span className={`status-pill ${p.status}`}>{p.status}</span><button className="secondary-btn" onClick={onEdit}>Edit project</button></div>
      </div>
      <div className="progress-strip" aria-label="Project progress">
        <div><small>PROGRESS</small><strong>{formatPercent(progress?.percent ?? null)}</strong></div>
        <div className="focus-bar"><i style={{ width: `${progress?.percent ?? 0}%` }} /></div>
        <span>{progress && progress.eligible > 0 ? `${progress.completed} of ${progress.eligible} tasks complete` : "Add tasks to calculate progress"}</span>
      </div>
      <div className="tabs" role="tablist">
        {(["overview", "tasks", "activity"] as Tab[]).map(t => <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "tab active" : "tab"} onClick={() => setTab(t)}>{t[0].toUpperCase() + t.slice(1)}</button>)}
      </div>

      {tab === "overview" && (
        <div className="panel detail-main">
          <div className="panel-heading"><div><h3>Project overview</h3><p>Identity, location and connected resources</p></div><Folder size={17} /></div>
          <div className="detail-fields">
            <Field label="LOCAL LOCATION" value={p.primaryPath} /><Field label="PRIORITY" value={p.priority} />
            <Field label="TECHNOLOGY" value={p.techStack} /><Field label="TAGS" value={p.tags.join(", ")} />
            <Field label="START DATE" value={p.startDate} /><Field label="TARGET DATE" value={p.targetDate} />
            <Field label="CREATED" value={formatDate(p.createdAt)} /><Field label="LAST UPDATED" value={formatDate(p.updatedAt)} />
          </div>
          <div className="link-list">
            {p.githubUrl && <a href={p.githubUrl} target="_blank" rel="noreferrer"><Github size={15} /> Repository <ExternalLink size={13} /></a>}
            {p.liveUrl && <a href={p.liveUrl} target="_blank" rel="noreferrer"><ExternalLink size={15} /> Deployment <ExternalLink size={13} /></a>}
          </div>
        </div>
      )}
      {tab === "tasks" && <TasksTab project={p} tasks={tasks} phases={phases} progress={progress} suggestion={suggestion} setSuggestion={setSuggestion} onChanged={changed} onError={onError} />}
      {tab === "activity" && (
        <div className="panel"><div className="panel-heading"><div><h3>Activity timeline</h3><p>Recorded project changes (manual and system)</p></div><Activity size={17} /></div>
          {events.length ? events.map(e => <div className="event-row" key={e.id}><i /><div><strong>{e.message}</strong><small>{e.eventType} · {formatDate(e.createdAt)}</small></div></div>) : <div className="panel-empty">Project events will appear here.</div>}
        </div>
      )}
    </div>
  );
}

interface TasksProps {
  project: Project; tasks: Task[]; phases: Phase[]; progress: Progress | null; suggestion: string[] | null;
  setSuggestion: (v: string[] | null) => void; onChanged: () => Promise<void>; onError: (s: string) => void;
}

function TasksTab({ project, tasks, phases, progress, suggestion, setSuggestion, onChanged, onError }: TasksProps) {
  const [title, setTitle] = useState("");
  const [phaseId, setPhaseId] = useState<string>("");
  const [priority, setPriority] = useState<Priority>("medium");
  const [due, setDue] = useState("");
  const [error, setError] = useState("");
  const [phaseName, setPhaseName] = useState("");
  const run = async (fn: () => Promise<unknown>) => { try { await fn(); await onChanged(); } catch (e) { onError(errorMessage(e)); } };

  async function add(e: React.FormEvent) {
    e.preventDefault();
    const input = { ...emptyTaskInput(project.id, phaseId || null), title, priority, dueDate: due || null };
    const found = validateTask(input);
    if (found.title) { setError(found.title); return; }
    setError("");
    await run(() => api.createTask(input));
    setTitle(""); setDue("");
  }
  const phaseProgress = (id: string | null) => progress?.phases.find(x => x.phaseId === id);
  const groups: { id: string | null; name: string }[] = [...phases.map(p => ({ id: p.id, name: p.name })), { id: null, name: "Unphased" }];
  const children = (id: string) => tasks.filter(t => t.parentId === id);

  const TaskRow = ({ t, sub }: { t: Task; sub?: boolean }) => (
    <div className={`task-row${sub ? " sub" : ""}${t.status === "completed" || t.status === "cancelled" ? " done" : ""}`}>
      <input type="checkbox" aria-label={`Mark "${t.title}" complete`} checked={t.status === "completed"} onChange={e => run(() => api.setTaskStatus(t.id, e.target.checked ? "completed" : "in_progress"))} />
      <div className="task-main"><strong>{t.title}</strong>{t.dueDate && <small>Due {t.dueDate}</small>}</div>
      <span className={`prio ${t.priority}`}>{t.priority}</span>
      <select aria-label={`Status of ${t.title}`} value={t.status} onChange={e => run(() => api.setTaskStatus(t.id, e.target.value as TaskStatus))}>
        {TASK_STATUSES.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
      </select>
    </div>
  );

  return (
    <div>
      {phases.length === 0 && (
        <div className="stage-note">
          <Sparkles size={16} />
          <div>
            <strong>Roadmap phases (optional)</strong>
            <p>Phases are suggestions you approve. Nothing is created until you confirm.</p>
            {suggestion ? <>
              <div className="suggest-list">{suggestion.map(n => <span key={n} className="tag">{n} <button aria-label={`Remove ${n}`} onClick={() => setSuggestion(suggestion.filter(x => x !== n))}><X size={11} /></button></span>)}</div>
              <div className="empty-actions" style={{ justifyContent: "flex-start", marginTop: 10 }}>
                <button className="primary-btn tiny" disabled={!suggestion.length} onClick={() => run(async () => { await api.applyRoadmap(project.id, suggestion); setSuggestion(null); })}>Approve {suggestion.length} phases</button>
                <button className="secondary-btn tiny" onClick={() => setSuggestion(null)}>Dismiss</button>
              </div></>
              : <button className="secondary-btn tiny" style={{ marginTop: 8 }} onClick={() => api.suggestRoadmap(project.projectType).then(setSuggestion).catch(e => onError(errorMessage(e)))}>Suggest a {project.projectType} roadmap</button>}
          </div>
        </div>
      )}
      <form className="task-add" onSubmit={add}>
        <input value={title} onChange={e => setTitle(e.target.value)} placeholder="Add a task…" aria-label="New task title" aria-invalid={!!error} />
        <select value={phaseId} onChange={e => setPhaseId(e.target.value)} aria-label="Phase"><option value="">No phase</option>{phases.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        <select value={priority} onChange={e => setPriority(e.target.value as Priority)} aria-label="Priority"><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="critical">Critical</option></select>
        <input type="date" value={due} onChange={e => setDue(e.target.value)} aria-label="Due date" />
        <button className="primary-btn small" type="submit"><Plus size={15} /> Add</button>
      </form>
      {error && <span className="field-error" role="alert">{error}</span>}
      {tasks.length === 0 && <div className="empty-state compact"><ListChecks size={24} /><h3>No tasks yet</h3><p>Add the first task to start tracking real progress.</p></div>}
      {tasks.length > 0 && groups.map(g => {
        const gt = tasks.filter(t => t.phaseId === g.id && !t.parentId);
        if (!gt.length && g.id === null) return null;
        const pp = phaseProgress(g.id);
        return (
          <div className="panel phase-panel" key={g.id ?? "none"}>
            <div className="panel-heading"><div><h3>{g.name}</h3><p>{pp && pp.eligible ? `${pp.completed}/${pp.eligible} complete · ${formatPercent(pp.percent)}` : "No eligible tasks"}</p></div>
              {g.id && <button className="text-btn" onClick={() => run(() => api.deletePhase(g.id!))} title="Removes the phase; its tasks are kept">Remove phase</button>}</div>
            {gt.length === 0 && <div className="panel-empty">No tasks in this phase.</div>}
            {gt.map(t => <div key={t.id}><TaskRow t={t} />{children(t.id).map(c => <TaskRow key={c.id} t={c} sub />)}</div>)}
          </div>
        );
      })}
      <form className="task-add phase-add" onSubmit={e => { e.preventDefault(); if (phaseName.trim()) void run(() => api.addPhase(project.id, phaseName)).then(() => setPhaseName("")); }}>
        <input value={phaseName} onChange={e => setPhaseName(e.target.value)} placeholder="Add a phase…" aria-label="New phase name" />
        <button className="secondary-btn small" type="submit"><Plus size={15} /> Add phase</button>
      </form>
    </div>
  );
}
