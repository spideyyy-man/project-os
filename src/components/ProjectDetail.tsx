import { useCallback, useEffect, useState } from "react";
import { ArrowDown, ArrowLeft, ArrowUp, Check, ExternalLink, Flag, Github, ListChecks, Pencil, Plus, Sparkles, Trash2, X } from "lucide-react";
import { api, errorMessage } from "../api";
import type { Milestone, Phase, Priority, Progress, Project, Task, TaskStatus, TimeSummary, WorkSession } from "../types";
import { TASK_STATUSES, emptyTaskInput, formatDate, formatMinutes, formatPercent, todayISO, validateTask, weekStart } from "../lib";
import { Board } from "./Board";
import { CalendarView } from "./CalendarView";
import { TaskModal } from "./TaskModal";
import { ActivityTab, EvidenceTab, SessionsTab } from "./Engineering";
import { HealthTab, KnowledgeTab, ReportModal } from "./Intel";
import { useConfirm } from "./ui";

/** Secondary views, reached from the More tab. */
const MORE = [
  { id: "overview", label: "Details" }, { id: "roadmap", label: "Roadmap" }, { id: "time", label: "Time" }, { id: "activity", label: "Activity" },
  { id: "sessions", label: "Sessions" }, { id: "evidence", label: "Evidence" }, { id: "health", label: "Health" }, { id: "knowledge", label: "Knowledge" },
];

/** Where a requested tab lives now: tasks (and the old terminal tab) are on Work; the old secondary tabs are under More. */
export function placeTab(t?: string): { tab: string; sub: string } {
  if (!t || t === "work" || t === "tasks" || t === "terminal") return { tab: "work", sub: "overview" };
  if (MORE.some(m => m.id === t)) return { tab: "more", sub: t };
  return { tab: t, sub: "overview" };
}

interface Props {
  project: Project; workspaceName: string; onBack: () => void; onEdit: () => void; onChanged: () => void; onError: (s: string) => void;
  extraTabs?: { id: string; label: string; render: () => React.ReactNode }[];
  initialTab?: string; headerExtra?: (goTab: (tab: string) => void) => React.ReactNode; overviewExtra?: (data: ProjectData, reload: () => Promise<void>) => React.ReactNode;
  /** Side column of the Work tab (Claude sessions and the like). */
  workAside?: (goTab: (tab: string) => void) => React.ReactNode;
}

/** External links open in the system browser through the backend; a plain target=_blank may stay inside the WebView or do nothing. */
const openExternal = (e: React.MouseEvent, url: string, onError: (s: string) => void) => { e.preventDefault(); api.openUrl(url).catch(err => onError(errorMessage(err))); };

const Field = ({ label, value }: { label: string; value: string | null }) => <div className="field"><small>{label}</small><strong>{value || "Not set"}</strong></div>;

export interface ProjectData { tasks: Task[]; phases: Phase[]; milestones: Milestone[]; progress: Progress | null }

/** True when a key press belongs to a text field or an open dialog, so page shortcuts must leave it alone. */
const busyTarget = (e: Event) => {
  const t = e.target as HTMLElement | null;
  return !!t?.closest("input, textarea, select, [contenteditable=true], .xterm") || !!document.querySelector(".modal-backdrop, [role=dialog], .pop-menu");
};

