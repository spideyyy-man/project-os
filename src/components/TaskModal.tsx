import { useEffect, useState } from "react";
import { Check, X } from "lucide-react";
import { api, errorMessage } from "../api";
import type { Milestone, Phase, Task, TaskHistory, TaskInput } from "../types";
import { useDialog } from "./ui";
import { TASK_STATUSES, formatDate, statusLabel, toTaskInput, validateTask } from "../lib";

interface Props {
  task: Task; tasks: Task[]; phases: Phase[]; milestones: Milestone[];
  onClose: () => void; onSaved: () => void;
}

/** Full task editor: fields, dependencies and completion history. */
export function TaskModal({ task, tasks, phases, milestones, onClose, onSaved }: Props) {
  const [form, setForm] = useState<TaskInput>(toTaskInput(task));
  const [deps, setDeps] = useState<string[]>(task.dependsOn);
  const [history, setHistory] = useState<TaskHistory[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const dialog = useDialog<HTMLFormElement>(onClose);
  useEffect(() => { api.taskHistory(task.id).then(setHistory).catch(() => setHistory([])); }, [task.id]); // history is optional detail
  const set = <K extends keyof TaskInput>(k: K, v: TaskInput[K]) => setForm(f => ({ ...f, [k]: v }));
  const num = (v: string) => (v === "" ? null : Number(v));
  const others = tasks.filter(t => t.id !== task.id);
  const hasChildren = tasks.some(t => t.parentId === task.id);

  const [weight, setWeight] = useState(String(task.weight ?? 1));
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const found = validateTask(form);
    setErrors(found);
    if (Object.keys(found).length) return;
    setSaving(true);
    try {
      // Dependencies first so a completion that depends on them is validated against the new list.
      if (deps.join() !== task.dependsOn.join()) await api.setDependencies(task.id, deps);
      await api.updateTask(task.id, form);
      if (Number(weight) !== task.weight) await api.setWeight("task", task.id, Number(weight));
      onSaved();
    } catch (err) { setErrors({ form: errorMessage(err) }); } finally { setSaving(false); }
  }

  return (
    <div className="modal-backdrop" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <form ref={dialog} className="modal wide" onSubmit={save} noValidate aria-label="Edit task">
        <div className="modal-head"><div><div className="eyebrow">TASK · REFERENCE <code className="task-ref" title="Put this in a commit message to link the commit to this task">[{task.id.slice(0, 8)}]</code></div><h2>Edit task</h2></div><button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button></div>
        <label>Title<input autoFocus value={form.title} aria-invalid={!!errors.title} onChange={e => set("title", e.target.value)} />{errors.title && <span className="field-error" role="alert">{errors.title}</span>}</label>
        <label>Description<textarea rows={3} value={form.description} onChange={e => set("description", e.target.value)} /></label>
        <div className="form-row three">
          <label>Status<select value={form.status} onChange={e => set("status", e.target.value as TaskInput["status"])}>{TASK_STATUSES.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}</select></label>
          <label>Priority<select value={form.priority} onChange={e => set("priority", e.target.value as TaskInput["priority"])}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="critical">Critical</option></select></label>
          <label>Due date<input type="date" value={form.dueDate ?? ""} onChange={e => set("dueDate", e.target.value || null)} /></label>
        </div>
        <div className="form-row three">
          <label>Phase<select value={form.phaseId ?? ""} onChange={e => set("phaseId", e.target.value || null)}><option value="">None</option>{phases.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          <label>Milestone<select value={form.milestoneId ?? ""} onChange={e => set("milestoneId", e.target.value || null)}><option value="">None</option>{milestones.map(m => <option key={m.id} value={m.id}>{m.title}</option>)}</select></label>
          <label>Parent task<select value={form.parentId ?? ""} disabled={hasChildren} onChange={e => set("parentId", e.target.value || null)}><option value="">None</option>{others.filter(t => !t.parentId).map(t => <option key={t.id} value={t.id}>{t.title}</option>)}</select></label>
        </div>
        <div className="form-row three">
          <label>Estimate (min)<input type="number" min={0} value={form.estimateMinutes ?? ""} onChange={e => set("estimateMinutes", num(e.target.value))} />{errors.estimate && <span className="field-error" role="alert">{errors.estimate}</span>}</label>
          <label>Actual (min, recorded)<input type="number" min={0} value={form.actualMinutes ?? ""} onChange={e => set("actualMinutes", num(e.target.value))} />{errors.actual && <span className="field-error" role="alert">{errors.actual}</span>}</label>
          <label>Assignee / agent<input value={form.assignee ?? ""} placeholder="me, claude, …" onChange={e => set("assignee", e.target.value || null)} /></label>
        </div>
        <label>Progress weight<input type="number" min={0.1} max={100} step={0.5} value={weight} onChange={e => setWeight(e.target.value)} aria-describedby="w-hint" /><small id="w-hint" className="hint">Relative to other tasks in the same phase (default 1)</small></label>
        <label>Blocker note<input value={form.blocker} placeholder="What is blocking this?" onChange={e => set("blocker", e.target.value)} /></label>
        <fieldset className="dep-list">
          <legend>Depends on</legend>
          {others.length === 0 ? <span className="panel-empty">No other tasks in this project.</span> : others.map(t => (
            <label key={t.id} className="check-row">
              <input type="checkbox" checked={deps.includes(t.id)} onChange={e => setDeps(d => e.target.checked ? [...d, t.id].sort() : d.filter(x => x !== t.id))} />
              {t.title} <small>{statusLabel(t.status)}</small>
            </label>))}
        </fieldset>
        {history.length > 0 && <div className="history-mini"><small>HISTORY</small>{history.map(h => <span key={h.id}>{h.fromStatus ? `${statusLabel(h.fromStatus)} → ` : "Created as "}{statusLabel(h.toStatus)} · {formatDate(h.changedAt)}</span>)}</div>}
        {errors.form && <div className="error-banner modal-error" role="alert">{errors.form}</div>}
        <div className="modal-actions">
          <button type="button" className="secondary-btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary-btn" disabled={saving}><Check size={16} />{saving ? "Saving…" : "Save task"}</button>
        </div>
      </form>
    </div>
  );
}
