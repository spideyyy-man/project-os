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
  const [cfg, setCfg] = useState<Record<string, string>>({});
  const KEYS = ["claude.dir", "automation.claude_path", "automation.claude_config_dir", "health.weights"];
  useEffect(() => {
    api.getSetting("scan.exclude").then(v => v && setExcludes(v)).catch(e => onError(errorMessage(e)));
    Promise.all(KEYS.map(k => api.getSetting(k))).then(vals => setCfg(Object.fromEntries(KEYS.map((k, i) => [k, vals[i] ?? ""])))).catch(e => onError(errorMessage(e)));
  }, []);
  const field = (key: string, label: string, placeholder: string) => (
    <label className="setting-field">{label}<input value={cfg[key] ?? ""} placeholder={placeholder} onChange={e => setCfg({ ...cfg, [key]: e.target.value })} aria-label={label} /></label>);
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
          <div className="panel-heading"><div><h3>Claude Code & automation</h3><p>Leave blank for defaults. Scheduled jobs run outside this app, so set these if Claude uses a custom config folder.</p></div></div>
          <div className="stack-form">
            {field("claude.dir", "Transcript folder (session discovery)", "default: %CLAUDE_CONFIG_DIR% or ~/.claude")}
            {field("automation.claude_path", "claude executable for jobs", "default: claude (from PATH)")}
            {field("automation.claude_config_dir", "CLAUDE_CONFIG_DIR for jobs", "default: not set")}
            {field("health.weights", "Health weights (JSON)", '{"delivery":0.4,"engineering":0.3,"execution":0.3}')}
            <div className="btn-row"><button className="primary-btn tiny" onClick={() => run(async () => { for (const k of KEYS) await api.setSetting(k, cfg[k] ?? ""); }, "Settings saved")}><Check size={14} /> Save</button></div>
          </div>
        </div>
        <div className="panel">
          <div className="panel-heading"><div><h3>Data</h3><p>SQLite database in your app-data folder. Backups are consistent copies; to restore, close the app and copy a backup over project-os.sqlite.</p></div></div>
          <button className="secondary-btn small" onClick={() => api.backupDatabase().then(p => onNotice(`Backup written to ${p}`)).catch(e => onError(errorMessage(e)))}>Create backup now</button>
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
