#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod activity;
mod analytics;
mod automation;
mod autopreview;
mod calendar;
mod capture;
mod claude;
mod db;
mod devenv;
mod diagnostics;
mod gitops;
mod intel;
mod planning;
mod productivity;
mod projects;
mod scan;
mod tasks;
mod terminal;
mod util;

use projects::{DashboardStats, Domain, Project, ProjectEvent, ProjectInput, SearchHit, Workspace};
use rusqlite::{Connection, OptionalExtension};
use scan::{Candidate, ScanHistory, ScanReport, ScanRoot};
use std::{path::PathBuf, sync::Mutex};
use tauri::{AppHandle, Manager, State};
use activity::{EngEvent, Evidence, EvidenceSuggestion, GitCommit, GitStatus, TimelineItem};
use automation::{Approval, AuditEntry, Execution, Job, JobInput};
use calendar::{Block, Conflict, Reminder};
use claude::{DiscoveryResult, Session};
use intel::{Debt, Decision, DecisionInput, Health, Insight, Knowledge, KnowledgeInput, Revision};
use planning::{Milestone, Recommendation, TimeSummary, WorkSession, WorkSessionInput};
use tasks::{Phase, Progress, Task, TaskHistory, TaskInput};

struct Db(Mutex<Connection>, PathBuf);

type R<T> = Result<T, String>;

fn with<T>(db: &State<Db>, f: impl FnOnce(&Connection) -> R<T>) -> R<T> {
    let conn = db.0.lock().map_err(|_| "Database is unavailable (lock poisoned); restart the app".to_string())?;
    f(&conn)
}

// Thin command layer: every command delegates to a tested function in a module.
#[tauri::command] fn list_workspaces(db: State<Db>) -> R<Vec<Workspace>> { with(&db, projects::list_workspaces) }
#[tauri::command] fn create_workspace(name: String, db: State<Db>) -> R<Workspace> { with(&db, |c| projects::create_workspace(c, &name)) }
#[tauri::command] fn rename_workspace(id: String, name: String, db: State<Db>) -> R<()> { with(&db, |c| projects::rename_workspace(c, &id, &name)) }
#[tauri::command] fn delete_workspace(id: String, db: State<Db>) -> R<()> { with(&db, |c| projects::delete_workspace(c, &id)) }
#[tauri::command] fn list_domains(db: State<Db>) -> R<Vec<Domain>> { with(&db, projects::list_domains) }
#[tauri::command] fn create_domain(workspace_id: String, name: String, db: State<Db>) -> R<Domain> { with(&db, |c| projects::create_domain(c, &workspace_id, &name)) }

#[tauri::command] fn list_projects(db: State<Db>) -> R<Vec<Project>> { with(&db, projects::list_projects) }
#[tauri::command] fn create_project(input: ProjectInput, db: State<Db>) -> R<Project> { with(&db, |c| projects::create_project(c, &input)) }
#[tauri::command] fn update_project(project_id: String, input: ProjectInput, db: State<Db>) -> R<Project> { with(&db, |c| projects::update_project(c, &project_id, &input)) }
#[tauri::command] fn project_events(project_id: String, db: State<Db>) -> R<Vec<ProjectEvent>> { with(&db, |c| projects::project_events(c, &project_id)) }
#[tauri::command] fn dashboard_stats(today: String, db: State<Db>) -> R<DashboardStats> { with(&db, |c| projects::dashboard(c, &today)) }
#[tauri::command] fn search(query: String, db: State<Db>) -> R<Vec<SearchHit>> { with(&db, |c| projects::search(c, &query)) }
#[tauri::command] fn get_setting(key: String, db: State<Db>) -> R<Option<String>> { with(&db, |c| projects::get_setting(c, &key)) }
#[tauri::command] fn set_setting(key: String, value: String, db: State<Db>) -> R<()> { with(&db, |c| projects::set_setting(c, &key, &value)) }

#[tauri::command] fn add_scan_root(path: String, db: State<Db>) -> R<ScanRoot> { with(&db, |c| scan::add_root(c, &path)) }
#[tauri::command] fn list_scan_roots(db: State<Db>) -> R<Vec<ScanRoot>> { with(&db, |c| scan::list_roots(c).map_err(|e| e.to_string())) }
#[tauri::command] fn remove_scan_root(id: i64, db: State<Db>) -> R<()> { with(&db, |c| scan::remove_root(c, id).map_err(|e| e.to_string())) }
#[tauri::command] fn scan_history(db: State<Db>) -> R<Vec<ScanHistory>> { with(&db, |c| scan::history(c).map_err(|e| e.to_string())) }
#[tauri::command] fn scan_projects(root_id: i64, db: State<Db>) -> R<ScanReport> { with(&db, |c| scan::scan_root(c, root_id)) }
/// Every approved folder at once; `deep` follows trees 12 levels down. Runs on its own connection so the UI keeps working.
#[tauri::command] async fn scan_all_projects(deep: bool, db: State<'_, Db>) -> R<ScanReport> {
    let path = db.1.clone();
    tauri::async_runtime::spawn_blocking(move || scan::scan_all(&db::open(&path).map_err(|e| e.to_string())?, deep)).await.map_err(|e| e.to_string())?
}
#[tauri::command] fn add_discovered_project(candidate: Candidate, workspace_id: Option<String>, db: State<Db>) -> R<Project> { with(&db, |c| projects::add_discovered(c, &candidate, workspace_id.as_deref())) }
#[tauri::command] fn inbox(db: State<Db>) -> R<Vec<Candidate>> { with(&db, scan::inbox) }
#[tauri::command] fn inbox_status(db: State<Db>) -> R<scan::InboxStatus> { with(&db, scan::inbox_status) }
/// Starts an inbox scan on its own connection (a drive scan takes minutes); `inbox-changed` is emitted when it ends.
#[tauri::command] fn inbox_scan_now(app: AppHandle, db: State<Db>) { spawn_inbox_scan(app, db.1.clone()); }
#[tauri::command] fn ignore_candidate(path: String, db: State<Db>) -> R<()> { with(&db, |c| projects::ignore_candidate(c, &path)) }
#[tauri::command] fn unignore_candidate(path: String, db: State<Db>) -> R<()> { with(&db, |c| projects::unignore_candidate(c, &path)) }

