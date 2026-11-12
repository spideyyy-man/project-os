import { useEffect, useState } from "react";
import { Bot, CheckCircle2, GitCommit, Lightbulb, Play, Zap } from "lucide-react";
import { api, errorMessage } from "../api";
import type { Analytics, Execution, Job, Milestone, Project, RepoStatus, Session, Task } from "../types";
import { formatMinutes, timeAgo, todayISO } from "../lib";
import { Kpi } from "./ui";

const shift = (day: string, n: number) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

export interface Action { id: string; title: string; why: string; severity: "high" | "medium" | "low"; go: () => void }
interface Inputs { projects: Project[]; tasks: Task[]; milestones: Milestone[]; execs: Execution[]; jobs: Job[]; git: Record<string, RepoStatus>; lastActivity: Record<string, number>; today: string }

/** Recommendations from recorded data only; each one states the fact that triggered it (pure, tested). */
export function recommend(i: Inputs, go: { project: (id: string, tab?: string) => void; page: (p: string) => void }): Action[] {
  const out: Action[] = [];
  const name = (id: string) => i.projects.find(p => p.id === id)?.name ?? "a project";
  const soon = shift(i.today, 7);
  for (const p of i.projects.filter(p => (p.status === "active" || p.status === "planning") && p.targetDate)) {
    if (p.targetDate! < i.today) out.push({ id: `late-${p.id}`, severity: "high", title: `${p.name} is past its target date`, why: `Target was ${p.targetDate}; status is still ${p.status}.`, go: () => go.project(p.id) });
    else if (p.targetDate! <= soon) out.push({ id: `soon-${p.id}`, severity: "medium", title: `${p.name} is due ${p.targetDate}`, why: "Target date is within 7 days.", go: () => go.project(p.id) });
  }
  for (const p of i.projects.filter(p => p.status === "active")) {
    const last = i.lastActivity[p.id] ?? p.updatedAt;
    const days = Math.floor((Date.now() / 1000 - last) / 86400);
    if (days >= 14) out.push({ id: `idle-${p.id}`, severity: "low", title: `No activity on ${p.name} for ${days} days`, why: "No task, commit or project change recorded in two weeks. Pause it, or pick it back up.", go: () => go.project(p.id) });
  }
  const failed = i.execs.filter(x => x.status === "failed" && x.createdAt > Date.now() / 1000 - 7 * 86400);
  if (failed.length) out.push({ id: "failed", severity: "high", title: `${failed.length} scheduled prompt run(s) failed this week`, why: `Latest: “${i.jobs.find(j => j.id === failed[0].jobId)?.name ?? "job"}” — ${failed[0].error.slice(0, 80) || "non-zero exit"}`, go: () => go.page("Scheduler") });
  const waiting = i.execs.filter(x => x.status === "pending_approval" || x.status === "awaiting_approval");
  if (waiting.length) out.push({ id: "approvals", severity: "medium", title: `${waiting.length} prompt run(s) waiting for your approval`, why: "Runs that may edit files, or results that need review, wait until you decide.", go: () => go.page("Scheduler") });
  for (const [pid, s] of Object.entries(i.git)) {
    const c = s.files.filter(f => f.conflict).length;
    if (c) out.push({ id: `conf-${pid}`, severity: "high", title: `Unresolved Git conflicts in ${name(pid)}`, why: `${c} conflicted file(s)${s.merging ? " during a merge" : ""}.`, go: () => go.project(pid, "git") });
    else if (s.files.length >= 15) out.push({ id: `dirty-${pid}`, severity: "low", title: `${s.files.length} uncommitted changes in ${name(pid)}`, why: "Large uncommitted work is easy to lose; consider committing.", go: () => go.project(pid, "git") });
  }
  const overdue = i.tasks.filter(t => t.dueDate && t.dueDate < i.today && t.status !== "completed" && t.status !== "cancelled");
  if (overdue.length) out.push({ id: "overdue", severity: "medium", title: `${overdue.length} overdue task(s)`, why: `Oldest due ${overdue.map(t => t.dueDate!).sort()[0]}.`, go: () => go.page("Tasks") });
  for (const m of i.milestones.filter(m => !m.completedAt && m.dueDate && m.dueDate < i.today))
    out.push({ id: `ms-${m.id}`, severity: "medium", title: `Milestone “${m.title}” is overdue`, why: `Due ${m.dueDate} in ${name(m.projectId)} and not confirmed complete.`, go: () => go.project(m.projectId, "roadmap") });
  const rank = { high: 0, medium: 1, low: 2 };
  return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
}

