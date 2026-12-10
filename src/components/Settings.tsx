import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Database, Pencil, Plus, RefreshCw, RotateCcw, Trash2, X } from "lucide-react";
import { api, errorMessage } from "../api";
import type { Agent, Diagnostics, Domain, Project, Tool, Workspace } from "../types";
import { stamp } from "../lib";
import { Discovery } from "./Discovery";
import { ClaudePage } from "./Engineering";
import { useConfirm } from "./ui";

const DEFAULT_EXCLUDES = "node_modules,target,dist,build,out,.next,.venv,venv,__pycache__,vendor,coverage,.cache,.git";
const CATEGORIES = ["prompt", "approval", "scheduler", "deadline", "task", "git", "preview", "agent", "backup", "calendar", "system"];
export type Prefs = Record<string, string>;
interface Props { workspaces: Workspace[]; domains: Domain[]; prefs: Prefs; setPref: (key: string, value: string) => Promise<void>; onChanged: () => void; onError: (s: string) => void; onNotice: (s: string) => void; onOpen: (page: string) => void; projects: Project[]; activeWorkspaceId: string | null; initialSection?: string }
export const SECTIONS = ["Integrations", "Project environment", "Scheduler & execution", "Data & storage", "Appearance", "Diagnostics", "Notifications", "Time tracking", "Security"] as const;
type Section = (typeof SECTIONS)[number];
/** Section names used before v3 (saved links, other pages) map to their new home. */
const RENAMED: Record<string, Section> = { "AI & agents": "Integrations", Projects: "Project environment", Terminal: "Project environment", Scheduler: "Scheduler & execution", Storage: "Data & storage", General: "Appearance", Calendar: "Appearance" };
const kb = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const POLICIES: [string, string][] = [["read_only", "Read only"], ["suggest_only", "Suggest only"], ["execute_approved", "Execute approved"], ["execute_low_risk", "Execute low risk"]];

function Health({ ok, label, detail }: { ok: boolean | null; label: string; detail: React.ReactNode }) {
  return <div className="diag-row"><span className={`dot ${ok === null ? "" : ok ? "ok" : "bad"}`} aria-hidden="true" /><strong>{label}</strong><span>{detail}</span><span className="sr-only">{ok === null ? "unknown" : ok ? "healthy" : "problem"}</span></div>;
}