#[tauri::command] fn list_phases(project_id: String, db: State<Db>) -> R<Vec<Phase>> { with(&db, |c| tasks::list_phases(c, &project_id)) }
#[tauri::command] fn add_phase(project_id: String, name: String, weight: Option<f64>, db: State<Db>) -> R<Phase> { with(&db, |c| tasks::add_phase(c, &project_id, &name, weight)) }
#[tauri::command] fn delete_phase(phase_id: String, db: State<Db>) -> R<()> { with(&db, |c| tasks::delete_phase(c, &phase_id)) }
#[tauri::command] fn suggest_roadmap(project_type: String) -> Vec<&'static str> { tasks::suggest_roadmap(&project_type) }
#[tauri::command] fn apply_roadmap(project_id: String, names: Vec<String>, db: State<Db>) -> R<Vec<Phase>> { with(&db, |c| tasks::apply_roadmap(c, &project_id, &names)) }
#[tauri::command] fn list_tasks(project_id: String, db: State<Db>) -> R<Vec<Task>> { with(&db, |c| tasks::list_tasks(c, &project_id)) }
#[tauri::command] fn create_task(input: TaskInput, db: State<Db>) -> R<Task> { with(&db, |c| tasks::create_task(c, &input)) }
#[tauri::command] fn update_task(task_id: String, input: TaskInput, db: State<Db>) -> R<Task> { with(&db, |c| tasks::update_task(c, &task_id, &input)) }
#[tauri::command] fn set_task_status(task_id: String, status: String, db: State<Db>) -> R<Task> { with(&db, |c| tasks::set_task_status(c, &task_id, &status)) }
#[tauri::command] fn project_progress(project_id: String, db: State<Db>) -> R<Progress> { with(&db, |c| tasks::project_progress(c, &project_id)) }
#[tauri::command] fn list_all_tasks(db: State<Db>) -> R<Vec<Task>> { with(&db, tasks::list_all_tasks) }
#[tauri::command] fn task_history(task_id: String, db: State<Db>) -> R<Vec<TaskHistory>> { with(&db, |c| tasks::task_history(c, &task_id)) }
#[tauri::command] fn set_dependencies(task_id: String, depends_on: Vec<String>, db: State<Db>) -> R<Task> { with(&db, |c| tasks::set_dependencies(c, &task_id, &depends_on)) }
#[tauri::command] fn update_phase(phase_id: String, name: String, weight: f64, db: State<Db>) -> R<()> { with(&db, |c| tasks::update_phase(c, &phase_id, &name, weight)) }
#[tauri::command] fn move_phase(phase_id: String, delta: i64, db: State<Db>) -> R<Vec<Phase>> { with(&db, |c| tasks::move_phase(c, &phase_id, delta)) }

#[tauri::command] fn list_milestones(project_id: Option<String>, db: State<Db>) -> R<Vec<Milestone>> { with(&db, |c| planning::list_milestones(c, project_id.as_deref())) }
#[tauri::command] fn add_milestone(project_id: String, title: String, due_date: Option<String>, phase_id: Option<String>, db: State<Db>) -> R<Milestone> { with(&db, |c| planning::add_milestone(c, &project_id, &title, due_date, phase_id)) }
#[tauri::command] fn set_milestone_done(id: String, done: bool, db: State<Db>) -> R<()> { with(&db, |c| planning::set_milestone_done(c, &id, done)) }
#[tauri::command] fn delete_milestone(id: String, db: State<Db>) -> R<()> { with(&db, |c| planning::delete_milestone(c, &id)) }
#[tauri::command] fn add_work_session(input: WorkSessionInput, db: State<Db>) -> R<WorkSession> { with(&db, |c| planning::add_work_session(c, &input)) }
#[tauri::command] fn list_work_sessions(project_id: Option<String>, db: State<Db>) -> R<Vec<WorkSession>> { with(&db, |c| planning::list_work_sessions(c, project_id.as_deref())) }
#[tauri::command] fn delete_work_session(id: i64, db: State<Db>) -> R<()> { with(&db, |c| planning::delete_work_session(c, id)) }
#[tauri::command] fn time_summary(project_id: Option<String>, since: String, db: State<Db>) -> R<TimeSummary> { with(&db, |c| planning::time_summary(c, project_id.as_deref(), &since)) }
#[tauri::command] fn sync_git(project_id: String, db: State<Db>) -> R<GitStatus> { with(&db, |c| activity::sync_git(c, &project_id)) }
#[tauri::command] fn list_commits(project_id: Option<String>, limit: i64, db: State<Db>) -> R<Vec<(String, GitCommit)>> { with(&db, |c| activity::list_commits(c, project_id.as_deref(), limit.clamp(1, 500))) }
#[tauri::command] fn record_eng_event(project_id: String, kind: String, status: String, note: String, db: State<Db>) -> R<EngEvent> { with(&db, |c| activity::record_eng_event(c, &project_id, &kind, &status, &note)) }
#[tauri::command] fn list_eng_events(project_id: Option<String>, db: State<Db>) -> R<Vec<EngEvent>> { with(&db, |c| activity::list_eng_events(c, project_id.as_deref())) }
#[tauri::command] fn attach_evidence(task_id: String, kind: String, reference: String, note: String, db: State<Db>) -> R<Evidence> { with(&db, |c| activity::attach_evidence(c, &task_id, &kind, &reference, &note)) }
#[tauri::command] fn list_evidence(project_id: String, db: State<Db>) -> R<Vec<Evidence>> { with(&db, |c| activity::list_evidence(c, &project_id)) }
#[tauri::command] fn remove_evidence(id: i64, db: State<Db>) -> R<()> { with(&db, |c| activity::remove_evidence(c, id)) }
#[tauri::command] fn suggest_evidence(project_id: String, db: State<Db>) -> R<Vec<EvidenceSuggestion>> { with(&db, |c| activity::suggest_evidence(c, &project_id)) }
#[tauri::command] fn project_timeline(project_id: String, db: State<Db>) -> R<Vec<TimelineItem>> { with(&db, |c| activity::timeline(c, &project_id, 200)) }

#[tauri::command] fn discover_sessions(db: State<Db>) -> R<DiscoveryResult> { with(&db, claude::discover_sessions) }
#[tauri::command] fn list_sessions(project_id: Option<String>, db: State<Db>) -> R<Vec<Session>> { with(&db, |c| claude::list_sessions(c, project_id.as_deref(), 300)) }
#[tauri::command] fn set_session_link(session_id: String, project_id: String, status: String, db: State<Db>) -> R<()> { with(&db, |c| claude::set_link(c, &session_id, &project_id, &status)) }
#[tauri::command] fn set_session_summary(session_id: String, summary: String, db: State<Db>) -> R<()> { with(&db, |c| claude::set_summary(c, &session_id, &summary)) }
#[tauri::command] fn launch_claude(project_id: String, resume: Option<String>, db: State<Db>) -> R<()> { with(&db, |c| claude::launch(c, &project_id, resume.as_deref())) }
#[tauri::command] fn open_project_folder(project_id: String, db: State<Db>) -> R<()> { with(&db, |c| claude::open_folder(c, &project_id)) }

