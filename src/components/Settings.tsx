import { useEffect, useState } from "react";
import { Check, Pencil, Plus, Trash2 } from "lucide-react";
import { api, errorMessage } from "../api";
import type { Domain, Workspace } from "../types";

const DEFAULT_EXCLUDES = "node_modules,target,dist,build,out,.next,.venv,venv,__pycache__,vendor,coverage,.cache,.git";
interface Props { workspaces: Workspace[]; domains: Domain[]; onChanged: () => void; onError: (s: string) => void; onNotice: (s: string) => void }

export function Settings({ workspaces, domains, onChanged, onError, onNotice }: Props) {
  const [name, setName] = useState("");
  const [domainName, setDomainName] = useState("");
  const [domainWs, setDomainWs] = useState(workspaces[0]?.id ?? "");
  const [excludes, setExcludes] = useState(DEFAULT_EXCLUDES);
  useEffect(() => { api.getSetting("scan.exclude").then(v => v && setExcludes(v)).catch(e => onError(errorMessage(e))); }, []);
  const run = async (fn: () => Promise<unknown>, ok?: string) => { try { await fn(); onChanged(); if (ok) onNotice(ok); } catch (e) { onError(errorMessage(e)); } };

  return (
    <div className="page-wrap">
      <div className="page-heading"><div><div className="eyebrow">PREFERENCES</div><h1>Settings</h1><p>Stored locally in your Project OS database.</p></div></div>
      <div className="settings-grid">
        <div className="panel">
          <div className="panel-heading"><div><h3>Workspaces</h3><p>Top-level groups for your projects</p></div></div>
          {workspaces.map(w => (
            <div className="attn-row" key={w.id}>
              <span>{w.name} <small>· {w.projectCount} projects</small></span>
              <span className="row-actions">
                <button className="icon-btn" aria-label={`Rename ${w.name}`} onClick={() => { const n = window.prompt("Rename workspace", w.name); if (n) void run(() => api.renameWorkspace(w.id, n), "Workspace renamed"); }}><Pencil size={14} /></button>
                <button className="icon-btn" aria-label={`Delete ${w.name}`} disabled={w.projectCount > 0} title={w.projectCount > 0 ? "Only empty workspaces can be deleted" : "Delete workspace"} onClick={() => { if (window.confirm(`Delete workspace “${w.name}”?`)) void run(() => api.deleteWorkspace(w.id), "Workspace deleted"); }}><Trash2 size={14} /></button>
              </span>
            </div>
          ))}
          <form className="task-add" onSubmit={e => { e.preventDefault(); if (name.trim()) void run(() => api.createWorkspace(name), "Workspace created").then(() => setName("")); }}>
            <input value={name} onChange={e => setName(e.target.value)} placeholder="New workspace (e.g. Business)" aria-label="New workspace name" />
            <button className="secondary-btn small" type="submit"><Plus size={15} /> Add</button>
          </form>
        </div>
        <div className="panel">
          <div className="panel-heading"><div><h3>Domains / groups</h3><p>Optional grouping inside a workspace</p></div></div>
          {domains.length === 0 && <div className="panel-empty">No domains yet.</div>}
          {domains.map(d => <div className="attn-row" key={d.id}><span>{d.name} <small>· {workspaces.find(w => w.id === d.workspaceId)?.name}</small></span></div>)}
          <form className="task-add" onSubmit={e => { e.preventDefault(); if (domainName.trim() && domainWs) void run(() => api.createDomain(domainWs, domainName), "Domain created").then(() => setDomainName("")); }}>
            <select value={domainWs} onChange={e => setDomainWs(e.target.value)} aria-label="Workspace for new domain">{workspaces.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
            <input value={domainName} onChange={e => setDomainName(e.target.value)} placeholder="New domain" aria-label="New domain name" />
            <button className="secondary-btn small" type="submit"><Plus size={15} /> Add</button>
          </form>
        </div>
        <div className="panel">
          <div className="panel-heading"><div><h3>Discovery exclusions</h3><p>Folder names skipped during scans (comma separated, hidden folders are always skipped)</p></div></div>
          <textarea className="settings-text" rows={3} value={excludes} onChange={e => setExcludes(e.target.value)} aria-label="Excluded folder names" />
          <div className="empty-actions" style={{ justifyContent: "flex-start", marginTop: 10 }}>
            <button className="primary-btn tiny" onClick={() => run(() => api.setSetting("scan.exclude", excludes), "Exclusions saved")}><Check size={14} /> Save</button>
            <button className="secondary-btn tiny" onClick={() => setExcludes(DEFAULT_EXCLUDES)}>Reset to defaults</button>
          </div>
        </div>
      </div>
    </div>
  );
}
