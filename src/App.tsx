import { useCallback, useEffect, useMemo, useState } from "react";
import { resolveMotion } from "./motion";
import { BarChart3, BookOpen, Bot, CalendarClock, CalendarDays, Command, DoorOpen, Folder, FolderSearch, GitBranch, Globe, LayoutDashboard, ListChecks, Moon, Plus, Search, Settings2, SquareTerminal, Sun, X } from "lucide-react";
import { listen } from "@tauri-apps/api/event";
import { api, desktopAvailable, errorMessage } from "./api";
import type { DashboardStats, Domain, Project, ProjectInput, Workspace } from "./types";
import { todayISO } from "./lib";
import { terminals, initTerminals } from "./terminals";
import { Overview } from "./components/Overview";
import { Discovery } from "./components/Discovery";
import { ProjectDetail } from "./components/ProjectDetail";
import { ProjectModal } from "./components/ProjectModal";
import { Settings, type Prefs } from "./components/Settings";
import { ClaudePage, LiveActivityWidget } from "./components/Engineering";
import { InsightsWidget, KnowledgePage } from "./components/Intel";
import { ApprovalsWidget, AutomationsPage } from "./components/Automation";
import { CalendarPage } from "./components/CalendarPage";
import { ProjectsPage } from "./components/ProjectsPage";
import { GitPage, GitPanel } from "./components/GitPage";
import { PreviewsPage, ProjectPreviews } from "./components/PreviewsPage";
import { TasksNotesPage } from "./components/TasksNotes";
import { AnalyticsV2 } from "./components/Analytics";
import { Gateway, type Portal } from "./components/Gateway";
import { CommandPalette, type PaletteActions } from "./components/CommandPalette";
import { NotificationCenter, TimerPill, useNotifications } from "./components/ShellExtras";
import { TerminalDock, useTerminals } from "./components/TerminalDock";
import { LaunchBar, ProgressPanel, ProjectTerminals } from "./components/Workspace";
import { ActivityFeed, PortfolioKpis, RecommendedActions, useCommandCenter } from "./components/CommandCenter";
import { ConfirmProvider } from "./components/ui";