#[tauri::command] fn list_knowledge(project_id: Option<String>, db: State<Db>) -> R<Vec<Knowledge>> { with(&db, |c| intel::list_knowledge(c, project_id.as_deref())) }
#[tauri::command] fn add_knowledge(input: KnowledgeInput, db: State<Db>) -> R<Knowledge> { with(&db, |c| intel::add_knowledge(c, &input)) }
#[tauri::command] fn update_knowledge(id: String, title: String, body: String, reliability: String, db: State<Db>) -> R<Knowledge> { with(&db, |c| intel::update_knowledge(c, &id, &title, &body, &reliability)) }
#[tauri::command] fn supersede_knowledge(old_id: String, input: KnowledgeInput, db: State<Db>) -> R<Knowledge> { with(&db, |c| intel::supersede_knowledge(c, &old_id, &input)) }
#[tauri::command] fn knowledge_revisions(id: String, db: State<Db>) -> R<Vec<Revision>> { with(&db, |c| intel::knowledge_revisions(c, &id)) }
#[tauri::command] fn list_decisions(project_id: Option<String>, db: State<Db>) -> R<Vec<Decision>> { with(&db, |c| intel::list_decisions(c, project_id.as_deref())) }
#[tauri::command] fn add_decision(input: DecisionInput, db: State<Db>) -> R<Decision> { with(&db, |c| intel::add_decision(c, &input)) }
#[tauri::command] fn list_debt(project_id: Option<String>, db: State<Db>) -> R<Vec<Debt>> { with(&db, |c| intel::list_debt(c, project_id.as_deref())) }
#[tauri::command] fn add_debt(project_id: String, kind: String, title: String, detail: String, severity: String, db: State<Db>) -> R<()> { with(&db, |c| intel::add_debt(c, &project_id, &kind, &title, &detail, &severity)) }
#[tauri::command] fn set_debt_status(id: i64, resolved: bool, db: State<Db>) -> R<()> { with(&db, |c| intel::set_debt_status(c, id, resolved)) }
#[tauri::command] fn project_health(project_id: String, today: String, db: State<Db>) -> R<Health> { with(&db, |c| intel::project_health(c, &project_id, &today)) }
#[tauri::command] fn portfolio_health(today: String, db: State<Db>) -> R<Vec<Health>> { with(&db, |c| intel::portfolio_health(c, &today)) }
#[tauri::command] fn insights(today: String, db: State<Db>) -> R<Vec<Insight>> { with(&db, |c| intel::insights(c, &today)) }
#[tauri::command] fn project_report(project_id: String, today: String, db: State<Db>) -> R<String> { with(&db, |c| intel::project_report(c, &project_id, &today)) }

#[tauri::command] fn recommend(today: String, available_minutes: Option<i64>, db: State<Db>) -> R<Vec<Recommendation>> { with(&db, |c| planning::recommend(c, &today, available_minutes, 5)) }

/// Runs an approved execution on a worker thread with its own connection so the UI stays responsive.
fn spawn_execution(db_path: PathBuf, exec_id: i64) {
    std::thread::spawn(move || {
        if let Ok(conn) = db::open(&db_path) { let _ = automation::start_blocking(&conn, exec_id); }
    });
}

#[tauri::command] fn list_jobs(project_id: Option<String>, db: State<Db>) -> R<Vec<Job>> { with(&db, |c| automation::list_jobs(c, project_id.as_deref())) }
#[tauri::command] fn create_job(input: JobInput, db: State<Db>) -> R<Job> { with(&db, |c| automation::create_job(c, &input)) }
#[tauri::command] fn update_job(id: String, input: JobInput, db: State<Db>) -> R<Job> { with(&db, |c| automation::update_job(c, &id, &input)) }
#[tauri::command] fn delete_job(id: String, db: State<Db>) -> R<()> { with(&db, |c| automation::delete_job(c, &id)) }
#[tauri::command] fn schedule_job(id: String, today: String, db: State<Db>) -> R<Job> { with(&db, |c| automation::schedule_job(c, &id, &today)) }
#[tauri::command] fn pause_job(id: String, db: State<Db>) -> R<Job> { with(&db, |c| automation::pause_job(c, &id)) }
#[tauri::command] fn run_job(id: String, db: State<Db>) -> R<Execution> {
    let (x, start) = with(&db, |c| automation::request_run(c, &id, "manual", 1))?;
    if start { spawn_execution(db.1.clone(), x.id); }
    Ok(x)
}
#[tauri::command] fn retry_execution(id: i64, db: State<Db>) -> R<Execution> {
    let (x, start) = with(&db, |c| automation::retry(c, id))?;
    if start { spawn_execution(db.1.clone(), x.id); }
    Ok(x)
}
#[tauri::command] fn cancel_execution(id: i64, db: State<Db>) -> R<()> { with(&db, |c| automation::cancel(c, id)) }
#[tauri::command] fn list_executions(job_id: Option<String>, db: State<Db>) -> R<Vec<Execution>> { with(&db, |c| automation::list_executions(c, job_id.as_deref(), 100)) }
#[tauri::command] fn list_approvals(pending_only: bool, db: State<Db>) -> R<Vec<Approval>> { with(&db, |c| automation::list_approvals(c, pending_only)) }
#[tauri::command] fn decide_approval(id: i64, approve: bool, note: String, db: State<Db>) -> R<()> {
    if let Some(exec) = with(&db, |c| automation::decide(c, id, approve, &note))? { spawn_execution(db.1.clone(), exec); }
    Ok(())
}
#[tauri::command] fn list_audit(db: State<Db>) -> R<Vec<AuditEntry>> { with(&db, |c| automation::list_audit(c, 300)) }
#[tauri::command] fn automation_policy(db: State<Db>) -> R<String> { with(&db, automation::policy) }
#[tauri::command] fn job_occurrences(from: String, to: String, db: State<Db>) -> R<Vec<(String, String, String, String, Option<String>)>> {
    with(&db, |c| Ok(automation::list_jobs(c, None)?.into_iter().filter(|j| j.status == "scheduled")
        .flat_map(|j| automation::occurrences(&j, &from, &to).into_iter().map(move |d| (j.id.clone(), j.name.clone(), j.project_id.clone(), d, j.run_time.clone()))).collect()))
}
#[tauri::command] fn add_block(project_id: String, task_id: Option<String>, day: String, start_time: String, minutes: i64, note: String, db: State<Db>) -> R<Block> { with(&db, |c| calendar::add_block(c, &project_id, task_id, &day, &start_time, minutes, &note)) }
#[tauri::command] fn list_blocks(from: String, to: String, db: State<Db>) -> R<Vec<Block>> { with(&db, |c| calendar::list_blocks(c, &from, &to)) }
#[tauri::command] fn block_conflicts(from: String, to: String, db: State<Db>) -> R<Vec<Conflict>> { with(&db, |c| Ok(calendar::conflicts(&calendar::list_blocks(c, &from, &to)?))) }
#[tauri::command] fn add_reminder(project_id: Option<String>, title: String, day: String, time: Option<String>, db: State<Db>) -> R<Reminder> { with(&db, |c| calendar::add_reminder(c, project_id, &title, &day, time)) }
#[tauri::command] fn list_reminders(from: String, to: String, db: State<Db>) -> R<Vec<Reminder>> { with(&db, |c| calendar::list_reminders(c, &from, &to)) }
#[tauri::command] fn set_reminder_done(id: i64, done: bool, db: State<Db>) -> R<()> { with(&db, |c| calendar::set_reminder_done(c, id, done)) }
#[tauri::command] fn delete_reminder(id: i64, db: State<Db>) -> R<()> { with(&db, |c| calendar::delete_reminder(c, id)) }
#[tauri::command] fn backup_database(db: State<Db>) -> R<String> {
    let dir = db.1.parent().map(PathBuf::from).ok_or("Unknown data folder")?;
    with(&db, |c| db::backup(c, &dir))
}

// ---------- v2: progress engine ----------
#[tauri::command] fn progress_history(project_id: String, db: State<Db>) -> R<Vec<(String, Option<f64>, Option<f64>)>> { with(&db, |c| tasks::progress_history(c, &project_id)) }
#[tauri::command] fn set_progress_config(project_id: String, task_weight: Option<f64>, override_percent: Option<f64>, db: State<Db>) -> R<Progress> { with(&db, |c| tasks::set_progress_config(c, &project_id, task_weight, override_percent)) }
#[tauri::command] fn set_weight(kind: String, id: String, weight: f64, db: State<Db>) -> R<()> { with(&db, |c| tasks::set_weight(c, &kind, &id, weight)) }

