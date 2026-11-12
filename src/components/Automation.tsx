import { useCallback, useEffect, useState } from "react";
import { Ban, CalendarClock, Check, Pause, Play, Plus, RotateCcw, ShieldAlert, Trash2, X } from "lucide-react";
import { api, errorMessage } from "../api";
import type { Approval, AuditEntry, Execution, Job, JobInput, Policy, Project, Session } from "../types";
import { formatDate, timeAgo, todayISO } from "../lib";

type OnError = (s: string) => void;
const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const POLICY_HELP: Record<Policy, string> = {
  read_only: "Nothing executes. Jobs and history stay visible.",
  suggest_only: "Jobs can be drafted but never executed.",
  execute_approved: "Read-only (plan mode) jobs run; every result waits for your approval. File-editing jobs need approval before they run.",
  execute_low_risk: "Read-only jobs run and complete unless the job asks for review. File-editing jobs still need approval before they run.",
};
const scheduleText = (j: Job) => j.schedule === "manual" ? "manual only" : j.schedule === "once" ? `once on ${j.runDay} at ${j.runTime}` : j.schedule === "daily" ? `daily at ${j.runTime}` : `every ${WEEKDAYS[j.weekday ?? 0]} at ${j.runTime}`;

export function AutomationsPage({ projects, onError, onNotice, newJobAt = 0 }: { projects: Project[]; onError: OnError; onNotice: (s: string) => void; newJobAt?: number }) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [execs, setExecs] = useState<Execution[]>([]);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [policy, setPolicy] = useState<Policy>("execute_approved");
  const [tab, setTab] = useState<"jobs" | "approvals" | "history" | "audit">("jobs");
  const [editing, setEditing] = useState<{ id: string | null; input: JobInput } | null>(null);
  const [openExec, setOpenExec] = useState<number | null>(null);
  const withPath = projects.filter(p => p.primaryPath);

  const load = useCallback(() => Promise.all([api.listJobs(null), api.listExecutions(null), api.listApprovals(false), api.listAudit(), api.automationPolicy()])
    .then(([j, x, a, au, p]) => { setJobs(j); setExecs(x); setApprovals(a); setAudit(au); setPolicy(p as Policy); }).catch(e => onError(errorMessage(e))), [onError]);
  useEffect(() => { void load(); }, [load]);
  // While something runs in the background, refresh from the database every few seconds.
  const running = execs.some(x => x.status === "executing");
  useEffect(() => { if (!running) return; const t = setInterval(() => void load(), 3000); return () => clearInterval(t); }, [running, load]);

  const run = (fn: () => Promise<unknown>, ok?: string) => fn().then(() => { if (ok) onNotice(ok); return load(); }).catch(e => onError(errorMessage(e)));
  const jobName = (id: string) => jobs.find(j => j.id === id)?.name ?? "deleted job";
  const projectName = (id: string | null) => projects.find(p => p.id === id)?.name ?? "";
  const pending = approvals.filter(a => a.status === "pending");
  useEffect(() => { if (newJobAt && withPath.length) setEditing({ id: null, input: blank() }); }, [newJobAt]); // open the editor when asked from the command palette
  const blank = (): JobInput => ({ projectId: withPath[0]?.id ?? "", taskId: null, name: "", prompt: "", schedule: "manual", runDay: null, runTime: null, weekday: 0, permissionMode: "plan", requiresApproval: true, sessionId: null, maxRetries: 0 });

  return (
    <div className="page-wrap">
      <div className="page-heading">
        <div><div className="eyebrow">PROMPT SCHEDULER</div><h1>Scheduled prompts</h1><p>Runs <code>claude -p</code> in a project folder, as a new one-shot run or by resuming a session. Windows Task Scheduler keeps the schedule, so runs happen even when this window is closed.</p></div>
        <button className="primary-btn" disabled={!withPath.length} onClick={() => setEditing({ id: null, input: blank() })}><Plus size={16} /> New job</button>
      </div>
      <div className="panel policy-panel">
        <div className="panel-heading"><div><h3>Permission policy</h3><p>{POLICY_HELP[policy]}</p></div><ShieldAlert size={17} /></div>
        <div className="view-switch" role="radiogroup" aria-label="Automation policy">
          {(Object.keys(POLICY_HELP) as Policy[]).map(p => <button key={p} role="radio" aria-checked={policy === p} className={policy === p ? "active" : ""} onClick={() => run(() => api.setSetting("automation.permission", p), "Policy updated")}>{p.replace(/_/g, " ")}</button>)}
        </div>
      </div>
      <div className="tabs" role="tablist">
        {([["jobs", `Jobs (${jobs.length})`], ["approvals", `Approvals${pending.length ? ` (${pending.length})` : ""}`], ["history", "Run history"], ["audit", "Audit log"]] as const).map(([t, l]) =>
          <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "tab active" : "tab"} onClick={() => setTab(t)}>{l}</button>)}
      </div>

      {tab === "jobs" && (jobs.length === 0 ? <div className="empty-state compact"><CalendarClock size={24} /><h3>No jobs yet</h3><p>{withPath.length ? "Create a job to run a Claude prompt on demand or on a schedule." : "Link a local folder to a project first; jobs only run inside registered project folders."}</p></div> :
        <div className="panel">{jobs.map(j => {
          const last = execs.find(x => x.jobId === j.id);
          return (
            <div className="session-row" key={j.id}>
              <div className="session-main">
                <strong>{j.name} <span className={`status-pill job-${j.status}`}>{j.status}</span></strong>
                <small>{projectName(j.projectId)} · {scheduleText(j)} · {j.permissionMode === "plan" ? "read-only (plan mode)" : "may edit files"}{j.requiresApproval ? " · result review requested" : ""} · {j.sessionId ? `resumes session ${j.sessionId.slice(0, 8)}` : "new one-shot run"}{j.maxRetries ? ` · up to ${j.maxRetries} retr${j.maxRetries === 1 ? "y" : "ies"}` : ""}</small>
                <small className="prompt-preview">{j.prompt}</small>
                {last && <small>Last run #{last.id}: <span className={`xs xs-${last.status}`}>{last.status.replace("_", " ")}</span> {last.endedAt ? timeAgo(last.endedAt) : ""}</small>}
              </div>
              <div className="row-actions">
                <button className="primary-btn tiny" onClick={() => run(() => api.runJob(j.id), "Run requested")}><Play size={13} /> Run now</button>
                {j.schedule !== "manual" && (j.status === "scheduled"
                  ? <button className="secondary-btn tiny" onClick={() => run(() => api.pauseJob(j.id), "Schedule removed")}><Pause size={13} /> Pause</button>
                  : <button className="secondary-btn tiny" onClick={() => { if (window.confirm(`Register “${j.name}” with Windows Task Scheduler (${scheduleText(j)})?`)) void run(() => api.scheduleJob(j.id, todayISO()), "Scheduled with Task Scheduler"); }}><CalendarClock size={13} /> Schedule</button>)}
                <button className="secondary-btn tiny" onClick={() => setEditing({ id: j.id, input: { ...j } })}>Edit</button>
                <button className="icon-btn" aria-label={`Delete ${j.name}`} onClick={() => { if (window.confirm(`Delete job “${j.name}” and its run history?`)) void run(() => api.deleteJob(j.id), "Job deleted"); }}><Trash2 size={14} /></button>
              </div>
            </div>);
        })}</div>)}

      {tab === "approvals" && <ApprovalList approvals={approvals} execs={execs} jobName={jobName} projectName={projectName} onDecide={(id, ok, note) => run(() => api.decideApproval(id, ok, note), ok ? "Approved" : "Rejected")} />}

      {tab === "history" && <div className="panel">
        {execs.length === 0 && <div className="panel-empty">No runs yet.</div>}
        {execs.map(x => (
          <div className="exec-row" key={x.id}>
            <button className="exec-head" onClick={() => setOpenExec(openExec === x.id ? null : x.id)} aria-expanded={openExec === x.id}>
              <span className={`xs xs-${x.status}`}>{x.status.replace("_", " ")}</span><strong>#{x.id} {jobName(x.jobId)}</strong>
              <small>{x.trigger}{x.attempt > 1 ? ` · attempt ${x.attempt}` : ""} · {formatDate(x.createdAt)}{x.startedAt && x.endedAt ? ` · ${x.endedAt - x.startedAt}s` : ""}{x.exitCode !== null ? ` · exit ${x.exitCode}` : ""}</small>
            </button>
            <span className="row-actions">
              {(x.status === "executing" || x.status === "pending_approval") && <button className="secondary-btn tiny" onClick={() => run(() => api.cancelExecution(x.id), "Cancelled")}><Ban size={13} /> Cancel</button>}
              {["failed", "cancelled", "rejected"].includes(x.status) && <button className="secondary-btn tiny" onClick={() => run(() => api.retryExecution(x.id), "Retry requested")}><RotateCcw size={13} /> Retry</button>}
            </span>
            {openExec === x.id && <div className="exec-out">{x.error && <pre className="report err">{x.error}</pre>}<pre className="report">{x.output || (x.status === "executing" ? "Running…" : "No output")}</pre></div>}
          </div>))}
      </div>}

      {tab === "audit" && <div className="panel">
        {audit.length === 0 && <div className="panel-empty">No automation activity recorded.</div>}
        {audit.map(a => <div className="attn-row" key={a.id}><span><span className="tag">{a.actor}</span> {a.action} <small>{a.target}{a.detail ? ` · ${a.detail}` : ""}</small></span><small>{formatDate(a.createdAt)} {new Date(a.createdAt * 1000).toLocaleTimeString()}</small></div>)}
      </div>}

      {editing && <JobModal initial={editing.input} isNew={!editing.id} projects={withPath} onClose={() => setEditing(null)}
        onSave={input => (editing.id ? api.updateJob(editing.id, input) : api.createJob(input)).then(() => { setEditing(null); onNotice(editing.id ? "Job updated (back to draft)" : "Job created as draft"); return load(); })} />}
    </div>
  );
}

