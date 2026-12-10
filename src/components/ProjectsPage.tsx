import { useEffect, useMemo, useState } from "react";
import { Bot, Flag, Folder, Inbox as InboxIcon, LayoutGrid, List, Plus, Search, SquareKanban, Layers } from "lucide-react";
import { api, errorMessage } from "../api";
import type { Milestone, Project, ProjectStatus, Session } from "../types";
import { initials, timeAgo, toInput, todayISO } from "../lib";
import { Empty } from "./ui";

export const STATUS_LABEL: Record<ProjectStatus, string> = { planning: "Planning", active: "Active", paused: "On hold", completed: "Completed", archived: "Archived" };
const STATUSES = Object.keys(STATUS_LABEL) as ProjectStatus[];
const PRIO_RANK = { critical: 0, high: 1, medium: 2, low: 3 } as const;
type Sort = "updated" | "name" | "priority" | "target" | "progress";

export interface Filters { q: string; status: string; priority: string; type: string; stack: string; tag: string; sort: Sort }
/** Pure filtering/sorting used by the page (tested). */
export function applyFilters(projects: Project[], f: Filters, progress: Record<string, number | null> = {}): Project[] {
  const q = f.q.toLowerCase();
  const out = projects.filter(p =>
    (!q || [p.name, p.description, p.primaryPath ?? "", p.techStack, p.tags.join(" ")].join(" ").toLowerCase().includes(q)) &&
    (!f.status || p.status === f.status) && (!f.priority || p.priority === f.priority) && (!f.type || p.projectType === f.type) &&
    (!f.stack || p.techStack.toLowerCase().includes(f.stack.toLowerCase())) && (!f.tag || p.tags.includes(f.tag)));
  const cmp: Record<Sort, (a: Project, b: Project) => number> = {
    updated: (a, b) => b.updatedAt - a.updatedAt, name: (a, b) => a.name.localeCompare(b.name),
    priority: (a, b) => PRIO_RANK[a.priority] - PRIO_RANK[b.priority],
    target: (a, b) => (a.targetDate ?? "9999").localeCompare(b.targetDate ?? "9999"),
    progress: (a, b) => (progress[b.id] ?? -1) - (progress[a.id] ?? -1),
  };
  return [...out].sort(cmp[f.sort]);
}

interface Extra { progress: Record<string, number | null>; nextMilestone: Record<string, Milestone>; session: Record<string, Session> }

function Card({ p, x, onOpen }: { p: Project; x: Extra; onOpen: () => void }) {
  const pr = x.progress[p.id]; const m = x.nextMilestone[p.id]; const s = x.session[p.id];
  const overdue = p.targetDate && p.targetDate < todayISO() && p.status !== "completed";
  return (
    <button className="project-card" onClick={onOpen}>
      <div className="card-top"><div className="project-avatar">{initials(p.name)}</div><div className="btn-row"><span className={`prio ${p.priority}`}>{p.priority}</span><span className={`status-pill ${p.status}`}>{STATUS_LABEL[p.status]}</span></div></div>
      <h3>{p.name}</h3><p>{p.description || "No description"}</p>
      {p.techStack && <div className="card-stack">{p.techStack.split(/[,;]/).filter(Boolean).slice(0, 4).map(t => <span key={t} className="chip">{t.trim()}</span>)}</div>}
      <div className="btn-row" style={{ marginBottom: 10 }}><div className="mini-progress" style={{ flex: 1 }}><i style={{ width: `${pr ?? 0}%` }} /></div><small className="hint">{pr === null || pr === undefined ? "No data" : `${Math.round(pr)}%`}</small></div>
      <div className="card-meta">
        <span title="Next milestone"><Flag size={11} />{m ? `${m.title}${m.dueDate ? ` · ${m.dueDate}` : ""}` : "No open milestone"}</span>
        <span title="Latest Claude session"><Bot size={11} />{s?.endedAt ? timeAgo(s.endedAt) : "—"}</span>
      </div>
      <div className="card-meta" style={{ borderTop: 0, paddingTop: 6 }}><span>Updated {timeAgo(p.updatedAt)}</span>{overdue && <span style={{ color: "var(--bad)" }}>Past target {p.targetDate}</span>}</div>
    </button>
  );
}