// ---------- v2: terminals ----------
fn shell_program(c: &Connection, shell: &str) -> R<PathBuf> {
    match shell {
        "powershell" | "cmd" | "pwsh" => terminal::resolve_program(shell),
        "custom" => terminal::resolve_program(projects::get_setting(c, "terminal.custom_shell")?.filter(|s| !s.trim().is_empty()).ok_or("Set a custom shell in Settings")?.trim()),
        _ => Err("Unknown shell".into()),
    }
}
#[tauri::command] fn term_spawn_shell(shell: String, project_id: Option<String>, rows: u16, cols: u16, app: AppHandle, db: State<Db>, t: State<terminal::Terminals>) -> R<terminal::TermInfo> {
    with(&db, |c| {
        let cwd = match project_id.as_deref() { Some(p) => activity::project_dir(c, p)?, None => PathBuf::from(std::env::var("USERPROFILE").map_err(|_| "No home folder")?) };
        let spec = terminal::Spawn { program: shell_program(c, &shell)?, args: vec![], cwd, env: vec![], title: shell.clone(), kind: "shell".into(), project_id: project_id.clone() };
        t.spawn(&app, db.1.clone(), c, spec, rows, cols)
    })
}
#[tauri::command] fn term_spawn_claude(project_id: String, resume: Option<String>, rows: u16, cols: u16, app: AppHandle, db: State<Db>, t: State<terminal::Terminals>) -> R<terminal::TermInfo> {
    with(&db, |c| { let spec = claude::terminal_spawn(c, &project_id, resume.as_deref())?; t.spawn(&app, db.1.clone(), c, spec, rows, cols) })
}
#[tauri::command] fn term_spawn_preview(config_id: String, rows: u16, cols: u16, app: AppHandle, db: State<Db>, t: State<terminal::Terminals>) -> R<terminal::TermInfo> {
    with(&db, |c| {
        let (cfg, spec) = devenv::spawn_spec(c, &config_id)?;
        let info = t.spawn(&app, db.1.clone(), c, spec, rows, cols)?;
        projects::event(c, &cfg.project_id, "preview", &format!("Started {}", cfg.input.name)).map_err(|e| e.to_string())?;
        Ok(info)
    })
}
#[tauri::command] fn term_write(id: String, data: String, t: State<terminal::Terminals>) -> R<()> { t.write(&id, &data) }
#[tauri::command] fn term_resize(id: String, rows: u16, cols: u16, t: State<terminal::Terminals>) -> R<()> { t.resize(&id, rows, cols) }
#[tauri::command] fn term_kill(id: String, t: State<terminal::Terminals>) -> R<()> { t.kill(&id) }
#[tauri::command] fn term_close(id: String, t: State<terminal::Terminals>) -> R<()> { t.close(&id) }
#[tauri::command] fn term_list(t: State<terminal::Terminals>) -> Vec<terminal::TermInfo> { t.list() }
#[tauri::command] fn term_buffer(id: String, t: State<terminal::Terminals>) -> R<(String, u64)> { t.buffer(&id) }

// ---------- v2: git ----------
#[tauri::command] async fn git_status(project_id: String, db: State<'_, Db>) -> R<gitops::RepoStatus> { worker(db.1.clone(), move |c| gitops::status(c, &project_id)).await }
#[tauri::command] async fn git_diff(project_id: String, path: String, staged: bool, db: State<'_, Db>) -> R<String> { worker(db.1.clone(), move |c| gitops::diff(c, &project_id, &path, staged)).await }
#[tauri::command] async fn git_stage(project_id: String, paths: Vec<String>, db: State<'_, Db>) -> R<gitops::OpResult> { worker(db.1.clone(), move |c| gitops::stage(c, &project_id, &paths)).await }
#[tauri::command] async fn git_unstage(project_id: String, paths: Vec<String>, db: State<'_, Db>) -> R<gitops::OpResult> { worker(db.1.clone(), move |c| gitops::unstage(c, &project_id, &paths)).await }
#[tauri::command] async fn git_commit(project_id: String, message: String, db: State<'_, Db>) -> R<gitops::OpResult> { worker(db.1.clone(), move |c| gitops::commit(c, &project_id, &message)).await }
#[tauri::command] async fn git_branches(project_id: String, db: State<'_, Db>) -> R<Vec<gitops::Branch>> { worker(db.1.clone(), move |c| gitops::branches(c, &project_id)).await }
#[tauri::command] async fn git_create_branch(project_id: String, name: String, switch: bool, db: State<'_, Db>) -> R<gitops::OpResult> { worker(db.1.clone(), move |c| gitops::create_branch(c, &project_id, &name, switch)).await }
#[tauri::command] async fn git_checkout(project_id: String, name: String, db: State<'_, Db>) -> R<gitops::OpResult> { worker(db.1.clone(), move |c| gitops::checkout(c, &project_id, &name)).await }
#[tauri::command] async fn git_merge(project_id: String, branch: String, db: State<'_, Db>) -> R<gitops::OpResult> { worker(db.1.clone(), move |c| gitops::merge(c, &project_id, &branch)).await }
#[tauri::command] async fn git_merge_abort(project_id: String, db: State<'_, Db>) -> R<gitops::OpResult> { worker(db.1.clone(), move |c| gitops::merge_abort(c, &project_id)).await }
#[tauri::command] async fn git_log(project_id: String, rev: Option<String>, limit: i64, db: State<'_, Db>) -> R<Vec<gitops::LogEntry>> { worker(db.1.clone(), move |c| gitops::log(c, &project_id, rev.as_deref(), limit)).await }
#[tauri::command] async fn git_show(project_id: String, hash: String, db: State<'_, Db>) -> R<String> { worker(db.1.clone(), move |c| gitops::show(c, &project_id, &hash)).await }
#[tauri::command] async fn git_compare(project_id: String, a: String, b: String, db: State<'_, Db>) -> R<(String, String)> { worker(db.1.clone(), move |c| gitops::compare(c, &project_id, &a, &b)).await }
#[tauri::command] async fn git_add_remote(project_id: String, name: String, url: String, db: State<'_, Db>) -> R<gitops::OpResult> { worker(db.1.clone(), move |c| gitops::add_remote(c, &project_id, &name, &url)).await }

/// Runs a Git command on a worker thread with its own connection: a slow or hung git never holds the shared database lock
/// (which every other command waits for).
async fn worker<T: Send + 'static>(path: PathBuf, f: impl FnOnce(&Connection) -> R<T> + Send + 'static) -> R<T> {
    tauri::async_runtime::spawn_blocking(move || f(&db::open(&path).map_err(|e| e.to_string())?)).await.map_err(|e| e.to_string())?
}

/// Network operations (fetch/pull/push) can take a while; they run on a worker with their own connection.
async fn network_op(path: PathBuf, project_id: String, f: fn(&Connection, &str) -> R<gitops::OpResult>) -> R<gitops::OpResult> {
    tauri::async_runtime::spawn_blocking(move || { let c = db::open(&path).map_err(|e| e.to_string())?; f(&c, &project_id) }).await.map_err(|e| e.to_string())?
}
#[tauri::command] async fn git_pull(project_id: String, db: State<'_, Db>) -> R<gitops::OpResult> { network_op(db.1.clone(), project_id, gitops::pull).await }
#[tauri::command] async fn git_push(project_id: String, db: State<'_, Db>) -> R<gitops::OpResult> { network_op(db.1.clone(), project_id, gitops::push).await }
#[tauri::command] async fn git_fetch(project_id: String, db: State<'_, Db>) -> R<gitops::OpResult> { network_op(db.1.clone(), project_id, gitops::fetch).await }

