import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { resolveMotion } from "./motion";
import { BarChart3, CalendarClock, CalendarDays, Command, DoorOpen, Folder, GitBranch, ListChecks, Moon, PanelLeftClose, PanelLeftOpen, Search, Settings2, SquareTerminal, Sun, X } from "lucide-react";
import { listen } from "@tauri-apps/api/event";
import { api, desktopAvailable, errorMessage } from "./api";
import type { Domain, Project, ProjectInput, Workspace } from "./types";
import { terminals, initTerminals } from "./terminals";
import { ProjectDetail } from "./components/ProjectDetail";
import { ProjectModal } from "./components/ProjectModal";
import type { Prefs } from "./components/Settings";
import { GitPage, GitPanel } from "./components/GitPage";
import { ProjectPreviews } from "./components/PreviewsPage";
import { Gateway, type Portal } from "./components/Gateway";
import { hasWebGL } from "./scene/palette";
import { CommandPalette, type PaletteActions } from "./components/CommandPalette";
import { NotificationCenter, TimerPill, useNotifications } from "./components/ShellExtras";
import { TerminalDock, useTerminals } from "./components/TerminalDock";
import { LaunchBar, ProgressPanel, ProjectTerminals, WorkspaceBar } from "./components/Workspace";
import { ConfirmProvider, Skeleton } from "./components/ui";

// Pages load on first visit, so the 3D scenes and their code are not part of the startup bundle.
const Settings = lazy(() => import("./components/Settings").then(m => ({ default: m.Settings })));
const AutomationsPage = lazy(() => import("./components/Automation").then(m => ({ default: m.AutomationsPage })));
const CalendarPage = lazy(() => import("./components/CalendarPage").then(m => ({ default: m.CalendarPage })));
const ProjectsPage = lazy(() => import("./components/ProjectsPage").then(m => ({ default: m.ProjectsPage })));
const ProjectsDepth = lazy(() => import("./components/ProjectsDepth").then(m => ({ default: m.ProjectsDepth })));
const TasksNotesPage = lazy(() => import("./components/TasksNotes").then(m => ({ default: m.TasksNotesPage })));
const AnalyticsSpace = lazy(() => import("./components/AnalyticsSpace").then(m => ({ default: m.AnalyticsSpace })));

/** The seven V1 destinations. Project Workspace is reached through Projects. */
type Page = "Projects" | "Git" | "Scheduler" | "Tasks" | "Calendar" | "Analytics" | "Settings";
const NAV: { id: Page; label: string; icon: React.ReactNode }[] = [
  { id: "Projects", label: "Projects", icon: <Folder size={17} /> },
  { id: "Git", label: "Git Tracker", icon: <GitBranch size={17} /> },
  { id: "Scheduler", label: "Prompt Scheduler", icon: <CalendarClock size={17} /> },
  { id: "Tasks", label: "Notes & Tasks", icon: <ListChecks size={17} /> },
  { id: "Calendar", label: "Calendar", icon: <CalendarDays size={17} /> },
  { id: "Analytics", label: "Analytics", icon: <BarChart3 size={17} /> },
  { id: "Settings", label: "Settings", icon: <Settings2 size={17} /> },
];
const PAGES = NAV.map(n => n.id);
const DESCRIPTIONS: Record<Page, string> = {
  Projects: "Every project, most recently worked first", Git: "Repositories, commits, diffs, branches", Scheduler: "Scheduled Claude prompts and approvals",
  Tasks: "Personal notes, tasks and scratchpad", Calendar: "What happened and what is planned", Analytics: "Recorded development activity", Settings: "Integrations, environment, data, appearance",
};
const PORTALS: Portal[] = NAV.map(n => ({ id: n.id, label: n.label, desc: DESCRIPTIONS[n.id], icon: n.icon, color: "var(--accent)" }));
/** Older destinations (tray, notifications, saved links) map onto where that function lives now. */
const LEGACY: Record<string, { page: Page; section?: string }> = {
  Overview: { page: "Projects" }, Previews: { page: "Projects" }, Knowledge: { page: "Projects" }, Automations: { page: "Scheduler" },
  Claude: { page: "Settings", section: "Integrations" }, Discovery: { page: "Settings", section: "Project environment" },
};
const resolveDestination = (p: string): { page: Page; section?: string } | null =>
  (PAGES as string[]).includes(p) ? { page: p as Page } : LEGACY[p] ?? null;
