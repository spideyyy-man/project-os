import { useEffect, useState } from "react";
import { Activity, AlertTriangle, ArrowDown, ArrowUp, ArrowUpRight, Check, ChevronRight, CircleDot, Clock3, Compass, Eye, EyeOff, Flag, Folder, ListChecks, Plus, Settings2, Target, Timer } from "lucide-react";
import { api, errorMessage } from "../api";
import type { DashboardStats, Milestone, Project, Recommendation, TimeSummary } from "../types";
import { formatDate, formatMinutes, initials, todayISO, weekStart } from "../lib";

export interface Widget { id: string; title: string; render: () => React.ReactNode; wide?: boolean }
interface Props {
  stats: DashboardStats; projects: Project[]; onOpen: (p: Project) => void; onOpenId: (id: string) => void; onNew: () => void; onBrowse: () => void;
  onError: (s: string) => void; extraWidgets?: Widget[];
}
interface Layout { order: string[]; hidden: string[] }

function Stat({ icon, label, value, note, color }: { icon: React.ReactNode; label: string; value: number; note: string; color: string }) {
  return <div className="stat-card"><div className={`stat-icon ${color}`}>{icon}</div><span>{label}</span><strong>{value.toString().padStart(2, "0")}</strong><small>{note}</small></div>;
}

export function ProjectCard({ project: p, onClick }: { project: Project; onClick: () => void }) {
  return (
    <button className="project-card" onClick={onClick}>
      <div className="card-top"><div className="project-avatar">{initials(p.name)}</div><span className={`status-pill ${p.status}`}>{p.status}</span></div>
      <h3>{p.name}</h3>
      <p>{p.description || "No description added yet."}</p>
      {p.tags.length > 0 && <div className="tag-row">{p.tags.slice(0, 4).map(t => <span key={t} className="tag">{t}</span>)}</div>}
      <div className="card-meta"><span><Folder size={13} />{p.primaryPath ? p.primaryPath.split(/[\\/]/).slice(-2).join("/") : "No folder linked"}</span><ChevronRight size={15} /></div>
    </button>
  );
}

/** Pure: apply saved layout to the available widgets (unknown ids ignored, new widgets appended). */
export function arrangeWidgets<T extends { id: string }>(widgets: T[], layout: Layout): T[] {
  const byId = new Map(widgets.map(w => [w.id, w]));
  const ordered = layout.order.filter(id => byId.has(id)).map(id => byId.get(id)!);
  return [...ordered, ...widgets.filter(w => !layout.order.includes(w.id))];
}

