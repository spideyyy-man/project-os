import { useState } from "react";
import { Check, X } from "lucide-react";
import { errorMessage } from "../api";
import type { Domain, Project, ProjectInput, Workspace } from "../types";
import { useDialog } from "./ui";
import { PROJECT_TYPES, emptyProjectInput, parseTags, toInput, validateProject } from "../lib";

interface Props {
  initial: Project | null;
  workspaces: Workspace[];
  domains: Domain[];
  defaultWorkspaceId: string | null;
  onClose: () => void;
  onSave: (input: ProjectInput) => Promise<void>;
}

export function ProjectModal({ initial, workspaces, domains, defaultWorkspaceId, onClose, onSave }: Props) {
  const [form, setForm] = useState<ProjectInput>(initial ? toInput(initial) : emptyProjectInput(defaultWorkspaceId ?? workspaces[0]?.id ?? null));
  const [tagText, setTagText] = useState(form.tags.join(", "));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const dialog = useDialog<HTMLFormElement>(onClose);
  const set = <K extends keyof ProjectInput>(key: K, value: ProjectInput[K]) => setForm(f => ({ ...f, [key]: value }));
  const text = (key: "description" | "techStack" | "path" | "githubUrl" | "liveUrl" | "startDate" | "targetDate") => ({
    value: form[key] ?? "", onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => set(key, (e.target.value || null) as never),
  });
  const wsDomains = domains.filter(d => d.workspaceId === form.workspaceId);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    // New projects create their folder by default; edits only when ticked.
    const next = { ...form, createFolder: form.createFolder ?? !initial, tags: parseTags(tagText), techStack: form.techStack ?? "", description: form.description ?? "" };
    const found = validateProject(next);
    setErrors(found);
    if (Object.keys(found).length) return;
    setSaving(true);
    try { await onSave(next); } catch (err) { setErrors({ form: errorMessage(err) }); } finally { setSaving(false); }
  }

  const err = (k: string) => errors[k] && <span className="field-error" role="alert">{errors[k]}</span>;
  return (
    <div className="modal-backdrop" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <form ref={dialog} className="modal" onSubmit={submit} noValidate aria-label={initial ? "Edit project" : "New project"}>
        <div className="modal-head">
          <div><div className="eyebrow">{initial ? "EDIT PROJECT" : "NEW PROJECT"}</div><h2>{initial ? "Update project" : "Create a project"}</h2></div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
        <label>Project name<input autoFocus aria-invalid={!!errors.name} value={form.name} onChange={e => set("name", e.target.value)} />{err("name")}</label>
        <label>Description<textarea rows={3} {...text("description")} placeholder="What are you building?" /></label>
        <div className="form-row">
          <label>Workspace
            <select value={form.workspaceId ?? ""} onChange={e => setForm(f => ({ ...f, workspaceId: e.target.value || null, domainId: null }))}>
              {workspaces.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </label>
          <label>Domain / group
            <select value={form.domainId ?? ""} onChange={e => set("domainId", e.target.value || null)}>
              <option value="">None</option>
              {wsDomains.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </label>
        </div>
        <div className="form-row">
          <label>Type<select value={form.projectType} onChange={e => set("projectType", e.target.value as ProjectInput["projectType"])}>{PROJECT_TYPES.map(t => <option key={t} value={t}>{t}</option>)}</select></label>
          <label>Technology stack<input {...text("techStack")} placeholder="Tauri, React, SQLite" /></label>
        </div>
        <label>Tags (comma separated)<input value={tagText} onChange={e => setTagText(e.target.value)} placeholder="client, internal" />{err("tags")}</label>
        <label>Local folder path<input {...text("path")} placeholder="D:/spideyy/Software Development/my-project" /></label>
        {form.path?.trim() && <label className="check-row" title="Nothing happens if the folder already exists">
          <input type="checkbox" checked={form.createFolder ?? !initial} onChange={e => set("createFolder", e.target.checked)} /> Create this folder if it does not exist</label>}
        <div className="form-row">
          <label>Status<select value={form.status} onChange={e => set("status", e.target.value as ProjectInput["status"])}><option value="active">Active</option><option value="paused">Paused</option><option value="completed">Completed</option><option value="archived">Archived</option></select></label>
          <label>Priority<select value={form.priority} onChange={e => set("priority", e.target.value as ProjectInput["priority"])}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="critical">Critical</option></select></label>
        </div>
        <div className="form-row">
          <label>Start date<input type="date" {...text("startDate")} /></label>
          <label>Target date<input type="date" aria-invalid={!!errors.targetDate} {...text("targetDate")} />{err("targetDate")}</label>
        </div>
        <label>GitHub URL<input {...text("githubUrl")} placeholder="https://github.com/…" aria-invalid={!!errors.githubUrl} />{err("githubUrl")}</label>
        <label>Deployment URL<input {...text("liveUrl")} placeholder="https://…" aria-invalid={!!errors.liveUrl} />{err("liveUrl")}</label>
        {errors.form && <div className="error-banner modal-error" role="alert">{errors.form}</div>}
        <div className="modal-actions">
          <button type="button" className="secondary-btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary-btn" disabled={saving}><Check size={16} />{saving ? "Saving…" : initial ? "Save changes" : "Create project"}</button>
        </div>
      </form>
    </div>
  );
}
