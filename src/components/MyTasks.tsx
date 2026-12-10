import { useCallback, useEffect, useMemo, useState } from "react";
import { ListChecks } from "lucide-react";
import { api, errorMessage } from "../api";
import type { Milestone, Project, Task, TaskStatus } from "../types";
import { TASK_STATUSES, todayISO } from "../lib";
import { Board } from "./Board";
import { CalendarView } from "./CalendarView";
import { Skeleton } from "./ui";

interface Props { projects: Project[]; onOpenProject: (id: string) => void; onError: (s: string) => void }

/** Cross-project task views. Editing details happens in the project; here you can triage status. */
export function MyTasks({ projects, onOpenProject, onError }: Props) {
  const [tasks, setTasks] = useState<Task[] | null>(null); // null until the first answer, so "nothing here" never flashes while loading
  const [milestones, setMilestones] = useState<Milestone[]>([]);
  const [view, setView] = useState<"list" | "board" | "calendar">("list");
  const [filter, setFilter] = useState<"open" | "today" | "overdue" | "blocked" | "all">("open");
  const [projectId, setProjectId] = useState("");
  const load = useCallback(() => Promise.all([api.listAllTasks(), api.listMilestones(null)]).then(([t, m]) => { setTasks(t); setMilestones(m); }).catch(e => onError(errorMessage(e))), [onError]);
  useEffect(() => { void load(); }, [load]);
  const scope = new Set(projects.map(p => p.id));
  const name = (id: string) => projects.find(p => p.id === id)?.name ?? "—";
  const today = todayISO();
  const open = (t: Task) => t.status !== "completed" && t.status !== "cancelled";
  const shown = useMemo(() => (tasks ?? []).filter(t => scope.has(t.projectId) && (!projectId || t.projectId === projectId)).filter(t => {
    if (filter === "all") return true;
    if (!open(t)) return false;
    if (filter === "today") return t.dueDate === today;
    if (filter === "overdue") return !!t.dueDate && t.dueDate < today;
    if (filter === "blocked") return t.status === "blocked";
    return true;
  }), [tasks, filter, projectId, projects]);
  const move = (t: Task, s: TaskStatus) => api.setTaskStatus(t.id, s).then(load).catch(e => onError(errorMessage(e)));

  return (
    <div className="page-wrap">
      <div className="page-heading"><div><div className="eyebrow">EXECUTION</div><h1>My tasks</h1><p>Every task across your projects in this workspace.</p></div></div>
      <div className="toolbar">
        <div className="view-switch" role="group" aria-label="Task view">{(["list", "board", "calendar"] as const).map(v => <button key={v} className={view === v ? "active" : ""} aria-pressed={view === v} onClick={() => setView(v)}>{v[0].toUpperCase() + v.slice(1)}</button>)}</div>
        <select value={filter} onChange={e => setFilter(e.target.value as typeof filter)} aria-label="Filter tasks"><option value="open">Open</option><option value="today">Due today</option><option value="overdue">Overdue</option><option value="blocked">Blocked</option><option value="all">All</option></select>
        <select value={projectId} onChange={e => setProjectId(e.target.value)} aria-label="Project"><option value="">All projects</option>{projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        <span className="result-count">{shown.length} TASKS</span>
      </div>
      {tasks === null && <Skeleton rows={3} />}
      {tasks !== null && shown.length === 0 && view !== "calendar" && <div className="empty-state compact"><ListChecks size={24} /><h3>Nothing here</h3><p>No tasks match this filter.</p></div>}
      {view === "board" && shown.length > 0 && <Board tasks={shown} projectName={name} onOpen={t => onOpenProject(t.projectId)} onMove={move} />}
      {view === "calendar" && <CalendarView kinds={[{ value: "task", label: "Tasks" }, { value: "done", label: "Done" }, { value: "milestone", label: "Milestones" }]} items={[
        ...shown.filter(t => t.dueDate).map(t => ({ id: t.id, day: t.dueDate!, label: t.title, kind: open(t) ? "task" : "done", detail: `${name(t.projectId)} · ${t.title}`, onClick: () => onOpenProject(t.projectId) })),
        ...milestones.filter(m => m.dueDate && scope.has(m.projectId) && (!projectId || m.projectId === projectId)).map(m => ({ id: m.id, day: m.dueDate!, label: `◆ ${m.title}`, kind: "milestone", detail: name(m.projectId) })),
      ]} />}
      {view === "list" && shown.length > 0 && <div className="panel">{shown.map(t => (
        <div className={`task-row${open(t) ? "" : " done"}`} key={t.id}>
          <div className="task-main"><button className="link-btn" onClick={() => onOpenProject(t.projectId)}>{t.title}</button><small>{name(t.projectId)}{t.dueDate ? ` · due ${t.dueDate}${open(t) && t.dueDate < today ? " (overdue)" : ""}` : ""}</small></div>
          <span className={`prio ${t.priority}`}>{t.priority}</span>
          <select aria-label={`Status of ${t.title}`} value={t.status} onChange={e => move(t, e.target.value as TaskStatus)}>{TASK_STATUSES.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}</select>
        </div>))}</div>}
    </div>
  );
}