type Page = "Overview" | "Projects" | "Claude" | "Previews" | "Git" | "Scheduler" | "Tasks" | "Calendar" | "Analytics" | "Knowledge" | "Discovery" | "Settings";
const PAGES: Page[] = ["Overview", "Projects", "Claude", "Previews", "Git", "Scheduler", "Tasks", "Calendar", "Analytics", "Knowledge", "Discovery", "Settings"];
const NAV: { group: string; items: { id: Page; label: string; icon: React.ReactNode }[] }[] = [
  { group: "COMMAND", items: [{ id: "Overview", label: "Command Center", icon: <LayoutDashboard size={16} /> }, { id: "Projects", label: "Projects", icon: <Folder size={16} /> }, { id: "Claude", label: "Claude Code", icon: <Bot size={16} /> }] },
  { group: "BUILD", items: [{ id: "Previews", label: "Previews", icon: <Globe size={16} /> }, { id: "Git", label: "Git Tracker", icon: <GitBranch size={16} /> }, { id: "Scheduler", label: "Prompt Scheduler", icon: <CalendarClock size={16} /> }] },
  { group: "PERSONAL", items: [{ id: "Tasks", label: "Tasks & Notes", icon: <ListChecks size={16} /> }, { id: "Calendar", label: "Calendar", icon: <CalendarDays size={16} /> }] },
  { group: "INSIGHT", items: [{ id: "Analytics", label: "Analytics", icon: <BarChart3 size={16} /> }, { id: "Knowledge", label: "Knowledge", icon: <BookOpen size={16} /> }, { id: "Discovery", label: "Discovery", icon: <FolderSearch size={16} /> }] },
];
const PORTALS: Portal[] = [
  { id: "Overview", label: "Overview", desc: "Portfolio, activity, recommended actions", icon: <LayoutDashboard size={22} />, color: "var(--accent)" },
  { id: "Projects", label: "Projects", desc: "Every project and its workspace", icon: <Folder size={22} />, color: "var(--accent)" },
  { id: "Previews", label: "Previews", desc: "Dev servers and deployed sites", icon: <Globe size={22} />, color: "var(--accent)" },
  { id: "Git", label: "Git", desc: "Repositories, diffs, branches", icon: <GitBranch size={22} />, color: "var(--accent)" },
  { id: "Scheduler", label: "Prompt Scheduler", desc: "Scheduled Claude prompts and approvals", icon: <CalendarClock size={22} />, color: "var(--accent)" },
  { id: "Tasks", label: "Tasks & Notes", desc: "Tasks, notes, scratchpad", icon: <ListChecks size={22} />, color: "var(--accent)" },
  { id: "Calendar", label: "Calendar", desc: "Events, deadlines, reminders", icon: <CalendarDays size={22} />, color: "var(--accent)" },
  { id: "Analytics", label: "Analytics", desc: "Recorded activity and health", icon: <BarChart3 size={22} />, color: "var(--accent)" },
  { id: "Settings", label: "Settings", desc: "Appearance, tools, data", icon: <Settings2 size={22} />, color: "var(--accent)" },
];
const PREF_KEYS = ["ui.theme", "ui.nav_mode", "ui.motion", "ui.close_to_tray", "terminal.default_shell", "terminal.font_size", "notify.muted", "notify.toasts"];
const emptyStats: DashboardStats = { total: 0, active: 0, paused: 0, completed: 0, openTasks: 0, blockedTasks: 0, overdueTasks: 0, recentlyUpdated: [] };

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
  const [page, setPage] = useState<Page>("Overview");
  const [projects, setProjects] = useState<Project[]>([]);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [domains, setDomains] = useState<Domain[]>([]);
  const [stats, setStats] = useState<DashboardStats>(emptyStats);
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
      const [p, w, d, s, jobs] = await Promise.all([api.listProjects(), api.listWorkspaces(), api.listDomains(), api.dashboardStats(todayISO()), api.listJobs(null)]);
      setProjects(p); setWorkspaces(w); setDomains(d); setStats(s); setScheduled(jobs.filter(j => j.status === "scheduled").length); setError("");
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
    const un = listen<string>("navigate", ({ payload }) => { if (PAGES.includes(payload as Page)) { setPage(payload as Page); setSelected(null); setGateway(false); } });
    return () => { void un.then(f => f()); };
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
  const scopedStats: DashboardStats = { ...stats, total: scoped.length, active: scoped.filter(p => p.status === "active").length, paused: scoped.filter(p => p.status === "paused").length,
    completed: scoped.filter(p => p.status === "completed").length, recentlyUpdated: scoped.slice(0, 5) };
  const project = projects.find(p => p.id === selected?.id) ?? null;

  const go = useCallback((p: string) => { if (PAGES.includes(p as Page)) { setPage(p as Page); setSelected(null); } }, []);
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

  const nav = (p: Page, icon: React.ReactNode, label: string, count?: number) => (
    <button key={p} className={page === p && !project ? "nav-item active" : "nav-item"} aria-current={page === p && !project ? "page" : undefined} onClick={() => go(p)}>{icon} {label}{count !== undefined && <span className="nav-count">{count}</span>}</button>);
  const running = terms.filter(t => t.running).length;
  const theme = prefs?.["ui.theme"] || "dark";
  const projectTabs = (p: Project) => [
    { id: "terminal", label: "Terminal", render: () => <ProjectTerminals project={p} onError={onError} /> },
    { id: "git", label: "Git", render: () => <GitPanel project={p} onError={onError} onNotice={setNotice} /> },
    { id: "preview", label: "Preview", render: () => <ProjectPreviews project={p} onError={onError} onNotice={setNotice} /> },
  ];

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand"><div className="brand-mark"><Command size={19} /></div><div><strong>Project OS</strong><small>DEVELOPER COMMAND CENTER</small></div></div>
        <nav aria-label="Primary">
          {NAV.map(g => <div key={g.group}><div className="nav-group">{g.group}</div>{g.items.map(i => nav(i.id, i.icon, i.label, i.id === "Projects" ? scoped.length : undefined))}</div>)}
        </nav>
        <div className="sidebar-bottom">
          <div className="agent-card" aria-label="Background status">
            <strong><span className={`dot ${running ? "ok live" : ""}`} /> Background</strong>
            <span>{running} terminal{running === 1 ? "" : "s"} running</span>
            <span>{scheduled} scheduled prompt{scheduled === 1 ? "" : "s"} (Task Scheduler)</span>
          </div>
          <nav aria-label="Secondary" style={{ display: "grid", gap: 2 }}>
            <button className="nav-item" onClick={() => setGateway(true)}><DoorOpen size={16} /> Gateway <kbd>Ctrl G</kbd></button>
            {nav("Settings", <Settings2 size={16} />, "Settings")}
          </nav>
        </div>
      </aside>
      <main className="main">
        <header className="topbar">
          <div className="breadcrumb">
            <select className="ws-select" style={{ margin: 0 }} value={activeWs} onChange={e => switchWorkspace(e.target.value)} aria-label="Workspace">
              <option value="">All workspaces</option>{workspaces.map(w => <option key={w.id} value={w.id}>{w.name} ({w.projectCount})</option>)}
            </select>
            {project ? <span className="context-pill" title={project.primaryPath ?? ""}><Folder size={12} /><strong>{project.name}</strong></span> : <strong>{NAV.flatMap(g => g.items).find(i => i.id === page)?.label ?? page}</strong>}
          </div>
          <div className="top-actions">
            <button className="launcher" onClick={() => setPalette(true)} aria-label="Search and commands"><Search size={14} /> Search or run a command… <kbd>Ctrl K</kbd></button>
            <button className="primary-btn small" onClick={() => setModal({ project: null })}><Plus size={15} /> New project</button>
            <TimerPill projects={projects} onError={onError} onNotice={setNotice} version={timerVersion} />
            <button className="top-icon" aria-label="Terminals" title="Terminals (Ctrl+`)" onClick={() => setDockOpen(o => !o)}><SquareTerminal size={16} />{running > 0 && <span className="badge" style={{ background: "var(--ok)" }}>{running}</span>}</button>
            <NotificationCenter items={notifications.items} refresh={() => void notifications.poll()} onError={onError}
              onNavigate={t => t.startsWith("project:") ? openProject(t.slice(8)) : go(t === "Automations" ? "Scheduler" : t)} />
            <button className="top-icon" aria-label={`Switch to ${theme === "light" ? "dark" : "light"} theme`} onClick={() => void setPref("ui.theme", theme === "light" ? "dark" : "light").catch(e => setError(errorMessage(e)))}>{theme === "light" ? <Moon size={16} /> : <Sun size={16} />}</button>
          </div>
        </header>
        {error && <div className="error-banner" role="alert">{error}<button aria-label="Dismiss error" onClick={() => setError("")}><X size={14} /></button></div>}
        {notice && <div className="notice-banner" role="status">{notice}<button aria-label="Dismiss notice" onClick={() => setNotice("")}><X size={14} /></button></div>}
        <div className="main-scroll" key={`${entered}-${project ? "p" : page}`} >
          <div className={entered ? "page-enter" : undefined}>
          {project
            ? <ProjectDetail key={project.id} project={project} initialTab={selected?.tab} workspaceName={workspaces.find(w => w.id === project.workspaceId)?.name ?? "No workspace"}
                onBack={() => setSelected(null)} onEdit={() => setModal({ project })} onChanged={refresh} onError={onError} extraTabs={projectTabs(project)}
                overviewExtra={(data, reload) => <><LaunchBar project={project} onError={onError} onNotice={setNotice} onTimer={() => void startTimer(project.id)} /><ProgressPanel project={project} progress={data.progress} onChanged={() => void reload()} onError={onError} /></>} />
            : page === "Overview" ? <CommandCenterPage stats={scopedStats} projects={scoped} openProject={openProject} go={go} onNew={() => setModal({ project: null })} onError={onError} resume={actions.resume} />
            : page === "Projects" ? <ProjectsPage projects={scoped} onOpen={id => openProject(id)} onNew={() => setModal({ project: null })} onDiscover={() => go("Discovery")} onChanged={refresh} onError={onError} />
            : page === "Previews" ? <PreviewsPage projects={scoped} onOpenProject={openProject} onError={onError} />
            : page === "Git" ? <GitPage projects={scoped} initialProjectId={null} onError={onError} onNotice={setNotice} />
            : page === "Scheduler" ? <AutomationsPage projects={projects} onError={onError} onNotice={setNotice} newJobAt={intent?.action === "new-job" ? intent.at : 0} />
            : page === "Tasks" ? <TasksNotesPage projects={scoped} intent={intent} onOpenProject={id => openProject(id)} onError={onError} onNotice={setNotice} />
            : page === "Calendar" ? <CalendarPage projects={scoped} onOpenProject={id => openProject(id)} onError={onError} />
            : page === "Analytics" ? <AnalyticsV2 projects={scoped} onOpenProject={id => openProject(id)} onError={onError} onNotice={setNotice} />
            : page === "Knowledge" ? <KnowledgePage projects={scoped} onOpenProject={id => openProject(id)} onError={onError} />
            : page === "Claude" ? <ClaudePage projects={projects} onError={onError} onNotice={setNotice} />
            : page === "Discovery" ? <Discovery workspaces={workspaces} activeWorkspaceId={activeWs || null} onAdded={refresh} onError={onError} />
            : <Settings workspaces={workspaces} domains={domains} prefs={prefs ?? {}} setPref={setPref} onChanged={refresh} onError={onError} onNotice={setNotice} onOpen={go} />}
          </div>
        </div>
        <TerminalDock projects={projects} contextProjectId={project?.id ?? null} defaultShell={defaultShell} open={dockOpen} setOpen={setDockOpen} onError={onError} />
      </main>
      {modal && <ProjectModal initial={modal.project} workspaces={workspaces} domains={domains} defaultWorkspaceId={activeWs || null} onClose={() => setModal(null)} onSave={save} />}
      {palette && <CommandPalette pages={PAGES.map(id => ({ id, label: NAV.flatMap(g => g.items).find(i => i.id === id)?.label ?? id, icon: NAV.flatMap(g => g.items).find(i => i.id === id)?.icon ?? <Settings2 size={15} /> }))}
        projects={scoped} contextProjectId={project?.id ?? null} actions={actions} onClose={() => setPalette(false)} />}
      {gateway && <Gateway portals={PORTALS} initial={project ? "Projects" : page} flat={document.documentElement.dataset.motion !== "full"}
        onEnter={id => { go(id); setGateway(false); setEntered(n => n + 1); }}
        onSidebar={() => { setGateway(false); if (prefs?.["ui.nav_mode"] === "gateway") void setPref("ui.nav_mode", "sidebar").then(() => setNotice("Sidebar navigation remembered. Reopen the gateway any time with Ctrl+G.")).catch(e => setError(errorMessage(e))); }} />}
      {loading && <div className="loading"><span /> Loading workspace…</div>}
    </div>
  );
}