function ApprovalList({ approvals, execs, jobName, projectName, onDecide }: { approvals: Approval[]; execs: Execution[]; jobName: (id: string) => string; projectName: (id: string | null) => string; onDecide: (id: number, ok: boolean, note: string) => void }) {
  const [notes, setNotes] = useState<Record<number, string>>({});
  if (approvals.length === 0) return <div className="empty-state compact"><Check size={22} /><h3>Nothing to approve</h3><p>Runs that need your decision appear here.</p></div>;
  return <div className="panel">{approvals.map(a => {
    const x = execs.find(e => e.id === a.executionId);
    return (
      <div className="session-row" key={a.id}>
        <div className="session-main">
          <strong>{a.summary}</strong>
          <small>{a.kind === "run_job" ? "Permission to start" : "Result review"} · {projectName(a.projectId)} · {x ? jobName(x.jobId) : ""} · {formatDate(a.createdAt)} · {a.status}{a.note ? ` · “${a.note}”` : ""}</small>
          {a.kind === "job_result" && x && <pre className="report small-report">{x.output.slice(0, 4000) || "No output"}</pre>}
          {a.status === "pending" && <input className="full-input" placeholder="Optional note" value={notes[a.id] ?? ""} onChange={e => setNotes({ ...notes, [a.id]: e.target.value })} aria-label="Decision note" />}
        </div>
        {a.status === "pending" && <div className="row-actions">
          <button className="primary-btn tiny" onClick={() => onDecide(a.id, true, notes[a.id] ?? "")}><Check size={13} /> Approve</button>
          <button className="secondary-btn tiny" onClick={() => onDecide(a.id, false, notes[a.id] ?? "")}><X size={13} /> Reject</button>
        </div>}
      </div>);
  })}</div>;
}

