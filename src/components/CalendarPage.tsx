import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Bell, Check, Plus, Trash2 } from "lucide-react";
import { api, errorMessage } from "../api";
import type { Block, Conflict, Milestone, Project, Reminder, Task } from "../types";
import { formatMinutes, todayISO, weekStart } from "../lib";
import { CalendarView, type CalItem } from "./CalendarView";

const KINDS = [
  { value: "deadline", label: "Project deadlines" }, { value: "milestone", label: "Milestones" }, { value: "task", label: "Task due dates" },
  { value: "planned", label: "Planned work" }, { value: "actual", label: "Actual work" }, { value: "job", label: "Scheduled prompts" }, { value: "reminder", label: "Reminders" },
];
const shiftMonths = (iso: string, n: number) => { const d = new Date(`${iso}T00:00:00`); d.setMonth(d.getMonth() + n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`; };

/** One calendar for everything time-related. Actual work is only what was recorded; nothing is inferred. */
export function CalendarPage({ projects, onOpenProject, onError }: { projects: Project[]; onOpenProject: (id: string) => void; onError: (s: string) => void }) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [milestones, setMilestones] = useState<Milestone[]>([]);
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [conflicts, setConflicts] = useState<Conflict[]>([]);
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [jobs, setJobs] = useState<[string, string, string, string, string | null][]>([]);
  const today = todayISO();
  const from = shiftMonths(today, -3), to = shiftMonths(today, 7);
  const [block, setBlock] = useState({ projectId: projects[0]?.id ?? "", taskId: "", day: today, start: "09:00", minutes: "90" });
  const [rem, setRem] = useState({ title: "", day: today, time: "", projectId: "" });

  const load = useCallback(() => Promise.all([api.listAllTasks(), api.listMilestones(null), api.listBlocks(from, to), api.blockConflicts(from, to), api.listReminders(from, to), api.jobOccurrences(from, to)])
    .then(([t, m, b, c, r, j]) => { setTasks(t); setMilestones(m); setBlocks(b); setConflicts(c); setReminders(r); setJobs(j); }).catch(e => onError(errorMessage(e))), [from, to, onError]);
  useEffect(() => { void load(); }, [load]);
  const scope = new Set(projects.map(p => p.id));
  const name = (id: string | null) => projects.find(p => p.id === id)?.name ?? "";
  const taskTitle = (id: string | null) => tasks.find(t => t.id === id)?.title;

  const items: CalItem[] = [
    ...projects.filter(p => p.targetDate).map(p => ({ id: `d-${p.id}`, day: p.targetDate!, label: `⚑ ${p.name}`, kind: "deadline", detail: `${p.name} target date`, onClick: () => onOpenProject(p.id) })),
    ...milestones.filter(m => m.dueDate && scope.has(m.projectId)).map(m => ({ id: m.id, day: m.dueDate!, label: `◆ ${m.title}`, kind: "milestone", detail: `${name(m.projectId)} · ${m.completedAt ? "complete" : "open"}`, onClick: () => onOpenProject(m.projectId) })),
    ...tasks.filter(t => t.dueDate && scope.has(t.projectId) && t.status !== "cancelled").map(t => ({ id: t.id, day: t.dueDate!, label: t.title, kind: t.status === "completed" ? "done" : "task", detail: `${name(t.projectId)} · ${t.status}`, onClick: () => onOpenProject(t.projectId) })),
    ...blocks.filter(b => scope.has(b.projectId)).map(b => ({ id: `b-${b.id}`, day: b.day, label: `${b.startTime ?? ""} ${formatMinutes(b.minutes)} ${name(b.projectId)}`.trim(), kind: b.kind, detail: `${b.kind} · ${taskTitle(b.taskId) ?? name(b.projectId)}${b.note ? ` · ${b.note}` : ""}` })),
    ...jobs.filter(j => scope.has(j[2])).map(([id, n, pid, day, time]) => ({ id: `j-${id}-${day}`, day, label: `⟳ ${time ?? ""} ${n}`, kind: "job", detail: `Scheduled Claude prompt · ${name(pid)}` })),
    ...reminders.filter(r => !r.projectId || scope.has(r.projectId)).map(r => ({ id: `r-${r.id}`, day: r.day, label: `${r.done ? "✓" : "•"} ${r.time ?? ""} ${r.title}`, kind: "reminder", detail: r.title })),
  ];

  const ws = weekStart(today);
  const weekBlocks = blocks.filter(b => b.day >= ws && scope.has(b.projectId));
  const planned = weekBlocks.filter(b => b.kind === "planned").reduce((s, b) => s + b.minutes, 0);
  const actual = weekBlocks.filter(b => b.kind === "actual").reduce((s, b) => s + b.minutes, 0);
  const scopedConflicts = conflicts.filter(c => [c.a, c.b].every(id => scope.has(blocks.find(b => b.id === id)?.projectId ?? "")));
  const blockLabel = (id: number) => { const b = blocks.find(x => x.id === id); return b ? `${b.startTime} ${name(b.projectId)} (${formatMinutes(b.minutes)})` : `#${id}`; };
  const run = (fn: () => Promise<unknown>) => fn().then(load).catch(e => onError(errorMessage(e)));

  return (
    <div className="page-wrap">
      <div className="page-heading"><div><div className="eyebrow">CALENDAR</div><h1>Engineering calendar</h1><p>Deadlines, milestones, due dates, time blocks, recorded work, scheduled prompts and reminders.</p></div></div>
      <div className="cal-layout">
        <CalendarView items={items} kinds={KINDS} />
        <div className="cal-side">
          <div className="panel">
            <div className="panel-heading"><div><h3>This week</h3><p>Planned blocks vs recorded work</p></div></div>
            <div className="attn-row"><span>Planned</span><strong>{formatMinutes(planned)}</strong></div>
            <div className="attn-row"><span>Actual (recorded)</span><strong>{formatMinutes(actual)}</strong></div>
            {scopedConflicts.length > 0 && <div className="conflicts"><AlertTriangle size={13} /> {scopedConflicts.length} scheduling conflict(s){scopedConflicts.slice(0, 4).map((c, i) => <small key={i}>{c.day}: {blockLabel(c.a)} overlaps {blockLabel(c.b)} by {c.overlapMinutes} min</small>)}</div>}
          </div>
          <form className="panel stack-form" onSubmit={e => { e.preventDefault(); void run(() => api.addBlock(block.projectId, block.taskId || null, block.day, block.start, Number(block.minutes), "")); }}>
            <div className="panel-heading"><div><h3>Block time</h3><p>Allocate time to a project or task</p></div></div>
            <select value={block.projectId} onChange={e => setBlock({ ...block, projectId: e.target.value, taskId: "" })} aria-label="Project">{projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
            <select value={block.taskId} onChange={e => setBlock({ ...block, taskId: e.target.value })} aria-label="Task"><option value="">Whole project</option>{tasks.filter(t => t.projectId === block.projectId && t.status !== "completed" && t.status !== "cancelled").map(t => <option key={t.id} value={t.id}>{t.title}</option>)}</select>
            <div className="form-row three">
              <input type="date" value={block.day} onChange={e => setBlock({ ...block, day: e.target.value })} aria-label="Day" />
              <input type="time" value={block.start} onChange={e => setBlock({ ...block, start: e.target.value })} aria-label="Start" />
              <input type="number" min={5} max={1440} value={block.minutes} onChange={e => setBlock({ ...block, minutes: e.target.value })} aria-label="Minutes" />
            </div>
            <button className="primary-btn small" type="submit" disabled={!block.projectId}><Plus size={14} /> Add block</button>
          </form>
          <div className="panel">
            <div className="panel-heading"><div><h3>Reminders</h3></div><Bell size={16} /></div>
            <form className="stack-form" onSubmit={e => { e.preventDefault(); if (rem.title.trim()) void run(async () => { await api.addReminder(rem.projectId || null, rem.title, rem.day, rem.time || null); setRem({ ...rem, title: "" }); }); }}>
              <input value={rem.title} onChange={e => setRem({ ...rem, title: e.target.value })} placeholder="Remind me to…" aria-label="Reminder" />
              <div className="form-row three">
                <input type="date" value={rem.day} onChange={e => setRem({ ...rem, day: e.target.value })} aria-label="Day" />
                <input type="time" value={rem.time} onChange={e => setRem({ ...rem, time: e.target.value })} aria-label="Time" />
                <select value={rem.projectId} onChange={e => setRem({ ...rem, projectId: e.target.value })} aria-label="Project"><option value="">No project</option>{projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
              </div>
              <button className="secondary-btn small" type="submit"><Plus size={14} /> Add reminder</button>
            </form>
            {reminders.filter(r => r.day >= today && !r.done).slice(0, 6).map(r => (
              <div className="attn-row" key={r.id}><span>{r.day} {r.time ?? ""} · {r.title}</span><span className="row-actions">
                <button className="icon-btn" aria-label="Mark done" onClick={() => run(() => api.setReminderDone(r.id, true))}><Check size={13} /></button>
                <button className="icon-btn" aria-label="Delete reminder" onClick={() => run(() => api.deleteReminder(r.id))}><Trash2 size={13} /></button>
              </span></div>))}
          </div>
        </div>
      </div>
    </div>
  );
}