export function useCommandCenter(projects: Project[], onError: (s: string) => void) {
  const [state, setState] = useState<{ a: Analytics; tasks: Task[]; milestones: Milestone[]; execs: Execution[]; jobs: Job[]; sessions: Session[] } | null>(null);
  const [git, setGit] = useState<Record<string, RepoStatus>>({});
  const today = todayISO();
  useEffect(() => {
    Promise.all([api.analytics(shift(today, -6), today, null), api.listAllTasks(), api.listMilestones(null), api.listExecutions(null), api.listJobs(null), api.listSessions(null)])
      .then(([a, tasks, milestones, execs, jobs, sessions]) => setState({ a, tasks, milestones, execs, jobs, sessions })).catch(e => onError(errorMessage(e)));
    let alive = true;
    (async () => { for (const p of projects.filter(p => p.status === "active" && p.primaryPath).slice(0, 12)) { const s = await api.gitStatus(p.id).catch(() => null); if (!alive) return; if (s) setGit(g => ({ ...g, [p.id]: s })); } })();
    return () => { alive = false; };
  }, [projects, today, onError]);
  return { state, git, today };
}

type CC = ReturnType<typeof useCommandCenter>;

export function PortfolioKpis({ cc, projects, go }: { cc: CC; projects: Project[]; go: (page: string) => void }) {
  const s = cc.state;
  const by = (st: string) => projects.filter(p => p.status === st).length;
  const delayed = projects.filter(p => (p.status === "active" || p.status === "planning") && p.targetDate && p.targetDate < cc.today).length;
  const progress = s?.a.projects.filter(p => p.progress !== null && projects.some(x => x.id === p.projectId)) ?? [];
  const avg = progress.length ? progress.reduce((a, p) => a + (p.progress ?? 0), 0) / progress.length : null;
  const sum = (k: "tasksCompleted" | "commits" | "claudeSessions" | "measuredMinutes" | "manualMinutes") => s?.a.days.reduce((a, d) => a + d[k], 0) ?? 0;
  const deadlines = projects.filter(p => p.targetDate && p.targetDate >= cc.today && p.targetDate <= shift(cc.today, 14)).length + (s?.milestones.filter(m => !m.completedAt && m.dueDate && m.dueDate >= cc.today && m.dueDate <= shift(cc.today, 14)).length ?? 0);
  return (
    <div className="kpi-grid" style={{ marginBottom: 0 }}>
      <Kpi label="Projects" value={projects.length} sub={`${by("planning")} planning`} onClick={() => go("Projects")} />
      <Kpi label="Active" value={by("active")} tone="ok" onClick={() => go("Projects")} />
      <Kpi label="On hold" value={by("paused")} onClick={() => go("Projects")} />
      <Kpi label="Completed" value={by("completed")} onClick={() => go("Projects")} />
      <Kpi label="Delayed" value={delayed} tone={delayed ? "bad" : undefined} sub="past target date" onClick={() => go("Projects")} />
      <Kpi label="Avg. progress" value={avg === null ? "No data" : `${Math.round(avg)}%`} sub={`${progress.length} with measurable work`} onClick={() => go("Analytics")} />
      <Kpi label="Tasks done (7d)" value={sum("tasksCompleted")} onClick={() => go("Tasks")} />
      <Kpi label="Deadlines (14d)" value={deadlines} tone={deadlines ? "warn" : undefined} onClick={() => go("Calendar")} />
      <Kpi label="Dev time (7d)" value={formatMinutes(sum("measuredMinutes") + sum("manualMinutes"))} sub="measured + manual" onClick={() => go("Analytics")} />
      <Kpi label="Commits (7d)" value={sum("commits")} onClick={() => go("Git")} />
      <Kpi label="Claude sessions (7d)" value={sum("claudeSessions")} onClick={() => go("Claude")} />
    </div>
  );
}