const PREF_KEYS = ["ui.theme", "ui.nav_mode", "ui.motion", "ui.sidebar", "ui.close_to_tray", "terminal.default_shell", "terminal.font_size", "notify.muted", "notify.toasts"];

function useAppearance(prefs: Prefs) {
  useEffect(() => {
    const root = document.documentElement;
    const media = window.matchMedia("(prefers-color-scheme: light)");
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const apply = () => {
      const theme = prefs["ui.theme"] || "dark";
      root.dataset.theme = theme === "system" ? (media.matches ? "light" : "dark") : theme;
      root.dataset.motion = resolveMotion(prefs["ui.motion"], motion.matches);
      terminals.retheme();
    };
    apply();
    media.addEventListener("change", apply); motion.addEventListener("change", apply);
    return () => { media.removeEventListener("change", apply); motion.removeEventListener("change", apply); };
  }, [prefs]);
  useEffect(() => { const n = Number(prefs["terminal.font_size"]); if (n >= 8) terminals.setFontSize(n); }, [prefs]);
}

export default function App() {
  return <ConfirmProvider><Shell /></ConfirmProvider>;
}

function Shell() {
  const [page, setPage] = useState<Page>("Projects");
  const [settingsSection, setSettingsSection] = useState<string | undefined>(undefined);
  // Per-viewer convenience: which Projects view was last used. Falls back to the depth view if storage is unavailable.
  const [projectsView, setProjectsView] = useState<"depth" | "list">(() => { try { return localStorage.getItem("projects.view") === "list" ? "list" : "depth"; } catch { return "depth"; } });
  const chooseView = (v: "depth" | "list") => { setProjectsView(v); try { localStorage.setItem("projects.view", v); } catch { /* storage unavailable: the choice lasts this session only */ } };
  const [projects, setProjects] = useState<Project[]>([]);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [domains, setDomains] = useState<Domain[]>([]);
  const [workspaceId, setWorkspaceId] = useState("");
  const [selected, setSelected] = useState<{ id: string; tab?: string } | null>(null);
  const [modal, setModal] = useState<{ project: Project | null } | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [prefs, setPrefs] = useState<Prefs | null>(null);
  const [gateway, setGateway] = useState(false);
  const [entered, setEntered] = useState(0);
  const [palette, setPalette] = useState(false);
  const [dockOpen, setDockOpen] = useState(false);
  const [intent, setIntent] = useState<{ action: string; at: number } | null>(null);
  const [timerVersion, setTimerVersion] = useState(0);
  const [scheduled, setScheduled] = useState(0);
  const terms = useTerminals();
  const onError = useCallback((s: string) => setError(s), []);
  const notifications = useNotifications(onError);

  const refresh = useCallback(async () => {
    if (!desktopAvailable) { setLoading(false); return; }
    try {
      const [p, w, d, jobs] = await Promise.all([api.listProjects(), api.listWorkspaces(), api.listDomains(), api.listJobs(null)]);
      setProjects(p); setWorkspaces(w); setDomains(d); setScheduled(jobs.filter(j => j.status === "scheduled").length); setError("");
    } catch (e) { setError(errorMessage(e)); } finally { setLoading(false); }
  }, []);
  useEffect(() => {
    void refresh();
    if (!desktopAvailable) return;
    Promise.all([api.getSetting("ui.workspace"), ...PREF_KEYS.map(k => api.getSetting(k))]).then(([ws, ...vals]) => {
      if (ws) setWorkspaceId(ws);
      const p = Object.fromEntries(PREF_KEYS.map((k, i) => [k, vals[i] ?? ""]));
      setPrefs(p);
      if (p["ui.nav_mode"] === "gateway") setGateway(true);
    }).catch(e => { setPrefs({}); setError(errorMessage(e)); });
    void initTerminals().catch(e => setError(errorMessage(e)));
    const un = listen<string>("navigate", ({ payload }) => { const d = resolveDestination(payload); if (d) { setPage(d.page); setSettingsSection(d.section); setSelected(null); setGateway(false); } });
    // The session watcher found new transcripts and may have registered projects for them.
    const unSessions = listen<{ updated: number; created: string[] }>("sessions-changed", ({ payload }) => {
      void refresh();
      if (payload.created.length) setNotice(`New project${payload.created.length > 1 ? "s" : ""} from Claude Code: ${payload.created.join(", ")}`);
    });
    return () => { void un.then(f => f()); void unSessions.then(f => f()); };
  }, [refresh]);
  useAppearance(prefs ?? {});
  useEffect(() => { if (!notice) return; const t = setTimeout(() => setNotice(""), 4000); return () => clearTimeout(t); }, [notice]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.altKey) return;
      if (e.key.toLowerCase() === "k") { e.preventDefault(); setPalette(p => !p); }
      else if (e.key === "`") { e.preventDefault(); setDockOpen(o => !o); }
      else if (e.key.toLowerCase() === "g" && !e.shiftKey) { e.preventDefault(); setGateway(g => !g); }
    };
    window.addEventListener("keydown", key); return () => window.removeEventListener("keydown", key);
  }, []);

  const activeWs = workspaces.find(w => w.id === workspaceId)?.id ?? "";
  const scoped = useMemo(() => (activeWs ? projects.filter(p => p.workspaceId === activeWs) : projects), [projects, activeWs]);
  const project = projects.find(p => p.id === selected?.id) ?? null;

  const go = useCallback((p: string) => { const d = resolveDestination(p); if (d) { setPage(d.page); setSettingsSection(d.section); setSelected(null); } }, []);
  const openProject = useCallback((id: string, tab?: string) => { if (id) setSelected({ id, tab }); }, []);
  const switchWorkspace = (id: string) => { setWorkspaceId(id); setSelected(null); api.setSetting("ui.workspace", id).catch(e => setError(errorMessage(e))); };
  const setPref = useCallback(async (key: string, value: string) => { await api.setSetting(key, value); setPrefs(p => ({ ...(p ?? {}), [key]: value })); }, []);
  const startTimer = useCallback((projectId: string) => api.timerStart(projectId, null, "").then(() => { setTimerVersion(v => v + 1); setNotice("Timer started"); }).catch(e => setError(errorMessage(e))), []);
  const defaultShell = prefs?.["terminal.default_shell"] || "powershell";
  const actions = useMemo<PaletteActions>(() => ({
    go, openProject, startTimer: id => void startTimer(id),
    resume: (pid, sid) => void terminals.claude(pid, sid).then(() => setDockOpen(true)).catch(e => setError(errorMessage(e))),
    terminal: pid => void terminals.shell(defaultShell, pid).then(() => setDockOpen(true)).catch(e => setError(errorMessage(e))),
    intent: (p, action) => { if (action === "new-project") setModal({ project: null }); else { go(p); setIntent({ action, at: Date.now() }); } },
    capture: pid => { setNotice("Capturing preview…"); api.capturePreview(pid).then(c => c.isValid ? setNotice(`Preview captured: ${c.sourceDescription}`) : setError(`Capture failed: ${c.error ?? "unknown reason"}`)).catch(e => setError(errorMessage(e))); },
  }), [go, openProject, startTimer, defaultShell]);

  async function save(input: ProjectInput) {
    const saved = modal?.project ? await api.updateProject(modal.project.id, input) : await api.createProject(input);
    setModal(null); setNotice(modal?.project ? "Project updated" : "Project created"); setSelected({ id: saved.id }); await refresh();
  }

  if (!desktopAvailable) return (
    <div className="offline"><div className="offline-card">
      <div className="brand-mark"><Command size={22} /></div><h1>Project OS</h1>
      <p>The desktop backend is not connected. Run the Tauri application to access your local project database and folder scanner.</p>
      <code>npm run tauri dev</code><span>Browser preview is intentionally empty: no data is simulated.</span>
    </div></div>
  );

  const collapsed = prefs?.["ui.sidebar"] === "collapsed";
  const running = terms.filter(t => t.running).length;
  const theme = prefs?.["ui.theme"] || "dark";
  const here = NAV.find(n => n.id === page) ?? NAV[0];
  const projectTabs = (p: Project) => [
    { id: "terminal", label: "Terminal", render: () => <ProjectTerminals project={p} onError={onError} /> },
    { id: "git", label: "Git", render: () => <GitPanel project={p} onError={onError} onNotice={setNotice} /> },
    { id: "preview", label: "Preview", render: () => <ProjectPreviews project={p} onError={onError} onNotice={setNotice} /> },
  ];

  return (
    <div className={collapsed ? "app-shell collapsed" : "app-shell"}>
      <aside className="sidebar">
        <div className="brand"><div className="brand-mark"><Command size={19} /></div><div className="brand-text"><strong>Project OS</strong><small>DEVELOPER WORKSPACE</small></div></div>
        <nav aria-label="Primary" className="nav-main">
          {NAV.map(n => {
            const active = page === n.id && (!project || n.id === "Projects");
            return <button key={n.id} className={active ? "nav-item active" : "nav-item"} aria-current={active ? "page" : undefined} title={collapsed ? n.label : undefined} aria-label={n.label} onClick={() => go(n.id)}>
              {n.icon}<span className="nav-label">{n.label}</span>{n.id === "Projects" && <span className="nav-count nav-label">{scoped.length}</span>}</button>;
          })}
        </nav>
        <div className="sidebar-bottom">
          <div className="agent-card" aria-label="Background status" title={`${running} terminal(s) running · ${scheduled} scheduled prompt(s)`}>
            <strong><span className={`dot ${running ? "ok live" : ""}`} /><span className="nav-label">Background</span></strong>
            <span className="nav-label">{running} terminal{running === 1 ? "" : "s"} running</span>
            <span className="nav-label">{scheduled} scheduled prompt{scheduled === 1 ? "" : "s"}</span>
          </div>
          <button className="nav-item" onClick={() => setGateway(true)} title={collapsed ? "Gateway (Ctrl+G)" : undefined} aria-label="Gateway"><DoorOpen size={17} /><span className="nav-label">Gateway</span><kbd className="nav-label">Ctrl G</kbd></button>
          <button className="nav-item" onClick={() => void setPref("ui.sidebar", collapsed ? "expanded" : "collapsed").catch(e => setError(errorMessage(e)))} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} title={collapsed ? "Expand sidebar" : undefined}>
            {collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}<span className="nav-label">Collapse</span></button>
        </div>
      </aside>
      <main className="main">
        <header className="topbar">
          <div className="breadcrumb">
            <select className="ws-select" style={{ margin: 0 }} value={activeWs} onChange={e => switchWorkspace(e.target.value)} aria-label="Workspace">
              <option value="">All workspaces</option>{workspaces.map(w => <option key={w.id} value={w.id}>{w.name} ({w.projectCount})</option>)}
            </select>
            <strong className="topbar-title">{project ? "Projects" : here.label}</strong>
            {project && <span className="context-pill" title={project.primaryPath ?? ""}><Folder size={12} /><strong>{project.name}</strong></span>}
          </div>
          <div className="top-actions">
            <button className="launcher" onClick={() => setPalette(true)} aria-label="Search and commands"><Search size={14} /><span className="launcher-text">Search or run a command…</span><kbd>Ctrl K</kbd></button>
            <button className={scheduled ? "status-chip on" : "status-chip"} onClick={() => go("Scheduler")} title="Prompts waiting in Windows Task Scheduler" aria-label={`${scheduled} scheduled prompts`}><CalendarClock size={13} /> {scheduled} scheduled</button>
            <TimerPill projects={projects} onError={onError} onNotice={setNotice} version={timerVersion} />
            <button className="top-icon" aria-label="Terminals" title="Terminals (Ctrl+`)" onClick={() => setDockOpen(o => !o)}><SquareTerminal size={16} />{running > 0 && <span className="badge" style={{ background: "var(--ok)" }}>{running}</span>}</button>
            <NotificationCenter items={notifications.items} refresh={() => void notifications.poll()} onError={onError}
              onNavigate={t => t.startsWith("project:") ? openProject(t.slice(8)) : go(t)} />
            <button className="top-icon" aria-label={`Switch to ${theme === "light" ? "dark" : "light"} theme`} title="Theme" onClick={() => void setPref("ui.theme", theme === "light" ? "dark" : "light").catch(e => setError(errorMessage(e)))}>{theme === "light" ? <Moon size={16} /> : <Sun size={16} />}</button>
            <button className="top-icon" aria-label="Settings" title="Settings" onClick={() => go("Settings")}><Settings2 size={16} /></button>
          </div>
        </header>
        {error && <div className="error-banner" role="alert">{error}<button aria-label="Dismiss error" onClick={() => setError("")}><X size={14} /></button></div>}
        {notice && <div className="notice-banner" role="status">{notice}<button aria-label="Dismiss notice" onClick={() => setNotice("")}><X size={14} /></button></div>}
        <div className="main-scroll" key={`${entered}-${project ? `p-${project.id}` : page}-${settingsSection ?? ""}`}>
          <div className={entered ? "page-enter" : "page-wrap"}>
          <Suspense fallback={<div className="page-loading"><Skeleton rows={6} /></div>}>
          {project
            ? <ProjectDetail key={project.id} project={project} initialTab={selected?.tab} workspaceName={workspaces.find(w => w.id === project.workspaceId)?.name ?? "No workspace"}
                onBack={() => setSelected(null)} onEdit={() => setModal({ project })} onChanged={refresh} onError={onError} extraTabs={projectTabs(project)}
                headerExtra={goTab => <WorkspaceBar project={project} goTab={goTab} onError={onError} onNotice={setNotice} />}
                overviewExtra={(data, reload) => <><LaunchBar project={project} onError={onError} onNotice={setNotice} onTimer={() => void startTimer(project.id)} /><ProgressPanel project={project} progress={data.progress} onChanged={() => void reload()} onError={onError} /></>} />
            : page === "Projects" ? (projectsView === "depth"
              ? <ProjectsDepth projects={scoped} onOpen={id => openProject(id)} onNew={() => setModal({ project: null })} onDiscover={() => go("Discovery")} onList={() => chooseView("list")} onError={onError} />
              : <ProjectsPage projects={scoped} onOpen={id => openProject(id)} onNew={() => setModal({ project: null })} onDiscover={() => go("Discovery")} onDepth={() => chooseView("depth")} onChanged={refresh} onError={onError} />)
            : page === "Git" ? <GitPage projects={scoped} initialProjectId={null} onError={onError} onNotice={setNotice} />
            : page === "Scheduler" ? <AutomationsPage projects={projects} onError={onError} onNotice={setNotice} newJobAt={intent?.action === "new-job" ? intent.at : 0} />
            : page === "Tasks" ? <TasksNotesPage projects={scoped} intent={intent} onOpenProject={id => openProject(id)} onError={onError} onNotice={setNotice} />
            : page === "Calendar" ? <CalendarPage projects={scoped} onOpenProject={id => openProject(id)} onError={onError} />
            : page === "Analytics" ? <AnalyticsSpace projects={scoped} onOpenProject={id => openProject(id)} onError={onError} onNotice={setNotice} />
            : <Settings workspaces={workspaces} domains={domains} prefs={prefs ?? {}} setPref={setPref} onChanged={refresh} onError={onError} onNotice={setNotice} onOpen={go}
                projects={projects} activeWorkspaceId={activeWs || null} initialSection={settingsSection} />}
          </Suspense>
          </div>
        </div>
        <TerminalDock projects={projects} contextProjectId={project?.id ?? null} defaultShell={defaultShell} open={dockOpen} setOpen={setDockOpen} onError={onError} />
      </main>
      {modal && <ProjectModal initial={modal.project} workspaces={workspaces} domains={domains} defaultWorkspaceId={activeWs || null} onClose={() => setModal(null)} onSave={save} />}
      {palette && <CommandPalette pages={NAV} projects={scoped} contextProjectId={project?.id ?? null} actions={actions} onClose={() => setPalette(false)} />}
      {gateway && <Gateway portals={PORTALS} initial={page} flat={document.documentElement.dataset.motion !== "full"} webgl={hasWebGL()}
        onEnter={id => { go(id); setGateway(false); setEntered(n => n + 1); }}
        onSidebar={() => { setGateway(false); if (prefs?.["ui.nav_mode"] === "gateway") void setPref("ui.nav_mode", "sidebar").then(() => setNotice("Sidebar navigation remembered. Reopen the gateway any time with Ctrl+G.")).catch(e => setError(errorMessage(e))); }} />}
      {loading && <div className="loading"><span /> Loading workspace…</div>}
    </div>
  );
}
