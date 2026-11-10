import { useCallback, useEffect, useMemo, useState } from "react";
import { BarChart3, BookOpen, Bot, CalendarDays, CalendarClock, ChevronRight, Command, Folder, FolderSearch, LayoutDashboard, ListChecks, Plus, Search, Settings2, X } from "lucide-react";
import { api, desktopAvailable, errorMessage } from "./api";
import type { DashboardStats, Domain, Project, ProjectInput, SearchHit, Workspace } from "./types";
import { todayISO } from "./lib";
import { Overview, ProjectCard } from "./components/Overview";
import { Discovery } from "./components/Discovery";
import { ProjectDetail } from "./components/ProjectDetail";
import { ProjectModal } from "./components/ProjectModal";
import { Settings } from "./components/Settings";
import { MyTasks } from "./components/MyTasks";
import { ClaudePage, LiveActivityWidget } from "./components/Engineering";
import { AnalyticsPage, InsightsWidget, KnowledgePage } from "./components/Intel";
import { ApprovalsWidget, AutomationsPage } from "./components/Automation";
import { CalendarPage } from "./components/CalendarPage";

type Page = "Overview" | "Projects" | "Tasks" | "Calendar" | "Claude" | "Automations" | "Knowledge" | "Analytics" | "Discovery" | "Settings";
const emptyStats: DashboardStats = { total: 0, active: 0, paused: 0, completed: 0, openTasks: 0, blockedTasks: 0, overdueTasks: 0, recentlyUpdated: [] };