export function ProjectDetail({ project: p, workspaceName, onBack, onEdit, onChanged, onError, extraTabs = [], initialTab, headerExtra, overviewExtra, workAside }: Props) {
  const [place, setPlace] = useState(() => placeTab(initialTab));
  useEffect(() => { if (initialTab) setPlace(placeTab(initialTab)); }, [initialTab]);
  const goTab = useCallback((t: string) => setPlace(placeTab(t)), []);
  const { tab, sub } = place;
  const [report, setReport] = useState(false);
  const [data, setData] = useState<ProjectData>({ tasks: [], phases: [], milestones: [], progress: null });

  const load = useCallback(async () => {
    try {
      const [tasks, phases, pr, milestones] = await Promise.all([api.listTasks(p.id), api.listPhases(p.id), api.projectProgress(p.id), api.listMilestones(p.id)]);
      setData({ tasks, phases, milestones, progress: pr });
    } catch (e) { onError(errorMessage(e)); }
  }, [p.id, onError]);
  useEffect(() => { void load(); }, [load]);
  // Esc or the mouse's back button returns to all projects (not while typing or while a dialog is open).
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && !busyTarget(e)) { e.preventDefault(); onBack(); } };
    const mouse = (e: MouseEvent) => { if (e.button === 3 && !document.querySelector(".modal-backdrop, [role=dialog]")) { e.preventDefault(); onBack(); } };
    // Capture phase: runs before a palette, gateway or menu closes itself on the same Esc, so one press never does both.
    window.addEventListener("keydown", key, true); window.addEventListener("mouseup", mouse);
    return () => { window.removeEventListener("keydown", key, true); window.removeEventListener("mouseup", mouse); };
  }, [onBack]);
  const changed = async () => { await load(); onChanged(); };
  /** Resolves true when the action worked; a failure is shown and resolves false so forms keep what was typed. */
  const run = async (fn: () => Promise<unknown>) => { try { await fn(); await changed(); return true; } catch (e) { onError(errorMessage(e)); return false; } };
  const progress = data.progress;
  const today = todayISO();
  const openMilestones = data.milestones.filter(m => !m.completedAt).sort((a, b) => (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999"));
  const tabs = [{ id: "work", label: "Work" }, ...extraTabs, { id: "more", label: "More" }];

  return (
    <div className="page-wrap project-page">
      <header className="project-head">
        <button className="project-back" onClick={onBack} title="Back to all projects (Esc)"><ArrowLeft size={18} /> Projects</button>
        <div className="project-title">
          <div className="eyebrow">{workspaceName.toUpperCase()} · {p.projectType.toUpperCase()}</div>
          <h1>{p.name} <span className={`status-pill ${p.status}`}>{p.status === "paused" ? "on hold" : p.status}</span></h1>
        </div>
        <div className="project-head-side">
          {headerExtra?.(goTab)}
          <button className="secondary-btn tiny" onClick={onEdit}><Pencil size={13} /> Edit</button>
        </div>
      </header>
      <div className="tabs project-tabs" role="tablist">
        {tabs.map(t => <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? "tab active" : "tab"} onClick={() => goTab(t.id === "more" ? sub : t.id)}>{t.label}</button>)}
      </div>

      {tab === "work" && (
        <div className="work-grid">
          <div className="work-main">
            <div className="progress-strip" aria-label="Project progress">
              <div><small>PROGRESS</small><strong>{formatPercent(progress?.percent ?? null)}</strong></div>
              <div className="focus-bar"><i style={{ width: `${progress?.percent ?? 0}%` }} /></div>
              <span>{progress?.overridePercent != null ? "manual override" : progress && progress.eligible > 0 ? `${progress.completed} of ${progress.eligible} tasks${progress.milestonesTotal ? ` · ${progress.milestonesDone}/${progress.milestonesTotal} milestones` : ""}` : progress?.milestonesTotal ? `${progress.milestonesDone}/${progress.milestonesTotal} milestones` : "Add tasks or milestones to calculate progress"}</span>
            </div>
            <TasksTab project={p} data={data} run={run} onChanged={changed} />
          </div>
          <aside className="work-aside">
            {workAside?.(goTab)}
            <div className="panel">
              <div className="panel-heading"><div><h3>Next milestones</h3><p>{openMilestones.length ? `${openMilestones.length} open` : "None open"}</p></div><button className="link-btn" onClick={() => goTab("roadmap")}>Roadmap</button></div>
              {openMilestones.slice(0, 4).map(m => <div className="attn-row" key={m.id}><span><strong className="phase-name">{m.title}</strong><small>{m.dueDate ? `due ${m.dueDate}${m.dueDate < today ? " · overdue" : ""}` : "no date"}</small></span></div>)}
              {!openMilestones.length && <div className="panel-empty">Add milestones on the Roadmap.</div>}
            </div>
          </aside>
        </div>
      )}

      {tab === "more" && (
        <div className="more-layout">
          <nav className="more-nav" aria-label="More project views">
            {MORE.map(m => <button key={m.id} className={sub === m.id ? "active" : ""} aria-current={sub === m.id ? "page" : undefined} onClick={() => goTab(m.id)}>{m.label}</button>)}
          </nav>
          <div className="more-body">
            {sub === "overview" && <>
              <div className="panel detail-main">
                <div className="panel-heading"><div><h3>Project details</h3><p>{p.description || "No project description yet."}</p></div><button className="secondary-btn tiny" onClick={() => setReport(true)}>Report</button></div>
                <div className="detail-fields">
                  <Field label="LOCAL LOCATION" value={p.primaryPath} /><Field label="PRIORITY" value={p.priority} />
                  <Field label="TECHNOLOGY" value={p.techStack} /><Field label="TAGS" value={p.tags.join(", ")} />
                  <Field label="START DATE" value={p.startDate} /><Field label="TARGET DATE" value={p.targetDate} />
                  <Field label="CREATED" value={formatDate(p.createdAt)} /><Field label="LAST UPDATED" value={formatDate(p.updatedAt)} />
                </div>
                <div className="link-list">
                  {p.githubUrl && <a href={p.githubUrl} target="_blank" rel="noreferrer" onClick={e => openExternal(e, p.githubUrl!, onError)}><Github size={15} /> Repository <ExternalLink size={13} /></a>}
                  {p.liveUrl && <a href={p.liveUrl} target="_blank" rel="noreferrer" onClick={e => openExternal(e, p.liveUrl!, onError)}><ExternalLink size={15} /> Deployment <ExternalLink size={13} /></a>}
                </div>
              </div>
              {overviewExtra?.(data, load)}
            </>}
            {sub === "roadmap" && <RoadmapTab project={p} data={data} run={run} onError={onError} />}
            {sub === "time" && <TimeTab project={p} tasks={data.tasks} onError={onError} />}
            {sub === "activity" && <ActivityTab project={p} onError={onError} onChanged={changed} />}
            {sub === "sessions" && <SessionsTab project={p} onError={onError} />}
            {sub === "evidence" && <EvidenceTab project={p} tasks={data.tasks} onError={onError} onChanged={changed} />}
            {sub === "health" && <HealthTab project={p} onError={onError} />}
            {sub === "knowledge" && <KnowledgeTab project={p} tasks={data.tasks} milestones={data.milestones} onError={onError} />}
          </div>
        </div>
      )}
      {report && <ReportModal project={p} onClose={() => setReport(false)} onError={onError} />}
      {extraTabs.find(t => t.id === tab)?.render()}
    </div>
  );
}

