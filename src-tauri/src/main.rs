#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod activity;
mod automation;
mod calendar;
mod claude;
mod db;
mod intel;
mod planning;
mod projects;
mod scan;
mod tasks;
mod util;

use projects::{DashboardStats, Domain, Project, ProjectEvent, ProjectInput, SearchHit, Workspace};
use rusqlite::Connection;
use scan::{Candidate, ScanHistory, ScanRoot};
use std::{path::PathBuf, sync::Mutex};
use tauri::{Manager, State};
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
#[tauri::command] fn scan_projects(root_id: i64, db: State<Db>) -> R<Vec<Candidate>> { with(&db, |c| scan::scan_root(c, root_id)) }
#[tauri::command] fn add_discovered_project(candidate: Candidate, workspace_id: Option<String>, db: State<Db>) -> R<Project> { with(&db, |c| projects::add_discovered(c, &candidate, workspace_id.as_deref())) }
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

/// Same location Tauri uses for `app_data_dir()` on Windows (identifier from tauri.conf.json).
fn headless_db_path() -> Option<PathBuf> {
    if let Some(d) = std::env::var_os("PROJECT_OS_DATA_DIR") { return Some(PathBuf::from(d).join("project-os.sqlite")); }
    Some(PathBuf::from(std::env::var("APPDATA").ok()?).join("dev.spideyy.projectos").join("project-os.sqlite"))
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
    tauri::Builder::default()
        .setup(|app| {
            // PROJECT_OS_DATA_DIR lets end-to-end tests use a throwaway database instead of the real one.
            let mut path = match std::env::var_os("PROJECT_OS_DATA_DIR") { Some(d) => PathBuf::from(d), None => app.path().app_data_dir()? };
            std::fs::create_dir_all(&path)?;
            path.push("project-os.sqlite");
            let conn = db::open(&path)?;
            let _ = automation::recover_interrupted(&conn); // runs cut off by a crash/reboot become "failed", not stuck
            app.manage(Db(Mutex::new(conn), path));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_workspaces, create_workspace, rename_workspace, delete_workspace, list_domains, create_domain,
            list_projects, create_project, update_project, project_events, dashboard_stats, search, get_setting, set_setting,
            add_scan_root, list_scan_roots, remove_scan_root, scan_history, scan_projects, add_discovered_project,
            ignore_candidate, unignore_candidate,
            list_phases, add_phase, delete_phase, suggest_roadmap, apply_roadmap,
            list_tasks, create_task, update_task, set_task_status, project_progress,
            list_all_tasks, task_history, set_dependencies, update_phase, move_phase,
            list_milestones, add_milestone, set_milestone_done, delete_milestone,
            add_work_session, list_work_sessions, delete_work_session, time_summary, recommend,
            sync_git, list_commits, record_eng_event, list_eng_events, attach_evidence, list_evidence, remove_evidence,
            suggest_evidence, project_timeline,
            discover_sessions, list_sessions, set_session_link, set_session_summary, launch_claude, open_project_folder,
            list_knowledge, add_knowledge, update_knowledge, supersede_knowledge, knowledge_revisions, list_decisions, add_decision,
            list_debt, add_debt, set_debt_status, project_health, portfolio_health, insights, project_report,
            list_jobs, create_job, update_job, delete_job, schedule_job, pause_job, run_job, retry_execution, cancel_execution,
            list_executions, list_approvals, decide_approval, list_audit, automation_policy, job_occurrences,
            add_block, list_blocks, block_conflicts, add_reminder, list_reminders, set_reminder_done, delete_reminder, backup_database
        ])
        .run(tauri::generate_context!())
        .expect("error while running Project OS");
}
