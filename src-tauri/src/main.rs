#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod activity;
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
use std::sync::Mutex;
use tauri::{Manager, State};
use activity::{EngEvent, Evidence, EvidenceSuggestion, GitCommit, GitStatus, TimelineItem};
use claude::{DiscoveryResult, Session};
use intel::{Debt, Decision, DecisionInput, Health, Insight, Knowledge, KnowledgeInput, Revision};
use planning::{Milestone, Recommendation, TimeSummary, WorkSession, WorkSessionInput};
use tasks::{Phase, Progress, Task, TaskHistory, TaskInput};

struct Db(Mutex<Connection>);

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

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let mut path = app.path().app_data_dir()?;
            std::fs::create_dir_all(&path)?;
            path.push("project-os.sqlite");
            app.manage(Db(Mutex::new(db::open(&path)?)));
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
            list_debt, add_debt, set_debt_status, project_health, portfolio_health, insights, project_report
        ])
        .run(tauri::generate_context!())
        .expect("error while running Project OS");
}