type Run = (fn: () => Promise<unknown>) => Promise<boolean>;

function RoadmapTab({ project, data, run, onError }: { project: Project; data: ProjectData; run: Run; onError: (s: string) => void }) {
  const [suggestion, setSuggestion] = useState<string[] | null>(null);
  const [phaseName, setPhaseName] = useState("");
  const [ms, setMs] = useState({ title: "", due: "", phase: "" });
  const today = todayISO();
  const confirm = useConfirm();
  const pp = (id: string) => data.progress?.phases.find(x => x.phaseId === id);

  return (
    <div>
      {data.phases.length === 0 && (
        <div className="stage-note"><Sparkles size={16} /><div>
          <strong>Roadmap phases (optional)</strong>
          <p>Suggestions depend on the project type. Nothing is created until you approve.</p>
          {suggestion ? <>
            <div className="suggest-list">{suggestion.map(n => <span key={n} className="tag">{n} <button aria-label={`Remove ${n}`} onClick={() => setSuggestion(suggestion.filter(x => x !== n))}><X size={11} /></button></span>)}</div>
            <div className="btn-row">
              <button className="primary-btn tiny" disabled={!suggestion.length} onClick={() => run(async () => { await api.applyRoadmap(project.id, suggestion); setSuggestion(null); })}>Approve {suggestion.length} phases</button>
              <button className="secondary-btn tiny" onClick={() => setSuggestion(null)}>Dismiss</button>
            </div></>
            : <button className="secondary-btn tiny" onClick={() => api.suggestRoadmap(project.projectType).then(setSuggestion).catch(e => onError(errorMessage(e)))}>Suggest a {project.projectType} roadmap</button>}
        </div></div>
      )}
      <div className="panel">
        <div className="panel-heading"><div><h3>Phases</h3><p>Order and weight drive project progress (equal weights by default)</p></div></div>
        {data.phases.map((ph, i) => (
          <div className="attn-row" key={ph.id}>
            <span><strong className="phase-name">{ph.name}</strong><small>{pp(ph.id)?.eligible ? `${formatPercent(pp(ph.id)!.percent)} · ${pp(ph.id)!.completed}/${pp(ph.id)!.eligible}` : "no tasks"}</small></span>
            <span className="row-actions">
              <label className="weight">weight <input type="number" min={0.1} max={100} step={0.5} defaultValue={ph.weight} aria-label={`Weight of ${ph.name}`}
                onBlur={e => { const w = Number(e.target.value); if (w !== ph.weight) void run(() => api.updatePhase(ph.id, ph.name, w)); }} /></label>
              <button className="icon-btn" disabled={i === 0} aria-label={`Move ${ph.name} up`} onClick={() => run(() => api.movePhase(ph.id, -1))}><ArrowUp size={14} /></button>
              <button className="icon-btn" disabled={i === data.phases.length - 1} aria-label={`Move ${ph.name} down`} onClick={() => run(() => api.movePhase(ph.id, 1))}><ArrowDown size={14} /></button>
              <button className="icon-btn" aria-label={`Remove phase ${ph.name}`} title="Removes the phase; its tasks are kept" onClick={async () => { if (await confirm({ title: `Remove phase “${ph.name}”?`, body: "Its tasks are kept.", confirmLabel: "Remove phase" })) void run(() => api.deletePhase(ph.id)); }}><Trash2 size={14} /></button>
            </span>
          </div>))}
        <form className="task-add" onSubmit={e => { e.preventDefault(); if (phaseName.trim()) void run(() => api.addPhase(project.id, phaseName)).then(ok => ok && setPhaseName("")); }}>
          <input value={phaseName} onChange={e => setPhaseName(e.target.value)} placeholder="Add a phase…" aria-label="New phase name" />
          <button className="secondary-btn small" type="submit"><Plus size={15} /> Add phase</button>
        </form>
      </div>
      <div className="panel" style={{ marginTop: 12 }}>
        <div className="panel-heading"><div><h3>Milestones</h3><p>Completion is confirmed by you, never inferred</p></div><Flag size={17} /></div>
        {data.milestones.length === 0 && <div className="panel-empty">No milestones yet.</div>}
        {data.milestones.map(m => {
          const linked = data.tasks.filter(t => t.milestoneId === m.id && t.status !== "cancelled");
          const done = linked.filter(t => t.status === "completed").length;
          const overdue = !m.completedAt && m.dueDate && m.dueDate < today;
          return (
            <div className="attn-row" key={m.id}>
              <span><strong className={m.completedAt ? "phase-name done" : "phase-name"}>{m.title}</strong>
                <small>{m.dueDate ? `due ${m.dueDate}` : "no date"}{overdue ? " · overdue" : ""} · {linked.length ? `${done}/${linked.length} linked tasks done` : "no linked tasks"}</small></span>
              <span className="row-actions">
                <label className="weight" title="Weight in milestone progress">weight<input type="number" min={0.1} max={100} step={0.5} defaultValue={m.weight} aria-label={`Weight of ${m.title}`} onBlur={e => { const w = Number(e.target.value); if (w !== m.weight) void run(() => api.setWeight("milestone", m.id, w)); }} /></label>
                <button className="secondary-btn tiny" onClick={() => run(() => api.setMilestoneDone(m.id, !m.completedAt))}>{m.completedAt ? "Reopen" : <><Check size={13} /> Confirm complete</>}</button>
                <button className="icon-btn" aria-label={`Delete milestone ${m.title}`} onClick={async () => { if (await confirm({ title: `Delete milestone “${m.title}”?`, body: "Linked tasks are kept.", confirmLabel: "Delete milestone" })) void run(() => api.deleteMilestone(m.id)); }}><Trash2 size={14} /></button>
              </span>
            </div>);
        })}
        <form className="task-add" onSubmit={e => { e.preventDefault(); if (ms.title.trim()) void run(() => api.addMilestone(project.id, ms.title, ms.due || null, ms.phase || null)).then(ok => ok && setMs({ title: "", due: "", phase: "" })); }}>
          <input value={ms.title} onChange={e => setMs({ ...ms, title: e.target.value })} placeholder="Add a milestone…" aria-label="New milestone title" />
          <select value={ms.phase} onChange={e => setMs({ ...ms, phase: e.target.value })} aria-label="Milestone phase"><option value="">No phase</option>{data.phases.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
          <input type="date" value={ms.due} onChange={e => setMs({ ...ms, due: e.target.value })} aria-label="Milestone due date" />
          <button className="secondary-btn small" type="submit"><Plus size={15} /> Add</button>
        </form>
      </div>
    </div>
  );
}

function TasksTab({ project, data, run, onChanged }: { project: Project; data: ProjectData; run: Run; onChanged: () => Promise<void> }) {
  const [view, setView] = useState<"list" | "board" | "calendar">("list");
  const [title, setTitle] = useState("");
  const [phaseId, setPhaseId] = useState("");
  const [priority, setPriority] = useState<Priority>("medium");
  const [due, setDue] = useState("");
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<Task | null>(null);
  const { tasks, phases } = data;
  const byId = new Map(tasks.map(t => [t.id, t]));
  const unmet = (t: Task) => t.dependsOn.map(d => byId.get(d)).filter(d => d && d.status !== "completed" && d.status !== "cancelled") as Task[];

  async function add(e: React.FormEvent) {
    e.preventDefault();
    const input = { ...emptyTaskInput(project.id, phaseId || null), title, priority, dueDate: due || null };
    const found = validateTask(input);
    if (found.title) { setError(found.title); return; }
    setError("");
    if (await run(() => api.createTask(input))) { setTitle(""); setDue(""); }
  }
  const setStatus = (t: Task, s: TaskStatus) => run(() => api.setTaskStatus(t.id, s));
  const groups: { id: string | null; name: string }[] = [...phases.map(p => ({ id: p.id, name: p.name })), { id: null, name: "Unphased" }];

  // A plain function, not a component: a component defined here would remount every row (and drop focus) on each render.
  const taskRow = (t: Task, sub?: boolean) => {
    const waiting = unmet(t);
    return (
      <div key={t.id} className={`task-row${sub ? " sub" : ""}${t.status === "completed" || t.status === "cancelled" ? " done" : ""}`}>
        <input type="checkbox" aria-label={`Mark "${t.title}" complete`} checked={t.status === "completed"} onChange={e => setStatus(t, e.target.checked ? "completed" : "in_progress")} />
        <div className="task-main">
          <button className="link-btn" onClick={() => setEditing(t)}>{t.title}</button>
          <small>{[t.dueDate && `Due ${t.dueDate}`, t.assignee && `@${t.assignee}`, waiting.length > 0 && `waiting on ${waiting.map(w => w.title).join(", ")}`, t.blocker && `blocker: ${t.blocker}`].filter(Boolean).join(" · ")}</small>
        </div>
        <span className={`prio ${t.priority}`}>{t.priority}</span>
        <select aria-label={`Status of ${t.title}`} value={t.status} onChange={e => setStatus(t, e.target.value as TaskStatus)}>
          {TASK_STATUSES.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
        </select>
      </div>
    );
  };

  return (
    <div>
      <div className="view-switch" role="group" aria-label="Task view">
        {(["list", "board", "calendar"] as const).map(v => <button key={v} className={view === v ? "active" : ""} aria-pressed={view === v} onClick={() => setView(v)}>{v[0].toUpperCase() + v.slice(1)}</button>)}
      </div>
      <form className="task-add" onSubmit={add}>
        <input value={title} onChange={e => setTitle(e.target.value)} placeholder="Add a task…" aria-label="New task title" aria-invalid={!!error} />
        <select value={phaseId} onChange={e => setPhaseId(e.target.value)} aria-label="Phase"><option value="">No phase</option>{phases.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        <select value={priority} onChange={e => setPriority(e.target.value as Priority)} aria-label="Priority"><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="critical">Critical</option></select>
        <input type="date" value={due} onChange={e => setDue(e.target.value)} aria-label="Due date" />
        <button className="primary-btn small" type="submit"><Plus size={15} /> Add</button>
      </form>
      {error && <span className="field-error" role="alert">{error}</span>}
      {tasks.length === 0 && <div className="empty-state compact"><ListChecks size={24} /><h3>No tasks yet</h3><p>Add the first task to start tracking real progress.</p></div>}
      {tasks.length > 0 && view === "board" && <Board tasks={tasks} onOpen={setEditing} onMove={setStatus} />}
      {tasks.length > 0 && view === "calendar" && <CalendarView items={[
        ...tasks.filter(t => t.dueDate).map(t => ({ id: t.id, day: t.dueDate!, label: t.title, kind: t.status === "completed" ? "done" : "task", onClick: () => setEditing(t) })),
        ...data.milestones.filter(m => m.dueDate).map(m => ({ id: m.id, day: m.dueDate!, label: `◆ ${m.title}`, kind: "milestone" })),
      ]} />}
      {tasks.length > 0 && view === "list" && groups.map(g => {
        const gt = tasks.filter(t => t.phaseId === g.id && !t.parentId);
        if (!gt.length && g.id === null) return null;
        const pp = data.progress?.phases.find(x => x.phaseId === g.id);
        return (
          <div className="panel phase-panel" key={g.id ?? "none"}>
            <div className="panel-heading"><div><h3>{g.name}</h3><p>{pp && pp.eligible ? `${pp.completed}/${pp.eligible} complete · ${formatPercent(pp.percent)}` : "No eligible tasks"}</p></div></div>
            {gt.length === 0 && <div className="panel-empty">No tasks in this phase.</div>}
            {gt.map(t => <div key={t.id}>{taskRow(t)}{tasks.filter(c => c.parentId === t.id).map(c => taskRow(c, true))}</div>)}
          </div>
        );
      })}
      {editing && <TaskModal task={editing} tasks={tasks} phases={phases} milestones={data.milestones} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void onChanged(); }} />}
    </div>
  );
}

function TimeTab({ project, tasks, onError }: { project: Project; tasks: Task[]; onError: (s: string) => void }) {
  const [sessions, setSessions] = useState<WorkSession[]>([]);
  const [week, setWeek] = useState<TimeSummary | null>(null);
  const [form, setForm] = useState({ kind: "actual" as "planned" | "actual", day: todayISO(), minutes: "60", taskId: "", note: "" });
  const load = useCallback(() => Promise.all([api.listWorkSessions(project.id), api.timeSummary(project.id, weekStart(todayISO()))])
    .then(([s, w]) => { setSessions(s); setWeek(w); }).catch(e => onError(errorMessage(e))), [project.id, onError]);
  useEffect(() => { void load(); }, [load]);
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await api.addWorkSession({ projectId: project.id, taskId: form.taskId || null, kind: form.kind, day: form.day, minutes: Number(form.minutes), note: form.note }); setForm({ ...form, note: "" }); await load(); }
    catch (err) { onError(errorMessage(err)); }
  };
  const taskTitle = (id: string | null) => tasks.find(t => t.id === id)?.title;
  return (
    <div>
      <div className="stats-grid two">
        <div className="stat-card"><span>Planned this week</span><strong>{week ? formatMinutes(week.plannedMinutes) : "—"}</strong><small>From planned sessions you entered</small></div>
        <div className="stat-card"><span>Actual this week</span><strong>{week ? formatMinutes(week.actualMinutes) : "—"}</strong><small>Manually recorded; no time is inferred</small></div>
      </div>
      <form className="task-add" onSubmit={add}>
        <select value={form.kind} onChange={e => setForm({ ...form, kind: e.target.value as "planned" | "actual" })} aria-label="Session kind"><option value="actual">Actual</option><option value="planned">Planned</option></select>
        <input type="date" value={form.day} onChange={e => setForm({ ...form, day: e.target.value })} aria-label="Day" />
        <input type="number" min={1} max={1440} value={form.minutes} onChange={e => setForm({ ...form, minutes: e.target.value })} aria-label="Minutes" style={{ maxWidth: 90 }} />
        <select value={form.taskId} onChange={e => setForm({ ...form, taskId: e.target.value })} aria-label="Task"><option value="">Whole project</option>{tasks.map(t => <option key={t.id} value={t.id}>{t.title}</option>)}</select>
        <input value={form.note} onChange={e => setForm({ ...form, note: e.target.value })} placeholder="Note (optional)" aria-label="Note" />
        <button className="primary-btn small" type="submit"><Plus size={15} /> Record</button>
      </form>
      <div className="panel">
        {sessions.length === 0 && <div className="panel-empty">No work sessions recorded.</div>}
        {sessions.map(s => (
          <div className="attn-row" key={s.id}>
            <span><span className={`tag k-${s.kind}`}>{s.kind}</span> {s.day} · {formatMinutes(s.minutes)}{taskTitle(s.taskId) ? ` · ${taskTitle(s.taskId)}` : ""}{s.note ? ` · ${s.note}` : ""} <small>({s.source})</small></span>
            <button className="icon-btn" aria-label="Delete session" onClick={() => api.deleteWorkSession(s.id).then(load).catch(e => onError(errorMessage(e)))}><Trash2 size={14} /></button>
          </div>))}
      </div>
    </div>
  );
}