export default function App() {
  const [page, setPage] = useState<Page>("Overview");
  const [projects, setProjects] = useState<Project[]>([]);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [domains, setDomains] = useState<Domain[]>([]);
  const [stats, setStats] = useState<DashboardStats>(emptyStats);
  const [workspaceId, setWorkspaceId] = useState<string>("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [globalQuery, setGlobalQuery] = useState("");
  const [modal, setModal] = useState<{ project: Project | null } | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    if (!desktopAvailable) { setLoading(false); return; }
    try {
      const [p, w, d, s] = await Promise.all([api.listProjects(), api.listWorkspaces(), api.listDomains(), api.dashboardStats(todayISO())]);
      setProjects(p); setWorkspaces(w); setDomains(d); setStats(s); setError("");
    } catch (e) { setError(errorMessage(e)); } finally { setLoading(false); }
  }, []);
  useEffect(() => { void refresh(); api.getSetting("ui.workspace").then(v => v && setWorkspaceId(v)).catch(() => undefined); }, [refresh]);

  useEffect(() => {
    if (!desktopAvailable || !globalQuery.trim()) { setHits([]); return; }
    const t = setTimeout(() => api.search(globalQuery).then(setHits).catch(e => setError(errorMessage(e))), 200);
    return () => clearTimeout(t);
  }, [globalQuery]);

  useEffect(() => { if (!notice) return; const t = setTimeout(() => setNotice(""), 4000); return () => clearTimeout(t); }, [notice]);

  // A saved workspace that no longer exists falls back to "all".
  const activeWs = workspaces.find(w => w.id === workspaceId)?.id ?? "";
  const scoped = useMemo(() => (activeWs ? projects.filter(p => p.workspaceId === activeWs) : projects), [projects, activeWs]);
  const filtered = useMemo(() => scoped.filter(p => [p.name, p.description, p.primaryPath ?? "", p.techStack, p.tags.join(" ")].join(" ").toLowerCase().includes(query.toLowerCase())), [scoped, query]);
  const scopedStats: DashboardStats = { ...stats, total: scoped.length, active: scoped.filter(p => p.status === "active").length, paused: scoped.filter(p => p.status === "paused").length,
    completed: scoped.filter(p => p.status === "completed").length, recentlyUpdated: scoped.slice(0, 5) };
  const selected = projects.find(p => p.id === selectedId) ?? null;

  const go = (p: Page) => { setPage(p); setSelectedId(null); };
  const switchWorkspace = (id: string) => { setWorkspaceId(id); setSelectedId(null); api.setSetting("ui.workspace", id).catch(() => undefined); };

  async function save(input: ProjectInput) {
    try {
      const saved = modal?.project ? await api.updateProject(modal.project.id, input) : await api.createProject(input);
      setModal(null); setNotice(modal?.project ? "Project updated" : "Project created"); setSelectedId(saved.id); await refresh();
    } catch (e) { throw e; } // the modal shows the message next to the form
  }

  if (!desktopAvailable) return (
    <div className="offline"><div className="offline-card">
      <div className="brand-mark"><Command size={22} /></div><h1>Project OS</h1>
      <p>The desktop backend is not connected. Run the Tauri application to access your local project database and folder scanner.</p>
      <code>npm run tauri dev</code><span>Browser preview is intentionally empty: no data is simulated.</span>
    </div></div>
  );

  const nav = (p: Page, icon: React.ReactNode, label: string, count?: number) => (
    <button className={page === p ? "nav-item active" : "nav-item"} aria-current={page === p ? "page" : undefined} onClick={() => go(p)}>{icon} {label}{count !== undefined && <span className="nav-count">{count}</span>}</button>
  );

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand"><div className="brand-mark"><Command size={19} /></div><div><strong>Project OS</strong><small>ENGINEERING WORKSPACE</small></div></div>
        <label className="workspace-label" htmlFor="ws">WORKSPACE</label>
        <select id="ws" className="ws-select" value={activeWs} onChange={e => switchWorkspace(e.target.value)}>
          <option value="">All workspaces</option>
          {workspaces.map(w => <option key={w.id} value={w.id}>{w.name} ({w.projectCount})</option>)}
        </select>
        <nav aria-label="Primary">
          {nav("Overview", <LayoutDashboard size={17} />, "Command Center")}
          {nav("Projects", <Folder size={17} />, "Projects", scoped.length)}
          {nav("Tasks", <ListChecks size={17} />, "My Tasks")}
          {nav("Calendar", <CalendarDays size={17} />, "Calendar")}
          {nav("Claude", <Bot size={17} />, "Claude Code")}
          {nav("Automations", <CalendarClock size={17} />, "Automations")}
          {nav("Knowledge", <BookOpen size={17} />, "Knowledge")}
          {nav("Analytics", <BarChart3 size={17} />, "Analytics")}
          {nav("Discovery", <FolderSearch size={17} />, "Discovery")}
          {nav("Settings", <Settings2 size={17} />, "Settings")}
        </nav>
        <div className="sidebar-bottom"><div className="storage-card"><strong>Local-first</strong><p>Your data stays on this computer in a SQLite database. Scans are read-only.</p><span className="local-status"><i /> LOCAL DATABASE</span></div></div>
      </aside>
      <main className="main">
        <header className="topbar">
          <div className="breadcrumb"><span>{workspaces.find(w => w.id === activeWs)?.name ?? "All workspaces"}</span><ChevronRight size={14} /><strong>{selected?.name ?? page}</strong></div>
          <div className="top-actions">
            <div className="global-search"><Search size={14} /><input value={globalQuery} onChange={e => setGlobalQuery(e.target.value)} placeholder="Search projects and tasks…" aria-label="Search projects and tasks" />
              {globalQuery.trim() && <div className="search-pop" role="listbox">
                {hits.length === 0 ? <div className="panel-empty">No results</div> : hits.map(h => (
                  <button key={`${h.kind}-${h.id}`} role="option" aria-selected={false} onClick={() => { setSelectedId(h.projectId); setGlobalQuery(""); }}><span className="tag">{h.kind}</span><strong>{h.title}</strong><small>{h.subtitle}</small></button>))}
              </div>}
            </div>
            <button className="primary-btn small" onClick={() => setModal({ project: null })}><Plus size={16} /> New project</button>
          </div>
        </header>
        {error && <div className="error-banner" role="alert">{error}<button aria-label="Dismiss error" onClick={() => setError("")}><X size={14} /></button></div>}
        {notice && <div className="notice-banner" role="status">{notice}<button aria-label="Dismiss notice" onClick={() => setNotice("")}><X size={14} /></button></div>}
        {selected
          ? <ProjectDetail key={selected.id} project={selected} workspaceName={workspaces.find(w => w.id === selected.workspaceId)?.name ?? "No workspace"} onBack={() => setSelectedId(null)} onEdit={() => setModal({ project: selected })} onChanged={refresh} onError={setError} />
          : page === "Overview" ? <Overview stats={scopedStats} projects={scoped} onOpen={p => setSelectedId(p.id)} onOpenId={setSelectedId} onNew={() => setModal({ project: null })} onBrowse={() => go("Projects")} onError={setError}
              extraWidgets={[{ id: "activity", title: "Engineering activity", render: () => <LiveActivityWidget projects={scoped} onOpenId={setSelectedId} onError={setError} /> },
                { id: "intel", title: "Engineering intelligence", render: () => <InsightsWidget projects={scoped} onOpenId={setSelectedId} onError={setError} /> },
                { id: "automation", title: "Automation", render: () => <ApprovalsWidget projects={scoped} onOpenAutomations={() => go("Automations")} onError={setError} /> }]} />
          : page === "Calendar" ? <CalendarPage projects={scoped} onOpenProject={setSelectedId} onError={setError} />
          : page === "Automations" ? <AutomationsPage projects={projects} onError={setError} onNotice={setNotice} />
          : page === "Knowledge" ? <KnowledgePage projects={scoped} onOpenProject={setSelectedId} onError={setError} />
          : page === "Analytics" ? <AnalyticsPage projects={scoped} onOpenProject={setSelectedId} onError={setError} />
          : page === "Claude" ? <ClaudePage projects={projects} onError={setError} onNotice={setNotice} />
          : page === "Tasks" ? <MyTasks projects={scoped} onOpenProject={setSelectedId} onError={setError} />
          : page === "Projects" ? (
            <div className="page-wrap">
              <div className="page-heading"><div><div className="eyebrow">PORTFOLIO</div><h1>Projects</h1><p>Everything you're building, organized and easy to resume.</p></div><button className="primary-btn" onClick={() => setModal({ project: null })}><Plus size={17} /> New project</button></div>
              <div className="toolbar"><div className="search-box"><Search size={16} /><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Filter by name, tag, stack or folder…" aria-label="Filter projects" /></div><span className="result-count">{filtered.length} PROJECTS</span></div>
              {filtered.length ? <div className="project-grid">{filtered.map(p => <ProjectCard key={p.id} project={p} onClick={() => setSelectedId(p.id)} />)}</div>
                : <div className="empty-state compact"><Folder size={24} /><h3>{projects.length ? "No matching projects" : "No projects yet"}</h3><p>{projects.length ? "Change the filter or workspace." : "Create a project or discover existing folders."}</p></div>}
            </div>)
          : page === "Discovery" ? <Discovery workspaces={workspaces} activeWorkspaceId={activeWs || null} onAdded={refresh} onError={setError} />
          : <Settings workspaces={workspaces} domains={domains} onChanged={refresh} onError={setError} onNotice={setNotice} />}
      </main>
      {modal && <ProjectModal initial={modal.project} workspaces={workspaces} domains={domains} defaultWorkspaceId={activeWs || null} onClose={() => setModal(null)} onSave={save} />}
      {loading && <div className="loading"><span /> Loading workspace…</div>}
    </div>
  );
}