export function Overview({ stats, projects, onOpen, onOpenId, onNew, onBrowse, onError, extraWidgets = [] }: Props) {
  const [recs, setRecs] = useState<Recommendation[]>([]);
  const [available, setAvailable] = useState("");
  const [week, setWeek] = useState<TimeSummary | null>(null);
  const [milestones, setMilestones] = useState<Milestone[]>([]);
  const [layout, setLayout] = useState<Layout>({ order: [], hidden: [] });
  const [customizing, setCustomizing] = useState(false);
  const today = todayISO();
  const scope = new Set(projects.map(p => p.id));

  useEffect(() => { api.getSetting("ui.dashboard").then(v => { if (v) setLayout(JSON.parse(v) as Layout); }).catch(() => undefined); }, []);
  useEffect(() => {
    Promise.all([api.recommend(today, available ? Number(available) : null), api.timeSummary(null, weekStart(today)), api.listMilestones(null)])
      .then(([r, w, m]) => { setRecs(r); setWeek(w); setMilestones(m); }).catch(e => onError(errorMessage(e)));
  }, [available, stats, today, onError]);
  const saveLayout = (l: Layout) => { setLayout(l); api.setSetting("ui.dashboard", JSON.stringify(l)).catch(e => onError(errorMessage(e))); };

  const active = projects.filter(p => p.status === "active").slice(0, 4);
  const openMs = milestones.filter(m => !m.completedAt && m.dueDate && scope.has(m.projectId));
  const overdueMs = openMs.filter(m => m.dueDate! < today);
  const upcomingMs = openMs.filter(m => m.dueDate! >= today).slice(0, 5);
  const projectName = (id: string) => projects.find(p => p.id === id)?.name ?? "";
  const scopedRecs = recs.filter(r => scope.has(r.task.projectId));

  const widgets: Widget[] = [
    { id: "portfolio", title: "Portfolio", wide: true, render: () => (
      <div className="stats-grid">
        <Stat icon={<Folder size={17} />} label="Total projects" value={stats.total} note="In this workspace view" color="violet" />
        <Stat icon={<CircleDot size={17} />} label="Active" value={stats.active} note="Currently in motion" color="green" />
        <Stat icon={<Clock3 size={17} />} label="Paused" value={stats.paused} note="Waiting to resume" color="amber" />
        <Stat icon={<Check size={17} />} label="Completed" value={stats.completed} note="Finished projects" color="blue" />
      </div>) },
    { id: "next", title: "Next recommended tasks", render: () => (
      <div className="panel">
        <div className="panel-heading"><div><h3>Next up</h3><p>Suggestions with reasons. Nothing is reordered for you.</p></div><Compass size={17} /></div>
        <label className="inline-select">I have <input type="number" min={5} step={15} value={available} onChange={e => setAvailable(e.target.value)} placeholder="any" aria-label="Available minutes" style={{ width: 70 }} /> minutes</label>
        {scopedRecs.length === 0 ? <div className="panel-empty">No actionable tasks (open, unblocked, dependencies met, in active projects).</div> : scopedRecs.map(r => (
          <button className="rec-row" key={r.task.id} onClick={() => onOpenId(r.task.projectId)}>
            <div><strong>{r.task.title}</strong><small>{r.projectName}</small><small className="reasons">{r.reasons.join(" · ")}</small></div>
            <span className="score" title="Score = sum of the listed reasons">{r.score}</span>
          </button>))}
      </div>) },
    { id: "attention", title: "Task attention", render: () => (
      <div className="panel">
        <div className="panel-heading"><div><h3>Task attention</h3><p>Across all workspaces</p></div><ListChecks size={17} /></div>
        <div className="attn-row"><span>Open tasks</span><strong>{stats.openTasks}</strong></div>
        <div className="attn-row"><span><AlertTriangle size={13} /> Blocked</span><strong className={stats.blockedTasks ? "warn" : ""}>{stats.blockedTasks}</strong></div>
        <div className="attn-row"><span><Clock3 size={13} /> Overdue</span><strong className={stats.overdueTasks ? "warn" : ""}>{stats.overdueTasks}</strong></div>
        <div className="attn-row"><span><Flag size={13} /> Overdue milestones</span><strong className={overdueMs.length ? "warn" : ""}>{overdueMs.length}</strong></div>
      </div>) },
    { id: "milestones", title: "Upcoming milestones", render: () => (
      <div className="panel">
        <div className="panel-heading"><div><h3>Upcoming milestones</h3><p>Open milestones with a date</p></div><Flag size={17} /></div>
        {[...overdueMs, ...upcomingMs].length === 0 ? <div className="panel-empty">No dated milestones.</div> : [...overdueMs, ...upcomingMs].map(m => (
          <button className="recent-row" key={m.id} onClick={() => onOpenId(m.projectId)}><div className="recent-info"><strong>{m.title}</strong><small>{projectName(m.projectId)}</small></div><span className={`recent-date${m.dueDate! < today ? " warn" : ""}`}>{m.dueDate}</span><ChevronRight size={15} /></button>))}
      </div>) },
    { id: "time", title: "Planned vs actual", render: () => (
      <div className="panel">
        <div className="panel-heading"><div><h3>This week</h3><p>Recorded work sessions only</p></div><Timer size={17} /></div>
        {week && (week.plannedMinutes || week.actualMinutes) ? <>
          <div className="attn-row"><span>Planned</span><strong>{formatMinutes(week.plannedMinutes)}</strong></div>
          <div className="attn-row"><span>Actual</span><strong>{formatMinutes(week.actualMinutes)}</strong></div>
          <div className="focus-bar" title="Actual as share of planned"><i style={{ width: `${week.plannedMinutes ? Math.min(100, week.actualMinutes / week.plannedMinutes * 100) : 0}%` }} /></div>
        </> : <div className="panel-empty">No work sessions recorded this week. Record time in a project's Time tab.</div>}
      </div>) },
    { id: "active", title: "Active projects", wide: true, render: () => (
      <div>
        <div className="section-row"><div><h2>Active projects</h2><p>The work currently moving forward.</p></div><button className="text-btn" onClick={onBrowse}>View all projects <ArrowUpRight size={15} /></button></div>
        {active.length
          ? <div className="project-grid">{active.map(p => <ProjectCard key={p.id} project={p} onClick={() => onOpen(p)} />)}</div>
          : <div className="empty-state"><div className="empty-icon"><Target size={23} /></div><h3>Your next project starts here</h3><p>Create a project manually or discover existing folders from your development workspace.</p><div className="empty-actions"><button className="primary-btn" onClick={onNew}><Plus size={16} /> Create project</button><button className="secondary-btn" onClick={onBrowse}>Browse projects</button></div></div>}
      </div>) },
    { id: "recent", title: "Recently updated", render: () => (
      <div className="panel">
        <div className="panel-heading"><div><h3>Recently updated</h3><p>Latest project activity</p></div><Activity size={17} /></div>
        {stats.recentlyUpdated.length
          ? stats.recentlyUpdated.map(p => <button className="recent-row" key={p.id} onClick={() => onOpen(p)}><div className="mini-avatar">{initials(p.name)}</div><div className="recent-info"><strong>{p.name}</strong><small>{p.primaryPath ?? "No local folder linked"}</small></div><span className="recent-date">{formatDate(p.updatedAt)}</span><ChevronRight size={15} /></button>)
          : <div className="panel-empty">Project activity will appear here.</div>}
      </div>) },
    ...extraWidgets,
  ];
  const arranged = arrangeWidgets(widgets, layout);
  const move = (id: string, d: number) => {
    const ids = arranged.map(w => w.id); const i = ids.indexOf(id); const j = i + d;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    saveLayout({ ...layout, order: ids });
  };
  const toggle = (id: string) => saveLayout({ ...layout, hidden: layout.hidden.includes(id) ? layout.hidden.filter(x => x !== id) : [...layout.hidden, id] });

  return (
    <div className="page-wrap">
      <div className="page-heading">
        <div><div className="eyebrow">COMMAND CENTER</div><h1>Engineering overview</h1><p>Only facts recorded in Project OS are shown here.</p></div>
        <div className="btn-row"><button className="secondary-btn" aria-pressed={customizing} onClick={() => setCustomizing(c => !c)}><Settings2 size={16} /> {customizing ? "Done" : "Customize"}</button><button className="primary-btn" onClick={onNew}><Plus size={17} /> Create project</button></div>
      </div>
      {customizing && <div className="panel customize-panel">
        <div className="panel-heading"><div><h3>Dashboard widgets</h3><p>Order and visibility are saved locally</p></div></div>
        {arranged.map((w, i) => (
          <div className="attn-row" key={w.id}><span>{w.title}</span><span className="row-actions">
            <button className="icon-btn" disabled={i === 0} aria-label={`Move ${w.title} up`} onClick={() => move(w.id, -1)}><ArrowUp size={14} /></button>
            <button className="icon-btn" disabled={i === arranged.length - 1} aria-label={`Move ${w.title} down`} onClick={() => move(w.id, 1)}><ArrowDown size={14} /></button>
            <button className="icon-btn" aria-label={`${layout.hidden.includes(w.id) ? "Show" : "Hide"} ${w.title}`} onClick={() => toggle(w.id)}>{layout.hidden.includes(w.id) ? <EyeOff size={14} /> : <Eye size={14} />}</button>
          </span></div>))}
        <button className="text-btn" onClick={() => saveLayout({ order: [], hidden: [] })}>Reset layout</button>
      </div>}
      <div className="widget-grid">
        {arranged.filter(w => !layout.hidden.includes(w.id)).map(w => <div key={w.id} className={w.wide ? "widget wide" : "widget"}>{w.render()}</div>)}
      </div>
    </div>
  );
}