export function ProjectsPage({ projects, inboxCount, onOpen, onNew, onDiscover, onDepth, onChanged, onError }: { projects: Project[]; inboxCount: number; onOpen: (id: string) => void; onNew: () => void; onDiscover: () => void; onDepth: () => void; onChanged: () => void; onError: (s: string) => void }) {
  const [view, setView] = useState<"grid" | "list" | "kanban">(() => { try { const v = localStorage.getItem("projects.layout"); return v === "list" || v === "kanban" ? v : "grid"; } catch { return "grid"; } });
  const [f, setF] = useState<Filters>({ q: "", status: "", priority: "", type: "", stack: "", tag: "", sort: "updated" });
  const [x, setX] = useState<Extra>({ progress: {}, nextMilestone: {}, session: {} });
  const [drop, setDrop] = useState<string | null>(null);
  useEffect(() => { try { localStorage.setItem("projects.layout", view); } catch { /* unavailable */ } }, [view]);
  useEffect(() => {
    let live = true; // the project list can change while this loads; only the newest answer is used
    const t = todayISO();
    Promise.all([api.analytics(t, t, null), api.listMilestones(null), api.listSessions(null)]).then(([a, ms, ss]) => {
      if (!live) return;
      const nextMilestone: Record<string, Milestone> = {};
      for (const m of ms.filter(m => !m.completedAt).sort((a, b) => (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999"))) nextMilestone[m.projectId] ??= m;
      const session: Record<string, Session> = {};
      for (const s of ss) { const pid = s.links.find(l => l.status === "confirmed")?.projectId; if (pid && !session[pid]) session[pid] = s; }
      setX({ progress: Object.fromEntries(a.projects.map(p => [p.projectId, p.progress])), nextMilestone, session });
    }).catch(e => { if (live) onError(errorMessage(e)); });
    return () => { live = false; };
  }, [projects, onError]);
  const shown = useMemo(() => applyFilters(projects, f, x.progress), [projects, f, x.progress]);
  const tags = [...new Set(projects.flatMap(p => p.tags))].sort();
  const types = [...new Set(projects.map(p => p.projectType))].sort();
  const move = (id: string, status: ProjectStatus) => {
    const p = projects.find(q => q.id === id);
    if (p && p.status !== status) api.updateProject(p.id, { ...toInput(p), status }).then(onChanged).catch(e => onError(errorMessage(e)));
  };
  const sel = (k: keyof Filters, label: string, opts: [string, string][]) => <select aria-label={label} value={f[k]} onChange={e => setF({ ...f, [k]: e.target.value })}><option value="">{label}</option>{opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>;

  return (
    <div className="page-wrap">
      <div className="page-heading"><div><div className="eyebrow">PORTFOLIO</div><h1>Projects</h1><p>Status is your call; progress is calculated from tasks and milestones.</p></div>
        <div className="btn-row"><button className="secondary-btn" onClick={onDepth}><Layers size={15} /> Depth view</button><button className={inboxCount ? "primary-btn" : "secondary-btn"} onClick={onDiscover} title="Project folders found on your drives"><InboxIcon size={15} /> Inbox{inboxCount ? ` (${inboxCount})` : ""}</button><button className="primary-btn" onClick={onNew}><Plus size={16} /> New project</button></div></div>
      <div className="toolbar-row">
        <div className="search-box" style={{ minWidth: 220 }}><Search size={15} /><input value={f.q} onChange={e => setF({ ...f, q: e.target.value })} placeholder="Search name, tag, stack, folder…" aria-label="Filter projects" /></div>
        {sel("status", "Any status", STATUSES.map(s => [s, STATUS_LABEL[s]]))}
        {sel("priority", "Any priority", ["critical", "high", "medium", "low"].map(p => [p, p]))}
        {sel("type", "Any category", types.map(t => [t, t]))}
        {tags.length > 0 && sel("tag", "Any tag", tags.map(t => [t, t]))}
        <input className="filter-input" style={{ width: 120 }} value={f.stack} onChange={e => setF({ ...f, stack: e.target.value })} placeholder="Stack (e.g. rust)" aria-label="Technology filter" />
        <select aria-label="Sort" value={f.sort} onChange={e => setF({ ...f, sort: e.target.value as Sort })}><option value="updated">Recently updated</option><option value="name">Name</option><option value="priority">Priority</option><option value="target">Target date</option><option value="progress">Progress</option></select>
        <div className="segmented" role="radiogroup" aria-label="View" style={{ marginLeft: "auto" }}>
          {([["grid", LayoutGrid], ["list", List], ["kanban", SquareKanban]] as const).map(([v, I]) => <button key={v} role="radio" aria-checked={view === v} aria-label={`${v} view`} onClick={() => setView(v)}><I size={13} /></button>)}</div>
        <span className="result-count">{shown.length} PROJECTS</span>
      </div>
      {projects.length === 0 ? <Empty icon={<Folder size={20} />} title="No projects yet" body={inboxCount ? "Your drives were scanned. Review the folders that were found and add the real projects." : "Your drives are scanned automatically; found folders appear in the inbox. You can also create a project by hand."}><button className="primary-btn small" onClick={onNew}><Plus size={14} /> New project</button><button className="secondary-btn small" onClick={onDiscover}>Review found folders{inboxCount ? ` (${inboxCount})` : ""}</button></Empty>
        : shown.length === 0 ? <Empty icon={<Search size={20} />} title="No matching projects" body="Clear a filter or change the workspace." />
        : view === "grid" ? <div className="project-grid three">{shown.map(p => <Card key={p.id} p={p} x={x} onOpen={() => onOpen(p.id)} />)}</div>
        : view === "list" ? <div className="panel" style={{ padding: 0 }}><table className="data-table"><thead><tr><th>Project</th><th>Status</th><th>Priority</th><th>Progress</th><th>Stack</th><th>Target</th><th>Next milestone</th><th>Updated</th></tr></thead><tbody>
            {shown.map(p => <tr key={p.id} className="clickable" onClick={() => onOpen(p.id)}><td><button className="link-btn" onClick={e => { e.stopPropagation(); onOpen(p.id); }}><strong>{p.name}</strong></button><div className="hint mono">{p.primaryPath ?? "no folder"}</div></td>
              <td><span className={`status-pill ${p.status}`}>{STATUS_LABEL[p.status]}</span></td><td><span className={`prio ${p.priority}`}>{p.priority}</span></td>
              <td>{x.progress[p.id] == null ? <span className="hint">No data</span> : `${Math.round(x.progress[p.id]!)}%`}</td><td className="hint">{p.techStack}</td><td>{p.targetDate ?? "—"}</td>
              <td className="hint">{x.nextMilestone[p.id]?.title ?? "—"}</td><td className="hint">{timeAgo(p.updatedAt)}</td></tr>)}
          </tbody></table></div>
        : <div className="kanban">{STATUSES.map(s => (
            <div key={s} className={`kanban-col${drop === s ? " drop" : ""}`} onDragOver={e => { e.preventDefault(); setDrop(s); }} onDragLeave={() => setDrop(null)} onDrop={e => { setDrop(null); move(e.dataTransfer.getData("text/plain"), s); }}>
              <header>{STATUS_LABEL[s]}<span>{shown.filter(p => p.status === s).length}</span></header>
              {shown.filter(p => p.status === s).map(p => <div key={p.id} className="kanban-card" draggable onDragStart={e => e.dataTransfer.setData("text/plain", p.id)}>
                <button className="link-btn" style={{ marginBottom: 6, display: "block" }} onClick={() => onOpen(p.id)}>{p.name}</button><div className="btn-row"><span className={`prio ${p.priority}`}>{p.priority}</span><div className="mini-progress" style={{ flex: 1 }}><i style={{ width: `${x.progress[p.id] ?? 0}%` }} /></div></div>
                {/* Keyboard alternative to drag and drop */}
                <select aria-label={`Status of ${p.name}`} value={p.status} onChange={e => move(p.id, e.target.value as ProjectStatus)} style={{ marginTop: 8, width: "100%" }} className="filter-input">{STATUSES.map(o => <option key={o} value={o}>{STATUS_LABEL[o]}</option>)}</select>
              </div>)}
            </div>))}</div>}
    </div>
  );
}