/** Dashboard; its extra data (analytics, Git status of active repos) is only loaded while this page is open. */
function CommandCenterPage({ stats, projects, openProject, go, onNew, onError, resume }: { stats: DashboardStats; projects: Project[]; openProject: (id: string, tab?: string) => void; go: (p: string) => void; onNew: () => void; onError: (s: string) => void; resume: (projectId: string, sessionId: string) => void }) {
  const cc = useCommandCenter(projects, onError);
  return <Overview stats={stats} projects={projects} onOpen={p => openProject(p.id)} onOpenId={id => openProject(id)} onNew={onNew} onBrowse={() => go("Projects")} onError={onError}
    extraWidgets={[
      { id: "kpis", title: "Portfolio metrics", wide: true, first: true, render: () => <PortfolioKpis cc={cc} projects={projects} go={go} /> },
      { id: "actions", title: "Recommended actions", first: true, render: () => <RecommendedActions cc={cc} projects={projects} goProject={openProject} go={go} /> },
      { id: "feed", title: "Recent activity", first: true, render: () => <ActivityFeed cc={cc} projects={projects} goProject={openProject} resume={resume} /> },
      { id: "activity", title: "Engineering activity", render: () => <LiveActivityWidget projects={projects} onOpenId={id => openProject(id)} onError={onError} /> },
      { id: "intel", title: "Engineering intelligence", render: () => <InsightsWidget projects={projects} onOpenId={id => openProject(id)} onError={onError} /> },
      { id: "automation", title: "Automation", render: () => <ApprovalsWidget projects={projects} onOpenAutomations={() => go("Scheduler")} onError={onError} /> }]} />;
}
