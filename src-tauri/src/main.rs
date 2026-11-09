#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod db;
mod projects;
mod scan;
mod tasks;
mod util;

use projects::{DashboardStats, Domain, Project, ProjectEvent, ProjectInput, SearchHit, Workspace};
use rusqlite::Connection;
use scan::{Candidate, ScanHistory, ScanRoot};
use std::sync::Mutex;
use tauri::{Manager, State};
use tasks::{Phase, Progress, Task, TaskInput};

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
            list_tasks, create_task, update_task, set_task_status, project_progress
        ])
        .run(tauri::generate_context!())
        .expect("error while running Project OS");
}
