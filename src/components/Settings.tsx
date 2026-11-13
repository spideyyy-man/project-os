import { useEffect, useState } from "react";
import { Check, Database, Pencil, Plus, RotateCcw, Trash2, X } from "lucide-react";
import { api, errorMessage } from "../api";
import type { Agent, Domain, Project, Tool, Workspace } from "../types";
import { Discovery } from "./Discovery";
import { ClaudePage } from "./Engineering";
import { useConfirm } from "./ui";

const DEFAULT_EXCLUDES = "node_modules,target,dist,build,out,.next,.venv,venv,__pycache__,vendor,coverage,.cache,.git";
const CATEGORIES = ["prompt", "approval", "scheduler", "deadline", "task", "git", "preview", "agent", "backup", "calendar", "system"];
export type Prefs = Record<string, string>;
interface Props { workspaces: Workspace[]; domains: Domain[]; prefs: Prefs; setPref: (key: string, value: string) => Promise<void>; onChanged: () => void; onError: (s: string) => void; onNotice: (s: string) => void; onOpen: (page: string) => void; projects: Project[]; activeWorkspaceId: string | null; initialSection?: string }
export const SECTIONS = ["General", "Projects", "Terminal", "AI & agents", "Scheduler", "Notifications", "Time tracking", "Calendar", "Storage", "Security"] as const;

