import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Bell, Check, Plus, Trash2, X } from "lucide-react";
import { api, errorMessage } from "../api";
import type { Block, CalEvent, Conflict, EventInput, Milestone, Project, Reminder, Task } from "../types";
import { formatMinutes, todayISO, weekStart } from "../lib";
import { CalendarView, type CalItem } from "./CalendarView";
import { TimeTravel } from "./TimeTravel";
import { useConfirm, useDialog } from "./ui";

const KINDS = [
  { value: "event", label: "Events" }, { value: "deadline", label: "Project deadlines" }, { value: "milestone", label: "Milestones" }, { value: "task", label: "Task due dates" },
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
  const [events, setEvents] = useState<CalEvent[]>([]);
  const [editing, setEditing] = useState<{ id: number | null; input: EventInput } | null>(null);
  // Per-viewer convenience: last used mode. Time travel is the default.
  const [mode, setMode] = useState<"travel" | "planner">(() => { try { return localStorage.getItem("cal.mode") === "planner" ? "planner" : "travel"; } catch { return "travel"; } });
  const chooseMode = (m: "travel" | "planner") => { setMode(m); try { localStorage.setItem("cal.mode", m); } catch { /* storage unavailable: lasts this session */ } };

  const load = useCallback(() => Promise.all([api.listAllTasks(), api.listMilestones(null), api.listBlocks(from, to), api.blockConflicts(from, to), api.listReminders(from, to), api.jobOccurrences(from, to), api.listEvents(from, to)])
    .then(([t, m, b, c, r, j, ev]) => { setTasks(t); setMilestones(m); setBlocks(b); setConflicts(c); setReminders(r); setJobs(j); setEvents(ev); }).catch(e => onError(errorMessage(e))), [from, to, onError]);
  useEffect(() => { void load(); }, [load]);
  const scope = new Set(projects.map(p => p.id));
  // The remembered choice can point at a project outside the current workspace; fall back to one that is listed.
  const blockProject = scope.has(block.projectId) ? block.projectId : projects[0]?.id ?? "";
  const blockTask = tasks.some(t => t.id === block.taskId && t.projectId === blockProject) ? block.taskId : "";
  const remProject = scope.has(rem.projectId) ? rem.projectId : "";
  const name = (id: string | null) => projects.find(p => p.id === id)?.name ?? "";
  const taskTitle = (id: string | null) => tasks.find(t => t.id === id)?.title;

  const items: CalItem[] = [
    ...events.filter(e => !e.projectId || scope.has(e.projectId)).map(e => ({ id: `e-${e.id}-${e.day}`, day: e.day, time: e.startTime, minutes: e.minutes, label: `${e.startTime ?? ""} ${e.title}`.trim(), kind: "event",
      detail: `${e.title}${e.projectId ? ` · ${name(e.projectId)}` : ""}${e.recurrence !== "none" ? ` · repeats ${e.recurrence}` : ""}`, onClick: () => setEditing({ id: e.id, input: { ...e } }) })),
    ...projects.filter(p => p.targetDate).map(p => ({ id: `d-${p.id}`, day: p.targetDate!, label: `⚑ ${p.name}`, kind: "deadline", detail: `${p.name} target date`, onClick: () => onOpenProject(p.id) })),
    ...milestones.filter(m => m.dueDate && scope.has(m.projectId)).map(m => ({ id: m.id, day: m.dueDate!, label: `◆ ${m.title}`, kind: "milestone", detail: `${name(m.projectId)} · ${m.completedAt ? "complete" : "open"}`, onClick: () => onOpenProject(m.projectId) })),
    ...tasks.filter(t => t.dueDate && scope.has(t.projectId) && t.status !== "cancelled").map(t => ({ id: t.id, day: t.dueDate!, label: t.title, kind: t.status === "completed" ? "done" : "task", detail: `${name(t.projectId)} · ${t.status}`, onClick: () => onOpenProject(t.projectId) })),
    ...blocks.filter(b => scope.has(b.projectId)).map(b => ({ id: `b-${b.id}`, day: b.day, label: `${b.startTime ?? ""} ${formatMinutes(b.minutes)} ${name(b.projectId)}`.trim(), kind: b.kind, time: b.startTime, minutes: b.minutes, detail: `${b.kind} · ${taskTitle(b.taskId) ?? name(b.projectId)}${b.note ? ` · ${b.note}` : ""}` })),
    ...jobs.filter(j => scope.has(j[2])).map(([id, n, pid, day, time]) => ({ id: `j-${id}-${day}`, day, time, minutes: 30, label: `⟳ ${time ?? ""} ${n}`, kind: "job", detail: `Scheduled Claude prompt · ${name(pid)}` })),
    ...reminders.filter(r => !r.projectId || scope.has(r.projectId)).map(r => ({ id: `r-${r.id}`, day: r.day, time: r.time, minutes: 15, label: `${r.done ? "✓" : "•"} ${r.time ?? ""} ${r.title}`, kind: "reminder", detail: r.title })),
  ];

  const ws = weekStart(today);
  const weekBlocks = blocks.filter(b => b.day >= ws && scope.has(b.projectId));
  const planned = weekBlocks.filter(b => b.kind === "planned").reduce((s, b) => s + b.minutes, 0);
  const actual = weekBlocks.filter(b => b.kind === "actual").reduce((s, b) => s + b.minutes, 0);
  const eventClashes = timedOverlaps(items.filter(i => i.kind === "event" || i.kind === "planned").map(i => ({ id: i.id, day: i.day, time: i.time ?? null, minutes: i.minutes ?? 0, label: i.label })))
    .filter(c => c.day >= today);
  const scopedConflicts = conflicts.filter(c => [c.a, c.b].every(id => scope.has(blocks.find(b => b.id === id)?.projectId ?? "")));
  const blockLabel = (id: number) => { const b = blocks.find(x => x.id === id); return b ? `${b.startTime} ${name(b.projectId)} (${formatMinutes(b.minutes)})` : `#${id}`; };
  const run = (fn: () => Promise<unknown>) => fn().then(load).catch(e => onError(errorMessage(e)));

  return (
    <div className="page-wrap">
      <div className="page-heading"><div><div className="eyebrow">CALENDAR</div><h1>Calendar</h1><p>Travel to any day: past days show what was actually recorded, future days what is planned. The planner keeps events, time blocks and reminders.</p></div>
        <div className="segmented" role="radiogroup" aria-label="Calendar mode"><button role="radio" aria-checked={mode === "travel"} onClick={() => chooseMode("travel")}>Time travel</button><button role="radio" aria-checked={mode === "planner"} onClick={() => chooseMode("planner")}>Planner</button></div></div>
      {mode === "travel" && <TimeTravel planned={items} onError={onError} onAddEvent={day => setEditing({ id: null, input: { title: "", day, startTime: "10:00", minutes: 60, projectId: null, notes: "", recurrence: "none" } })} />}
      {mode === "planner" && <div className="cal-layout">
        <CalendarView items={items} kinds={KINDS} onCreate={(day, time) => setEditing({ id: null, input: { title: "", day, startTime: time, minutes: 60, projectId: null, notes: "", recurrence: "none" } })} />
        <div className="cal-side">
          <div className="panel">
            <div className="panel-heading"><div><h3>This week</h3><p>Planned blocks vs recorded work</p></div><button className="primary-btn tiny" onClick={() => setEditing({ id: null, input: { title: "", day: today, startTime: "10:00", minutes: 60, projectId: null, notes: "", recurrence: "none" } })}><Plus size={13} /> Event</button></div>
            <div className="attn-row"><span>Planned</span><strong>{formatMinutes(planned)}</strong></div>
            <div className="attn-row"><span>Actual (recorded)</span><strong>{formatMinutes(actual)}</strong></div>
            {eventClashes.length > 0 && <div className="conflicts"><AlertTriangle size={13} /> {eventClashes.length} overlapping event(s)/block(s){eventClashes.slice(0, 4).map((c, i) => <small key={i}>{c.day}: {c.a} overlaps {c.b}</small>)}</div>}
            {scopedConflicts.length > 0 && <div className="conflicts"><AlertTriangle size={13} /> {scopedConflicts.length} scheduling conflict(s){scopedConflicts.slice(0, 4).map((c, i) => <small key={i}>{c.day}: {blockLabel(c.a)} overlaps {blockLabel(c.b)} by {c.overlapMinutes} min</small>)}</div>}
          </div>
          <form className="panel stack-form" onSubmit={e => { e.preventDefault(); void run(() => api.addBlock(blockProject, blockTask || null, block.day, block.start, Number(block.minutes), "")); }}>
            <div className="panel-heading"><div><h3>Block time</h3><p>Allocate time to a project or task</p></div></div>
            <select value={blockProject} onChange={e => setBlock({ ...block, projectId: e.target.value, taskId: "" })} aria-label="Project">{projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
            <select value={blockTask} onChange={e => setBlock({ ...block, taskId: e.target.value })} aria-label="Task"><option value="">Whole project</option>{tasks.filter(t => t.projectId === blockProject && t.status !== "completed" && t.status !== "cancelled").map(t => <option key={t.id} value={t.id}>{t.title}</option>)}</select>
            <div className="form-row three">
              <input type="date" value={block.day} onChange={e => setBlock({ ...block, day: e.target.value })} aria-label="Day" />
              <input type="time" value={block.start} onChange={e => setBlock({ ...block, start: e.target.value })} aria-label="Start" />
              <input type="number" min={5} max={1440} value={block.minutes} onChange={e => setBlock({ ...block, minutes: e.target.value })} aria-label="Minutes" />
            </div>
            <button className="primary-btn small" type="submit" disabled={!blockProject}><Plus size={14} /> Add block</button>
          </form>
          <div className="panel">
            <div className="panel-heading"><div><h3>Reminders</h3></div><Bell size={16} /></div>
            <form className="stack-form" onSubmit={e => { e.preventDefault(); if (rem.title.trim()) void run(async () => { await api.addReminder(remProject || null, rem.title, rem.day, rem.time || null); setRem({ ...rem, title: "" }); }); }}>
              <input value={rem.title} onChange={e => setRem({ ...rem, title: e.target.value })} placeholder="Remind me to…" aria-label="Reminder" />
              <div className="form-row three">
                <input type="date" value={rem.day} onChange={e => setRem({ ...rem, day: e.target.value })} aria-label="Day" />
                <input type="time" value={rem.time} onChange={e => setRem({ ...rem, time: e.target.value })} aria-label="Time" />
                <select value={remProject} onChange={e => setRem({ ...rem, projectId: e.target.value })} aria-label="Project"><option value="">No project</option>{projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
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
      </div>}
      {editing && <EventModal initial={editing} projects={projects} onClose={() => setEditing(null)} onDone={() => { setEditing(null); void load(); }} />}
    </div>
  );
}

/** Timed items on the same day whose intervals overlap (pure). */
export function timedOverlaps(items: { id: string; day: string; time: string | null; minutes: number; label: string }[]) {
  const toM = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const timed = items.filter(i => i.time && i.minutes > 0).sort((a, b) => (a.day + a.time).localeCompare(b.day + b.time));
  const out: { day: string; a: string; b: string }[] = [];
  for (let i = 0; i < timed.length; i++) for (let j = i + 1; j < timed.length && timed[j].day === timed[i].day; j++)
    if (toM(timed[j].time!) < toM(timed[i].time!) + timed[i].minutes) out.push({ day: timed[i].day, a: timed[i].label, b: timed[j].label });
  return out;
}

function EventModal({ initial, projects, onClose, onDone }: { initial: { id: number | null; input: EventInput }; projects: Project[]; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState<EventInput>(initial.input);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const dialog = useDialog<HTMLFormElement>(onClose);
  const confirm = useConfirm();
  const save = (e: React.FormEvent) => { e.preventDefault(); setSaving(true); api.saveEvent(initial.id, { ...f, startTime: f.startTime || null }).then(onDone).catch(err => { setError(errorMessage(err)); setSaving(false); }); };
  const remove = async () => {
    const all = f.recurrence !== "none";
    if (await confirm({ title: `Delete “${f.title || "this event"}”?`, body: all ? "This repeating event is deleted for every day it occurs." : "This cannot be undone.", confirmLabel: all ? "Delete all" : "Delete", danger: true }))
      api.deleteEvent(initial.id!).then(onDone).catch(err => setError(errorMessage(err)));
  };
  return (
    <div className="modal-backdrop" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <form ref={dialog} className="modal" onSubmit={save} aria-label="Event">
        <div className="modal-head"><div><div className="eyebrow">{initial.id ? "EDIT EVENT" : "NEW EVENT"}</div><h2>{f.title || "Event"}</h2></div><button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><X size={18} /></button></div>
        <label>Title<input autoFocus value={f.title} onChange={e => setF({ ...f, title: e.target.value })} /></label>
        <div className="form-row three"><label>Day<input type="date" value={f.day} onChange={e => setF({ ...f, day: e.target.value })} /></label>
          <label>Start (blank = all day)<input type="time" value={f.startTime ?? ""} onChange={e => setF({ ...f, startTime: e.target.value || null })} /></label>
          <label>Minutes<input type="number" min={5} max={1440} value={f.minutes} onChange={e => setF({ ...f, minutes: Number(e.target.value) })} /></label></div>
        <div className="form-row"><label>Repeat<select value={f.recurrence} onChange={e => setF({ ...f, recurrence: e.target.value as EventInput["recurrence"] })}><option value="none">Does not repeat</option><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option></select></label>
          <label>Project<select value={f.projectId ?? ""} onChange={e => setF({ ...f, projectId: e.target.value || null })}><option value="">None (personal)</option>{projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label></div>
        <label>Notes<textarea rows={3} value={f.notes} onChange={e => setF({ ...f, notes: e.target.value })} /></label>
        {initial.id && f.recurrence !== "none" && <p className="form-hint">Changes apply to every occurrence of this repeating event.</p>}
        {error && <div className="error-banner modal-error" role="alert">{error}</div>}
        <div className="modal-actions">
          {initial.id && <button type="button" className="danger-btn" style={{ marginRight: "auto" }} onClick={() => void remove()}><Trash2 size={13} /> Delete{f.recurrence !== "none" ? " all" : ""}</button>}
          <button type="button" className="secondary-btn" onClick={onClose}>Cancel</button><button className="primary-btn" type="submit" disabled={saving}><Check size={15} /> {saving ? "Saving…" : "Save"}</button></div>
      </form>
    </div>
  );
}