// ---------- v2: previews, IDEs, agents ----------
#[tauri::command] fn list_run_configs(project_id: Option<String>, db: State<Db>) -> R<Vec<devenv::RunConfig>> { with(&db, |c| devenv::list_configs(c, project_id.as_deref())) }
#[tauri::command] fn save_run_config(project_id: String, id: Option<String>, input: devenv::RunConfigInput, db: State<Db>) -> R<devenv::RunConfig> { with(&db, |c| devenv::save_config(c, &project_id, id.as_deref(), &input)) }
#[tauri::command] fn delete_run_config(id: String, db: State<Db>) -> R<()> { with(&db, |c| devenv::delete_config(c, &id)) }
#[tauri::command] fn approve_run_config(id: String, db: State<Db>) -> R<devenv::RunConfig> { with(&db, |c| devenv::approve_config(c, &id)) }
#[tauri::command] fn suggest_run_configs(project_id: String, db: State<Db>) -> R<Vec<devenv::RunConfigInput>> { with(&db, |c| devenv::suggest_configs(c, &project_id)) }
#[tauri::command] async fn preview_health(url: String, app: AppHandle) -> R<u16> {
    let u = url.clone();
    let status = tauri::async_runtime::spawn_blocking(move || devenv::health(&u)).await.map_err(|e| e.to_string())??;
    if status < 500 { auto_capture(&app, &url); }
    Ok(status)
}
#[tauri::command] fn port_in_use(port: u16) -> bool { devenv::port_in_use(port) }
#[tauri::command] fn detect_tools() -> Vec<devenv::Tool> { devenv::detect_tools() }
#[tauri::command] fn open_with(project_id: String, tool_id: String, db: State<Db>) -> R<()> { with(&db, |c| devenv::open_with(c, &project_id, &tool_id)) }
#[tauri::command] fn list_agents(db: State<Db>) -> R<Vec<devenv::Agent>> { with(&db, devenv::agents) }
#[tauri::command] fn idle_seconds() -> u64 { devenv::idle_seconds() }
#[tauri::command] fn open_url(url: String) -> R<()> { devenv::open_url(&url) }

// ---------- v2: notes, personal tasks, events, notifications, timer ----------
#[tauri::command] fn list_notes(query: String, archived: Option<bool>, db: State<Db>) -> R<Vec<productivity::Note>> { with(&db, |c| productivity::list_notes(c, &query, archived.unwrap_or(false))) }
#[tauri::command] fn move_note(id: String, x: f64, y: f64, db: State<Db>) -> R<()> { with(&db, |c| productivity::move_note(c, &id, x, y)) }
#[tauri::command] fn save_note(id: Option<String>, input: productivity::NoteInput, db: State<Db>) -> R<productivity::Note> { with(&db, |c| productivity::save_note(c, id.as_deref(), &input)) }
#[tauri::command] fn delete_note(id: String, db: State<Db>) -> R<()> { with(&db, |c| productivity::delete_note(c, &id)) }
#[tauri::command] fn get_scratchpad(db: State<Db>) -> R<String> { with(&db, productivity::scratchpad) }
#[tauri::command] fn save_scratchpad(body: String, db: State<Db>) -> R<()> { with(&db, |c| productivity::save_scratchpad(c, &body)) }
#[tauri::command] fn list_personal(db: State<Db>) -> R<Vec<productivity::PersonalTask>> { with(&db, productivity::list_personal) }
#[tauri::command] fn add_personal(title: String, priority: String, due_date: Option<String>, labels: String, recurrence: String, db: State<Db>) -> R<i64> { with(&db, |c| productivity::add_personal(c, &title, &priority, due_date, &labels, &recurrence)) }
#[tauri::command] fn set_personal_done(id: i64, done: bool, db: State<Db>) -> R<()> { with(&db, |c| productivity::set_personal_done(c, id, done)) }
#[tauri::command] fn delete_personal(id: i64, db: State<Db>) -> R<()> { with(&db, |c| productivity::delete_personal(c, id)) }
#[tauri::command] fn list_events(from: String, to: String, db: State<Db>) -> R<Vec<productivity::Event>> { with(&db, |c| productivity::list_events(c, &from, &to)) }
#[tauri::command] fn save_event(id: Option<i64>, input: productivity::EventInput, db: State<Db>) -> R<()> { with(&db, |c| productivity::save_event(c, id, &input)) }
#[tauri::command] fn delete_event(id: i64, db: State<Db>) -> R<()> { with(&db, |c| productivity::delete_event(c, id)) }
#[tauri::command] fn mark_notifications(id: Option<i64>, dismiss: bool, db: State<Db>) -> R<()> { with(&db, |c| productivity::mark_notifications(c, id, dismiss)) }

/// Highest notification id already shown as a Windows toast (so each toast appears once per app run).
struct Toasted(std::sync::atomic::AtomicI64);
/// Turns due items into notifications, returns the active list, and shows new ones as native toasts unless `toast` is false
/// (the frontend passes false during the user's quiet hours or when toasts are disabled).
#[tauri::command] fn notifications_poll(today: String, toast: bool, app: AppHandle, db: State<Db>, seen: State<Toasted>) -> R<Vec<productivity::Notification>> {
    use tauri_plugin_notification::NotificationExt;
    let list = with(&db, |c| { productivity::scan_due(c, &today)?; productivity::list_notifications(c, 0) })?;
    let last = seen.0.load(std::sync::atomic::Ordering::SeqCst);
    let max = list.iter().map(|n| n.id).max().unwrap_or(last);
    if last >= 0 && toast {
        for n in list.iter().filter(|n| n.id > last && !n.read).take(3) { let _ = app.notification().builder().title(&n.title).body(&n.body).show(); }
    }
    seen.0.store(max.max(last.max(0)), std::sync::atomic::Ordering::SeqCst);
    Ok(list)
}
#[tauri::command] fn timer_get(db: State<Db>) -> R<Option<productivity::Timer>> { with(&db, productivity::timer) }
#[tauri::command] fn timer_start(project_id: String, task_id: Option<String>, note: String, db: State<Db>) -> R<productivity::Timer> { with(&db, |c| productivity::timer_start(c, &project_id, task_id, &note)) }
#[tauri::command] fn timer_pause(pause: bool, db: State<Db>) -> R<productivity::Timer> { with(&db, |c| productivity::timer_pause(c, pause)) }
#[tauri::command] fn timer_stop(exclude_seconds: i64, db: State<Db>) -> R<i64> { with(&db, |c| productivity::timer_stop(c, exclude_seconds)) }