export function Settings({ workspaces, domains, prefs, setPref, onChanged, onError, onNotice, onOpen, projects, activeWorkspaceId, initialSection }: Props) {
  const [section, setSection] = useState<(typeof SECTIONS)[number]>((SECTIONS as readonly string[]).includes(initialSection ?? "") ? initialSection as (typeof SECTIONS)[number] : "General");
  const [cfg, setCfg] = useState<Record<string, string>>({});
  const [excludes, setExcludes] = useState(DEFAULT_EXCLUDES);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [tools, setTools] = useState<Tool[]>([]);
  const [backups, setBackups] = useState<[string, number][]>([]);
  const [location, setLocation] = useState("");
  const [name, setName] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [domainName, setDomainName] = useState("");
  const [domainWs, setDomainWs] = useState(workspaces[0]?.id ?? "");
  const confirm = useConfirm();
  const KEYS = ["claude.dir", "automation.claude_path", "automation.claude_config_dir", "health.weights", "progress.task_weight", "terminal.custom_shell", "notify.quiet", "tracking.idle_minutes"];
  useEffect(() => {
    api.getSetting("scan.exclude").then(v => v && setExcludes(v)).catch(e => onError(errorMessage(e)));
    Promise.all(KEYS.map(k => api.getSetting(k))).then(vals => setCfg(Object.fromEntries(KEYS.map((k, i) => [k, vals[i] ?? ""])))).catch(e => onError(errorMessage(e)));
    api.listAgents().then(setAgents).catch(() => undefined);
    api.detectTools().then(setTools).catch(() => undefined);
    api.listBackups().then(setBackups).catch(() => undefined);
    api.dataLocation().then(setLocation).catch(() => undefined);
  }, []);
  const run = async (fn: () => Promise<unknown>, ok?: string) => { try { await fn(); onChanged(); if (ok) onNotice(ok); } catch (e) { onError(errorMessage(e)); } };
  const saveKeys = (keys: string[]) => run(async () => { for (const k of keys) await api.setSetting(k, cfg[k] ?? ""); }, "Settings saved");
  const field = (key: string, label: string, placeholder: string, type = "text") => (
    <label className="setting-field">{label}<input type={type} value={cfg[key] ?? ""} placeholder={placeholder} onChange={e => setCfg({ ...cfg, [key]: e.target.value })} /></label>);
  const seg = (key: string, label: string, opts: [string, string][], fallback: string) => (
    <div className="setting-field">{label}<div className="segmented" role="radiogroup" aria-label={label}>{opts.map(([v, l]) => <button key={v} role="radio" aria-checked={(prefs[key] || fallback) === v} onClick={() => void setPref(key, v).catch(e => onError(errorMessage(e)))}>{l}</button>)}</div></div>);
  const muted = (prefs["notify.muted"] ?? "").split(",").filter(Boolean);
  const panel = (title: string, desc: string, body: React.ReactNode) => <div className="panel"><div className="panel-heading"><div><h3>{title}</h3><p>{desc}</p></div></div>{body}</div>;

  return (
    <div className="page-wrap">
      <div className="page-heading"><div><div className="eyebrow">PREFERENCES</div><h1>Settings</h1><p>Stored locally in your Project OS database. Every option here changes how the app behaves.</p></div></div>
      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Settings sections">{SECTIONS.map(s => <button key={s} className={section === s ? "active" : ""} aria-current={section === s ? "page" : undefined} onClick={() => setSection(s)}>{s}</button>)}</nav>
        <div className="settings-section">
          {section === "General" && <>
            {panel("Appearance", "Theme and motion. Immersive uses 3D camera transitions; Subtle keeps quick fades only; Reduced turns animation off (your OS reduced-motion setting always wins).", <div className="field-grid">
              {seg("ui.theme", "Theme", [["dark", "Dark"], ["light", "Light"], ["system", "System"]], "dark")}
              {seg("ui.motion", "Motion", [["full", "Immersive"], ["subtle", "Subtle"], ["reduced", "Reduced"]], "full")}
            </div>)}
            {panel("Navigation & window", "How you move around and what closing the window does", <div className="field-grid">
              {seg("ui.nav_mode", "Start in", [["gateway", "3D gateway"], ["sidebar", "Sidebar"]], "sidebar")}
              {seg("ui.close_to_tray", "Closing the window", [["1", "Hide to tray"], ["0", "Quit the app"]], "1")}
              <p className="hint" style={{ gridColumn: "1/-1", margin: 0 }}>Hidden to the tray, terminals and dev servers keep running and notifications still appear. Scheduled prompts run through Windows Task Scheduler either way. Quitting stops terminals and dev servers.</p>
            </div>)}
            {panel("Workspaces", "Top-level groups for your projects", <>
              {workspaces.map(w => <div className="attn-row" key={w.id}>
                {renaming?.id === w.id ? <form className="task-add" style={{ margin: 0, flex: 1 }} onSubmit={e => { e.preventDefault(); void run(() => api.renameWorkspace(w.id, renaming.name), "Workspace renamed").then(() => setRenaming(null)); }}>
                    <input autoFocus value={renaming.name} onChange={e => setRenaming({ ...renaming, name: e.target.value })} aria-label="Workspace name" /><button className="icon-btn" type="submit" aria-label="Save"><Check size={14} /></button><button className="icon-btn" type="button" aria-label="Cancel" onClick={() => setRenaming(null)}><X size={14} /></button></form>
                  : <span>{w.name} <small>· {w.projectCount} projects</small></span>}
                <span className="row-actions">
                  <button className="icon-btn" aria-label={`Rename ${w.name}`} onClick={() => setRenaming({ id: w.id, name: w.name })}><Pencil size={14} /></button>
                  <button className="icon-btn" aria-label={`Delete ${w.name}`} disabled={w.projectCount > 0} title={w.projectCount > 0 ? "Only empty workspaces can be deleted" : "Delete workspace"} onClick={async () => { if (await confirm({ title: `Delete workspace “${w.name}”?`, confirmLabel: "Delete" })) void run(() => api.deleteWorkspace(w.id), "Workspace deleted"); }}><Trash2 size={14} /></button>
                </span></div>)}
              <form className="task-add" onSubmit={e => { e.preventDefault(); if (name.trim()) void run(() => api.createWorkspace(name), "Workspace created").then(() => setName("")); }}>
                <input value={name} onChange={e => setName(e.target.value)} placeholder="New workspace (e.g. Business)" aria-label="New workspace name" /><button className="secondary-btn small" type="submit"><Plus size={15} /> Add</button></form>
              <p className="hint">One personal workspace is the default. The data model already separates workspaces so team sharing can be added later; no cloud sync exists yet.</p>
            </>)}
          </>}
          {section === "Projects" && <>
            <div className="settings-embed"><Discovery workspaces={workspaces} activeWorkspaceId={activeWorkspaceId} onAdded={onChanged} onError={onError} /></div>
            {panel("Discovery exclusions", "Folder names skipped during scans (comma separated, hidden folders are always skipped)", <>
              <textarea className="settings-text" rows={3} value={excludes} onChange={e => setExcludes(e.target.value)} aria-label="Excluded folder names" />
              <div className="btn-row" style={{ marginTop: 10 }}><button className="primary-btn tiny" onClick={() => run(() => api.setSetting("scan.exclude", excludes), "Exclusions saved")}><Check size={14} /> Save</button><button className="secondary-btn tiny" onClick={() => setExcludes(DEFAULT_EXCLUDES)}>Reset to defaults</button></div></>)}
            {panel("Domains / groups", "Optional grouping inside a workspace", <>
              {domains.length === 0 && <div className="panel-empty">No domains yet.</div>}
              {domains.map(d => <div className="attn-row" key={d.id}><span>{d.name} <small>· {workspaces.find(w => w.id === d.workspaceId)?.name}</small></span></div>)}
              <form className="task-add" onSubmit={e => { e.preventDefault(); if (domainName.trim() && domainWs) void run(() => api.createDomain(domainWs, domainName), "Domain created").then(() => setDomainName("")); }}>
                <select value={domainWs} onChange={e => setDomainWs(e.target.value)} aria-label="Workspace for new domain">{workspaces.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
                <input value={domainName} onChange={e => setDomainName(e.target.value)} placeholder="New domain" aria-label="New domain name" /><button className="secondary-btn small" type="submit"><Plus size={15} /> Add</button></form></>)}
            {panel("Progress & health", "Global defaults; each project can override them", <div className="field-grid">
              {field("progress.task_weight", "Task share of automatic progress (0–1)", "0.7 (milestones get the rest)")}
              {field("health.weights", "Health weights (JSON)", '{"delivery":0.4,"engineering":0.3,"execution":0.3}')}
              <div className="btn-row"><button className="primary-btn tiny" onClick={() => saveKeys(["progress.task_weight", "health.weights"])}><Check size={14} /> Save</button></div></div>)}
          </>}
          {section === "Terminal" && <>
            {panel("Integrated terminal", "Real PTY sessions (Windows ConPTY)", <div className="field-grid">
              {seg("terminal.default_shell", "Default shell", [["powershell", "PowerShell"], ["pwsh", "PowerShell 7"], ["cmd", "cmd"], ["custom", "Custom"]], "powershell")}
              <label className="setting-field">Font size<input type="number" min={8} max={32} value={prefs["terminal.font_size"] || "12"} onChange={e => void setPref("terminal.font_size", e.target.value).catch(err => onError(errorMessage(err)))} /></label>
              {field("terminal.custom_shell", "Custom shell (name on PATH or absolute path)", "e.g. C:\\Program Files\\Git\\bin\\bash.exe")}
              <div className="btn-row"><button className="primary-btn tiny" onClick={() => saveKeys(["terminal.custom_shell"])}><Check size={14} /> Save</button></div>
              <p className="hint" style={{ gridColumn: "1/-1", margin: 0 }}>Copy: Ctrl+Shift+C · Paste: Ctrl+Shift+V · Ctrl+C is sent to the program. The terminal theme follows the app theme.</p></div>)}
            {panel("External terminals & IDEs", "Detected on this computer; used by “Work on it” in each project", tools.length ? tools.map(t => <div key={t.id} className="attn-row"><span>{t.name} <small>· {t.kind}</small></span><small className="mono">{t.path}</small></div>) : <div className="panel-empty">None detected.</div>)}
          </>}
          {section === "AI & agents" && <>
            {panel("Agent adapters", "What each coding agent supports here — nothing is assumed", agents.map(a => <div key={a.id} className="session-row"><div className="session-main">
              <strong>{a.name} {a.installed ? <span className="chip ok">installed</span> : <span className="chip">not found</span>} {a.integrated ? <span className="chip accent">integrated</span> : <span className="chip warn">terminal only</span>}</strong>
              <small>{a.capabilities.join(" · ")}</small>{a.path && <small className="mono">{a.path}</small>}{a.note && <small>{a.note}</small>}</div></div>))}
            {panel("Claude Code", "Leave blank for defaults. Scheduled jobs run outside this app, so set these if Claude uses a custom config folder.", <div className="stack-form">
              {field("claude.dir", "Transcript folder (session discovery, and CLAUDE_CONFIG_DIR for integrated sessions)", "default: %CLAUDE_CONFIG_DIR% or ~/.claude")}
              {field("automation.claude_path", "claude executable", "default: claude (from PATH)")}
              {field("automation.claude_config_dir", "CLAUDE_CONFIG_DIR for scheduled jobs", "default: not set")}
              <div className="btn-row"><button className="primary-btn tiny" onClick={() => saveKeys(["claude.dir", "automation.claude_path", "automation.claude_config_dir"])}><Check size={14} /> Save</button></div></div>)}
            <div className="settings-embed"><ClaudePage projects={projects} onError={onError} onNotice={onNotice} /></div>
          </>}
          {section === "Scheduler" && panel("Prompt scheduler", "Permission policy, retries and history live on the Scheduler page", <div className="stack-form">
            <p className="hint">Two levels apply: the global permission policy, then each prompt's own mode (read-only plan mode, or may edit files — which always needs approval before it runs). Per-project overrides are not implemented yet. Retries are set per prompt (0–5) and only apply to failed runs.</p>
            <div className="btn-row"><button className="secondary-btn tiny" onClick={() => onOpen("Scheduler")}>Open the Scheduler</button></div></div>)}
          {section === "Notifications" && panel("Notifications", "In-app centre and Windows notifications", <div className="stack-form">
            {seg("notify.toasts", "Windows notifications", [["1", "On"], ["0", "Off"]], "1")}
            {field("notify.quiet", "Quiet hours (no Windows notifications), HH:MM-HH:MM", "22:00-07:00")}
            <div className="btn-row"><button className="primary-btn tiny" onClick={() => saveKeys(["notify.quiet"])}><Check size={14} /> Save quiet hours</button></div>
            <div className="setting-field">Categories (unchecked = not recorded at all)
              <div className="suggest-list">{CATEGORIES.map(c => <label key={c} className="check-row" style={{ display: "flex", gap: 5, alignItems: "center", fontSize: 11 }}><input type="checkbox" checked={!muted.includes(c)}
                onChange={e => void setPref("notify.muted", (e.target.checked ? muted.filter(m => m !== c) : [...muted, c]).join(",")).catch(err => onError(errorMessage(err)))} /> {c}</label>)}</div></div></div>)}
          {section === "Time tracking" && panel("Time tracking", "Manual timer plus measured terminal and Claude activity", <div className="stack-form">
            {field("tracking.idle_minutes", "Idle threshold (minutes without keyboard/mouse input)", "10", "number")}
            <div className="btn-row"><button className="primary-btn tiny" onClick={() => saveKeys(["tracking.idle_minutes"])}><Check size={14} /> Save</button></div>
            <p className="hint">Only the time of the last input is read (Windows GetLastInputInfo). Keystrokes, screens and other apps are never recorded. Overlapping activity (Claude running inside an integrated terminal) is counted once.</p></div>)}
          {section === "Calendar" && panel("Calendar", "The internal calendar works fully offline", <p className="hint">Times are shown in this computer's time zone ({Intl.DateTimeFormat().resolvedOptions().timeZone}). Google Calendar and Outlook sync are not available yet: they need a registered OAuth app, which this build does not include.</p>)}
          {section === "Storage" && <>
            {panel("Database", "Local SQLite; this is the source of truth", <><div className="attn-row"><span><Database size={13} /> <span className="mono">{location}</span></span></div>
              <div className="btn-row" style={{ marginTop: 10 }}><button className="secondary-btn small" onClick={() => api.backupDatabase().then(p => { onNotice(`Backup written to ${p}`); return api.listBackups(); }).then(setBackups).catch(e => onError(errorMessage(e)))}>Create backup now</button></div></>)}
            {panel("Restore", "Replaces all current data with a backup. Your current data is backed up first.", backups.length === 0 ? <div className="panel-empty">No backups yet.</div> : backups.slice(0, 15).map(([f, size]) => (
              <div key={f} className="attn-row"><span className="mono">{f}</span><span className="row-actions"><small>{Math.max(1, Math.round(size / 1024))} KB</small>
                <button className="secondary-btn tiny" onClick={async () => { if (await confirm({ title: "Restore this backup?", body: "All projects, tasks, notes and settings are replaced by the backup's contents. A safety backup of the current data is written first.", items: [f], confirmLabel: "Restore", danger: true }))
                  api.restoreBackup(f).then(safety => { onNotice(`Restored. Previous data saved as ${safety}`); onChanged(); return api.listBackups(); }).then(setBackups).catch(e => onError(errorMessage(e))); }}><RotateCcw size={12} /> Restore</button></span></div>)))}
          </>}
          {section === "Security" && panel("Security", "How Project OS protects your machine and repositories", <div className="hint" style={{ display: "grid", gap: 6 }}>
            <div>• Scans are read-only, limited to approved roots, and never follow symlinks.</div>
            <div>• Dev-server commands run only after you approve their exact program, arguments, folder and environment.</div>
            <div>• Commands are built as argument lists, never shell strings; .cmd launchers refuse cmd.exe metacharacters.</div>
            <div>• Git never force-pushes, resets or discards changes from here; every Git write is in the audit log.</div>
            <div>• Scheduled prompts run with the repository's own Claude settings, hooks and MCP servers disabled.</div>
            <div>• No credentials are stored. Git and Claude use their own credential stores.</div>
            <div className="btn-row" style={{ marginTop: 6 }}><button className="secondary-btn tiny" onClick={() => onOpen("Scheduler")}>View audit log (Scheduler → Audit log)</button></div></div>)}
        </div>
      </div>
    </div>
  );
}
