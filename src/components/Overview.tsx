import { Activity, AlertTriangle, ArrowUpRight, Check, ChevronRight, CircleDot, Clock3, Folder, ListChecks, Plus, Target } from "lucide-react";
import type { DashboardStats, Project } from "../types";
import { formatDate, initials } from "../lib";

interface Props { stats: DashboardStats; projects: Project[]; onOpen: (p: Project) => void; onNew: () => void; onBrowse: () => void }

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

export function Overview({ stats, projects, onOpen, onNew, onBrowse }: Props) {
  const active = projects.filter(p => p.status === "active").slice(0, 4);
  return (
    <div className="page-wrap">
      <div className="page-heading">
        <div><div className="eyebrow">COMMAND CENTER</div><h1>Portfolio overview</h1><p>Only facts recorded in Project OS are shown here.</p></div>
        <button className="primary-btn" onClick={onNew}><Plus size={17} /> Create project</button>
      </div>
      <div className="stats-grid">
        <Stat icon={<Folder size={17} />} label="Total projects" value={stats.total} note="In this workspace view" color="violet" />
        <Stat icon={<CircleDot size={17} />} label="Active" value={stats.active} note="Currently in motion" color="green" />
        <Stat icon={<Clock3 size={17} />} label="Paused" value={stats.paused} note="Waiting to resume" color="amber" />
        <Stat icon={<Check size={17} />} label="Completed" value={stats.completed} note="Finished projects" color="blue" />
      </div>
      <div className="section-row"><div><h2>Active projects</h2><p>The work currently moving forward.</p></div><button className="text-btn" onClick={onBrowse}>View all projects <ArrowUpRight size={15} /></button></div>
      {active.length
        ? <div className="project-grid">{active.map(p => <ProjectCard key={p.id} project={p} onClick={() => onOpen(p)} />)}</div>
        : <div className="empty-state"><div className="empty-icon"><Target size={23} /></div><h3>Your next project starts here</h3><p>Create a project manually or discover existing folders from your development workspace.</p><div className="empty-actions"><button className="primary-btn" onClick={onNew}><Plus size={16} /> Create project</button><button className="secondary-btn" onClick={onBrowse}>Browse projects</button></div></div>}
      <div className="bottom-grid">
        <div className="panel">
          <div className="panel-heading"><div><h3>Recently updated</h3><p>Latest project activity</p></div><Activity size={17} /></div>
          {stats.recentlyUpdated.length
            ? stats.recentlyUpdated.map(p => <button className="recent-row" key={p.id} onClick={() => onOpen(p)}><div className="mini-avatar">{initials(p.name)}</div><div className="recent-info"><strong>{p.name}</strong><small>{p.primaryPath ?? "No local folder linked"}</small></div><span className="recent-date">{formatDate(p.updatedAt)}</span><ChevronRight size={15} /></button>)
            : <div className="panel-empty">Project activity will appear here.</div>}
        </div>
        <div className="panel">
          <div className="panel-heading"><div><h3>Task attention</h3><p>Across all projects</p></div><ListChecks size={17} /></div>
          <div className="attn-row"><span>Open tasks</span><strong>{stats.openTasks}</strong></div>
          <div className="attn-row"><span><AlertTriangle size={13} /> Blocked</span><strong className={stats.blockedTasks ? "warn" : ""}>{stats.blockedTasks}</strong></div>
          <div className="attn-row"><span><Clock3 size={13} /> Overdue</span><strong className={stats.overdueTasks ? "warn" : ""}>{stats.overdueTasks}</strong></div>
          <div className="focus-note">Health scores, recommendations and live Claude Code activity are not shown until their data sources exist (Stages 2–4).</div>
        </div>
      </div>
    </div>
  );
}