// ---------- v2: analytics, exports, restore ----------
#[tauri::command] fn get_analytics(from: String, to: String, project_id: Option<String>, db: State<Db>) -> R<analytics::Analytics> { with(&db, |c| analytics::analytics(c, &from, &to, project_id.as_deref())) }
#[tauri::command] fn write_export(name: String, content: String) -> R<String> { analytics::write_export(&name, &content) }
#[tauri::command] fn list_backups(db: State<Db>) -> Vec<(String, u64)> { db.1.parent().map(db::list_backups).unwrap_or_default() }
#[tauri::command] fn restore_backup(name: String, db: State<Db>) -> R<String> {
    let dir = db.1.parent().map(PathBuf::from).ok_or("Unknown data folder")?;
    let mut conn = db.0.lock().map_err(|_| "Database is unavailable")?;
    let safety = db::restore(&mut conn, &dir, &name)?;
    let _ = automation::audit(&conn, "user", "backup.restore", &name, &format!("previous data saved to {safety}"));
    Ok(safety)
}
#[tauri::command] fn data_location(db: State<Db>) -> String { db.1.to_string_lossy().into() }

// ---------- v3: preview capture ----------
fn previews_root(db: &State<Db>) -> PathBuf { db.1.parent().map(|p| p.join("previews")).unwrap_or_else(|| PathBuf::from("previews")) }

fn live_for(t: &terminal::Terminals, project_id: &str) -> capture::Live {
    let mine: Vec<terminal::TermInfo> = t.list().into_iter().filter(|i| i.project_id.as_deref() == Some(project_id)).collect();
    let text = mine.iter().max_by_key(|i| i.started_at).and_then(|i| t.buffer(&i.id).ok()).map(|b| b.0);
    capture::Live { terminal_pids: mine.iter().filter(|i| i.running).filter_map(|i| i.pid).collect(), terminal_text: text }
}

/// Plans under the DB lock, captures without it (a web capture takes several seconds), then records the outcome.
fn capture_project(app: &AppHandle, project_id: &str, hints: &capture::Hints, trigger: &str) -> R<capture::Capture> {
    let (db, t) = (app.state::<Db>(), app.state::<terminal::Terminals>());
    let _busy = capture::Busy::take(project_id)?;
    let live = live_for(&t, project_id);
    // planning may probe several local URLs (seconds): on its own connection, not under the shared database lock
    let plan = capture::plan(&db::open(&db.1).map_err(|e| e.to_string())?, project_id, hints, &live)?;
    let root = previews_root(&db);
    let id = uuid::Uuid::new_v4().to_string();
    let outcome = capture::execute(&plan, &root.join(project_id), &id);
    with(&db, |c| capture::record(c, &root, &plan, &id, trigger, outcome))
}

/// A running preview's first healthy response triggers one capture, at most every `preview.auto_minutes` (default 30; 0 = off).
fn auto_capture(app: &AppHandle, url: &str) {
    let db = app.state::<Db>();
    let due = with(&db, |c| {
        let minutes = projects::get_setting(c, "preview.auto_minutes")?.and_then(|v| v.trim().parse::<i64>().ok()).unwrap_or(30);
        if minutes <= 0 { return Ok(None); }
        let pid: Option<String> = c.query_row("SELECT project_id FROM run_configs WHERE preview_url=?1 OR health_url=?1 LIMIT 1", [url], |r| r.get(0)).optional().map_err(|e| e.to_string())?;
        let Some(pid) = pid else { return Ok(None) };
        let last: Option<i64> = c.query_row("SELECT MAX(captured_at) FROM preview_captures WHERE project_id=?1", [&pid], |r| r.get(0)).map_err(|e| e.to_string())?;
        Ok(last.is_none_or(|t| util::now() - t >= minutes * 60).then_some(pid))
    });
    if let Ok(Some(pid)) = due {
        let (app, url) = (app.clone(), url.to_string());
        // Capture outcomes (including failures) are recorded by capture_project; only "could not even plan" lands here.
        std::thread::spawn(move || if let Err(e) = capture_project(&app, &pid, &capture::Hints { url: Some(url), ..Default::default() }, "auto") { eprintln!("automatic capture skipped: {e}"); });
    }
}

#[tauri::command] async fn capture_preview(project_id: String, hints: Option<capture::Hints>, app: AppHandle) -> R<capture::Capture> {
    tauri::async_runtime::spawn_blocking(move || capture_project(&app, &project_id, &hints.unwrap_or_default(), "manual")).await.map_err(|e| e.to_string())?
}
#[tauri::command] fn list_previews(project_id: String, db: State<Db>) -> R<Vec<capture::Capture>> { with(&db, |c| capture::history(c, &project_id)) }
#[tauri::command] async fn git_history(project_id: String, since: Option<i64>, limit: i64, db: State<'_, Db>) -> R<Vec<gitops::HistoryEntry>> { worker(db.1.clone(), move |c| gitops::history(c, &project_id, since, limit)).await }
#[tauri::command] async fn git_commit_detail(project_id: String, hash: String, db: State<'_, Db>) -> R<gitops::CommitDetail> { worker(db.1.clone(), move |c| gitops::commit_detail(c, &project_id, &hash)).await }
#[tauri::command] async fn git_commit_file_diff(project_id: String, hash: String, path: String, db: State<'_, Db>) -> R<String> { worker(db.1.clone(), move |c| gitops::commit_file_diff(c, &project_id, &hash, &path)).await }
#[tauri::command] async fn git_delete_branch(project_id: String, name: String, db: State<'_, Db>) -> R<gitops::OpResult> { worker(db.1.clone(), move |c| gitops::delete_branch(c, &project_id, &name)).await }
#[tauri::command] fn job_repos(project_id: String, db: State<Db>) -> R<Vec<String>> { with(&db, |c| automation::project_repos(c, &project_id)) }
#[tauri::command] fn calendar_history(from: i64, to: i64, db: State<Db>) -> R<Vec<calendar::HistoryItem>> { with(&db, |c| calendar::history(c, from, to)) }
#[tauri::command] async fn run_diagnostics(db: State<'_, Db>) -> R<diagnostics::Diagnostics> {
    // Own connection (WAL): the tool checks take seconds and must not hold the app's shared database lock.
    let path = db.1.clone();
    tauri::async_runtime::spawn_blocking(move || { let c = db::open(&path).map_err(|e| e.to_string())?; diagnostics::diagnostics(&c, &path) }).await.map_err(|e| e.to_string())?
}
#[tauri::command] async fn github_status() -> R<String> { tauri::async_runtime::spawn_blocking(diagnostics::github_status).await.map_err(|e| e.to_string())? }
#[tauri::command] fn open_latest_render(project_id: String, db: State<Db>) -> R<String> { with(&db, |c| diagnostics::open_latest_render(c, &project_id)) }
#[tauri::command] fn prune_previews(keep: usize, db: State<Db>) -> R<usize> { let root = previews_root(&db); with(&db, |c| diagnostics::prune_previews(c, &root, keep)) }
#[tauri::command] fn project_summaries(project_id: Option<String>, db: State<Db>) -> R<Vec<activity::ProjectSummary>> { with(&db, |c| activity::project_summaries(c, project_id.as_deref())) }
#[tauri::command] fn latest_previews(db: State<Db>) -> R<Vec<capture::Capture>> { with(&db, capture::latest_valid) }
#[tauri::command] fn preview_image(id: String, thumb: bool, db: State<Db>) -> R<String> { let root = previews_root(&db); with(&db, |c| capture::image_data_url(c, &root, &id, thumb)) }

/// Same location Tauri uses for `app_data_dir()` on Windows (identifier from tauri.conf.json).
fn headless_db_path() -> Option<PathBuf> {
    if let Some(d) = std::env::var_os("PROJECT_OS_DATA_DIR") { return Some(PathBuf::from(d).join("project-os.sqlite")); }
    Some(PathBuf::from(std::env::var("APPDATA").ok()?).join("dev.spideyy.projectos").join("project-os.sqlite"))
}

