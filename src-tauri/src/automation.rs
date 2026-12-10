//! Supervised automation: scheduled Claude Code prompts, a permission gate, approvals, execution and audit history.
//!
//! Lifecycle: Draft → Scheduled → (Pending approval) → Executing → Awaiting approval → Completed / Failed / Rejected / Cancelled.
//! Persistence: jobs and executions live in SQLite; timing is delegated to Windows Task Scheduler, which launches
//! `project-os.exe --run-job <id>` (headless). Nothing depends on the UI being open.
use crate::activity::project_dir;
use crate::projects::get_setting;
use crate::util::*;
use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::{io::{Read, Write}, path::Path, time::{Duration, Instant}};

type R<T> = Result<T, String>;
fn e<T: ToString>(x: T) -> String { x.to_string() }

pub const POLICIES: &[&str] = &["read_only", "suggest_only", "execute_approved", "execute_low_risk"];
const MAX_OUTPUT: usize = 100_000;
const TIMEOUT: Duration = Duration::from_secs(30 * 60);

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Job {
    pub id: String, pub project_id: String, pub task_id: Option<String>, pub name: String, pub prompt: String, pub schedule: String,
    pub run_day: Option<String>, pub run_time: Option<String>, pub weekday: Option<i64>, pub permission_mode: String,
    pub requires_approval: bool, pub status: String, pub os_task: Option<String>, pub created_at: i64, pub updated_at: i64,
    /// Some = resume this Claude session non-interactively (`-p --resume`); None = a new one-shot run.
    pub session_id: Option<String>, pub max_retries: i64,
    /// Optional nested Git repository (relative to the project folder) that the run works in.
    pub repo_path: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JobInput {
    pub project_id: String, pub task_id: Option<String>, pub name: String, pub prompt: String, pub schedule: String,
    pub run_day: Option<String>, pub run_time: Option<String>, pub weekday: Option<i64>, pub permission_mode: String, pub requires_approval: bool,
    #[serde(default)] pub session_id: Option<String>, #[serde(default)] pub max_retries: i64,
    #[serde(default)] pub repo_path: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Execution {
    pub id: i64, pub job_id: String, pub status: String, pub trigger: String, pub attempt: i64, pub pid: Option<i64>,
    pub started_at: Option<i64>, pub ended_at: Option<i64>, pub exit_code: Option<i64>, pub output: String, pub error: String, pub created_at: i64,
    /// The Claude session this run resumed (None = a new Claude process was started).
    pub session_used: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Approval { pub id: i64, pub kind: String, pub execution_id: i64, pub project_id: Option<String>, pub summary: String, pub status: String, pub note: String, pub created_at: i64, pub decided_at: Option<i64> }

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditEntry { pub id: i64, pub actor: String, pub action: String, pub target: String, pub detail: String, pub created_at: i64 }

pub fn audit(conn: &Connection, actor: &str, action: &str, target: &str, detail: &str) -> R<()> {
    conn.execute("INSERT INTO audit_log(actor,action,target,detail,created_at) VALUES(?1,?2,?3,?4,?5)", params![actor, action, target, detail, now()]).map_err(e)?;
    Ok(())
}

pub fn list_audit(conn: &Connection, limit: i64) -> R<Vec<AuditEntry>> {
    let mut s = conn.prepare("SELECT id,actor,action,target,detail,created_at FROM audit_log ORDER BY id DESC LIMIT ?1").map_err(e)?;
    let rows = s.query_map([limit], |r| Ok(AuditEntry { id: r.get(0)?, actor: r.get(1)?, action: r.get(2)?, target: r.get(3)?, detail: r.get(4)?, created_at: r.get(5)? })).map_err(e)?;
    rows.collect::<rusqlite::Result<_>>().map_err(e)
}

pub fn policy(conn: &Connection) -> R<String> {
    Ok(get_setting(conn, "automation.permission")?.filter(|p| POLICIES.contains(&p.as_str())).unwrap_or_else(|| "execute_approved".into()))
}

#[derive(Debug, PartialEq)]
pub enum Gate { Deny(String), NeedsRunApproval, Run { result_needs_approval: bool } }

/// The permission model, in one place:
/// * read_only / suggest_only → nothing executes;
/// * a job that may edit files (`acceptEdits`) always needs approval before it runs (sensitive action);
/// * execute_approved → read-only (`plan`) jobs run, and every result waits for approval;
/// * execute_low_risk → read-only jobs run and complete on their own unless the job asks for result approval.
pub fn gate(policy: &str, permission_mode: &str, requires_approval: bool) -> Gate {
    match policy {
        "read_only" => Gate::Deny("Automation policy is read-only: nothing may execute".into()),
        "suggest_only" => Gate::Deny("Automation policy is suggest-only: jobs can be drafted but not executed".into()),
        _ if permission_mode != "plan" => Gate::NeedsRunApproval,
        "execute_low_risk" => Gate::Run { result_needs_approval: requires_approval },
        _ => Gate::Run { result_needs_approval: true },
    }
}

// ---------- jobs ----------
const JSELECT: &str = "SELECT id,project_id,task_id,name,prompt,schedule,run_day,run_time,weekday,permission_mode,requires_approval,status,os_task,created_at,updated_at,session_id,max_retries,repo_path FROM scheduled_jobs";
fn jread(r: &rusqlite::Row<'_>) -> rusqlite::Result<Job> {
    Ok(Job { id: r.get(0)?, project_id: r.get(1)?, task_id: r.get(2)?, name: r.get(3)?, prompt: r.get(4)?, schedule: r.get(5)?, run_day: r.get(6)?, run_time: r.get(7)?,
        weekday: r.get(8)?, permission_mode: r.get(9)?, requires_approval: r.get::<_, i64>(10)? != 0, status: r.get(11)?, os_task: r.get(12)?, created_at: r.get(13)?, updated_at: r.get(14)?, session_id: r.get(15)?, max_retries: r.get(16)?, repo_path: r.get(17)? })
}

pub fn get_job(conn: &Connection, id: &str) -> R<Job> {
    conn.query_row(&format!("{JSELECT} WHERE id=?1"), [id], jread).optional().map_err(e)?.ok_or_else(|| "Job not found".into())
}

pub fn list_jobs(conn: &Connection, project_id: Option<&str>) -> R<Vec<Job>> {
    let mut s = conn.prepare(&format!("{JSELECT} WHERE ?1 IS NULL OR project_id=?1 ORDER BY created_at DESC")).map_err(e)?;
    let rows = s.query_map([project_id], jread).map_err(e)?;
    rows.collect::<rusqlite::Result<_>>().map_err(e)
}

fn validate_job(conn: &Connection, i: &JobInput) -> R<()> {
    if i.name.trim().is_empty() || i.name.chars().count() > 120 { return Err("Job name is required (max 120 characters)".into()); }
    if i.prompt.trim().is_empty() || i.prompt.chars().count() > 20_000 { return Err("Prompt is required (max 20000 characters)".into()); }
    one_of("schedule", &i.schedule, &["manual", "once", "daily", "weekly"])?;
    one_of("permission mode", &i.permission_mode, &["plan", "acceptEdits"])?;
    valid_date("Run day", &i.run_day)?;
    crate::calendar::valid_time("Run time", &i.run_time)?;
    let has_time = i.run_time.as_deref().is_some_and(|t| !t.is_empty());
    match i.schedule.as_str() {
        "once" if !(has_time && i.run_day.as_deref().is_some_and(|d| !d.is_empty())) => return Err("A one-off job needs a day and a time".into()),
        "daily" if !has_time => return Err("A daily job needs a time".into()),
        "weekly" if !(has_time && i.weekday.is_some_and(|w| (0..7).contains(&w))) => return Err("A weekly job needs a weekday and a time".into()),
        _ => {}
    }
    project_dir(conn, &i.project_id)?; // jobs only run inside a registered, existing project folder
    if !(0..=5).contains(&i.max_retries) { return Err("Retries must be between 0 and 5".into()); }
    if let Some(rel) = i.repo_path.as_deref().filter(|r| !r.trim().is_empty()) { repo_dir(conn, &i.project_id, rel)?; }
    if let Some(sid) = i.session_id.as_deref().filter(|s| !s.is_empty()) {
        if !crate::claude::is_uuid(sid) { return Err("Invalid session id".into()); }
        let ok: i64 = conn.query_row("SELECT COUNT(*) FROM claude_sessions WHERE id=?1", [sid], |r| r.get(0)).map_err(e)?;
        if ok == 0 { return Err("That Claude session is not known; run session discovery first".into()); }
    }
    if let Some(t) = i.task_id.as_deref() {
        let ok: i64 = conn.query_row("SELECT COUNT(*) FROM tasks WHERE id=?1 AND project_id=?2", params![t, i.project_id], |r| r.get(0)).map_err(e)?;
        if ok == 0 { return Err("Task does not belong to this project".into()); }
    }
    Ok(())
}

pub fn create_job(conn: &Connection, i: &JobInput) -> R<Job> {
    validate_job(conn, i)?;
    let id = uuid::Uuid::new_v4().to_string();
    let t = now();
    conn.execute("INSERT INTO scheduled_jobs(id,project_id,task_id,name,prompt,schedule,run_day,run_time,weekday,permission_mode,requires_approval,status,created_at,updated_at,session_id,max_retries)
        VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,'draft',?12,?12,?13,?14)",
        params![id, i.project_id, i.task_id, i.name.trim(), i.prompt, i.schedule, i.run_day, i.run_time, i.weekday, i.permission_mode, i.requires_approval as i64, t,
            i.session_id.as_deref().filter(|s| !s.is_empty()), i.max_retries]).map_err(e)?;
    conn.execute("UPDATE scheduled_jobs SET repo_path=?1 WHERE id=?2", params![i.repo_path.as_deref().map(str::trim).filter(|r| !r.is_empty()), id]).map_err(e)?;
    audit(conn, "user", "job.create", &id, &format!("{} ({}, {})", i.name.trim(), i.schedule, i.permission_mode))?;
    get_job(conn, &id)
}

/// Editing a job returns it to draft; an OS schedule must be re-registered so it never runs a prompt the user hasn't re-enabled.
pub fn update_job(conn: &Connection, id: &str, i: &JobInput) -> R<Job> {
    let prev = get_job(conn, id)?;
    if prev.project_id != i.project_id { return Err("A job cannot move between projects".into()); }
    validate_job(conn, i)?;
    if prev.os_task.is_some() { unregister_os_task(conn, id)?; }
    // Approvals were given for the old prompt; they must not carry over to the edited one.
    conn.execute("UPDATE approval_requests SET status='rejected', note='job edited', decided_at=?1 WHERE status='pending' AND kind='run_job' AND execution_id IN (SELECT id FROM job_executions WHERE job_id=?2)", params![now(), id]).map_err(e)?;
    conn.execute("UPDATE job_executions SET status='cancelled', ended_at=?1, error='Job was edited before this run started' WHERE job_id=?2 AND status='pending_approval'", params![now(), id]).map_err(e)?;
    conn.execute("UPDATE scheduled_jobs SET task_id=?1,name=?2,prompt=?3,schedule=?4,run_day=?5,run_time=?6,weekday=?7,permission_mode=?8,requires_approval=?9,status='draft',updated_at=?10,session_id=?12,max_retries=?13,repo_path=?14 WHERE id=?11",
        params![i.task_id, i.name.trim(), i.prompt, i.schedule, i.run_day, i.run_time, i.weekday, i.permission_mode, i.requires_approval as i64, now(), id,
            i.session_id.as_deref().filter(|s| !s.is_empty()), i.max_retries, i.repo_path.as_deref().map(str::trim).filter(|r| !r.is_empty())]).map_err(e)?;
    audit(conn, "user", "job.update", id, "edited; returned to draft")?;
    get_job(conn, id)
}

pub fn delete_job(conn: &Connection, id: &str) -> R<()> {
    let running: i64 = conn.query_row("SELECT COUNT(*) FROM job_executions WHERE job_id=?1 AND status='executing'", [id], |r| r.get(0)).map_err(e)?;
    if running > 0 { return Err("Cancel the running execution first".into()); }
    let job = get_job(conn, id)?;
    if job.os_task.is_some() { unregister_os_task(conn, id)?; }
    conn.execute("DELETE FROM scheduled_jobs WHERE id=?1", [id]).map_err(e)?;
    audit(conn, "user", "job.delete", id, &job.name)?;
    Ok(())
}

// ---------- executions & approvals ----------
const XSELECT: &str = "SELECT id,job_id,status,trigger,attempt,pid,started_at,ended_at,exit_code,output,error,created_at,session_used FROM job_executions";
fn xread(r: &rusqlite::Row<'_>) -> rusqlite::Result<Execution> {
    Ok(Execution { id: r.get(0)?, job_id: r.get(1)?, status: r.get(2)?, trigger: r.get(3)?, attempt: r.get(4)?, pid: r.get(5)?, started_at: r.get(6)?,
        ended_at: r.get(7)?, exit_code: r.get(8)?, output: r.get(9)?, error: r.get(10)?, created_at: r.get(11)?, session_used: r.get(12)? })
}

pub fn get_execution(conn: &Connection, id: i64) -> R<Execution> {
    conn.query_row(&format!("{XSELECT} WHERE id=?1"), [id], xread).optional().map_err(e)?.ok_or_else(|| "Execution not found".into())
}

pub fn list_executions(conn: &Connection, job_id: Option<&str>, limit: i64) -> R<Vec<Execution>> {
    let mut s = conn.prepare(&format!("{XSELECT} WHERE ?1 IS NULL OR job_id=?1 ORDER BY id DESC LIMIT ?2")).map_err(e)?;
    let rows = s.query_map(params![job_id, limit], xread).map_err(e)?;
    rows.collect::<rusqlite::Result<_>>().map_err(e)
}

fn new_approval(conn: &Connection, kind: &str, exec_id: i64, project_id: &str, summary: &str) -> R<()> {
    conn.execute("INSERT INTO approval_requests(kind,execution_id,project_id,summary,created_at) VALUES(?1,?2,?3,?4,?5)", params![kind, exec_id, project_id, summary, now()]).map_err(e)?;
    Ok(())
}

/// Creates an execution record according to the policy gate. Returns the execution and whether it may start now.
pub fn request_run(conn: &Connection, job_id: &str, trigger: &str, attempt: i64) -> R<(Execution, bool)> {
    let job = get_job(conn, job_id)?;
    if trigger == "schedule" && job.status != "scheduled" { return Err(format!("Job is {}; scheduled runs are skipped", job.status)); }
    let pol = policy(conn)?;
    let g = gate(&pol, &job.permission_mode, job.requires_approval);
    if let Gate::Deny(reason) = &g { audit(conn, actor_for(trigger), "job.denied", job_id, reason)?; return Err(reason.clone()); }
    let status = if g == Gate::NeedsRunApproval { "pending_approval" } else { "executing" };
    // IMMEDIATE: the busy check and insert are atomic even against a headless run in another process.
    let tx = Transaction::new_unchecked(conn, TransactionBehavior::Immediate).map_err(e)?;
    let busy: i64 = tx.query_row("SELECT COUNT(*) FROM job_executions WHERE job_id=?1 AND status IN ('executing','pending_approval')", [job_id], |r| r.get(0)).map_err(e)?;
    if busy > 0 { return Err("This job already has a run in progress or waiting for approval".into()); }
    let other: Option<String> = tx.query_row("SELECT j.name FROM job_executions x JOIN scheduled_jobs j ON j.id=x.job_id WHERE j.project_id=?1 AND x.status IN ('executing','pending_approval') LIMIT 1",
        [&job.project_id], |r| r.get(0)).optional().map_err(e)?;
    if let Some(n) = other { return Err(format!("“{n}” is already running or waiting for approval in this project; only one prompt per project runs at a time")); }
    tx.execute("INSERT INTO job_executions(job_id,status,trigger,attempt,prompt,permission_mode,created_at) VALUES(?1,?2,?3,?4,?5,?6,?7)",
        params![job_id, status, trigger, attempt, job.prompt, job.permission_mode, now()]).map_err(e)?;
    let id = tx.last_insert_rowid();
    if status == "pending_approval" {
        let preview: String = job.prompt.chars().take(300).collect();
        new_approval(&tx, "run_job", id, &job.project_id, &format!("Run “{}” with permission to edit files ({}). Prompt: {preview}", job.name, job.permission_mode))?;
        crate::productivity::notify(&tx, "approval", &format!("Approval needed: {}", job.name), "A scheduled prompt wants to edit files", "Scheduler", "high")?;
    }
    audit(&tx, actor_for(trigger), "job.run_requested", job_id, &format!("execution #{id}, {status}, policy {pol}"))?;
    tx.commit().map_err(e)?;
    Ok((get_execution(conn, id)?, status == "executing"))
}

fn actor_for(trigger: &str) -> &'static str { if trigger == "schedule" { "scheduler" } else { "user" } }

pub fn list_approvals(conn: &Connection, pending_only: bool) -> R<Vec<Approval>> {
    let mut s = conn.prepare("SELECT id,kind,execution_id,project_id,summary,status,note,created_at,decided_at FROM approval_requests WHERE (?1=0 OR status='pending') ORDER BY id DESC LIMIT 200").map_err(e)?;
    let rows = s.query_map([pending_only as i64], |r| Ok(Approval { id: r.get(0)?, kind: r.get(1)?, execution_id: r.get(2)?, project_id: r.get(3)?, summary: r.get(4)?, status: r.get(5)?, note: r.get(6)?, created_at: r.get(7)?, decided_at: r.get(8)? })).map_err(e)?;
    rows.collect::<rusqlite::Result<_>>().map_err(e)
}

/// Returns the execution id to start when a run approval was granted.
pub fn decide(conn: &Connection, approval_id: i64, approve: bool, note: &str) -> R<Option<i64>> {
    let (kind, exec_id, status): (String, i64, String) = conn.query_row("SELECT kind,execution_id,status FROM approval_requests WHERE id=?1", [approval_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .optional().map_err(e)?.ok_or("Approval request not found")?;
    if status != "pending" { return Err("This request was already decided".into()); }
    let exec = get_execution(conn, exec_id)?;
    let (expected, next) = match (kind.as_str(), approve) {
        ("run_job", true) => ("pending_approval", "executing"),
        ("run_job", false) => ("pending_approval", "rejected"),
        (_, true) => ("awaiting_approval", "completed"),
        (_, false) => ("awaiting_approval", "rejected"),
    };
    if exec.status != expected { return Err(format!("Execution is {}, not {expected}", exec.status)); }
    let tx = conn.unchecked_transaction().map_err(e)?;
    // Only the first of two simultaneous decisions (two clicks, or the app and another process) may start the run.
    let changed = tx.execute("UPDATE approval_requests SET status=?1, note=?2, decided_at=?3 WHERE id=?4 AND status='pending'", params![if approve { "approved" } else { "rejected" }, note.trim(), now(), approval_id]).map_err(e)?;
    if changed == 0 { return Err("This request was already decided".into()); }
    tx.execute("UPDATE job_executions SET status=?1, ended_at=CASE WHEN ?1 IN ('completed','rejected') THEN COALESCE(ended_at, ?2) ELSE ended_at END WHERE id=?3", params![next, now(), exec_id]).map_err(e)?;
    audit(&tx, "user", if approve { "approval.approve" } else { "approval.reject" }, &format!("execution #{exec_id}"), &format!("{kind}{}", if note.trim().is_empty() { String::new() } else { format!(": {}", note.trim()) }))?;
    tx.commit().map_err(e)?;
    Ok((kind == "run_job" && approve).then_some(exec_id))
}

fn pid_alive(pid: i64) -> bool {
    quiet_command("tasklist").args(["/FI", &format!("PID eq {pid}"), "/NH"]).output()
        .map(|o| String::from_utf8_lossy(&o.stdout).split_whitespace().any(|w| w == pid.to_string())).unwrap_or(false)
}

pub fn cancel(conn: &Connection, exec_id: i64) -> R<()> {
    let x = get_execution(conn, exec_id)?;
    match x.status.as_str() {
        "executing" => {} // the runner sees the flag within a fraction of a second and kills its own process tree
        "pending_approval" => { conn.execute("UPDATE approval_requests SET status='rejected', note='cancelled', decided_at=?1 WHERE execution_id=?2 AND status='pending'", params![now(), exec_id]).map_err(e)?; }
        s => return Err(format!("A {s} run cannot be cancelled")),
    }
    conn.execute("UPDATE job_executions SET status='cancelled', ended_at=?1 WHERE id=?2", params![now(), exec_id]).map_err(e)?;
    audit(conn, "user", "job.cancel", &format!("execution #{exec_id}"), "")?;
    Ok(())
}

pub fn retry(conn: &Connection, exec_id: i64) -> R<(Execution, bool)> {
    let x = get_execution(conn, exec_id)?;
    if !matches!(x.status.as_str(), "failed" | "cancelled" | "rejected") { return Err("Only failed, cancelled or rejected runs can be retried".into()); }
    request_run(conn, &x.job_id, "retry", x.attempt + 1)
}

/// After a crash or reboot: runs still marked executing whose process is gone are marked failed, not left hanging.
pub fn recover_interrupted(conn: &Connection) -> R<usize> {
    // `since` = the later of the request and its approval: an approved run has not been started yet when it is that recent.
    let rows: Vec<(i64, Option<i64>, i64, Option<i64>)> = conn.prepare("SELECT x.id, x.pid, MAX(x.created_at, COALESCE((SELECT MAX(a.decided_at) FROM approval_requests a WHERE a.execution_id=x.id), 0)), x.started_at
            FROM job_executions x WHERE x.status='executing'").map_err(e)?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))).map_err(e)?.collect::<rusqlite::Result<_>>().map_err(e)?;
    let mut n = 0;
    for (id, pid, since, started) in rows {
        // Past the runner's own time limit nothing is still supervising the run, whatever the pid says: after a reboot the pid
        // may belong to an unrelated process, and a run orphaned by quitting the app would otherwise block its project forever.
        let overdue = started.is_some_and(|s| now() - s > TIMEOUT.as_secs() as i64 + 300);
        if !overdue && (pid.is_some_and(pid_alive) || (pid.is_none() && now() - since < 120)) { continue; }
        conn.execute("UPDATE job_executions SET status='failed', error='Interrupted: Project OS or the computer stopped before the run finished', ended_at=?1 WHERE id=?2", params![now(), id]).map_err(e)?;
        audit(conn, "system", "job.recovered", &format!("execution #{id}"), "marked failed after interruption")?;
        n += 1;
    }
    Ok(n)
}

// ---------- process execution ----------
pub struct Invocation { pub program: String, pub args: Vec<String>, pub env: Vec<(String, String)>, pub cwd: std::path::PathBuf, pub stdin: Option<String> }

/// `claude -p --permission-mode <plan|acceptEdits> --setting-sources user --strict-mcp-config`, prompt on stdin.
/// Uses the prompt/mode snapshotted when the run was requested (what was approved is what runs). The prompt is never
/// an argv entry (so it can't be parsed as a flag), and the repo's own `.claude` settings/hooks and `.mcp.json` are not
/// loaded, so an untrusted clone can't run code through them. `bypassPermissions` is never used.
pub fn invocation(conn: &Connection, prompt: &str, mode: &str, project_id: &str, session: Option<&str>) -> R<Invocation> {
    let program = match get_setting(conn, "automation.claude_path")?.filter(|s| !s.trim().is_empty()) {
        Some(p) => p,
        None => crate::claude::resolve_claude().ok_or("Could not find claude on PATH; set its full path in Settings")?,
    };
    let mut env = Vec::new();
    // Same folder the terminal launcher uses; without `claude.dir` a headless run would look for the session in the scheduler's default folder.
    let mut cfg = None;
    for key in ["automation.claude_config_dir", "claude.dir"] { if cfg.is_none() { cfg = get_setting(conn, key)?.filter(|s| !s.trim().is_empty()); } }
    if let Some(dir) = cfg { env.push(("CLAUDE_CONFIG_DIR".into(), dir.trim().to_string())); }
    let mut args: Vec<String> = ["-p", "--permission-mode", mode, "--setting-sources", "user", "--strict-mcp-config"].map(String::from).to_vec();
    if let Some(sid) = session {
        // Resume mode: the session must still exist on disk, otherwise the run fails instead of silently starting fresh.
        if !crate::claude::is_uuid(sid) { return Err("Invalid session id".into()); }
        let file: Option<String> = conn.query_row("SELECT file_path FROM claude_sessions WHERE id=?1", [sid], |r| r.get(0)).optional().map_err(e)?;
        if !file.is_some_and(|f| Path::new(&f).is_file()) { return Err("The target Claude session no longer exists".into()); }
        args.extend(["--resume".to_string(), sid.to_string()]);
    }
    Ok(Invocation { program, args, env, cwd: project_dir(conn, project_id)?, stdin: Some(prompt.to_string()) })
}

/// Kills our own child and everything it started. Safe from pid reuse: we still hold the child's handle, so its pid
/// cannot be recycled until we reap it.
fn kill_tree(child: &mut std::process::Child) {
    let _ = quiet_command("taskkill").args(["/PID", &child.id().to_string(), "/T", "/F"]).output();
    let _ = child.kill();
    let _ = child.wait();
}

/// Runs the process for an `executing` execution and records the outcome. Blocking; call from a worker thread or headless mode.
pub fn run_process(conn: &Connection, exec_id: i64, inv: &Invocation, timeout: Duration) -> R<Execution> {
    let x = get_execution(conn, exec_id)?;
    if x.status != "executing" { return Err(format!("Execution is {}, not executing", x.status)); }
    let job = get_job(conn, &x.job_id)?;
    let mut cmd = quiet_command(&inv.program);
    cmd.args(&inv.args).current_dir(&inv.cwd).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::piped());
    if inv.stdin.is_some() { cmd.stdin(std::process::Stdio::piped()); }
    for (k, v) in &inv.env { cmd.env(k, v); }
    conn.execute("UPDATE job_executions SET started_at=?1 WHERE id=?2", params![now(), exec_id]).map_err(e)?;
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(err) => return finish(conn, exec_id, &job, None, String::new(), format!("Could not start {}: {err}", inv.program)),
    };
    conn.execute("UPDATE job_executions SET pid=?1 WHERE id=?2", params![child.id() as i64, exec_id]).map_err(e)?;
    if let (Some(text), Some(mut pipe)) = (inv.stdin.clone(), child.stdin.take()) {
        std::thread::spawn(move || { let _ = pipe.write_all(text.as_bytes()); }); // dropping the pipe closes stdin
    }
    let out_pipe = child.stdout.take().unwrap();
    let err_pipe = child.stderr.take().unwrap();
    // Bytes, then lossy text: read_to_string would stop at the first invalid UTF-8 byte, lose the output and leave the pipe undrained.
    let drain = |mut p: Box<dyn Read + Send>| std::thread::spawn(move || { let mut v = Vec::new(); let _ = p.read_to_end(&mut v); String::from_utf8_lossy(&v).into_owned() });
    let out_t = drain(Box::new(out_pipe));
    let err_t = drain(Box::new(err_pipe));
    let start = Instant::now();
    let mut ticks = 0u32;
    let code = loop {
        match child.try_wait() {
            Ok(Some(st)) => break st.code().map(i64::from),
            Ok(None) if start.elapsed() > timeout => { kill_tree(&mut child); break None; }
            Ok(None) => {
                ticks += 1;
                // Cancellation is a DB flag (it may come from the UI or another process); check it about once a second.
                if ticks % 5 == 0 && get_execution(conn, exec_id).map(|x| x.status == "cancelled").unwrap_or(false) { kill_tree(&mut child); break None; }
                std::thread::sleep(Duration::from_millis(200));
            }
            Err(err) => return finish(conn, exec_id, &job, None, String::new(), err.to_string()),
        }
    };
    let (out, err) = (out_t.join().unwrap_or_default(), err_t.join().unwrap_or_default());
    let err = if code.is_none() && start.elapsed() > timeout { format!("Timed out after {} minutes. {err}", timeout.as_secs() / 60) } else { err };
    finish(conn, exec_id, &job, code, out, err)
}

fn truncate(s: String) -> String { if s.len() <= MAX_OUTPUT { s } else { let mut cut = MAX_OUTPUT; while !s.is_char_boundary(cut) { cut -= 1; } format!("{}\n…[truncated]", &s[..cut]) } }

fn finish(conn: &Connection, exec_id: i64, job: &Job, code: Option<i64>, out: String, err: String) -> R<Execution> {
    // A cancel that happened while running wins.
    if get_execution(conn, exec_id)?.status == "cancelled" {
        conn.execute("UPDATE job_executions SET output=?1, error=?2, exit_code=?3 WHERE id=?4", params![truncate(out), truncate(err), code, exec_id]).map_err(e)?;
        return get_execution(conn, exec_id);
    }
    let ok = code == Some(0);
    let pol = policy(conn)?;
    let mode = get_execution_mode(conn, exec_id)?.unwrap_or_else(|| job.permission_mode.clone());
    let needs = matches!(gate(&pol, &mode, job.requires_approval), Gate::Run { result_needs_approval: true }) || mode != "plan";
    let status = if !ok { "failed" } else if needs { "awaiting_approval" } else { "completed" };
    let brief: String = err.chars().take(200).collect();
    let tx = conn.unchecked_transaction().map_err(e)?;
    tx.execute("UPDATE job_executions SET status=?1, exit_code=?2, output=?3, error=?4, ended_at=?5 WHERE id=?6", params![status, code, truncate(out), truncate(err), now(), exec_id]).map_err(e)?;
    if status == "awaiting_approval" { new_approval(&tx, "job_result", exec_id, &job.project_id, &format!("Review the result of “{}”", job.name))?; }
    let (cat, title) = match status { "failed" => ("scheduler", format!("Prompt failed: {}", job.name)), "awaiting_approval" => ("approval", format!("Review result: {}", job.name)), _ => ("prompt", format!("Prompt completed: {}", job.name)) };
    crate::productivity::notify(&tx, cat, &title, &brief, "Scheduler", if status == "failed" { "high" } else { "normal" })?;
    crate::projects::event(&tx, &job.project_id, "automation", &format!("Job “{}” run #{exec_id}: {status}", job.name)).map_err(e)?;
    audit(&tx, "system", "job.finished", &format!("execution #{exec_id}"), &format!("{status}, exit {code:?}"))?;
    tx.commit().map_err(e)?;
    get_execution(conn, exec_id)
}

// ---------- Windows Task Scheduler ----------
/// Control characters are not allowed in XML 1.0 at all (even escaped), so Task Scheduler would refuse the whole task.
fn xml_escape(s: &str) -> String { s.chars().filter(|c| !c.is_control() || matches!(c, '\t' | '\n' | '\r')).collect::<String>().replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;").replace('\'', "&apos;") }

pub fn os_task_name(job_id: &str) -> String { format!("ProjectOS\\job-{job_id}") }

/// Task Scheduler XML (locale-independent dates). `StartWhenAvailable` makes missed runs happen after a reboot.
pub fn task_xml(job: &Job, exe: &str, today: &str) -> R<String> {
    let time = job.run_time.as_deref().ok_or("This job has no run time")?;
    let trigger = match job.schedule.as_str() {
        "once" => format!("<TimeTrigger><StartBoundary>{}T{time}:00</StartBoundary><Enabled>true</Enabled></TimeTrigger>", job.run_day.as_deref().ok_or("This job has no run day")?),
        "daily" => format!("<CalendarTrigger><StartBoundary>{today}T{time}:00</StartBoundary><Enabled>true</Enabled><ScheduleByDay><DaysInterval>1</DaysInterval></ScheduleByDay></CalendarTrigger>"),
        "weekly" => {
            let day = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"].get(job.weekday.unwrap_or(-1) as usize).ok_or("This job has no weekday")?;
            format!("<CalendarTrigger><StartBoundary>{today}T{time}:00</StartBoundary><Enabled>true</Enabled><ScheduleByWeek><WeeksInterval>1</WeeksInterval><DaysOfWeek><{day} /></DaysOfWeek></ScheduleByWeek></CalendarTrigger>")
        }
        _ => return Err("Manual jobs are not scheduled".into()),
    };
    Ok(format!(r#"<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>Project OS: {name}</Description></RegistrationInfo>
  <Triggers>{trigger}</Triggers>
  <Principals><Principal id="Author"><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings><MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy><DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries><StopIfGoingOnBatteries>false</StopIfGoingOnBatteries><StartWhenAvailable>true</StartWhenAvailable><ExecutionTimeLimit>PT2H</ExecutionTimeLimit><Enabled>true</Enabled></Settings>
  <Actions Context="Author"><Exec><Command>{exe}</Command><Arguments>--run-job {id}</Arguments></Exec></Actions>
</Task>"#, name = xml_escape(&job.name), exe = xml_escape(exe), id = job.id))
}

/// Registers the job with Task Scheduler (explicit user action) and marks it scheduled.
pub fn schedule_job(conn: &Connection, job_id: &str, today: &str) -> R<Job> {
    if today.is_empty() || day_number(today).is_none() { return Err("Invalid date".into()); }
    let job = get_job(conn, job_id)?;
    if job.schedule == "manual" { return Err("Manual jobs run only with “Run now”".into()); }
    if let Some(other) = active_job_conflict(conn, &job.project_id, job_id)? {
        return Err(format!("“{other}” is already the active scheduled prompt for this project. Finish, pause or delete it first."));
    }
    if let Gate::Deny(r) = gate(&policy(conn)?, &job.permission_mode, job.requires_approval) { return Err(r); }
    if job.schedule == "once" {
        let when = format!("{} {}", job.run_day.clone().unwrap_or_default(), job.run_time.clone().unwrap_or_default());
        if job.run_day.as_deref().unwrap_or("") < today { return Err(format!("{when} is in the past")); }
    }
    let exe = std::env::current_exe().map_err(e)?;
    let xml = task_xml(&job, &exe.to_string_lossy(), today)?;
    let file = std::env::temp_dir().join(format!("projectos-{}.xml", job.id));
    let mut bytes = vec![0xFF, 0xFE]; // UTF-16LE BOM, as schtasks expects
    for u in xml.encode_utf16() { bytes.extend_from_slice(&u.to_le_bytes()); }
    std::fs::write(&file, bytes).map_err(e)?;
    let name = os_task_name(&job.id);
    let out = quiet_command("schtasks").args(["/Create", "/TN", &name, "/XML"]).arg(&file).arg("/F").output().map_err(|x| format!("Task Scheduler is unavailable: {x}"));
    let _ = std::fs::remove_file(&file);
    let out = out?;
    if !out.status.success() { return Err(format!("Task Scheduler refused the job: {}", String::from_utf8_lossy(&out.stderr).trim())); }
    // The unique index is the real guard (another process could have scheduled one meanwhile): undo the OS task if it refuses.
    if let Err(x) = conn.execute("UPDATE scheduled_jobs SET status='scheduled', os_task=?1, updated_at=?2 WHERE id=?3", params![name, now(), job_id]) {
        let _ = unregister_os_task(conn, job_id);
        return Err(if x.to_string().contains("UNIQUE") { "Another prompt was just scheduled for this project; only one can be active".into() } else { e(x) });
    }
    audit(conn, "user", "job.schedule", job_id, &format!("registered {name}"))?;
    get_job(conn, job_id)
}

pub fn unregister_os_task(conn: &Connection, job_id: &str) -> R<()> {
    let name = os_task_name(job_id);
    let out = quiet_command("schtasks").args(["/Delete", "/TN", &name, "/F"]).output().map_err(|x| format!("Task Scheduler is unavailable: {x}"))?;
    let err = String::from_utf8_lossy(&out.stderr);
    // "Not found" is judged by asking Task Scheduler (/Query), not by matching its English message, which differs per Windows language.
    if !out.status.success() && quiet_command("schtasks").args(["/Query", "/TN", &name]).output().map(|q| q.status.success()).unwrap_or(true) {
        return Err(format!("Could not remove the scheduled task: {}", err.trim()));
    }
    conn.execute("UPDATE scheduled_jobs SET os_task=NULL, updated_at=?1 WHERE id=?2", params![now(), job_id]).map_err(e)?;
    Ok(())
}

pub fn pause_job(conn: &Connection, job_id: &str) -> R<Job> {
    get_job(conn, job_id)?;
    unregister_os_task(conn, job_id)?;
    conn.execute("UPDATE scheduled_jobs SET status='paused', updated_at=?1 WHERE id=?2", params![now(), job_id]).map_err(e)?;
    audit(conn, "user", "job.pause", job_id, "")?;
    get_job(conn, job_id)
}

/// Days within [from, to] on which a scheduled job will fire (for the calendar).
pub fn occurrences(job: &Job, from: &str, to: &str) -> Vec<String> {
    let (Some(f), Some(t)) = (day_number(from), day_number(to)) else { return vec![] };
    let created = day_number(&unix_to_day(job.created_at)).unwrap_or(f);
    match job.schedule.as_str() {
        "once" => job.run_day.iter().filter(|d| d.as_str() >= from && d.as_str() <= to).cloned().collect(),
        "daily" => (f.max(created)..=t).map(|n| unix_to_day(n * 86400)).collect(),
        "weekly" => (f.max(created)..=t).filter(|n| (n + 3).rem_euclid(7) == job.weekday.unwrap_or(-1)).map(|n| unix_to_day(n * 86400)).collect(), // day 0 (1970-01-01) was a Thursday
        _ => vec![],
    }
}

/// Runs an `executing` execution to completion; setup problems (e.g. the folder vanished) are recorded as a failed run.
pub fn start_blocking(conn: &Connection, exec_id: i64) -> R<Execution> {
    let r = start_inner(conn, exec_id);
    if let Err(err) = &r { // a setup error must not leave the run "executing": it would block the project until the next restart
        let _ = conn.execute("UPDATE job_executions SET status='failed', error=?1, ended_at=?2 WHERE id=?3 AND status='executing'", params![format!("Could not run: {err}"), now(), exec_id]);
    }
    r
}

fn start_inner(conn: &Connection, exec_id: i64) -> R<Execution> {
    let x = get_execution(conn, exec_id)?;
    let job = get_job(conn, &x.job_id)?;
    let (prompt, mode): (String, String) = conn.query_row("SELECT prompt, permission_mode FROM job_executions WHERE id=?1", [exec_id], |r| Ok((r.get(0)?, r.get(1)?))).map_err(e)?;
    // The policy may have been tightened between the request/approval and now.
    if let Gate::Deny(reason) = gate(&policy(conn)?, &mode, job.requires_approval) { return finish(conn, exec_id, &job, None, String::new(), format!("Not started: {reason}")); }
    let session = resolve_session(conn, &job)?;
    conn.execute("UPDATE job_executions SET session_used=?1 WHERE id=?2", params![session, exec_id]).map_err(e)?;
    let inv = invocation(conn, &prompt, &mode, &job.project_id, session.as_deref()).and_then(|mut inv| {
        if let Some(rel) = job.repo_path.as_deref() { inv.cwd = repo_dir(conn, &job.project_id, rel)?; }
        Ok(inv)
    });
    let done = match inv {
        Ok(inv) => run_process(conn, exec_id, &inv, TIMEOUT)?,
        Err(err) => finish(conn, exec_id, &job, None, String::new(), err)?,
    };
    // Automatic retries (job.max_retries) for failed runs only; a cancel or a rejection is never retried.
    if done.status == "failed" && done.attempt <= job.max_retries {
        audit(conn, "system", "job.auto_retry", &job.id, &format!("attempt {} of {}", done.attempt + 1, job.max_retries + 1))?;
        if let Ok((next, true)) = request_run(conn, &job.id, "retry", done.attempt + 1) { return start_blocking(conn, next.id); }
    }
    Ok(done)
}

/// Another job of this project that is already the active scheduled prompt (its name), if any.
pub fn active_job_conflict(conn: &Connection, project_id: &str, except_job: &str) -> R<Option<String>> {
    conn.query_row("SELECT name FROM scheduled_jobs WHERE project_id=?1 AND status='scheduled' AND id<>?2 LIMIT 1", params![project_id, except_job], |r| r.get(0)).optional().map_err(e)
}

/// The Claude session a run should continue, decided at run time:
/// 1. the session explicitly chosen for the job, if its transcript still exists;
/// 2. otherwise the most recently active session confirmed-linked to the project whose transcript exists and that is not in use
///    (no transcript write in the last 10 minutes, so a run never interleaves with someone typing in that session);
/// 3. otherwise None: a new Claude process starts in the project folder. A session is never invented.
pub fn resolve_session(conn: &Connection, job: &Job) -> R<Option<String>> {
    let exists = |id: &str| -> R<Option<i64>> {
        let row: Option<(String, i64)> = conn.query_row("SELECT file_path, file_mtime FROM claude_sessions WHERE id=?1", [id], |r| Ok((r.get(0)?, r.get(1)?))).optional().map_err(e)?;
        // The transcript's own modified time, not the copy from the last discovery: a headless run may start with the app closed,
        // when the stored value is old and a session someone is typing in right now would look idle.
        let on_disk = |f: &str| std::fs::metadata(f).and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs() as i64);
        Ok(row.filter(|(f, _)| Path::new(f).is_file()).map(|(f, m)| on_disk(&f).unwrap_or(m)))
    };
    if let Some(sid) = job.session_id.as_deref() { if exists(sid)?.is_some() { return Ok(Some(sid.to_string())); } }
    let mut s = conn.prepare("SELECT c.id FROM claude_sessions c JOIN session_project_links k ON k.session_id=c.id AND k.status='confirmed'
        WHERE k.project_id=?1 ORDER BY MAX(COALESCE(c.ended_at,0), c.file_mtime) DESC").map_err(e)?;
    let ids: Vec<String> = s.query_map([&job.project_id], |r| r.get(0)).map_err(e)?.collect::<rusqlite::Result<_>>().map_err(e)?;
    for id in ids {
        if let Some(mtime) = exists(&id)? { if now() - mtime > 600 { return Ok(Some(id)); } }
    }
    Ok(None)
}

/// A nested Git repository inside the project (relative path); refuses anything outside the project folder.
pub fn repo_dir(conn: &Connection, project_id: &str, rel: &str) -> R<std::path::PathBuf> {
    let rel = rel.trim();
    if rel.contains("..") || Path::new(rel).is_absolute() || rel.contains(':') { return Err("Repository must be a folder inside the project".into()); }
    let root = project_dir(conn, project_id)?.canonicalize().map_err(e)?;
    let dir = root.join(rel).canonicalize().map_err(|_| format!("Repository folder “{rel}” does not exist"))?;
    if !dir.starts_with(&root) { return Err("Repository must be a folder inside the project".into()); }
    if !dir.join(".git").exists() { return Err(format!("“{rel}” is not a Git repository")); }
    Ok(crate::devenv::plain(dir))
}

/// Git repositories in the project: "" for the project folder itself, then nested ones (depth ≤ 3, no symlinks, skipping excluded folders).
pub fn project_repos(conn: &Connection, project_id: &str) -> R<Vec<String>> {
    let root = project_dir(conn, project_id)?;
    let ex = crate::scan::excludes(conn).map_err(e)?;
    let mut out = Vec::new();
    if root.join(".git").exists() { out.push(String::new()); }
    fn walk(base: &Path, d: &Path, depth: usize, ex: &std::collections::HashSet<String>, out: &mut Vec<String>) {
        if depth > 3 || out.len() > 50 { return; }
        let Ok(rd) = std::fs::read_dir(d) else { return };
        for en in rd.flatten() {
            let Ok(ft) = en.file_type() else { continue };
            let name = en.file_name().to_string_lossy().to_lowercase();
            if !ft.is_dir() || name.starts_with('.') || ex.contains(&name) { continue; }
            let p = en.path();
            if p.join(".git").exists() { out.push(p.strip_prefix(base).unwrap_or(&p).to_string_lossy().replace('\\', "/")); }
            walk(base, &p, depth + 1, ex, out);
        }
    }
    walk(&root, &root, 1, &ex, &mut out);
    Ok(out)
}

fn get_execution_mode(conn: &Connection, exec_id: i64) -> R<Option<String>> {
    conn.query_row("SELECT permission_mode FROM job_executions WHERE id=?1", [exec_id], |r| r.get(0)).optional().map_err(e)
}

/// Headless entry used by Task Scheduler: `project-os.exe --run-job <id>`.
pub fn run_headless(db_path: &Path, job_id: &str) -> R<String> {
    let conn = crate::db::open(db_path).map_err(e)?;
    recover_interrupted(&conn)?; // the app may not have been started since a crash; a stuck run would refuse this one
    let (x, start) = request_run(&conn, job_id, "schedule", 1)?;
    if !start { return Ok(format!("Execution #{} is waiting for approval", x.id)); }
    let job = get_job(&conn, job_id)?;
    let done = start_blocking(&conn, x.id)?;
    if job.schedule == "once" { conn.execute("UPDATE scheduled_jobs SET status='paused', os_task=NULL WHERE id=?1", [job_id]).map_err(e)?; let _ = unregister_os_task(&conn, job_id); }
    Ok(format!("Execution #{} {}", done.id, done.status))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::memory;
    use crate::projects::{create_project, set_setting, tests_input};

    fn setup() -> (Connection, String, std::path::PathBuf) {
        let c = memory();
        let dir = std::env::temp_dir().join(format!("projos-auto-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut i = tests_input("P"); i.path = Some(dir.to_string_lossy().to_string());
        let p = create_project(&c, &i).unwrap();
        (c, p.id, dir)
    }
    fn job(project: &str, mode: &str) -> JobInput {
        JobInput { project_id: project.into(), task_id: None, name: "Nightly review".into(), prompt: "Review the diff & summarise \"risks\"".into(), schedule: "manual".into(),
            run_day: None, run_time: None, weekday: None, permission_mode: mode.into(), requires_approval: false, session_id: None, max_retries: 0, repo_path: None }
    }

    #[test]
    fn policy_gate_table() {
        assert!(matches!(gate("read_only", "plan", false), Gate::Deny(_)));
        assert!(matches!(gate("suggest_only", "plan", false), Gate::Deny(_)));
        assert_eq!(gate("execute_approved", "plan", false), Gate::Run { result_needs_approval: true });
        assert_eq!(gate("execute_low_risk", "plan", false), Gate::Run { result_needs_approval: false });
        assert_eq!(gate("execute_low_risk", "acceptEdits", false), Gate::NeedsRunApproval);
        assert_eq!(gate("execute_approved", "acceptEdits", false), Gate::NeedsRunApproval);
    }

    #[test]
    fn job_validation() {
        let (c, p, dir) = setup();
        assert!(create_job(&c, &JobInput { permission_mode: "bypassPermissions".into(), ..job(&p, "plan") }).is_err());
        assert!(create_job(&c, &JobInput { schedule: "daily".into(), ..job(&p, "plan") }).unwrap_err().contains("time"));
        assert!(create_job(&c, &JobInput { schedule: "weekly".into(), run_time: Some("09:00".into()), weekday: Some(9), ..job(&p, "plan") }).is_err());
        let other = create_project(&c, &tests_input("No folder")).unwrap();
        assert!(create_job(&c, &job(&other.id, "plan")).unwrap_err().contains("folder"));
        let j = create_job(&c, &job(&p, "plan")).unwrap();
        assert_eq!(j.status, "draft");
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn edit_jobs_need_run_approval_and_results_need_review() {
        let (c, p, dir) = setup();
        let j = create_job(&c, &job(&p, "acceptEdits")).unwrap();
        let (x, start) = request_run(&c, &j.id, "manual", 1).unwrap();
        assert!(!start && x.status == "pending_approval");
        assert!(request_run(&c, &j.id, "manual", 1).is_err()); // one pending run at a time
        let a = &list_approvals(&c, true).unwrap()[0];
        assert_eq!(decide(&c, a.id, true, "ok").unwrap(), Some(x.id));
        assert!(decide(&c, a.id, true, "").is_err()); // decided once
        assert_eq!(get_execution(&c, x.id).unwrap().status, "executing");
        // simulate the process with a harmless command
        let inv = Invocation { program: "cmd".into(), args: vec!["/C".into(), "echo".into(), "done".into()], env: vec![], cwd: dir.clone(), stdin: None };
        let done = run_process(&c, x.id, &inv, Duration::from_secs(30)).unwrap();
        assert_eq!(done.status, "awaiting_approval");
        assert!(done.output.contains("done"));
        let review = list_approvals(&c, true).unwrap().into_iter().find(|a| a.kind == "job_result").unwrap();
        decide(&c, review.id, false, "not convinced").unwrap();
        assert_eq!(get_execution(&c, x.id).unwrap().status, "rejected");
        assert!(list_audit(&c, 50).unwrap().iter().any(|a| a.action == "approval.reject"));
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn policies_deny_failures_retry_and_recovery() {
        let (c, p, dir) = setup();
        let j = create_job(&c, &job(&p, "plan")).unwrap();
        set_setting(&c, "automation.permission", "read_only").unwrap();
        assert!(request_run(&c, &j.id, "manual", 1).is_err());
        set_setting(&c, "automation.permission", "execute_low_risk").unwrap();
        let (x, start) = request_run(&c, &j.id, "manual", 1).unwrap();
        assert!(start);
        let bad = Invocation { program: "cmd".into(), args: vec!["/C".into(), "exit".into(), "3".into()], env: vec![], cwd: dir.clone(), stdin: None };
        let f = run_process(&c, x.id, &bad, Duration::from_secs(30)).unwrap();
        assert_eq!((f.status.as_str(), f.exit_code), ("failed", Some(3)));
        let (r, _) = retry(&c, x.id).unwrap();
        assert_eq!(r.attempt, 2);
        let ok = Invocation { program: "cmd".into(), args: vec!["/C".into(), "echo".into(), "fine".into()], env: vec![], cwd: dir.clone(), stdin: None };
        assert_eq!(run_process(&c, r.id, &ok, Duration::from_secs(30)).unwrap().status, "completed"); // low-risk, no review requested
        let missing = Invocation { program: "definitely-not-a-program".into(), args: vec![], env: vec![], cwd: dir.clone(), stdin: None };
        let (y, _) = request_run(&c, &j.id, "manual", 1).unwrap();
        let m = run_process(&c, y.id, &missing, Duration::from_secs(5)).unwrap();
        assert!(m.status == "failed" && m.error.contains("Could not start"));
        // an "executing" row with no live process is recovered as failed
        c.execute("INSERT INTO job_executions(job_id,status,trigger,pid,created_at) VALUES(?1,'executing','manual',999999,0)", [&j.id]).unwrap();
        assert_eq!(recover_interrupted(&c).unwrap(), 1);
        // scheduled runs of a draft job are skipped
        assert!(request_run(&c, &j.id, "schedule", 1).unwrap_err().contains("draft"));
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn editing_a_job_revokes_pending_run_approval_and_cancel_stops_runs() {
        let (c, p, dir) = setup();
        let j = create_job(&c, &job(&p, "acceptEdits")).unwrap();
        let (x, _) = request_run(&c, &j.id, "manual", 1).unwrap();
        update_job(&c, &j.id, &JobInput { prompt: "something else".into(), ..job(&p, "acceptEdits") }).unwrap();
        assert_eq!(get_execution(&c, x.id).unwrap().status, "cancelled");
        assert!(list_approvals(&c, true).unwrap().is_empty());
        // a cancel flag set while running stops the process
        set_setting(&c, "automation.permission", "execute_low_risk").unwrap();
        let j2 = create_job(&c, &job(&p, "plan")).unwrap();
        let (y, _) = request_run(&c, &j2.id, "manual", 1).unwrap();
        let path = std::env::temp_dir().join(format!("projos-cancel-{}.sqlite", uuid::Uuid::new_v4()));
        c.execute("VACUUM INTO ?1", [path.to_string_lossy()]).unwrap();
        let other = crate::db::open(&path).unwrap();
        let t = std::thread::spawn({ let path = path.clone(); move || {
            std::thread::sleep(Duration::from_millis(800));
            let c2 = crate::db::open(&path).unwrap();
            cancel(&c2, y.id).unwrap();
        }});
        let slow = Invocation { program: "powershell".into(), args: vec!["-NoProfile".into(), "-Command".into(), "Start-Sleep 20".into()], env: vec![], cwd: dir.clone(), stdin: None };
        let started = Instant::now();
        let r = run_process(&other, y.id, &slow, Duration::from_secs(60)).unwrap();
        t.join().unwrap();
        assert_eq!(r.status, "cancelled");
        assert!(started.elapsed() < Duration::from_secs(10));
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn prompt_goes_through_stdin_not_argv() {
        let (c, p, dir) = setup();
        set_setting(&c, "automation.permission", "execute_low_risk").unwrap();
        set_setting(&c, "automation.claude_path", "claude-test").unwrap();
        let j = create_job(&c, &JobInput { prompt: "--dangerously-skip-permissions".into(), ..job(&p, "plan") }).unwrap();
        let (x, _) = request_run(&c, &j.id, "manual", 1).unwrap();
        let inv = invocation(&c, &j.prompt, "plan", &p, None).unwrap();
        assert!(!inv.args.iter().any(|a| a.contains("dangerously")));
        assert_eq!(inv.stdin.as_deref(), Some("--dangerously-skip-permissions"));
        assert!(inv.args.windows(2).any(|w| w == ["--setting-sources", "user"]));
        // stdin really reaches the process
        let echo = Invocation { program: "powershell".into(), args: vec!["-NoProfile".into(), "-Command".into(), "$input | ForEach-Object { 'got:' + $_ }".into()], env: vec![], cwd: dir.clone(), stdin: Some("hello".into()) };
        assert!(run_process(&c, x.id, &echo, Duration::from_secs(30)).unwrap().output.contains("got:hello"));
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn timeout_kills_long_runs() {
        let (c, p, dir) = setup();
        set_setting(&c, "automation.permission", "execute_low_risk").unwrap();
        let j = create_job(&c, &job(&p, "plan")).unwrap();
        let (x, _) = request_run(&c, &j.id, "manual", 1).unwrap();
        let slow = Invocation { program: "powershell".into(), args: vec!["-NoProfile".into(), "-Command".into(), "Start-Sleep 10".into()], env: vec![], cwd: dir.clone(), stdin: None };
        let r = run_process(&c, x.id, &slow, Duration::from_secs(1)).unwrap();
        assert!(r.status == "failed" && r.error.contains("Timed out"));
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn task_xml_and_occurrences() {
        let j = Job { id: "abc".into(), project_id: "p".into(), task_id: None, name: "Review <&>".into(), prompt: "".into(), schedule: "weekly".into(), run_day: None,
            run_time: Some("09:30".into()), weekday: Some(0), permission_mode: "plan".into(), requires_approval: true, status: "draft".into(), os_task: None, created_at: 0, updated_at: 0, session_id: None, max_retries: 0, repo_path: None };
        let xml = task_xml(&j, "C:\\Program Files\\Project OS\\project-os.exe", "2026-11-10").unwrap();
        assert!(xml.contains("<Monday />") && xml.contains("2026-11-10T09:30:00") && xml.contains("Review &lt;&amp;&gt;") && xml.contains("--run-job abc"));
        assert_eq!(occurrences(&j, "2026-11-01", "2026-11-30"), vec!["2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23", "2026-11-30"]);
        let d = Job { schedule: "daily".into(), ..j };
        assert_eq!(occurrences(&d, "2026-11-01", "2026-11-03").len(), 3);
        assert!(task_xml(&Job { schedule: "manual".into(), ..d }, "x", "2026-11-10").is_err());
    }
}

#[cfg(test)]
mod os_check {
    /// Manual: registers a throwaway Task Scheduler entry from generated XML, verifies it, then deletes it.
    /// `cargo test schtasks_accepts_xml -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn schtasks_accepts_xml() {
        let j = super::Job { id: "selftest-0000".into(), project_id: "p".into(), task_id: None, name: "Project OS self-test".into(), prompt: "".into(), schedule: "weekly".into(),
            run_day: None, run_time: Some("03:15".into()), weekday: Some(6), permission_mode: "plan".into(), requires_approval: true, status: "draft".into(), os_task: None, created_at: 0, updated_at: 0, session_id: None, max_retries: 0, repo_path: None };
        let xml = super::task_xml(&j, r"C:\Windows\System32\where.exe", "2026-11-10").unwrap();
        let file = std::env::temp_dir().join("projectos-selftest.xml");
        let mut bytes = vec![0xFF, 0xFE];
        for u in xml.encode_utf16() { bytes.extend_from_slice(&u.to_le_bytes()); }
        std::fs::write(&file, bytes).unwrap();
        let name = super::os_task_name(&j.id);
        let c = crate::util::quiet_command("schtasks").args(["/Create", "/TN", &name, "/XML"]).arg(&file).arg("/F").output().unwrap();
        println!("create: {} {}", String::from_utf8_lossy(&c.stdout).trim(), String::from_utf8_lossy(&c.stderr).trim());
        let q = crate::util::quiet_command("schtasks").args(["/Query", "/TN", &name, "/FO", "LIST"]).output().unwrap();
        println!("query: {}", String::from_utf8_lossy(&q.stdout).lines().filter(|l| l.contains("Next Run") || l.contains("Status")).collect::<Vec<_>>().join(" | "));
        let d = crate::util::quiet_command("schtasks").args(["/Delete", "/TN", &name, "/F"]).output().unwrap();
        println!("delete: {}", String::from_utf8_lossy(&d.stdout).trim());
        std::fs::remove_file(file).ok();
        assert!(c.status.success() && d.status.success());
    }
}

#[cfg(test)]
mod scheduler_v3 {
    use super::*;
    use crate::db::memory;
    use crate::projects::{create_project, tests_input};

    fn project(c: &Connection, name: &str) -> (String, std::path::PathBuf) {
        let dir = std::env::temp_dir().join(format!("projos-sched-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut i = tests_input(name); i.path = Some(dir.to_string_lossy().to_string());
        (create_project(c, &i).unwrap().id, dir)
    }
    fn input(p: &str, name: &str) -> JobInput {
        JobInput { project_id: p.into(), task_id: None, name: name.into(), prompt: "Summarise risks".into(), schedule: "manual".into(), run_day: None, run_time: None, weekday: None,
            permission_mode: "plan".into(), requires_approval: false, session_id: None, max_retries: 0, repo_path: None }
    }

    #[test]
    fn one_active_scheduled_prompt_per_project_is_a_database_rule() {
        let c = memory();
        let (a, _) = project(&c, "A"); let (b, _) = project(&c, "B");
        let j1 = create_job(&c, &input(&a, "first")).unwrap();
        let j2 = create_job(&c, &input(&a, "second")).unwrap();
        let j3 = create_job(&c, &input(&b, "other project")).unwrap();
        c.execute("UPDATE scheduled_jobs SET status='scheduled' WHERE id=?1", [&j1.id]).unwrap();
        assert_eq!(active_job_conflict(&c, &a, &j2.id).unwrap().as_deref(), Some("first"));
        assert!(active_job_conflict(&c, &a, &j1.id).unwrap().is_none());
        // Even a direct write cannot create a second active prompt for the project...
        assert!(c.execute("UPDATE scheduled_jobs SET status='scheduled' WHERE id=?1", [&j2.id]).is_err());
        // ...but another project, or once the first is paused, is fine.
        c.execute("UPDATE scheduled_jobs SET status='scheduled' WHERE id=?1", [&j3.id]).unwrap();
        c.execute("UPDATE scheduled_jobs SET status='paused' WHERE id=?1", [&j1.id]).unwrap();
        c.execute("UPDATE scheduled_jobs SET status='scheduled' WHERE id=?1", [&j2.id]).unwrap();
    }

    #[test]
    fn only_one_prompt_runs_per_project_at_a_time() {
        let c = memory();
        let (a, _) = project(&c, "A"); let (b, _) = project(&c, "B");
        let j1 = create_job(&c, &input(&a, "first")).unwrap();
        let j2 = create_job(&c, &input(&a, "second")).unwrap();
        let j3 = create_job(&c, &input(&b, "elsewhere")).unwrap();
        let (x, started) = request_run(&c, &j1.id, "manual", 1).unwrap();
        assert!(started);
        assert!(request_run(&c, &j2.id, "manual", 1).unwrap_err().contains("only one prompt per project"));
        assert!(request_run(&c, &j3.id, "manual", 1).is_ok()); // another project runs in parallel
        // The trigger refuses even a raw insert that bypasses request_run.
        let raw = c.execute("INSERT INTO job_executions(job_id,status,trigger,created_at) VALUES(?1,'executing','manual',0)", [&j2.id]);
        assert!(raw.unwrap_err().to_string().contains("already running"));
        // Finishing releases the project.
        c.execute("UPDATE job_executions SET status='completed' WHERE id=?1", [x.id]).unwrap();
        assert!(request_run(&c, &j2.id, "manual", 1).is_ok());
    }

    #[test]
    fn session_resolution_prefers_explicit_then_latest_idle_then_new() {
        let c = memory();
        let (a, dir) = project(&c, "A");
        let mk = |id: &str, age: i64| {
            let f = dir.join(format!("{id}.jsonl"));
            std::fs::write(&f, "{}").unwrap();
            touch(&f, age);
            c.execute("INSERT INTO claude_sessions(id,file_path,file_mtime,ended_at,discovered_at) VALUES(?1,?2,?3,?3,0)", params![id, f.to_string_lossy(), now() - age]).unwrap();
            c.execute("INSERT INTO session_project_links(session_id,project_id,status,method) VALUES(?1,?2,'confirmed','folder')", params![id, a]).unwrap();
        };
        let mut job = get_job(&c, &create_job(&c, &input(&a, "j")).unwrap().id).unwrap();
        assert_eq!(resolve_session(&c, &job).unwrap(), None); // nothing linked: a new Claude process
        mk("00000000-0000-4000-8000-000000000001", 7200); // older, idle
        mk("00000000-0000-4000-8000-000000000002", 30);   // newest, but in use right now
        assert_eq!(resolve_session(&c, &job).unwrap().as_deref(), Some("00000000-0000-4000-8000-000000000001"));
        job.session_id = Some("00000000-0000-4000-8000-000000000002".into());
        assert_eq!(resolve_session(&c, &job).unwrap().as_deref(), Some("00000000-0000-4000-8000-000000000002")); // explicit choice wins
        job.session_id = Some("00000000-0000-4000-8000-000000000009".into()); // chosen session no longer exists: fall back
        assert_eq!(resolve_session(&c, &job).unwrap().as_deref(), Some("00000000-0000-4000-8000-000000000001"));
    }

    /// Sets a file's modified time to `age` seconds ago (session activity is read from the transcript file itself).
    fn touch(f: &std::path::Path, age: i64) {
        let at = std::time::SystemTime::now() - Duration::from_secs(age as u64);
        std::fs::OpenOptions::new().write(true).open(f).unwrap().set_modified(at).unwrap();
    }

    #[test]
    fn a_session_written_to_right_now_is_in_use_even_if_the_stored_time_is_old() {
        let c = memory();
        let (a, dir) = project(&c, "A");
        let f = dir.join("s.jsonl");
        std::fs::write(&f, "{}").unwrap(); // just written: someone is using it
        let id = "00000000-0000-4000-8000-000000000007";
        c.execute("INSERT INTO claude_sessions(id,file_path,file_mtime,ended_at,discovered_at) VALUES(?1,?2,?3,?3,0)", params![id, f.to_string_lossy(), now() - 7200]).unwrap();
        c.execute("INSERT INTO session_project_links(session_id,project_id,status,method) VALUES(?1,?2,'confirmed','folder')", params![id, a]).unwrap();
        let job = get_job(&c, &create_job(&c, &input(&a, "j")).unwrap().id).unwrap();
        assert_eq!(resolve_session(&c, &job).unwrap(), None, "the file was modified seconds ago, whatever discovery stored");
        touch(&f, 3600);
        assert_eq!(resolve_session(&c, &job).unwrap().as_deref(), Some(id));
    }

    #[test]
    fn stuck_runs_are_recovered_and_headless_runs_recover_first() {
        let c = memory();
        let (a, _) = project(&c, "A");
        let j = create_job(&c, &input(&a, "j")).unwrap();
        // a live pid (this test process) that has been "executing" past the time limit is a recycled or orphaned pid
        c.execute("INSERT INTO job_executions(job_id,status,trigger,pid,started_at,created_at) VALUES(?1,'executing','manual',?2,?3,?3)", params![j.id, std::process::id() as i64, now() - 60]).unwrap();
        assert_eq!(recover_interrupted(&c).unwrap(), 0, "alive and within the limit: left alone");
        c.execute("UPDATE job_executions SET started_at=?1, created_at=?1", [now() - (TIMEOUT.as_secs() as i64 + 600)]).unwrap();
        assert_eq!(recover_interrupted(&c).unwrap(), 1);
        assert!(request_run(&c, &j.id, "manual", 1).is_ok(), "the project is free again");
        c.execute("UPDATE job_executions SET status='failed'", []).unwrap();
        // an approved run that has not started yet (old request, fresh approval, no pid) is not "interrupted"
        c.execute("INSERT INTO job_executions(job_id,status,trigger,created_at) VALUES(?1,'executing','manual',?2)", params![j.id, now() - 7200]).unwrap();
        let x = c.last_insert_rowid();
        c.execute("INSERT INTO approval_requests(kind,execution_id,project_id,summary,status,created_at,decided_at) VALUES('run_job',?1,?2,'s','approved',?3,?4)", params![x, a, now() - 7200, now() - 5]).unwrap();
        assert_eq!(recover_interrupted(&c).unwrap(), 0);
        // a headless run first clears what a crash left behind, then is refused by policy here (nothing is launched)
        let path = std::env::temp_dir().join(format!("projos-headless-{}.sqlite", uuid::Uuid::new_v4()));
        c.execute("UPDATE job_executions SET status='failed'", []).unwrap();
        c.execute("INSERT INTO job_executions(job_id,status,trigger,pid,created_at) VALUES(?1,'executing','manual',999999,0)", [&j.id]).unwrap();
        crate::projects::set_setting(&c, "automation.permission", "read_only").unwrap();
        c.execute("UPDATE scheduled_jobs SET status='scheduled'", []).unwrap(); // scheduled runs of other states are skipped before the policy is checked
        c.execute("VACUUM INTO ?1", [path.to_string_lossy()]).unwrap();
        assert!(run_headless(&path, &j.id).unwrap_err().contains("read-only"));
        let after = crate::db::open(&path).unwrap();
        let stuck: i64 = after.query_row("SELECT COUNT(*) FROM job_executions WHERE status='executing'", [], |r| r.get(0)).unwrap();
        assert_eq!(stuck, 0);
    }

    #[test]
    fn setup_errors_do_not_leave_a_run_executing_and_non_utf8_output_is_kept() {
        let c = memory();
        let (a, dir) = project(&c, "A");
        let j = create_job(&c, &input(&a, "j")).unwrap();
        crate::projects::set_setting(&c, "automation.permission", "execute_low_risk").unwrap();
        let (x, _) = request_run(&c, &j.id, "manual", 1).unwrap();
        c.execute_batch("PRAGMA foreign_keys=OFF").unwrap();
        c.execute("DELETE FROM scheduled_jobs WHERE id=?1", [&j.id]).unwrap();
        assert!(start_blocking(&c, x.id).is_err());
        assert_eq!(get_execution(&c, x.id).unwrap().status, "failed");
        c.execute_batch("PRAGMA foreign_keys=ON").unwrap();
        // output that is not valid UTF-8 is not lost (and the pipe keeps draining)
        let j2 = create_job(&c, &input(&a, "j2")).unwrap();
        let (y, _) = request_run(&c, &j2.id, "manual", 1).unwrap();
        let bytes = Invocation { program: "powershell".into(), args: vec!["-NoProfile".into(), "-Command".into(), "[Console]::OpenStandardOutput().Write([byte[]](255,65,66),0,3)".into()], env: vec![], cwd: dir.clone(), stdin: None };
        assert!(run_process(&c, y.id, &bytes, Duration::from_secs(30)).unwrap().output.contains("AB"));
        // headless runs look in the folder discovery uses, unless the automation folder is set
        crate::projects::set_setting(&c, "automation.claude_path", "claude-test").unwrap();
        crate::projects::set_setting(&c, "claude.dir", "D:/claude-home").unwrap();
        assert_eq!(invocation(&c, "p", "plan", &a, None).unwrap().env, vec![("CLAUDE_CONFIG_DIR".to_string(), "D:/claude-home".to_string())]);
        crate::projects::set_setting(&c, "automation.claude_config_dir", "D:/job-home").unwrap();
        assert_eq!(invocation(&c, "p", "plan", &a, None).unwrap().env[0].1, "D:/job-home");
        assert!(!xml_escape("a\u{7}b\u{1b}c&").contains(['\u{7}', '\u{1b}']) && xml_escape("a\u{7}b&") == "ab&amp;");
    }

    #[test]
    fn removing_a_task_that_is_not_registered_is_not_an_error() {
        let c = memory();
        assert!(unregister_os_task(&c, &uuid::Uuid::new_v4().to_string()).is_ok());
    }

    #[test]
    fn repositories_stay_inside_the_project() {
        let c = memory();
        let (a, dir) = project(&c, "A");
        std::fs::create_dir_all(dir.join("services/api/.git")).unwrap();
        std::fs::create_dir_all(dir.join("node_modules/dep/.git")).unwrap();
        assert_eq!(project_repos(&c, &a).unwrap(), vec!["services/api".to_string()]);
        assert!(repo_dir(&c, &a, "services/api").is_ok());
        assert!(repo_dir(&c, &a, "../elsewhere").is_err());
        assert!(repo_dir(&c, &a, "services").unwrap_err().contains("not a Git repository"));
        assert!(create_job(&c, &JobInput { repo_path: Some("C:/Windows".into()), ..input(&a, "x") }).is_err());
        assert_eq!(create_job(&c, &JobInput { repo_path: Some("services/api".into()), ..input(&a, "x") }).unwrap().repo_path.as_deref(), Some("services/api"));
    }
}
