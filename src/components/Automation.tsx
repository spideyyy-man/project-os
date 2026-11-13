import { useCallback, useEffect, useRef, useState } from "react";
import { Ban, CalendarClock, Check, Maximize2, Minimize2, Pin, Play, RotateCcw, ShieldAlert, Trash2, X } from "lucide-react";
import { api, errorMessage } from "../api";
import type { Approval, AuditEntry, Execution, Job, JobInput, Policy, Project, Session } from "../types";
import { formatDate, stamp, timeAgo, todayISO } from "../lib";
import { useMotionLevel } from "../motion";
import { jobState, STATE_LABEL, type JobState } from "../jobState";
import { useConfirm } from "./ui";

type OnError = (s: string) => void;
const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const POLICY_HELP: Record<Policy, string> = {
  read_only: "Nothing executes. Jobs and history stay visible.",
  suggest_only: "Jobs can be drafted but never executed.",
  execute_approved: "Read-only (plan mode) jobs run; every result waits for your approval. File-editing jobs need approval before they run.",
  execute_low_risk: "Read-only jobs run and complete unless the job asks for review. File-editing jobs still need approval before they run.",
};

const when12 = (day: string | null, time: string | null) => {
  if (!day || !time) return null;
  const d = new Date(`${day}T${time}:00`);
  return Number.isNaN(d.getTime()) ? `${day} ${time}` : stamp(Math.floor(d.getTime() / 1000));
};
const time12 = (t: string | null) => { if (!t) return ""; const [h, m] = t.split(":").map(Number); return `${String(((h + 11) % 12) + 1).padStart(2, "0")}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };
const whenText = (j: Job) => j.schedule === "once" ? when12(j.runDay, j.runTime) ?? "once" : j.schedule === "daily" ? `Daily · ${time12(j.runTime)}` : j.schedule === "weekly" ? `${WEEKDAYS[j.weekday ?? 0]}s · ${time12(j.runTime)}` : "On demand";
const tilt = (id: string) => (([...id].reduce((a, c) => a + c.charCodeAt(0), 0) % 7) - 3) * 0.6; // stable, slightly varied paper angle

/** Physical-looking desk clock: the real local time with seconds, 12-hour with AM/PM. A display, not an input. */
function DeskClock() {
  const [now, setNow] = useState(() => new Date());
  const motion = useMotionLevel();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let t = 0;
    const tick = () => { setNow(new Date()); t = window.setTimeout(tick, 1000 - (Date.now() % 1000)); };
    const vis = () => { window.clearTimeout(t); if (!document.hidden) tick(); };
    tick(); document.addEventListener("visibilitychange", vis);
    return () => { window.clearTimeout(t); document.removeEventListener("visibilitychange", vis); };
  }, []);
  const move = (e: React.PointerEvent) => {
    if (motion !== "full" || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    ref.current.style.setProperty("--ry", `${((e.clientX - r.left) / r.width - 0.5) * 14}deg`);
    ref.current.style.setProperty("--rx", `${-((e.clientY - r.top) / r.height - 0.5) * 10}deg`);
  };
  const reset = () => { ref.current?.style.setProperty("--ry", "0deg"); ref.current?.style.setProperty("--rx", "0deg"); };
  const parts = now.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: true }).split(" ");
  return (
    <div className="desk-clock-wrap" onPointerMove={move} onPointerLeave={reset}>
      <div className="desk-clock" ref={ref} role="timer" aria-label={`Local time ${now.toLocaleTimeString("en-US", { hour12: true })}`}>
        <span className="desk-clock-face"><b className="mono">{parts[0]}</b><i>{parts[1]}</i></span>
        <small>{now.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" })}</small>
      </div>
      <div className="desk-shelf" aria-hidden="true" />
    </div>
  );
}

function Note({ j, state, projectName, expanded, actions }: { j: Job; state: JobState; projectName: string; expanded: boolean; actions?: React.ReactNode }) {
  return (
    <article className={`memo memo-${state}`} style={{ ["--tilt" as string]: `${tilt(j.id)}deg` }} aria-label={`${j.name}, ${STATE_LABEL[state]}`}>
      <span className="memo-pin" aria-hidden="true" />
      <strong className="memo-title">{j.name}</strong>
      {expanded && <p className="memo-prompt">{j.prompt}</p>}
      <span className="memo-meta">{projectName}{j.repoPath ? <> · <span className="mono">{j.repoPath}</span></> : null}</span>
      <span className="memo-when mono">{whenText(j)}</span>
      <span className={`memo-state st-${state}`}>{STATE_LABEL[state]}</span>
      {actions}
    </article>
  );
}

export function AutomationsPage({ projects, onError, onNotice, newJobAt = 0 }: { projects: Project[]; onError: OnError; onNotice: (s: string) => void; newJobAt?: number }) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [execs, setExecs] = useState<Execution[]>([]);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [policy, setPolicy] = useState<Policy>("execute_approved");
  const [tab, setTab] = useState<"approvals" | "history" | "audit" | "policy">("approvals");
  const [editing, setEditing] = useState<{ id: string; input: JobInput } | null>(null);
  const [openExec, setOpenExec] = useState<number | null>(null);
  const [board, setBoard] = useState(false);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const confirm = useConfirm();
  const withPath = projects.filter(p => p.primaryPath);

  const load = useCallback(() => Promise.all([api.listJobs(null), api.listExecutions(null), api.listApprovals(false), api.listAudit(), api.automationPolicy()])
    .then(([j, x, a, au, p]) => { setJobs(j); setExecs(x); setApprovals(a); setAudit(au); setPolicy(p as Policy); }).catch(e => onError(errorMessage(e))), [onError]);
  useEffect(() => { void load(); }, [load]);
  // While something runs in the background, refresh from the database every few seconds.
  const running = execs.some(x => x.status === "executing");
  useEffect(() => { if (!running) return; const t = setInterval(() => void load(), 3000); return () => clearInterval(t); }, [running, load]);
  useEffect(() => { if (newJobAt) promptRef.current?.focus(); }, [newJobAt]); // "Schedule prompt" from the command palette
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.ctrlKey && e.key.toLowerCase() === "b") { e.preventDefault(); setBoard(b => !b); } else if (e.key === "Escape") setBoard(false); };
    window.addEventListener("keydown", key); return () => window.removeEventListener("keydown", key);
  }, []);

  const run = (fn: () => Promise<unknown>, ok?: string) => fn().then(() => { if (ok) onNotice(ok); return load(); }).catch(e => onError(errorMessage(e)));
  const jobName = (id: string) => jobs.find(j => j.id === id)?.name ?? "deleted job";
  const projectName = (id: string | null) => projects.find(p => p.id === id)?.name ?? "";
  const pending = approvals.filter(a => a.status === "pending");
  const states = new Map(jobs.map(j => [j.id, jobState(j, execs)]));
  const order: JobState[] = ["running", "waiting", "scheduled", "failed", "draft", "paused", "completed", "cancelled"];
  const pinned = [...jobs].sort((a, b) => order.indexOf(states.get(a.id)!) - order.indexOf(states.get(b.id)!));
  const activeCount = jobs.filter(j => j.status === "scheduled").length;

  const cancelJob = async (j: Job) => {
    const live = execs.find(x => x.jobId === j.id && (x.status === "executing" || x.status === "pending_approval"));
    if (!(await confirm({ title: `Cancel “${j.name}”?`, body: live ? "Stops the running or waiting run and removes the schedule. Run history is kept." : "Removes it from Windows Task Scheduler. The prompt and its history are kept; you can schedule it again.", confirmLabel: "Cancel prompt" }))) return;
    await run(async () => { if (live) await api.cancelExecution(live.id); if (j.status === "scheduled") await api.pauseJob(j.id); }, "Prompt cancelled");
  };
  const noteActions = (j: Job) => {
    const st = states.get(j.id)!;
    return <span className="memo-actions">
      <button className="secondary-btn tiny" onClick={() => run(() => api.runJob(j.id), "Run requested")} disabled={st === "running" || st === "waiting"}><Play size={12} /> Run now</button>
      <button className="secondary-btn tiny" onClick={() => setEditing({ id: j.id, input: { ...j } })}>Edit</button>
      {j.schedule !== "manual" && <button className="secondary-btn tiny" onClick={() => setEditing({ id: j.id, input: { ...j } })}><CalendarClock size={12} /> Reschedule</button>}
      {j.schedule !== "manual" && j.status !== "scheduled" && <button className="secondary-btn tiny" onClick={() => run(() => api.scheduleJob(j.id, todayISO()), "Scheduled with Windows Task Scheduler")}><CalendarClock size={12} /> Schedule</button>}
      {(st === "scheduled" || st === "running" || st === "waiting") && <button className="secondary-btn tiny" onClick={() => void cancelJob(j)}><Ban size={12} /> Cancel</button>}
      <button className="icon-btn" aria-label={`Delete ${j.name}`} onClick={async () => { if (await confirm({ title: `Delete “${j.name}”?`, body: "Deletes the prompt and its run history.", danger: true, confirmLabel: "Delete" })) void run(() => api.deleteJob(j.id), "Prompt deleted"); }}><Trash2 size={13} /></button>
    </span>;
  };

  return (
    <div className="page-wrap sched-page">
      <div className="page-heading">
        <div><div className="eyebrow">PROMPT SCHEDULER</div><h1>Scheduled prompts</h1><p>Pin a Claude prompt to a project and a time. Windows Task Scheduler keeps the schedule, so it runs even when this window is closed. One active prompt per project.</p></div>
      </div>
      <div className={board ? "sched-stage board-open" : "sched-stage"}>
        <section className="pinboard" aria-label="Scheduled prompt pinboard" tabIndex={board ? -1 : undefined}>
          <div className="pinboard-head"><h3>Pinboard <small>{jobs.length} prompt{jobs.length === 1 ? "" : "s"} · {activeCount} active</small></h3>
            <button className="secondary-btn tiny" onClick={() => setBoard(b => !b)} aria-expanded={board} title="Ctrl+B">{board ? <><Minimize2 size={12} /> Close board</> : <><Maximize2 size={12} /> Expand board</>}</button></div>
          {jobs.length === 0 ? <div className="pinboard-empty">Nothing pinned yet. Compose a prompt on the right and pin it here.</div>
            : <div className="memo-grid">{(board ? pinned : pinned.slice(0, 6)).map(j => <Note key={j.id} j={j} state={states.get(j.id)!} projectName={projectName(j.projectId)} expanded={board} actions={board ? noteActions(j) : undefined} />)}
              {!board && pinned.length > 6 && <button className="memo-more" onClick={() => setBoard(true)}>+{pinned.length - 6} more</button>}</div>}
        </section>
        <Workbench projects={withPath} jobs={jobs} states={states} promptRef={promptRef} onError={onError} onDone={msg => { onNotice(msg); void load(); }} />
        <div className="sched-veil" aria-hidden="true" onClick={() => setBoard(false)} />
      </div>

      <div className="tabs" role="tablist">
        {([["approvals", `Approvals${pending.length ? ` (${pending.length})` : ""}`], ["history", "Run history"], ["audit", "Audit log"], ["policy", "Permission policy"]] as const).map(([t, l]) =>
          <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "tab active" : "tab"} onClick={() => setTab(t)}>{l}</button>)}
      </div>
      {tab === "policy" && <div className="panel policy-panel">
        <div className="panel-heading"><div><h3>Permission policy</h3><p>{POLICY_HELP[policy]}</p></div><ShieldAlert size={17} /></div>
        <div className="view-switch" role="radiogroup" aria-label="Automation policy">
          {(Object.keys(POLICY_HELP) as Policy[]).map(p => <button key={p} role="radio" aria-checked={policy === p} className={policy === p ? "active" : ""} onClick={() => run(() => api.setSetting("automation.permission", p), "Policy updated")}>{p.replace(/_/g, " ")}</button>)}
        </div>
      </div>}
      {tab === "approvals" && <ApprovalList approvals={approvals} execs={execs} jobName={jobName} projectName={projectName} onDecide={(id, ok, note) => run(() => api.decideApproval(id, ok, note), ok ? "Approved" : "Rejected")} />}
      {tab === "history" && <div className="panel">
        {execs.length === 0 && <div className="panel-empty">No runs yet.</div>}
        {execs.map(x => (
          <div className="exec-row" key={x.id}>
            <button className="exec-head" onClick={() => setOpenExec(openExec === x.id ? null : x.id)} aria-expanded={openExec === x.id}>
              <span className={`xs xs-${x.status}`}>{x.status.replace("_", " ")}</span><strong>#{x.id} {jobName(x.jobId)}</strong>
              <small>{x.trigger}{x.attempt > 1 ? ` · attempt ${x.attempt}` : ""} · {stamp(x.createdAt)}{x.startedAt && x.endedAt ? ` · ${x.endedAt - x.startedAt}s` : ""}{x.exitCode !== null ? ` · exit ${x.exitCode}` : ""} · {x.sessionUsed ? `continued session ${x.sessionUsed.slice(0, 8)}` : "new Claude session"}</small>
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
        {audit.map(a => <div className="attn-row" key={a.id}><span><span className="tag">{a.actor}</span> {a.action} <small>{a.target}{a.detail ? ` · ${a.detail}` : ""}</small></span><small className="mono">{stamp(a.createdAt)}</small></div>)}
      </div>}

      {editing && <JobModal initial={editing.input} isNew={false} projects={withPath} onClose={() => setEditing(null)}
        onSave={input => api.updateJob(editing.id, input).then(() => { setEditing(null); onNotice("Prompt updated. It is a draft again until you schedule it."); return load(); })} />}
    </div>
  );
}

/** Right side: date, desk clock and the paper composer. Project is required; repository is optional; the Claude session is resolved at run time. */
function Workbench({ projects, jobs, states, promptRef, onError, onDone }: { projects: Project[]; jobs: Job[]; states: Map<string, JobState>; promptRef: React.RefObject<HTMLTextAreaElement | null>; onError: OnError; onDone: (msg: string) => void }) {
  const [day, setDay] = useState(todayISO());
  const [time, setTime] = useState(() => { const d = new Date(Date.now() + 60 * 60 * 1000); return `${String(d.getHours()).padStart(2, "0")}:00`; });
  const [projectId, setProjectId] = useState(projects[0]?.id ?? "");
  const [repos, setRepos] = useState<string[]>([]);
  const [repo, setRepo] = useState("");
  const [title, setTitle] = useState("");
  const [prompt, setPrompt] = useState("");
  const [repeat, setRepeat] = useState<"once" | "daily" | "weekly" | "manual">("once");
  const [mode, setMode] = useState<"plan" | "acceptEdits">("plan");
  const [review, setReview] = useState(true);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!projectId && projects[0]) setProjectId(projects[0].id); }, [projects, projectId]);
  useEffect(() => { setRepo(""); if (projectId) api.jobRepos(projectId).then(setRepos).catch(() => setRepos([])); }, [projectId]);
  const project = projects.find(p => p.id === projectId);
  const active = jobs.find(j => j.projectId === projectId && j.status === "scheduled");
  const busyHere = jobs.find(j => j.projectId === projectId && (states.get(j.id) === "running" || states.get(j.id) === "waiting"));
  const weekday = (new Date(`${day}T12:00:00`).getDay() + 6) % 7; // Monday = 0, matching the backend
  const scheduled = repeat !== "manual";
  const blocked = scheduled && !!active;

  const pin = async () => {
    if (!projectId) return onError("Choose a project");
    if (!prompt.trim()) return onError("Write the prompt first");
    if (scheduled && !time) return onError("Choose a time");
    setBusy(true);
    let created: Job | null = null;
    try {
      created = await api.createJob({ projectId, taskId: null, name: (title.trim() || prompt.trim().split("\n")[0]).slice(0, 120), prompt, schedule: repeat,
        runDay: repeat === "once" ? day : null, runTime: scheduled ? time : null, weekday: repeat === "weekly" ? weekday : 0, permissionMode: mode, requiresApproval: review,
        sessionId: null, maxRetries: 0, repoPath: repo || null });
      if (scheduled) await api.scheduleJob(created.id, todayISO());
      setTitle(""); setPrompt("");
      onDone(scheduled ? "Pinned and scheduled with Windows Task Scheduler" : "Pinned. Run it from the board whenever you like.");
    } catch (e) {
      // A prompt that could not be scheduled is not left behind as a stray draft.
      if (created && scheduled) await api.deleteJob(created.id).catch(() => undefined);
      onError(errorMessage(e));
    } finally { setBusy(false); }
  };

  return (
    <section className="workbench" aria-label="Compose a scheduled prompt">
      <div className="workbench-top">
        <label className="mini-date">Date<input type="date" value={day} min={todayISO()} onChange={e => setDay(e.target.value || todayISO())} aria-label="Run date" /></label>
        <span className={blocked ? "chip warn" : "chip ok"}>{project ? (blocked ? `“${active!.name}” is already active here` : busyHere ? `“${busyHere.name}” is running here` : "Project is free") : "No project folders yet"}</span>
      </div>
      <DeskClock />
      <form className="paper" onSubmit={e => { e.preventDefault(); void pin(); }}>
        <input className="paper-title" value={title} onChange={e => setTitle(e.target.value)} placeholder="Title (optional)" aria-label="Prompt title" maxLength={120} />
        <textarea ref={promptRef} className="paper-body" rows={5} value={prompt} onChange={e => setPrompt(e.target.value)} placeholder="What should Claude do? e.g. Review the open TODOs and summarise risks. Do not modify files." aria-label="Prompt" />
        <div className="paper-row">
          <label>Project<select value={projectId} onChange={e => setProjectId(e.target.value)} aria-label="Project" required>{projects.length === 0 && <option value="">Link a project folder first</option>}{projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          <label>Repository<select value={repo} onChange={e => setRepo(e.target.value)} aria-label="Repository">
            <option value="">{repos.includes("") ? "Project folder (its Git repository)" : "Project folder"}</option>{repos.filter(Boolean).map(r => <option key={r} value={r}>{r}</option>)}</select></label>
          <label>Repeat<select value={repeat} onChange={e => setRepeat(e.target.value as typeof repeat)} aria-label="Repeat"><option value="once">Once</option><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="manual">On demand (not scheduled)</option></select></label>
          {scheduled && <label>Time<input type="time" value={time} onChange={e => setTime(e.target.value)} aria-label="Run time" required /></label>}
        </div>
        <div className="paper-row perms" role="radiogroup" aria-label="Claude permissions">
          <label className="check-row"><input type="radio" name="perm" checked={mode === "plan"} onChange={() => setMode("plan")} /> Read-only (plan mode)</label>
          <label className="check-row"><input type="radio" name="perm" checked={mode === "acceptEdits"} onChange={() => setMode("acceptEdits")} /> May edit files: always asks your approval before it runs</label>
          <label className="check-row"><input type="checkbox" checked={review} onChange={e => setReview(e.target.checked)} /> Review the result before it counts as done</label>
        </div>
        <p className="paper-hint">{project ? <>Runs in <span className="mono">{project.primaryPath}{repo ? `\\${repo}` : ""}</span> and continues the most recent idle Claude session linked to this project, or starts a new one. {scheduled ? `${repeat === "once" ? when12(day, time) : repeat === "daily" ? `Every day at ${time12(time)}` : `Every ${WEEKDAYS[weekday]} at ${time12(time)}`}.` : "Not scheduled: run it from the board."}</> : "Register a project with a local folder to schedule prompts."}</p>
        <button className="primary-btn" type="submit" disabled={busy || !projects.length || blocked}><Pin size={15} /> {busy ? "Pinning…" : scheduled ? "Pin & Schedule" : "Pin to board"}</button>
      </form>
    </section>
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

/** Claude session: automatic (resolved at run time) or one specific linked session; plus repository and the retry limit. */
function ExecutionMode({ f, setF }: { f: JobInput; setF: (f: JobInput) => void }) {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [repos, setRepos] = useState<string[]>([]);
  useEffect(() => { if (f.projectId) { api.listSessions(f.projectId).then(setSessions).catch(() => setSessions([])); api.jobRepos(f.projectId).then(setRepos).catch(() => setRepos([])); } }, [f.projectId]);
  return (
    <div className="form-row three">
      <label>Claude session<select value={f.sessionId ?? ""} onChange={e => setF({ ...f, sessionId: e.target.value || null })}>
        <option value="">Automatic: latest idle linked session, else a new one</option>
        {sessions.map(s => <option key={s.id} value={s.id}>{(s.summary || s.firstPrompt || s.id).slice(0, 60)}</option>)}</select></label>
      <label>Repository<select value={f.repoPath ?? ""} onChange={e => setF({ ...f, repoPath: e.target.value || null })}>
        <option value="">Project folder</option>{repos.filter(Boolean).map(r => <option key={r} value={r}>{r}</option>)}</select></label>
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