/// `--capture <project id | folder> [--url U] [--file F] [--window-title T]`
fn cli_capture(args: &[String]) -> R<String> {
    let target = args.first().ok_or("usage: project-os --capture <project id | project folder> [--url U] [--file F] [--window-title T]")?;
    let mut hints = capture::Hints::default();
    let mut it = args[1..].iter();
    while let Some(flag) = it.next() {
        let v = it.next().cloned().ok_or(format!("{flag} needs a value"))?;
        match flag.as_str() { "--url" => hints.url = Some(v), "--file" => hints.file = Some(v), "--window-title" => hints.window_title = Some(v), _ => return Err(format!("unknown option {flag}")) }
    }
    let path = headless_db_path().ok_or("APPDATA is not set")?;
    let conn = db::open(&path).map_err(|e| e.to_string())?;
    let n = util::normalize_path(target);
    let id: String = conn.query_row("SELECT p.id FROM projects p LEFT JOIN project_locations l ON l.project_id=p.id AND l.is_primary=1 WHERE p.id=?1 OR l.normalized_path=?2 LIMIT 1", [target.as_str(), n.as_str()], |r| r.get(0))
        .map_err(|_| format!("No registered project matches {target}"))?;
    let root = path.parent().map(|p| p.join("previews")).ok_or("Unknown data folder")?;
    let cap = capture::capture_now(&conn, &root, &id, &hints, &capture::Live::default(), "cli")?;
    serde_json::to_string_pretty(&cap).map_err(|e| e.to_string())
}

/// Background watcher: re-reads Claude transcripts every 20 s (unchanged files are skipped by mtime), registers projects
/// for new sessions in untracked folders, and tells the window so lists refresh. Own connection: never blocks the UI.
fn watch_sessions(app: tauri::AppHandle, path: PathBuf) {
    std::thread::spawn(move || {
        let Ok(conn) = db::open(&path) else { return };
        loop {
            let updated = claude::discover_sessions(&conn).map(|r| r.updated).unwrap_or_else(|err| { eprintln!("session discovery failed: {err}"); 0 });
            let created = claude::auto_create_projects(&conn).unwrap_or_else(|err| { eprintln!("automatic projects skipped: {err}"); vec![] });
            for (_, name) in &created {
                let _ = productivity::notify(&conn, "system", &format!("New project: {name}"), "Registered automatically from a new Claude Code session", "", "low");
            }
            if updated > 0 || !created.is_empty() {
                let names: Vec<&str> = created.iter().map(|(_, n)| n.as_str()).collect();
                let _ = tauri::Emitter::emit(&app, "sessions-changed", serde_json::json!({ "updated": updated, "created": names }));
            }
            std::thread::sleep(std::time::Duration::from_secs(20));
        }
    });
}

fn spawn_inbox_scan(app: AppHandle, path: PathBuf) {
    std::thread::spawn(move || inbox_scan_once(&app, &path));
}

fn inbox_scan_once(app: &AppHandle, path: &std::path::Path) {
    let Ok(conn) = db::open(path) else { return };
    let _ = tauri::Emitter::emit(app, "inbox-changed", serde_json::json!({ "scanning": true }));
    match scan::run_inbox_scan(&conn) {
        Ok(Some(new)) => {
            if new > 0 { let _ = productivity::notify(&conn, "system", &format!("{new} new project folder{} found", if new == 1 { "" } else { "s" }), "Review them in the Projects inbox", "Projects", "low"); }
            let _ = tauri::Emitter::emit(app, "inbox-changed", serde_json::json!({ "scanning": false, "new": new }));
        }
        Ok(None) => {} // another scan is running and will report
        Err(e) => { eprintln!("inbox scan failed: {e}"); let _ = tauri::Emitter::emit(app, "inbox-changed", serde_json::json!({ "scanning": false, "error": e })); }
    }
}

/// Rescans every fixed drive and approved folder for new projects: shortly after start, then every 30 minutes.
fn watch_inbox(app: AppHandle, path: PathBuf) {
    std::thread::spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_secs(15)); // let the window load first
        inbox_scan_once(&app, &path);
        std::thread::sleep(std::time::Duration::from_secs(30 * 60 - 15));
    });
}

/// Gives every project without a preview one: runs its dev server hidden when it has one, otherwise the static capture chain.
/// One project at a time; checks every 5 minutes.
fn watch_previews(app: AppHandle) {
    std::thread::spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_secs(60));
        let db = app.state::<Db>();
        let due = with(&db, |c| if autopreview::enabled(c)? { autopreview::due(c, util::now()) } else { Ok(vec![]) }).unwrap_or_else(|e| { eprintln!("automatic previews skipped: {e}"); vec![] });
        for pid in due {
            if !with(&db, autopreview::enabled).unwrap_or(false) { break; } // switched off mid-run
            let outcome = auto_preview(&app, &pid);
            if let Err(e) = &outcome { eprintln!("automatic preview for {pid}: {e}"); }
            let _ = tauri::Emitter::emit(&app, "previews-changed", &pid);
        }
        std::thread::sleep(std::time::Duration::from_secs(4 * 60));
    });
}