export function RecommendedActions({ cc, projects, goProject, go }: { cc: CC; projects: Project[]; goProject: (id: string, tab?: string) => void; go: (p: string) => void }) {
  if (!cc.state) return <div className="panel"><div className="skeleton" /><div className="skeleton" /></div>;
  const last: Record<string, number> = {};
  for (const t of cc.state.tasks) last[t.projectId] = Math.max(last[t.projectId] ?? 0, t.updatedAt);
  const actions = recommend({ projects, tasks: cc.state.tasks, milestones: cc.state.milestones, execs: cc.state.execs, jobs: cc.state.jobs, git: cc.git, lastActivity: last, today: cc.today }, { project: goProject, page: go });
  return (
    <div className="panel">
      <div className="panel-heading"><div><h3>Recommended actions</h3><p>Each one says why it is here</p></div><Lightbulb size={17} /></div>
      {actions.length === 0 ? <div className="panel-empty">Nothing needs attention: no late deadlines, failed prompts, conflicts or overdue work.</div>
        : actions.slice(0, 8).map(a => <button key={a.id} className="rec-row" onClick={a.go}><span className={`sev sev-${a.severity}`}>{a.severity}</span><div><strong>{a.title}</strong><small className="reasons">{a.why}</small></div></button>)}
    </div>
  );
}

export function ActivityFeed({ cc, projects, goProject, resume }: { cc: CC; projects: Project[]; goProject: (id: string, tab?: string) => void; resume: (projectId: string, sessionId: string) => void }) {
  const [commits, setCommits] = useState<[string, { hash: string; subject: string; committedAt: number; author: string }][]>([]);
  useEffect(() => { api.listCommits(null, 8).then(setCommits).catch(() => undefined); }, []);
  const name = (id: string | null) => projects.find(p => p.id === id)?.name ?? "";
  const s = cc.state;
  type Row = { at: number; icon: React.ReactNode; title: string; sub: string; onClick: () => void; action?: React.ReactNode };
  const rows: Row[] = [
    ...commits.map(([pid, c]) => ({ at: c.committedAt, icon: <GitCommit size={14} />, title: c.subject, sub: `${name(pid)} · ${c.author}`, onClick: () => goProject(pid, "git") })),
    ...(s?.sessions.slice(0, 8) ?? []).map(x => { const pid = x.links.find(l => l.status === "confirmed")?.projectId ?? null;
      return { at: x.endedAt ?? x.startedAt ?? 0, icon: <Bot size={14} />, title: (x.summary || x.firstPrompt || "Claude session").slice(0, 80), sub: `${pid ? name(pid) : "unlinked"} · Claude session`, onClick: () => pid && goProject(pid),
        action: pid ? <span role="button" tabIndex={0} className="secondary-btn tiny" onClick={e => { e.stopPropagation(); resume(pid, x.id); }}><Play size={11} /> Resume</span> : undefined }; }),
    ...(s?.tasks.filter(t => t.completedAt).sort((a, b) => b.completedAt! - a.completedAt!).slice(0, 8) ?? []).map(t => ({ at: t.completedAt!, icon: <CheckCircle2 size={14} />, title: t.title, sub: `${name(t.projectId)} · task completed`, onClick: () => goProject(t.projectId, "tasks") })),
    ...(s?.execs.slice(0, 6) ?? []).map(x => ({ at: x.endedAt ?? x.createdAt, icon: <Zap size={14} />, title: `${s?.jobs.find(j => j.id === x.jobId)?.name ?? "Prompt"} · ${x.status.replace("_", " ")}`, sub: `${name(s?.jobs.find(j => j.id === x.jobId)?.projectId ?? null)} · scheduled prompt`, onClick: () => goProject(s?.jobs.find(j => j.id === x.jobId)?.projectId ?? "") })),
  ].sort((a, b) => b.at - a.at).slice(0, 14);
  return (
    <div className="panel">
      <div className="panel-heading"><div><h3>Recent activity</h3><p>Commits, Claude sessions, completed tasks and prompt runs</p></div></div>
      {rows.length === 0 ? <div className="panel-empty">Nothing recorded yet. Sync Git, discover Claude sessions or complete a task.</div>
        : rows.map((r, i) => <button key={i} className="recent-row" onClick={r.onClick}>{r.icon}<div className="recent-info"><strong>{r.title}</strong><small>{r.sub}</small></div>{r.action}<span className="recent-date">{r.at ? timeAgo(r.at) : ""}</span></button>)}
    </div>
  );
}