export function Settings({ workspaces, domains, prefs, setPref, onChanged, onError, onNotice, onOpen, projects, activeWorkspaceId, initialSection }: Props) {
  const start = (SECTIONS as readonly string[]).includes(initialSection ?? "") ? (initialSection as Section) : RENAMED[initialSection ?? ""] ?? "Integrations";
  const [section, setSection] = useState<Section>(start);
  const [cfg, setCfg] = useState<Record<string, string>>({});
  const [excludes, setExcludes] = useState(DEFAULT_EXCLUDES);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [tools, setTools] = useState<Tool[]>([]);
  const [backups, setBackups] = useState<[string, number][]>([]);
  const [name, setName] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [domainName, setDomainName] = useState("");
  const [domainWs, setDomainWs] = useState(workspaces[0]?.id ?? "");
  const [diag, setDiag] = useState<Diagnostics | null>(null);
  const [diagBusy, setDiagBusy] = useState(false);
  const [github, setGithub] = useState("");
  const [policy, setPolicy] = useState("execute_approved");
  const [capApp, setCapApp] = useState({ projectId: projects[0]?.id ?? "", app: "" });
  const confirm = useConfirm();
  const KEYS = ["claude.dir", "automation.claude_path", "automation.claude_config_dir", "health.weights", "progress.task_weight", "terminal.custom_shell", "notify.quiet", "tracking.idle_minutes", "preview.auto_minutes", "preview.apps", "env.video_player", "preview.auto_run"];
  useEffect(() => {
    api.getSetting("scan.exclude").then(v => v && setExcludes(v)).catch(e => onError(errorMessage(e)));
    Promise.all(KEYS.map(k => api.getSetting(k))).then(vals => setCfg(Object.fromEntries(KEYS.map((k, i) => [k, vals[i] ?? ""])))).catch(e => onError(errorMessage(e)));
    api.listAgents().then(setAgents).catch(() => undefined);
    api.detectTools().then(setTools).catch(() => undefined);
    api.listBackups().then(setBackups).catch(() => undefined);
    api.automationPolicy().then(setPolicy).catch(() => undefined);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const runDiag = useCallback(() => { setDiagBusy(true); api.runDiagnostics().then(setDiag).catch(e => onError(errorMessage(e))).finally(() => setDiagBusy(false)); }, [onError]);
  const needsDiag = section === "Integrations" || section === "Scheduler & execution" || section === "Data & storage" || section === "Diagnostics";
  // One automatic attempt: if the check fails the error is shown and "Check again" retries, instead of looping.
  const diagTried = useRef(false);
  useEffect(() => { if (needsDiag && !diag && !diagBusy && !diagTried.current) { diagTried.current = true; runDiag(); } }, [needsDiag, diag, diagBusy, runDiag]);

  /** Resolves true when the action worked; failures are shown and resolve false so forms keep what was typed. */
  const run = async (fn: () => Promise<unknown>, ok?: string) => { try { await fn(); onChanged(); if (ok) onNotice(ok); return true; } catch (e) { onError(errorMessage(e)); return false; } };
  const saveKeys = (keys: string[]) => run(async () => { for (const k of keys) await api.setSetting(k, cfg[k] ?? ""); }, "Settings saved");
  const field = (key: string, label: string, placeholder: string, type = "text") => (
    <label className="setting-field">{label}<input type={type} value={cfg[key] ?? ""} placeholder={placeholder} onChange={e => setCfg({ ...cfg, [key]: e.target.value })} /></label>);
  const seg = (key: string, label: string, opts: [string, string][], fallback: string) => (
    <div className="setting-field">{label}<div className="segmented" role="radiogroup" aria-label={label}>{opts.map(([v, l]) => <button key={v} role="radio" aria-checked={(prefs[key] || fallback) === v} onClick={() => void setPref(key, v).catch(e => onError(errorMessage(e)))}>{l}</button>)}</div></div>);
  const muted = (prefs["notify.muted"] ?? "").split(",").filter(Boolean);
  const panel = (title: string, desc: string, body: React.ReactNode) => <div className="panel"><div className="panel-heading"><div><h3>{title}</h3><p>{desc}</p></div></div>{body}</div>;
  const capApps: Record<string, string> = (() => { try { return JSON.parse(cfg["preview.apps"] || "{}"); } catch { return {}; } })();
  const schedulerOk = diag ? diag.registeredTasks === null ? null : diag.registeredTasks >= diag.scheduledJobs : null;
  const diagRefresh = <button className="secondary-btn tiny" onClick={runDiag} disabled={diagBusy}><RefreshCw size={12} /> {diagBusy ? "Checking…" : "Check again"}</button>;

  return (
    <div className="page-wrap">
      <div className="page-heading"><div><div className="eyebrow">PREFERENCES</div><h1>Settings</h1><p>Stored locally in your Project OS database. Every option here changes how the app behaves; diagnostics only read.</p></div></div>
      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Settings sections">{SECTIONS.map(s => <button key={s} className={section === s ? "active" : ""} aria-current={section === s ? "page" : undefined} onClick={() => setSection(s)}>{s}</button>)}</nav>
        <div className="settings-section">
          {section === "Integrations" && <>
            {panel("Claude Code", "The CLI used for integrated and scheduled sessions. Leave fields blank for defaults; scheduled jobs run outside this app, so set them if Claude uses a custom config folder.", <div className="stack-form">
              <Health ok={diag ? !!diag.claude.version : null} label="Claude CLI" detail={!diag ? "Checking…" : diag.claude.version ? <><span className="mono">{diag.claude.version}</span> · <span className="mono">{diag.claude.path}</span></> : diag.claude.error ?? "Not available"} />
              <Health ok={diag ? diag.claudeCredentials : null} label="Sign-in" detail={!diag ? "Checking…" : diag.claudeCredentials ? "A Claude credentials file exists (its contents are never read). Claude confirms the sign-in itself when it runs." : "No credentials file found in the Claude config folder. Run claude once in a terminal and sign in."} />
              {field("claude.dir", "Transcript folder (session discovery, and CLAUDE_CONFIG_DIR for integrated sessions)", "default: %CLAUDE_CONFIG_DIR% or ~/.claude")}
              {field("automation.claude_path", "claude executable", "default: claude (from PATH)")}
              {field("automation.claude_config_dir", "CLAUDE_CONFIG_DIR for scheduled jobs", "default: not set")}
              <div className="btn-row"><button className="primary-btn tiny" onClick={() => void saveKeys(["claude.dir", "automation.claude_path", "automation.claude_config_dir"]).then(ok => { if (ok) runDiag(); })}><Check size={14} /> Save</button>{diagRefresh}</div></div>)}
            {panel("New Claude sessions", "Project OS checks for new Claude Code transcripts every 20 seconds while it is open. When a new session starts in a folder no project covers, that folder (or the Git repository/project folder above it) is registered as a project and the session is linked. Never for drive roots, your home folder, system or temp folders, workspace folders that already contain projects, or folders you ignored in discovery. Sessions from before this was switched on are left alone.", <div className="stack-form">
              {seg("claude.auto_projects", "Create projects automatically", [["on", "On"], ["off", "Off"]], "on")}</div>)}
            {panel("Git & GitHub", "Local Git always works without GitHub. Credentials stay in Git's own credential store.", <div className="stack-form">
              <Health ok={diag ? !!diag.git.version : null} label="Git" detail={!diag ? "Checking…" : diag.git.version ? <><span className="mono">{diag.git.version}</span> · <span className="mono">{diag.git.path}</span></> : diag.git.error ?? "Not available"} />
              <Health ok={diag ? !!(diag.gitUser && diag.gitEmail) : null} label="Identity" detail={!diag ? "Checking…" : diag.gitUser || diag.gitEmail ? `${diag.gitUser ?? "no name"} <${diag.gitEmail ?? "no email"}>` : "user.name and user.email are not set: commits will fail. Run git config --global user.name / user.email."} />
              <Health ok={diag ? diag.sshPublicKeys.length > 0 : null} label="SSH keys" detail={!diag ? "Checking…" : diag.sshPublicKeys.length ? diag.sshPublicKeys.join(", ") : "No public keys in ~/.ssh (HTTPS remotes still work)"} />
              <Health ok={github ? github.startsWith("Logged in") : null} label="GitHub" detail={github || "Not checked yet: this asks the GitHub CLI (gh) and may contact github.com."} />
              <div className="btn-row"><button className="secondary-btn tiny" onClick={() => { setGithub("Checking…"); api.githubStatus().then(setGithub).catch(e => setGithub(errorMessage(e))); }}>Test GitHub connection</button></div></div>)}
            {panel("Agent adapters", "What each coding agent supports here; nothing is assumed", agents.map(a => <div key={a.id} className="session-row"><div className="session-main">
              <strong>{a.name} {a.installed ? <span className="chip ok">installed</span> : <span className="chip">not found</span>} {a.integrated ? <span className="chip accent">integrated</span> : <span className="chip warn">terminal only</span>}</strong>
              <small>{a.capabilities.join(" · ")}</small>{a.path && <small className="mono">{a.path}</small>}{a.note && <small>{a.note}</small>}</div></div>))}
            <div className="settings-embed"><ClaudePage projects={projects} onError={onError} onNotice={onNotice} /></div>
          </>}
          {section === "Project environment" && <>
            <div className="settings-embed"><Discovery workspaces={workspaces} activeWorkspaceId={activeWorkspaceId} onAdded={onChanged} onError={onError} onNotice={onNotice} /></div>
            {panel("Discovery exclusions", "Folder names skipped during scans (comma separated; hidden folders are always skipped)", <>
              <textarea className="settings-text" rows={3} value={excludes} onChange={e => setExcludes(e.target.value)} aria-label="Excluded folder names" />
              <div className="btn-row" style={{ marginTop: 10 }}><button className="primary-btn tiny" onClick={() => run(() => api.setSetting("scan.exclude", excludes), "Exclusions saved")}><Check size={14} /> Save</button><button className="secondary-btn tiny" onClick={() => setExcludes(DEFAULT_EXCLUDES)}>Reset to defaults</button></div></>)}
            {panel("Previews & renders", "How project previews are captured, and which program opens video renders", <div className="stack-form">
              <label className="check-row" style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" checked={cfg["preview.auto_run"] !== "0"}
                onChange={e => { const v = e.target.checked ? "1" : "0"; setCfg({ ...cfg, "preview.auto_run": v }); void run(() => api.setSetting("preview.auto_run", v), e.target.checked ? "Automatic previews on" : "Automatic previews off"); }} />
                Give every project without a preview one automatically: start its dev server hidden (npm dev/start script or Django), screenshot it, then stop it</label>
              {field("preview.auto_minutes", "Automatic capture when a dev server starts: at most every N minutes (0 = off)", "30", "number")}
              {field("env.video_player", "Video player (full path to the program; blank = the Windows default app)", "e.g. C:\\Program Files\\VideoLAN\\VLC\\vlc.exe")}
              <div className="btn-row"><button className="primary-btn tiny" onClick={() => saveKeys(["preview.auto_minutes", "env.video_player"])}><Check size={14} /> Save</button></div>
              <div className="setting-field">Capture application per project (a desktop program whose window shows the project, e.g. a video editor)
                <div className="form-row three">
                  <select value={capApp.projectId} onChange={e => setCapApp({ ...capApp, projectId: e.target.value })} aria-label="Project for capture application">{projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
                  <input value={capApp.app} onChange={e => setCapApp({ ...capApp, app: e.target.value })} placeholder="Program name, e.g. Resolve.exe" aria-label="Capture application" />
                  <button className="secondary-btn tiny" disabled={!capApp.projectId} onClick={() => { const next = { ...capApps }; if (capApp.app.trim()) next[capApp.projectId] = capApp.app.trim(); else delete next[capApp.projectId];
                    const json = JSON.stringify(next); setCfg({ ...cfg, "preview.apps": json }); void run(() => api.setSetting("preview.apps", json), "Capture application saved"); }}>Set</button>
                </div>
                {Object.entries(capApps).map(([pid, app]) => <small key={pid} className="hint">{projects.find(p => p.id === pid)?.name ?? "removed project"}: <span className="mono">{app}</span></small>)}</div></div>)}
            {panel("Integrated terminal", "Real PTY sessions (Windows ConPTY)", <div className="field-grid">
              {seg("terminal.default_shell", "Default shell", [["powershell", "PowerShell"], ["pwsh", "PowerShell 7"], ["cmd", "cmd"], ["custom", "Custom"]], "powershell")}
              <label className="setting-field">Font size<input type="number" min={8} max={32} value={prefs["terminal.font_size"] || "12"} onChange={e => void setPref("terminal.font_size", e.target.value).catch(err => onError(errorMessage(err)))} /></label>
              {field("terminal.custom_shell", "Custom shell (name on PATH or absolute path)", "e.g. C:\\Program Files\\Git\\bin\\bash.exe")}
              <div className="btn-row"><button className="primary-btn tiny" onClick={() => saveKeys(["terminal.custom_shell"])}><Check size={14} /> Save</button></div></div>)}
            {panel("Editors & external terminals", "Detected on this computer; offered under “Open with” in each project", tools.length ? tools.map(t => <div key={t.id} className="attn-row"><span>{t.name} <small>· {t.kind}</small></span><small className="mono">{t.path}</small></div>) : <div className="panel-empty">None detected.</div>)}
            {panel("Workspaces", "Top-level groups for your projects", <>
              {workspaces.map(w => <div className="attn-row" key={w.id}>
                {renaming?.id === w.id ? <form className="task-add" style={{ margin: 0, flex: 1 }} onSubmit={e => { e.preventDefault(); void run(() => api.renameWorkspace(w.id, renaming.name), "Workspace renamed").then(ok => ok && setRenaming(null)); }}>
                    <input autoFocus value={renaming.name} onChange={e => setRenaming({ ...renaming, name: e.target.value })} aria-label="Workspace name" /><button className="icon-btn" type="submit" aria-label="Save"><Check size={14} /></button><button className="icon-btn" type="button" aria-label="Cancel" onClick={() => setRenaming(null)}><X size={14} /></button></form>
                  : <span>{w.name} <small>· {w.projectCount} projects</small></span>}
                <span className="row-actions">
                  <button className="icon-btn" aria-label={`Rename ${w.name}`} onClick={() => setRenaming({ id: w.id, name: w.name })}><Pencil size={14} /></button>
                  <button className="icon-btn" aria-label={`Delete ${w.name}`} disabled={w.projectCount > 0} title={w.projectCount > 0 ? "Only empty workspaces can be deleted" : "Delete workspace"} onClick={async () => { if (await confirm({ title: `Delete workspace “${w.name}”?`, confirmLabel: "Delete" })) void run(() => api.deleteWorkspace(w.id), "Workspace deleted"); }}><Trash2 size={14} /></button>
                </span></div>)}
              <form className="task-add" onSubmit={e => { e.preventDefault(); if (name.trim()) void run(() => api.createWorkspace(name), "Workspace created").then(ok => ok && setName("")); }}>
                <input value={name} onChange={e => setName(e.target.value)} placeholder="New workspace (e.g. Business)" aria-label="New workspace name" /><button className="secondary-btn small" type="submit"><Plus size={15} /> Add</button></form></>)}
            {panel("Domains / groups", "Optional grouping inside a workspace", <>
              {domains.length === 0 && <div className="panel-empty">No domains yet.</div>}
              {domains.map(d => <div className="attn-row" key={d.id}><span>{d.name} <small>· {workspaces.find(w => w.id === d.workspaceId)?.name}</small></span></div>)}
              <form className="task-add" onSubmit={e => { e.preventDefault(); if (domainName.trim() && domainWs) void run(() => api.createDomain(domainWs, domainName), "Domain created").then(ok => ok && setDomainName("")); }}>
                <select value={domainWs} onChange={e => setDomainWs(e.target.value)} aria-label="Workspace for new domain">{workspaces.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
                <input value={domainName} onChange={e => setDomainName(e.target.value)} placeholder="New domain" aria-label="New domain name" /><button className="secondary-btn small" type="submit"><Plus size={15} /> Add</button></form></>)}
            {panel("Progress & health", "Global defaults; each project can override them", <div className="field-grid">
              {field("progress.task_weight", "Task share of automatic progress (0–1)", "0.7 (milestones get the rest)")}
              {field("health.weights", "Health weights (JSON)", '{"delivery":0.4,"engineering":0.3,"execution":0.3}')}
              <div className="btn-row"><button className="primary-btn tiny" onClick={() => saveKeys(["progress.task_weight", "health.weights"])}><Check size={14} /> Save</button></div></div>)}
          </>}
          {section === "Scheduler & execution" && <>
            {panel("Execution policy", "The global rule every scheduled prompt passes through. Prompts that may edit files always need approval before they run.", <div className="view-switch" role="radiogroup" aria-label="Automation policy">
              {POLICIES.map(([v, l]) => <button key={v} role="radio" aria-checked={policy === v} className={policy === v ? "active" : ""} onClick={() => void run(() => api.setSetting("automation.permission", v), "Policy updated").then(ok => ok && setPolicy(v))}>{l}</button>)}</div>)}
            {panel("Background scheduler", "Windows Task Scheduler runs prompts even when this window is closed", <div className="stack-form">
              <Health ok={schedulerOk} label="Task Scheduler" detail={!diag ? "Checking…" : diag.registeredTasks === null ? "Could not query Windows Task Scheduler" : `${diag.registeredTasks} Project OS task(s) registered for ${diag.scheduledJobs} scheduled prompt(s)${diag.registeredTasks < diag.scheduledJobs ? ": some schedules are missing; reschedule them from the Scheduler" : ""}`} />
              <Health ok={diag ? true : null} label="Concurrency" detail={!diag ? "Checking…" : `${diag.runningRuns} running · ${diag.waitingRuns} waiting for approval · one active prompt per project (enforced by the database)`} />
              <Health ok={diag ? true : null} label="Startup recovery" detail={!diag ? "Checking…" : `Runs cut off by a crash or shutdown are marked failed at the next start (${diag.recoveredRuns} so far). Missed runs start when you next log on.`} />
              <div className="btn-row">{diagRefresh}<button className="secondary-btn tiny" onClick={() => onOpen("Scheduler")}>Open the Scheduler (history and audit log)</button></div></div>)}
          </>}
          {section === "Data & storage" && <>
            {panel("Database", "Local SQLite; the single source of truth", <div className="stack-form">
              <Health ok={diag ? diag.integrity === "ok" : null} label="Health" detail={!diag ? "Checking…" : `${diag.integrity === "ok" ? "Integrity check passed" : `Integrity problem: ${diag.integrity}`} · schema v${diag.schemaVersion}${diag.schemaVersion !== diag.schemaExpected ? ` (expected v${diag.schemaExpected})` : ""} · ${kb(diag.dbBytes)}`} />
              <div className="attn-row"><span><Database size={13} /> <span className="mono">{diag?.dbPath ?? "…"}</span></span></div>
              <div className="btn-row"><button className="secondary-btn small" onClick={() => api.backupDatabase().then(p => { onNotice(`Backup written to ${p}`); return api.listBackups(); }).then(setBackups).catch(e => onError(errorMessage(e)))}>Create backup now</button></div></div>)}
            {panel("Restore", "Replaces all current data with a backup. Your current data is backed up first.", backups.length === 0 ? <div className="panel-empty">No backups yet.</div> : backups.slice(0, 15).map(([f, size]) => (
              <div key={f} className="attn-row"><span className="mono">{f}</span><span className="row-actions"><small>{kb(size)}</small>
                <button className="secondary-btn tiny" onClick={async () => { if (await confirm({ title: "Restore this backup?", body: "All projects, tasks, notes and settings are replaced by the backup's contents. A safety backup of the current data is written first.", items: [f], confirmLabel: "Restore", danger: true }))
                  api.restoreBackup(f).then(safety => { onNotice(`Restored. Previous data saved as ${safety}`); onChanged(); return api.listBackups(); }).then(setBackups).catch(e => onError(errorMessage(e))); }}><RotateCcw size={12} /> Restore</button></span></div>)))}
            {panel("Preview storage", "Screenshots captured for project previews, kept in the app data folder", <div className="stack-form">
              <div className="attn-row"><span>{diag ? `${diag.previewFiles} files · ${kb(diag.previewBytes)}` : "Checking…"}</span></div>
              <div className="btn-row"><button className="secondary-btn tiny" onClick={async () => { if (await confirm({ title: "Remove older previews?", body: "Keeps the 3 newest valid previews of every project and deletes the older ones. Project folders are never touched.", confirmLabel: "Remove older previews" }))
                api.prunePreviews(3).then(n => { onNotice(`Removed ${n} older preview${n === 1 ? "" : "s"}`); runDiag(); }).catch(e => onError(errorMessage(e))); }}><Trash2 size={12} /> Keep only the 3 newest per project</button></div></div>)}
          </>}
          {section === "Appearance" && <>
            {panel("Theme & motion", "Immersive uses 3D camera transitions; Subtle keeps quick fades only; Reduced turns animation off (your Windows reduced-motion setting always wins).", <div className="field-grid">
              {seg("ui.theme", "Theme", [["dark", "Dark"], ["light", "Light"], ["system", "System"]], "dark")}
              {seg("ui.motion", "Motion", [["full", "Immersive"], ["subtle", "Subtle"], ["reduced", "Reduced"]], "full")}
            </div>)}
            {panel("Navigation & window", "How you move around and what closing the window does", <div className="field-grid">
              {seg("ui.nav_mode", "Start in", [["gateway", "3D gateway"], ["sidebar", "Projects page"]], "sidebar")}
              {seg("ui.close_to_tray", "Closing the window", [["1", "Hide to tray"], ["0", "Quit the app"]], "1")}
              <p className="hint" style={{ gridColumn: "1/-1", margin: 0 }}>Hidden to the tray, terminals and dev servers keep running and notifications still appear. Quitting stops terminals and dev servers. Times are shown in this computer's time zone ({Intl.DateTimeFormat().resolvedOptions().timeZone}).</p>
            </div>)}
          </>}
          {section === "Diagnostics" && <>
            {panel("Diagnostics", "Read-only checks of the app and the tools it drives", <div className="stack-form">
              {!diag ? <p className="hint">Checking…</p> : <>
                <Health ok={true} label="Project OS" detail={<>version <span className="mono">{diag.appVersion}</span> · backend responding</>} />
                <Health ok={diag.integrity === "ok" && diag.schemaVersion === diag.schemaExpected} label="Database" detail={`${diag.integrity === "ok" ? "connected, integrity ok" : diag.integrity} · schema v${diag.schemaVersion}/${diag.schemaExpected}`} />
                <Health ok={!!diag.claude.version} label="Claude CLI" detail={diag.claude.version ?? diag.claude.error ?? "Not available"} />
                <Health ok={!!diag.git.version} label="Git" detail={diag.git.version ?? diag.git.error ?? "Not available"} />
                <Health ok={schedulerOk} label="Scheduler" detail={diag.registeredTasks === null ? "Task Scheduler could not be queried" : `${diag.registeredTasks} registered / ${diag.scheduledJobs} scheduled`} />
              </>}
              <div className="btn-row">{diagRefresh}</div></div>)}
            {panel("Recent errors", "Failures and refusals recorded in the audit log", !diag ? <p className="hint">Checking…</p> : diag.recentErrors.length === 0 ? <div className="panel-empty">No recent errors.</div>
              : diag.recentErrors.map(a => <div className="attn-row" key={a.id}><span><span className="tag">{a.actor}</span> {a.action} <small>{a.target}{a.detail ? ` · ${a.detail}` : ""}</small></span><small className="mono">{stamp(a.createdAt)}</small></div>))}
          </>}
          {section === "Notifications" && panel("Notifications", "In-app centre and Windows notifications", <div className="stack-form">
            {seg("notify.toasts", "Windows notifications", [["1", "On"], ["0", "Off"]], "1")}
            {field("notify.quiet", "Quiet hours (no Windows notifications), HH:MM-HH:MM", "22:00-07:00")}
            <div className="btn-row"><button className="primary-btn tiny" onClick={() => saveKeys(["notify.quiet"])}><Check size={14} /> Save quiet hours</button></div>
            <div className="setting-field">Categories (unchecked = not recorded at all)
              <div className="suggest-list">{CATEGORIES.map(c => <label key={c} className="check-row" style={{ display: "flex", gap: 5, alignItems: "center", fontSize: 11 }}><input type="checkbox" checked={!muted.includes(c)}
                onChange={e => void setPref("notify.muted", (e.target.checked ? muted.filter(m => m !== c) : [...muted, c]).join(",")).catch(err => onError(errorMessage(err)))} /> {c}</label>)}</div></div></div>)}
          {section === "Time tracking" && panel("Time tracking", "Manual timer plus measured terminal and Claude activity (kept for projects; not shown in Analytics)", <div className="stack-form">
            {field("tracking.idle_minutes", "Idle threshold (minutes without keyboard/mouse input)", "10", "number")}
            <div className="btn-row"><button className="primary-btn tiny" onClick={() => saveKeys(["tracking.idle_minutes"])}><Check size={14} /> Save</button></div>
            <p className="hint">Only the time of the last input is read (Windows GetLastInputInfo). Keystrokes, screens and other apps are never recorded.</p></div>)}
          {section === "Security" && panel("Security", "How Project OS protects your machine and repositories", <div className="hint" style={{ display: "grid", gap: 6 }}>
            <div>• Scans are read-only, limited to approved roots, and never follow symlinks.</div>
            <div>• Dev-server commands run only after you approve their exact program, arguments, folder, environment and package.json scripts.</div>
            <div>• Commands are built as argument lists, never shell strings; .cmd launchers refuse cmd.exe metacharacters.</div>
            <div>• Git never force-pushes, resets or discards changes from here; branch deletion is refused for unmerged work; every Git write is audited.</div>
            <div>• Scheduled prompts run with the repository's own Claude settings, hooks and MCP servers disabled; one prompt per project at a time.</div>
            <div>• Previews capture only windows that belong to the project, and text previews are redacted for secrets.</div>
            <div>• No credentials are stored. Git, GitHub and Claude use their own credential stores; diagnostics only check that they exist.</div></div>)}
        </div>
      </div>
    </div>
  );
}