fn auto_preview(app: &AppHandle, project_id: &str) -> R<capture::Capture> {
    let db = app.state::<Db>();
    if let Some((cmd, dir)) = with(&db, |c| autopreview::dev_command(c, project_id))? {
        match autopreview::start(&cmd, &dir, std::time::Duration::from_secs(90)) {
            Ok((server, url)) => {
                autopreview::wait_healthy(&url, std::time::Duration::from_secs(45));
                let r = capture_project(app, project_id, &capture::Hints { url: Some(url), ..Default::default() }, "auto");
                drop(server); // stops the dev server's whole process tree
                if r.as_ref().is_ok_and(|c| c.is_valid) { return r; }
            }
            Err(e) => eprintln!("dev server for {project_id}: {e}"), // falls through to a capture that needs nothing running
        }
    }
    capture_project(app, project_id, &capture::Hints::default(), "auto")
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if let (Some("--run-job"), Some(id)) = (args.get(1).map(String::as_str), args.get(2)) {
        // Headless mode for Windows Task Scheduler: no window, run one job, record the result, exit.
        let code = match headless_db_path().ok_or("APPDATA is not set".to_string()).and_then(|p| automation::run_headless(&p, id)) {
            Ok(msg) => { eprintln!("{msg}"); 0 }
            Err(err) => {
                eprintln!("{err}");
                if let Some(p) = headless_db_path() { if let Ok(c) = db::open(&p) { let _ = automation::audit(&c, "scheduler", "job.skipped", id, &err); } }
                1
            }
        };
        std::process::exit(code);
    }
    if args.get(1).map(String::as_str) == Some("--capture") {
        // Used by the project-preview-capture Claude skill: same service as the app, result printed as JSON.
        std::process::exit(match cli_capture(&args[2..]) { Ok(json) => { println!("{json}"); 0 } Err(e) => { println!("{}", serde_json::json!({ "error": e })); 1 } });
    }
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .manage(terminal::Terminals::default())
        .manage(Toasted(std::sync::atomic::AtomicI64::new(-1)))
        .setup(|app| {
            // PROJECT_OS_DATA_DIR lets end-to-end tests use a throwaway database instead of the real one.
            let mut path = match std::env::var_os("PROJECT_OS_DATA_DIR") { Some(d) => PathBuf::from(d), None => app.path().app_data_dir()? };
            std::fs::create_dir_all(&path)?;
            path.push("project-os.sqlite");
            let conn = db::open(&path)?;
            let _ = automation::recover_interrupted(&conn); // runs cut off by a crash/reboot become "failed", not stuck
            if terminal::recover_orphans(&conn).unwrap_or(0) > 0 {
                let _ = productivity::notify(&conn, "system", "Terminals from the last run were closed", "Their processes ended when Project OS exited", "", "low");
            }
            app.manage(Db(Mutex::new(conn), path.clone()));
            watch_sessions(app.handle().clone(), path.clone());
            // PROJECT_OS_AUTOMATIC=0 (end-to-end tests) keeps the drive scan and automatic previews from running in the background.
            if std::env::var("PROJECT_OS_AUTOMATIC").as_deref() != Ok("0") {
                watch_inbox(app.handle().clone(), path);
                watch_previews(app.handle().clone());
            }
            tray(app)?;
            Ok(())
        })
        .on_window_event(|w, ev| {
            use tauri::Emitter;
            match ev {
                // Closing the window hides it to the tray (terminals and dev servers keep running) unless the user turned that off.
                tauri::WindowEvent::CloseRequested { api, .. } => {
                    let keep = w.app_handle().try_state::<Db>().and_then(|db| db.0.lock().ok().and_then(|c| projects::get_setting(&c, "ui.close_to_tray").ok().flatten())).map(|v| v != "0").unwrap_or(true);
                    if keep { api.prevent_close(); let _ = w.hide(); let _ = w.emit(WINDOW_SHOWN, false); }
                }
                // Windows reports a minimized window as resized to 0×0 and a restored one with its real size.
                tauri::WindowEvent::Resized(size) => { let _ = w.emit(WINDOW_SHOWN, size.width > 0 && size.height > 0); }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            list_workspaces, create_workspace, rename_workspace, delete_workspace, list_domains, create_domain,
            list_projects, create_project, update_project, project_events, dashboard_stats, search, get_setting, set_setting,
            add_scan_root, list_scan_roots, remove_scan_root, scan_history, scan_projects, add_discovered_project, inbox, inbox_status, inbox_scan_now,
            ignore_candidate, unignore_candidate,
            list_phases, add_phase, delete_phase, suggest_roadmap, apply_roadmap,
            list_tasks, create_task, update_task, set_task_status, project_progress,
            list_all_tasks, task_history, set_dependencies, update_phase, move_phase,
            list_milestones, add_milestone, set_milestone_done, delete_milestone,
            add_work_session, list_work_sessions, delete_work_session, time_summary, recommend,
            sync_git, list_commits, record_eng_event, list_eng_events, attach_evidence, list_evidence, remove_evidence,
            suggest_evidence, project_timeline,
            scan_all_projects, discover_sessions, list_sessions, set_session_link, set_session_summary, launch_claude, open_project_folder,
            list_knowledge, add_knowledge, update_knowledge, supersede_knowledge, knowledge_revisions, list_decisions, add_decision,
            list_debt, add_debt, set_debt_status, project_health, portfolio_health, insights, project_report,
            list_jobs, create_job, update_job, delete_job, schedule_job, pause_job, run_job, retry_execution, cancel_execution,
            list_executions, list_approvals, decide_approval, list_audit, automation_policy, job_occurrences,
            add_block, list_blocks, block_conflicts, add_reminder, list_reminders, set_reminder_done, delete_reminder, backup_database,
            progress_history, set_progress_config, set_weight,
            term_spawn_shell, term_spawn_claude, term_spawn_preview, term_write, term_resize, term_kill, term_close, term_list, term_buffer,
            git_status, git_diff, git_stage, git_unstage, git_commit, git_branches, git_create_branch, git_checkout, git_merge, git_merge_abort,
            git_log, git_show, git_compare, git_add_remote, git_pull, git_push, git_fetch,
            list_run_configs, save_run_config, delete_run_config, approve_run_config, suggest_run_configs, preview_health, port_in_use,
            detect_tools, open_with, list_agents, idle_seconds, open_url,
            list_notes, save_note, delete_note, move_note, get_scratchpad, save_scratchpad, list_personal, add_personal, set_personal_done, delete_personal,
            list_events, save_event, delete_event, mark_notifications, notifications_poll, timer_get, timer_start, timer_pause, timer_stop,
            get_analytics, write_export, list_backups, restore_backup, data_location,
            capture_preview, list_previews, latest_previews, preview_image, project_summaries,
            git_history, git_commit_detail, git_commit_file_diff, git_delete_branch, job_repos, calendar_history, run_diagnostics, github_status, open_latest_render, prune_previews
        ])
        .build(tauri::generate_context!())
        .expect("error while building Project OS");
    app.run(|handle, ev| {
        // Dev servers and shells started here are killed (whole tree) when the app really exits, so none are orphaned.
        if let tauri::RunEvent::Exit = ev { handle.state::<terminal::Terminals>().kill_all(); }
    });
}

/// Whether the window can be seen (payload: bool). WebView2 keeps reporting the page as visible while the window is
/// minimized or hidden to the tray, so without this the 3D scenes keep rendering in the background.
const WINDOW_SHOWN: &str = "window-shown";

fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") { let _ = w.show(); let _ = w.unminimize(); let _ = w.set_focus(); let _ = tauri::Emitter::emit(&w, WINDOW_SHOWN, true); }
}
fn hide_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") { let _ = w.hide(); let _ = tauri::Emitter::emit(&w, WINDOW_SHOWN, false); }
}

/// System tray: show/hide the window, quick navigation, quit (which stops terminals).
fn tray(app: &tauri::App) -> tauri::Result<()> {
    use tauri::{menu::{Menu, MenuItem, PredefinedMenuItem}, tray::{MouseButton, TrayIconBuilder, TrayIconEvent}, Emitter};
    let item = |id: &str, label: &str| MenuItem::with_id(app, id, label, true, None::<&str>);
    let menu = Menu::with_items(app, &[
        &item("show", "Open Project OS")?, &item("hide", "Hide window")?, &PredefinedMenuItem::separator(app)?,
        &item("nav:Projects", "Projects")?, &item("nav:Scheduler", "Prompt Scheduler")?, &item("nav:Tasks", "Notes & Tasks")?,
        &PredefinedMenuItem::separator(app)?, &item("quit", "Quit (stops terminals and dev servers)")?,
    ])?;
    let mut b = TrayIconBuilder::with_id("main").tooltip("Project OS").menu(&menu).show_menu_on_left_click(false)
        .on_menu_event(|app, ev| match ev.id.as_ref() {
            "show" => show_main(app),
            "hide" => hide_main(app),
            "quit" => app.exit(0),
            id => if let Some(page) = id.strip_prefix("nav:") { show_main(app); let _ = app.emit("navigate", page.to_string()); },
        })
        .on_tray_icon_event(|tray, ev| if let TrayIconEvent::Click { button: MouseButton::Left, .. } = ev { show_main(tray.app_handle()); });
    if let Some(icon) = app.default_window_icon() { b = b.icon(icon.clone()); }
    b.build(app)?;
    Ok(())
}