function JobModal({ initial, isNew, projects, onClose, onSave }: { initial: JobInput; isNew: boolean; projects: Project[]; onClose: () => void; onSave: (i: JobInput) => Promise<unknown> }) {
  const [f, setF] = useState<JobInput>(initial);
  const [error, setError] = useState("");
  const submit = (e: React.FormEvent) => { e.preventDefault(); onSave(f).catch(err => setError(errorMessage(err))); };
  return (
    <div className="modal-backdrop" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <form className="modal wide" onSubmit={submit} aria-label="Job">
        <div className="modal-head"><div><div className="eyebrow">{isNew ? "NEW JOB" : "EDIT JOB"}</div><h2>{isNew ? "Schedule a Claude prompt" : "Edit job"}</h2></div><button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button></div>
        <div className="form-row">
          <label>Project<select value={f.projectId} onChange={e => setF({ ...f, projectId: e.target.value })}>{projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          <label>Name<input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} placeholder="Weekly dependency review" /></label>
        </div>
        <label>Prompt<textarea rows={5} value={f.prompt} onChange={e => setF({ ...f, prompt: e.target.value })} placeholder="Review open TODOs and summarise risks. Do not modify files." /></label>
        <div className="form-row three">
          <label>Schedule<select value={f.schedule} onChange={e => setF({ ...f, schedule: e.target.value as JobInput["schedule"] })}><option value="manual">Manual only</option><option value="once">Once</option><option value="daily">Daily</option><option value="weekly">Weekly</option></select></label>
          {f.schedule === "once" && <label>Day<input type="date" value={f.runDay ?? ""} onChange={e => setF({ ...f, runDay: e.target.value || null })} /></label>}
          {f.schedule === "weekly" && <label>Weekday<select value={f.weekday ?? 0} onChange={e => setF({ ...f, weekday: Number(e.target.value) })}>{WEEKDAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select></label>}
          {f.schedule !== "manual" && <label>Time<input type="time" value={f.runTime ?? ""} onChange={e => setF({ ...f, runTime: e.target.value || null })} /></label>}
        </div>
        <ExecutionMode f={f} setF={setF} />
        <div className="form-row">
          <label>Claude permissions<select value={f.permissionMode} onChange={e => setF({ ...f, permissionMode: e.target.value as JobInput["permissionMode"] })}><option value="plan">Read-only (plan mode)</option><option value="acceptEdits">May edit files (always needs approval to run)</option></select></label>
          <label className="check-row"><input type="checkbox" checked={f.requiresApproval} onChange={e => setF({ ...f, requiresApproval: e.target.checked })} /> Review the result before it counts as completed</label>
        </div>
        <p className="form-hint">Saving puts the job in draft. Scheduled runs only happen after you press “Schedule”. Editing a scheduled job removes its schedule until you schedule it again.</p>
        {error && <div className="error-banner modal-error" role="alert">{error}</div>}
        <div className="modal-actions"><button type="button" className="secondary-btn" onClick={onClose}>Cancel</button><button type="submit" className="primary-btn"><Check size={16} /> Save as draft</button></div>
      </form>
    </div>
  );
}

/** New one-shot run vs resuming a session linked to the project, plus the automatic retry limit. */
function ExecutionMode({ f, setF }: { f: JobInput; setF: (f: JobInput) => void }) {
  const [sessions, setSessions] = useState<Session[]>([]);
  useEffect(() => { if (f.projectId) api.listSessions(f.projectId).then(setSessions).catch(() => setSessions([])); }, [f.projectId]);
  return (
    <div className="form-row three">
      <label>Execution mode<select value={f.sessionId ? "resume" : "new"} onChange={e => setF({ ...f, sessionId: e.target.value === "resume" ? (sessions[0]?.id ?? null) : null })}>
        <option value="new">New one-shot run</option><option value="resume" disabled={!sessions.length}>Resume an existing session{sessions.length ? "" : " (none linked)"}</option></select></label>
      {f.sessionId && <label>Session<select value={f.sessionId} onChange={e => setF({ ...f, sessionId: e.target.value })}>
        {sessions.map(s => <option key={s.id} value={s.id}>{(s.summary || s.firstPrompt || s.id).slice(0, 60)}</option>)}</select></label>}
      <label>Automatic retries<input type="number" min={0} max={5} value={f.maxRetries} onChange={e => setF({ ...f, maxRetries: Math.max(0, Math.min(5, Number(e.target.value) || 0)) })} /></label>
    </div>
  );
}

export function ApprovalsWidget({ projects, onOpenAutomations, onError }: { projects: Project[]; onOpenAutomations: () => void; onError: OnError }) {
  const [pending, setPending] = useState<Approval[]>([]);
  const [execs, setExecs] = useState<Execution[]>([]);
  useEffect(() => { Promise.all([api.listApprovals(true), api.listExecutions(null)]).then(([a, x]) => { setPending(a); setExecs(x.slice(0, 5)); }).catch(e => onError(errorMessage(e))); }, [onError]);
  const name = (id: string | null) => projects.find(p => p.id === id)?.name ?? "";
  return (
    <div className="panel">
      <div className="panel-heading"><div><h3>Automation</h3><p>Pending approvals and recent runs</p></div><CalendarClock size={17} /></div>
      {pending.length === 0 && execs.length === 0 && <div className="panel-empty">No automation runs yet.</div>}
      {pending.map(a => <button className="recent-row" key={a.id} onClick={onOpenAutomations}><ShieldAlert size={14} /><div className="recent-info"><strong>{a.summary}</strong><small>{name(a.projectId)} · waiting for you</small></div></button>)}
      {execs.map(x => <button className="recent-row" key={x.id} onClick={onOpenAutomations}><span className={`xs xs-${x.status}`}>{x.status.replace("_", " ")}</span><div className="recent-info"><strong>Run #{x.id}</strong><small>{x.trigger} · {timeAgo(x.createdAt)}</small></div></button>)}
    </div>
  );
}
