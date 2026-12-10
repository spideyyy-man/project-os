//! Workspaces, domains, tags, projects, activity, dashboard and search. All logic takes `&Connection`.
use crate::scan::Candidate;
use crate::util::*;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

type R<T> = Result<T, String>;
fn e<T: ToString>(x: T) -> String { x.to_string() }

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Workspace { pub id: String, pub name: String, pub color: String, pub project_count: i64 }

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Domain { pub id: String, pub workspace_id: String, pub name: String }

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: String, pub name: String, pub description: String, pub status: String, pub priority: String,
    pub project_type: String, pub tech_stack: String, pub workspace_id: Option<String>, pub domain_id: Option<String>,
    pub tags: Vec<String>, pub start_date: Option<String>, pub target_date: Option<String>,
    pub primary_path: Option<String>, pub github_url: Option<String>, pub live_url: Option<String>,
    pub created_at: i64, pub updated_at: i64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectInput {
    pub name: String, pub description: String, pub status: String, pub priority: String,
    pub project_type: String, pub tech_stack: String, pub workspace_id: Option<String>, pub domain_id: Option<String>,
    pub tags: Vec<String>, pub start_date: Option<String>, pub target_date: Option<String>,
    pub path: Option<String>, pub github_url: Option<String>, pub live_url: Option<String>,
    /// Create `path` when it does not exist yet (new projects started from Project OS).
    #[serde(default)]
    pub create_folder: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectEvent { pub id: i64, pub project_id: String, pub event_type: String, pub message: String, pub created_at: i64 }

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DashboardStats {
    pub total: i64, pub active: i64, pub paused: i64, pub completed: i64,
    pub open_tasks: i64, pub blocked_tasks: i64, pub overdue_tasks: i64,
    pub recently_updated: Vec<Project>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit { pub kind: String, pub id: String, pub project_id: String, pub title: String, pub subtitle: String }

pub fn event(conn: &Connection, project_id: &str, kind: &str, message: &str) -> rusqlite::Result<()> {
    conn.execute("INSERT INTO project_events(project_id,event_type,message,created_at) VALUES(?1,?2,?3,?4)",
        params![project_id, kind, message, now()])?;
    Ok(())
}

// ---------- workspaces / domains ----------
pub fn list_workspaces(conn: &Connection) -> R<Vec<Workspace>> {
    let mut s = conn.prepare("SELECT w.id,w.name,w.color,(SELECT COUNT(*) FROM projects p WHERE p.workspace_id=w.id) FROM workspaces w ORDER BY w.sort_order,w.name").map_err(e)?;
    let rows = s.query_map([], |r| Ok(Workspace { id: r.get(0)?, name: r.get(1)?, color: r.get(2)?, project_count: r.get(3)? })).map_err(e)?;
    rows.collect::<rusqlite::Result<_>>().map_err(e)
}

fn clean_name(field: &str, v: &str) -> R<String> {
    let v = v.trim();
    if v.is_empty() { return Err(format!("{field} is required")); }
    if v.chars().count() > 80 { return Err(format!("{field} must be 80 characters or fewer")); }
    Ok(v.to_string())
}

pub fn create_workspace(conn: &Connection, name: &str) -> R<Workspace> {
    let name = clean_name("Workspace name", name)?;
    let id = uuid::Uuid::new_v4().to_string();
    let order: i64 = conn.query_row("SELECT COALESCE(MAX(sort_order),0)+1 FROM workspaces", [], |r| r.get(0)).map_err(e)?;
    conn.execute("INSERT INTO workspaces(id,name,sort_order,created_at) VALUES(?1,?2,?3,?4)", params![id, name, order, now()])
        .map_err(|x| if x.to_string().contains("UNIQUE") { "A workspace with that name already exists".into() } else { e(x) })?;
    Ok(Workspace { id, name, color: "#7569e8".into(), project_count: 0 })
}

pub fn rename_workspace(conn: &Connection, id: &str, name: &str) -> R<()> {
    let name = clean_name("Workspace name", name)?;
    let n = conn.execute("UPDATE workspaces SET name=?1 WHERE id=?2", params![name, id])
        .map_err(|x| if x.to_string().contains("UNIQUE") { "A workspace with that name already exists".into() } else { e(x) })?;
    if n == 0 { Err("Workspace not found".into()) } else { Ok(()) }
}

/// Only empty workspaces can be deleted; projects are never orphaned or removed implicitly.
pub fn delete_workspace(conn: &Connection, id: &str) -> R<()> {
    let n: i64 = conn.query_row("SELECT COUNT(*) FROM projects WHERE workspace_id=?1", [id], |r| r.get(0)).map_err(e)?;
    if n > 0 { return Err("Move or archive this workspace's projects before deleting it".into()); }
    conn.execute("DELETE FROM workspaces WHERE id=?1", [id]).map_err(e)?;
    Ok(())
}

pub fn list_domains(conn: &Connection) -> R<Vec<Domain>> {
    let mut s = conn.prepare("SELECT id,workspace_id,name FROM domains ORDER BY name").map_err(e)?;
    let rows = s.query_map([], |r| Ok(Domain { id: r.get(0)?, workspace_id: r.get(1)?, name: r.get(2)? })).map_err(e)?;
    rows.collect::<rusqlite::Result<_>>().map_err(e)
}

pub fn create_domain(conn: &Connection, workspace_id: &str, name: &str) -> R<Domain> {
    let name = clean_name("Domain name", name)?;
    if conn.query_row("SELECT COUNT(*) FROM workspaces WHERE id=?1", [workspace_id], |r| r.get::<_, i64>(0)).map_err(e)? == 0 { return Err("Workspace not found".into()); }
    let id = uuid::Uuid::new_v4().to_string();
    conn.execute("INSERT INTO domains(id,workspace_id,name) VALUES(?1,?2,?3)", params![id, workspace_id, name])
        .map_err(|x| if x.to_string().contains("UNIQUE") { "That domain already exists in this workspace".into() } else { e(x) })?;
    Ok(Domain { id, workspace_id: workspace_id.into(), name })
}

// ---------- projects ----------
const SELECT: &str = "SELECT p.id,p.name,p.description,p.status,p.priority,p.project_type,p.tech_stack,p.workspace_id,p.domain_id,
  p.start_date,p.target_date,
  (SELECT path FROM project_locations WHERE project_id=p.id AND is_primary=1 LIMIT 1),
  (SELECT url FROM project_links WHERE project_id=p.id AND kind='github' LIMIT 1),
  (SELECT url FROM project_links WHERE project_id=p.id AND kind='live' LIMIT 1),
  p.created_at,p.updated_at FROM projects p";

fn read_project(conn: &Connection, r: &rusqlite::Row<'_>) -> rusqlite::Result<Project> {
    let id: String = r.get(0)?;
    let mut s = conn.prepare_cached("SELECT t.name FROM tags t JOIN project_tags pt ON pt.tag_id=t.id WHERE pt.project_id=?1 ORDER BY t.name")?;
    let tags = s.query_map([&id], |x| x.get::<_, String>(0))?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(Project {
        id, name: r.get(1)?, description: r.get(2)?, status: r.get(3)?, priority: r.get(4)?, project_type: r.get(5)?,
        tech_stack: r.get(6)?, workspace_id: r.get(7)?, domain_id: r.get(8)?, tags,
        start_date: r.get(9)?, target_date: r.get(10)?, primary_path: r.get(11)?, github_url: r.get(12)?, live_url: r.get(13)?,
        created_at: r.get(14)?, updated_at: r.get(15)?,
    })
}

pub fn list_projects(conn: &Connection) -> R<Vec<Project>> {
    let mut s = conn.prepare(&format!("{SELECT} ORDER BY p.updated_at DESC, p.name")).map_err(e)?;
    let rows = s.query_map([], |r| read_project(conn, r)).map_err(e)?;
    rows.collect::<rusqlite::Result<_>>().map_err(e)
}

pub fn get_project(conn: &Connection, id: &str) -> R<Project> {
    conn.query_row(&format!("{SELECT} WHERE p.id=?1"), [id], |r| read_project(conn, r)).optional().map_err(e)?.ok_or_else(|| "Project not found".into())
}

/// `stored` = the project's current (start, target) when editing: unchanged dates are not re-validated, so a project saved by an
/// older build with a day like 2026-02-30 can still be edited.
fn validate(i: &ProjectInput, stored: Option<(Option<String>, Option<String>)>) -> R<String> {
    let name = clean_name("Project name", &i.name)?;
    if i.description.chars().count() > 4000 { return Err("Description is too long (max 4000 characters)".into()); }
    one_of("status", &i.status, STATUSES)?;
    one_of("priority", &i.priority, PRIORITIES)?;
    one_of("project type", &i.project_type, PROJECT_TYPES)?;
    let (old_start, old_target) = stored.unwrap_or_default();
    let same = |new: &Option<String>, old: &Option<String>| new.as_deref().filter(|s| !s.is_empty()) == old.as_deref();
    if !same(&i.start_date, &old_start) { valid_date("Start date", &i.start_date)?; }
    if !same(&i.target_date, &old_target) { valid_date("Target date", &i.target_date)?; }
    if let (Some(a), Some(b)) = (i.start_date.as_deref().filter(|s| !s.is_empty()), i.target_date.as_deref().filter(|s| !s.is_empty())) {
        if b < a { return Err("Target date cannot be before the start date".into()); }
    }
    valid_url("GitHub URL", &i.github_url)?;
    valid_url("Live URL", &i.live_url)?;
    if i.tags.len() > 20 { return Err("At most 20 tags per project".into()); }
    Ok(name)
}

/// A project folder must be a full path on a local drive: not relative, not a network share, not a whole drive.
fn check_local_folder(path: &str) -> R<()> {
    let n = normalize_path(path);
    let b = n.as_bytes();
    if n.starts_with("\\\\") { return Err("Network folders (\\\\host\\share) are not supported; use a folder on a local drive".into()); }
    let drive = b.len() >= 2 && b[0].is_ascii_alphabetic() && b[1] == b':';
    if drive && b.len() == 2 { return Err("Choose a folder, not a whole drive".into()); }
    if !(drive && b.get(2) == Some(&b'\\')) || n.split('\\').any(|s| s == "..") { return Err("Use a full folder path, such as D:/projects/my-app".into()); }
    Ok(())
}

/// Checked before the project row is written, so a missing workspace reads "Workspace not found", not a raw foreign-key error.
fn check_workspace(conn: &Connection, i: &ProjectInput) -> R<()> {
    if let Some(ws) = empty_to_none(&i.workspace_id) {
        let ok: i64 = conn.query_row("SELECT COUNT(*) FROM workspaces WHERE id=?1", [ws], |r| r.get(0)).map_err(e)?;
        if ok == 0 { return Err("Workspace not found".into()); }
    }
    Ok(())
}

fn apply_relations(conn: &Connection, id: &str, i: &ProjectInput) -> R<()> {
    check_workspace(conn, i)?;
    if let Some(d) = i.domain_id.as_deref().filter(|s| !s.is_empty()) {
        let ok: i64 = conn.query_row("SELECT COUNT(*) FROM domains WHERE id=?1 AND workspace_id IS ?2", params![d, i.workspace_id], |r| r.get(0)).map_err(e)?;
        if ok == 0 { return Err("Domain does not belong to the selected workspace".into()); }
    }
    if let Some(path) = i.path.as_deref().map(str::trim).filter(|p| !p.is_empty()) {
        let n = normalize_path(path);
        let owner: Option<String> = conn.query_row("SELECT project_id FROM project_locations WHERE normalized_path=?1", [&n], |r| r.get(0)).optional().map_err(e)?;
        if owner.as_deref().is_some_and(|o| o != id) { return Err("This folder is already assigned to another project".into()); }
        // A folder the project already has (saved by an older build) is not re-checked, so the project stays editable.
        if owner.as_deref() != Some(id) { check_local_folder(path)?; }
        let dir = std::path::Path::new(path);
        if i.create_folder && !dir.exists() {
            std::fs::create_dir_all(dir).map_err(|x| format!("Could not create the folder: {x}"))?;
        }
        conn.execute("DELETE FROM project_locations WHERE project_id=?1", [id]).map_err(e)?;
        conn.execute("INSERT INTO project_locations(project_id,path,normalized_path,is_primary) VALUES(?1,?2,?3,1)", params![id, path, n]).map_err(e)?;
    } else {
        conn.execute("DELETE FROM project_locations WHERE project_id=?1", [id]).map_err(e)?;
    }
    for (kind, url) in [("github", &i.github_url), ("live", &i.live_url)] {
        conn.execute("DELETE FROM project_links WHERE project_id=?1 AND kind=?2", params![id, kind]).map_err(e)?;
        if let Some(u) = url.as_deref().map(str::trim).filter(|u| !u.is_empty()) {
            conn.execute("INSERT INTO project_links(project_id,kind,url) VALUES(?1,?2,?3)", params![id, kind, u]).map_err(e)?;
        }
    }
    conn.execute("DELETE FROM project_tags WHERE project_id=?1", [id]).map_err(e)?;
    for t in i.tags.iter().map(|t| t.trim()).filter(|t| !t.is_empty()) {
        if t.chars().count() > 40 { return Err("Tags must be 40 characters or fewer".into()); }
        conn.execute("INSERT OR IGNORE INTO tags(name) VALUES(?1)", [t]).map_err(e)?;
        conn.execute("INSERT OR IGNORE INTO project_tags(project_id,tag_id) SELECT ?1,id FROM tags WHERE name=?2", params![id, t]).map_err(e)?;
    }
    Ok(())
}

fn empty_to_none(v: &Option<String>) -> Option<&str> { v.as_deref().map(str::trim).filter(|s| !s.is_empty()) }

pub fn create_project(conn: &Connection, i: &ProjectInput) -> R<Project> {
    let name = validate(i, None)?;
    check_workspace(conn, i)?;
    let tx = conn.unchecked_transaction().map_err(e)?;
    let id = uuid::Uuid::new_v4().to_string();
    let t = now();
    tx.execute("INSERT INTO projects(id,name,description,status,priority,project_type,tech_stack,workspace_id,domain_id,start_date,target_date,created_at,updated_at)
        VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?12)",
        params![id, name, i.description, i.status, i.priority, i.project_type, i.tech_stack.trim(),
            empty_to_none(&i.workspace_id), empty_to_none(&i.domain_id), empty_to_none(&i.start_date), empty_to_none(&i.target_date), t]).map_err(e)?;
    apply_relations(&tx, &id, i)?;
    event(&tx, &id, "created", "Project created").map_err(e)?;
    tx.commit().map_err(e)?;
    get_project(conn, &id)
}

pub fn update_project(conn: &Connection, id: &str, i: &ProjectInput) -> R<Project> {
    let stored = conn.query_row("SELECT start_date,target_date FROM projects WHERE id=?1", [id], |r| Ok((r.get(0)?, r.get(1)?))).optional().map_err(e)?;
    let name = validate(i, stored)?;
    check_workspace(conn, i)?;
    let tx = conn.unchecked_transaction().map_err(e)?;
    let n = tx.execute("UPDATE projects SET name=?1,description=?2,status=?3,priority=?4,project_type=?5,tech_stack=?6,workspace_id=?7,domain_id=?8,start_date=?9,target_date=?10,updated_at=?11 WHERE id=?12",
        params![name, i.description, i.status, i.priority, i.project_type, i.tech_stack.trim(),
            empty_to_none(&i.workspace_id), empty_to_none(&i.domain_id), empty_to_none(&i.start_date), empty_to_none(&i.target_date), now(), id]).map_err(e)?;
    if n == 0 { return Err("Project not found".into()); }
    apply_relations(&tx, id, i)?;
    event(&tx, id, "updated", "Project details updated").map_err(e)?;
    tx.commit().map_err(e)?;
    get_project(conn, id)
}

pub fn add_discovered(conn: &Connection, c: &Candidate, workspace_id: Option<&str>) -> R<Project> {
    let n = normalize_path(&c.path);
    // Trust the filesystem, not the caller: re-validate that the path exists and is a directory.
    if !std::path::Path::new(&c.path).is_dir() { return Err("Folder no longer exists".into()); }
    // Resolve "..", junctions and links before comparing, so "D:\\root\\..\\Windows" can't pass as inside a root.
    let real = std::fs::canonicalize(&c.path).map_err(e)?;
    let real_n = normalize_path(real.to_string_lossy().trim_start_matches(r"\\?\"));
    let mut roots = conn.prepare("SELECT normalized_path FROM scan_roots").map_err(e)?;
    let inside = roots.query_map([], |r| r.get::<_, String>(0)).map_err(e)?
        .filter_map(Result::ok).any(|r| real_n == r || real_n.starts_with(&format!("{r}\\")));
    // The app's own inbox scan (fixed drives) counts as approval for the folders it found.
    let found = crate::scan::in_inbox(conn, &n)? || crate::scan::in_inbox(conn, &real_n)?;
    if !inside && !found { return Err("Folder is not inside an approved scan location".into()); }
    // Compare the collapsed path and the real one (links, junctions), so `D:\r\x\..\x` is not tracked a second time.
    let exists: Option<String> = conn.query_row("SELECT project_id FROM project_locations WHERE normalized_path IN (?1, ?2) LIMIT 1", params![&n, &real_n], |r| r.get(0)).optional().map_err(e)?;
    if exists.is_some() { return Err("This folder is already tracked".into()); }
    // "Personal" may have been deleted (it is only protected while it has projects); fall back to the first workspace, else none.
    let default_ws: Option<String> = conn.query_row("SELECT id FROM workspaces ORDER BY id='ws-personal' DESC, sort_order, name LIMIT 1", [], |r| r.get(0)).optional().map_err(e)?;
    let input = ProjectInput {
        name: c.name.clone(), description: format!("Discovered {} project", c.language), status: "active".into(),
        priority: "medium".into(), project_type: "other".into(), tech_stack: c.language.clone(),
        workspace_id: workspace_id.map(String::from).or(default_ws), domain_id: None, tags: vec![],
        start_date: None, target_date: None, path: Some(c.path.clone()),
        github_url: c.git_remote.clone().filter(|r| r.starts_with("http") || r.starts_with("git@")), live_url: None, create_folder: false,
    };
    let p = create_project(conn, &input)?;
    conn.execute("DELETE FROM ignored_candidates WHERE normalized_path=?1", [&n]).map_err(e)?;
    event(conn, &p.id, "discovered", "Project added from directory discovery").map_err(e)?;
    Ok(p)
}

pub fn ignore_candidate(conn: &Connection, path: &str) -> R<()> {
    conn.execute("INSERT OR REPLACE INTO ignored_candidates(normalized_path,path,ignored_at) VALUES(?1,?2,?3)", params![normalize_path(path), path, now()]).map_err(e)?;
    Ok(())
}

pub fn unignore_candidate(conn: &Connection, path: &str) -> R<()> {
    conn.execute("DELETE FROM ignored_candidates WHERE normalized_path=?1", [normalize_path(path)]).map_err(e)?;
    Ok(())
}

pub fn project_events(conn: &Connection, project_id: &str) -> R<Vec<ProjectEvent>> {
    let mut s = conn.prepare("SELECT id,project_id,event_type,message,created_at FROM project_events WHERE project_id=?1 ORDER BY id DESC LIMIT 100").map_err(e)?;
    let rows = s.query_map([project_id], |r| Ok(ProjectEvent { id: r.get(0)?, project_id: r.get(1)?, event_type: r.get(2)?, message: r.get(3)?, created_at: r.get(4)? })).map_err(e)?;
    rows.collect::<rusqlite::Result<_>>().map_err(e)
}

pub fn dashboard(conn: &Connection, today: &str) -> R<DashboardStats> {
    let count = |sql: &str, p: &[&dyn rusqlite::ToSql]| -> R<i64> { conn.query_row(sql, p, |r| r.get(0)).map_err(e) };
    let by = |s: &str| count("SELECT COUNT(*) FROM projects WHERE status=?1", &[&s]);
    let recently_updated = list_projects(conn)?.into_iter().take(5).collect();
    Ok(DashboardStats {
        total: count("SELECT COUNT(*) FROM projects", &[])?, active: by("active")?, paused: by("paused")?, completed: by("completed")?,
        // Tasks of archived projects are parked work: they are not "open", "blocked" or "overdue" (same rule as My Tasks).
        open_tasks: count("SELECT COUNT(*) FROM tasks WHERE status NOT IN ('completed','cancelled') AND project_id IN (SELECT id FROM projects WHERE status<>'archived')", &[])?,
        blocked_tasks: count("SELECT COUNT(*) FROM tasks WHERE status='blocked' AND project_id IN (SELECT id FROM projects WHERE status<>'archived')", &[])?,
        overdue_tasks: count("SELECT COUNT(*) FROM tasks WHERE status NOT IN ('completed','cancelled') AND due_date IS NOT NULL AND due_date<?1 AND project_id IN (SELECT id FROM projects WHERE status<>'archived')", &[&today])?,
        recently_updated,
    })
}

pub fn search(conn: &Connection, q: &str) -> R<Vec<SearchHit>> {
    let q = q.trim();
    if q.is_empty() { return Ok(vec![]); }
    let like = format!("%{}%", q.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_"));
    let mut out = Vec::new();
    let mut s = conn.prepare("SELECT DISTINCT p.id,p.name,p.status FROM projects p LEFT JOIN project_tags pt ON pt.project_id=p.id LEFT JOIN tags t ON t.id=pt.tag_id
        LEFT JOIN project_locations l ON l.project_id=p.id
        WHERE p.name LIKE ?1 ESCAPE '\\' OR p.description LIKE ?1 ESCAPE '\\' OR p.tech_stack LIKE ?1 ESCAPE '\\' OR t.name LIKE ?1 ESCAPE '\\' OR l.path LIKE ?1 ESCAPE '\\' LIMIT 25").map_err(e)?;
    for r in s.query_map([&like], |r| Ok(SearchHit { kind: "project".into(), id: r.get(0)?, project_id: r.get(0)?, title: r.get(1)?, subtitle: r.get::<_, String>(2)? })).map_err(e)? {
        out.push(r.map_err(e)?);
    }
    let mut s = conn.prepare("SELECT t.id,t.project_id,t.title,p.name FROM tasks t JOIN projects p ON p.id=t.project_id WHERE t.title LIKE ?1 ESCAPE '\\' OR t.description LIKE ?1 ESCAPE '\\' LIMIT 25").map_err(e)?;
    for r in s.query_map([&like], |r| Ok(SearchHit { kind: "task".into(), id: r.get(0)?, project_id: r.get(1)?, title: r.get(2)?, subtitle: r.get(3)? })).map_err(e)? {
        out.push(r.map_err(e)?);
    }
    // v3: personal notes/tasks (no project) and scheduled prompts, so the command palette searches everything real.
    let extra: [(&str, &str); 3] = [
        ("note", "SELECT id,'',CASE WHEN title='' THEN substr(body,1,60) ELSE title END,CASE WHEN folder='' THEN 'Note' ELSE folder END FROM notes WHERE id<>'scratchpad' AND (title LIKE ?1 ESCAPE '\\' OR body LIKE ?1 ESCAPE '\\' OR tags LIKE ?1 ESCAPE '\\') ORDER BY updated_at DESC LIMIT 15"),
        ("personal", "SELECT CAST(id AS TEXT),'',title,CASE WHEN done=1 THEN 'Personal task · done' ELSE 'Personal task' END FROM personal_tasks WHERE title LIKE ?1 ESCAPE '\\' OR labels LIKE ?1 ESCAPE '\\' ORDER BY done, created_at DESC LIMIT 15"),
        ("job", "SELECT j.id,j.project_id,j.name,'Scheduled prompt · '||p.name FROM scheduled_jobs j JOIN projects p ON p.id=j.project_id WHERE j.name LIKE ?1 ESCAPE '\\' OR j.prompt LIKE ?1 ESCAPE '\\' LIMIT 15"),
    ];
    for (kind, sql) in extra {
        let mut s = conn.prepare(sql).map_err(e)?;
        for r in s.query_map([&like], |r| Ok(SearchHit { kind: kind.into(), id: r.get(0)?, project_id: r.get(1)?, title: r.get(2)?, subtitle: r.get(3)? })).map_err(e)? {
            out.push(r.map_err(e)?);
        }
    }
    Ok(out)
}

pub fn get_setting(conn: &Connection, key: &str) -> R<Option<String>> {
    conn.query_row("SELECT value FROM settings WHERE key=?1", [key], |r| r.get(0)).optional().map_err(e)
}

pub fn set_setting(conn: &Connection, key: &str, value: &str) -> R<()> {
    const ALLOWED: &[&str] = &["scan.exclude", "ui.theme", "ui.workspace", "ui.dashboard", "health.weights", "automation.permission", "claude.dir",
        "automation.claude_path", "automation.claude_config_dir",
        // v2
        "ui.nav_mode", "ui.close_to_tray", "ui.motion", "ui.layout", "notify.muted", "notify.toasts", "notify.quiet", "progress.task_weight",
        "terminal.default_shell", "terminal.custom_shell", "terminal.font_size", "terminal.external", "ide.preferred", "tracking.idle_minutes", "git.confirm_push",
        // v3
        "preview.auto_minutes", "preview.apps", "ui.sidebar", "env.video_player",
        // v4
        "claude.auto_projects",
        // v5
        "scan.drives", "inbox.last_scan", "inbox.last_note", "inbox.last_duration", "preview.auto_run"];
    if !ALLOWED.contains(&key) { return Err(format!("Unknown setting: {key}")); }
    if value.len() > 2000 { return Err("Setting value too long".into()); }
    if key == "automation.permission" { one_of("automation policy", value, crate::automation::POLICIES)?; }
    if key == "claude.auto_projects" { one_of("automatic projects", value, &["on", "off"])?; }
    if key == "ui.motion" && !value.is_empty() { one_of("motion level", value, &["full", "subtle", "reduced"])?; }
    if key == "health.weights" && !value.trim().is_empty() && serde_json::from_str::<std::collections::HashMap<String, f64>>(value).is_err() { return Err(r#"Health weights must be JSON like {"delivery":0.4,"engineering":0.3,"execution":0.3}"#.into()); }
    let num = |lo: f64, hi: f64, label: &str| -> R<()> {
        if value.trim().is_empty() || value.trim().parse::<f64>().is_ok_and(|v| (lo..=hi).contains(&v)) { Ok(()) } else { Err(format!("{label} must be a number from {lo} to {hi}")) }
    };
    if key == "preview.apps" && !value.trim().is_empty() && serde_json::from_str::<std::collections::HashMap<String, String>>(value).is_err() { return Err(r#"Capture applications must be JSON like {"<project id>":"Resolve.exe"}"#.into()); }
    match key {
        "preview.auto_minutes" => num(0.0, 1440.0, "Automatic capture interval")?,
        "progress.task_weight" => num(0.0, 1.0, "Task weight")?,
        "terminal.font_size" => num(8.0, 32.0, "Font size")?,
        "tracking.idle_minutes" => num(1.0, 240.0, "Idle threshold")?,
        "ui.theme" if !value.is_empty() => one_of("theme", value, &["dark", "light", "system"])?,
        "ui.nav_mode" if !value.is_empty() => one_of("navigation mode", value, &["gateway", "sidebar"])?,
        "terminal.default_shell" if !value.is_empty() => one_of("shell", value, &["powershell", "pwsh", "cmd", "custom"])?,
        _ => {}
    }
    conn.execute("INSERT INTO settings(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value", params![key, value]).map_err(e)?;
    // Settings that choose a program to run or a folder to read are audited like the automation ones.
    const AUDITED: &[&str] = &["terminal.custom_shell", "env.video_player", "claude.dir", "preview.apps", "scan.exclude"];
    if key.starts_with("automation.") || AUDITED.contains(&key) { crate::automation::audit(conn, "user", "setting.change", key, value)?; }
    // Switching automatic projects on starts from now: sessions from while it was off stay untouched.
    if key == "claude.auto_projects" && value == "on" {
        conn.execute("INSERT OR REPLACE INTO settings(key,value) VALUES('claude.auto_projects_since',?1)", [now().to_string()]).map_err(e)?;
    }
    Ok(())
}

#[cfg(test)]
pub fn tests_input(name: &str) -> ProjectInput {
    ProjectInput { name: name.into(), description: "".into(), status: "active".into(), priority: "medium".into(), project_type: "web".into(),
        tech_stack: "".into(), workspace_id: Some("ws-personal".into()), domain_id: None, tags: vec![], start_date: None, target_date: None,
        path: None, github_url: None, live_url: None, create_folder: false }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::memory;

    use super::tests_input as input;

    #[test]
    fn create_update_roundtrip_with_tags_and_links() {
        let c = memory();
        let mut i = input("Alpha");
        i.tags = vec!["rust".into(), "Rust".into(), "cli".into()]; // case-insensitive dedupe
        i.github_url = Some("https://github.com/a/alpha".into());
        i.path = Some("D:/dev/alpha".into());
        let p = create_project(&c, &i).unwrap();
        assert_eq!(p.tags, vec!["cli", "rust"]);
        assert_eq!(p.github_url.as_deref(), Some("https://github.com/a/alpha"));
        i.name = "Alpha 2".into(); i.status = "paused".into(); i.tags = vec![];
        let u = update_project(&c, &p.id, &i).unwrap();
        assert_eq!((u.name.as_str(), u.status.as_str(), u.tags.len()), ("Alpha 2", "paused", 0));
        assert_eq!(project_events(&c, &p.id).unwrap().len(), 2);
    }

    #[test]
    fn create_folder_makes_a_missing_folder_only_when_asked() {
        let c = memory();
        let base = std::env::temp_dir().join(format!("projos-new-{}", uuid::Uuid::new_v4()));
        let (a, b) = (base.join("a"), base.join("b"));
        let mut i = input("Fresh");
        i.path = Some(a.to_string_lossy().to_string());
        create_project(&c, &i).unwrap();
        assert!(!a.exists(), "without create_folder nothing is created");
        i.name = "Clash".into(); i.create_folder = true;
        assert!(create_project(&c, &i).is_err(), "the folder already belongs to Fresh");
        assert!(!a.exists(), "a rejected project creates no folder");
        i.name = "Fresh B".into(); i.path = Some(b.to_string_lossy().to_string());
        create_project(&c, &i).unwrap();
        assert!(b.is_dir());
        i.name = "Relative".into(); i.path = Some("relative/folder".into());
        assert!(create_project(&c, &i).is_err(), "relative paths are refused");
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn validation_rejects_bad_input() {
        let c = memory();
        assert!(create_project(&c, &input("  ")).is_err());
        let mut i = input("X"); i.status = "nope".into();
        assert!(create_project(&c, &i).is_err());
        let mut i = input("X"); i.start_date = Some("2026-05-02".into()); i.target_date = Some("2026-05-01".into());
        assert!(create_project(&c, &i).unwrap_err().contains("before"));
        let mut i = input("X"); i.live_url = Some("javascript:alert(1)".into());
        assert!(create_project(&c, &i).is_err());
        let mut i = input("X"); i.workspace_id = Some("missing".into());
        assert_eq!(create_project(&c, &i).unwrap_err(), "Workspace not found");
        assert_eq!(list_projects(&c).unwrap().len(), 0); // failed creates roll back fully
    }

    #[test]
    fn a_project_with_an_old_impossible_date_can_still_be_edited() {
        let c = memory();
        let p = create_project(&c, &input("Old")).unwrap();
        c.execute("UPDATE projects SET start_date='2026-02-30', target_date='2026-06-31' WHERE id=?1", [&p.id]).unwrap(); // as stored by an older build
        let mut i = input("Renamed"); i.start_date = Some("2026-02-30".into()); i.target_date = Some("2026-06-31".into());
        assert_eq!(update_project(&c, &p.id, &i).unwrap().name, "Renamed");
        i.start_date = Some("2026-02-31".into());
        assert!(update_project(&c, &p.id, &i).is_err());
        assert!(create_project(&c, &ProjectInput { start_date: Some("2026-02-30".into()), ..input("New") }).is_err());
    }

    #[test]
    fn folder_cannot_be_shared_between_projects() {
        let c = memory();
        let mut a = input("A"); a.path = Some("D:/dev/x".into());
        create_project(&c, &a).unwrap();
        let mut b = input("B"); b.path = Some("d:\\dev\\x\\".into());
        assert!(create_project(&c, &b).unwrap_err().contains("already assigned"));
        assert_eq!(list_projects(&c).unwrap().len(), 1);
    }

    #[test]
    fn workspaces_and_domains() {
        let c = memory();
        let w = create_workspace(&c, "Business").unwrap();
        assert!(create_workspace(&c, "business").is_err());
        let d = create_domain(&c, &w.id, "Client work").unwrap();
        let mut i = input("Biz"); i.workspace_id = Some(w.id.clone()); i.domain_id = Some(d.id.clone());
        let p = create_project(&c, &i).unwrap();
        assert!(delete_workspace(&c, &w.id).is_err()); // non-empty
        let mut bad = input("Wrong"); bad.domain_id = Some(d.id); // domain from another workspace
        assert!(create_project(&c, &bad).is_err());
        let _ = p;
        rename_workspace(&c, &w.id, "Biz").unwrap();
    }

    #[test]
    fn search_finds_projects_tasks_and_escapes_wildcards() {
        let c = memory();
        let mut i = input("Needle app"); i.tags = vec!["haystack".into()];
        let p = create_project(&c, &i).unwrap();
        create_project(&c, &input("Other")).unwrap();
        crate::tasks::create_task(&c, &crate::tasks::TaskInput::new(&p.id, "Fix 100% bug")).unwrap();
        assert_eq!(search(&c, "needle").unwrap().len(), 1);
        assert_eq!(search(&c, "haystack").unwrap().len(), 1);
        assert_eq!(search(&c, "100%").unwrap().len(), 1);
        assert_eq!(search(&c, "%").unwrap().len(), 1); // only literal %, not "match all"
        let now = crate::util::now();
        c.execute("INSERT INTO notes(id,title,body,created_at,updated_at) VALUES('n1','Rust idea','zebra notes',?1,?1)", [now]).unwrap();
        c.execute("INSERT INTO notes(id,title,body,created_at,updated_at) VALUES('scratchpad','','zebra scratch',?1,?1)", [now]).unwrap();
        c.execute("INSERT INTO personal_tasks(title,created_at) VALUES('Buy zebra food',?1)", [now]).unwrap();
        let kinds: Vec<String> = search(&c, "zebra").unwrap().into_iter().map(|h| h.kind).collect();
        assert_eq!(kinds, vec!["note", "personal"]); // the scratchpad is not a note
        assert_eq!(search(&c, "_").unwrap().len(), 0); // literal underscore only
    }

    #[test]
    fn dashboard_counts() {
        let c = memory();
        let p = create_project(&c, &input("A")).unwrap();
        let mut t = crate::tasks::TaskInput::new(&p.id, "late"); t.due_date = Some("2020-01-01".into());
        crate::tasks::create_task(&c, &t).unwrap();
        let d = dashboard(&c, "2026-01-01").unwrap();
        assert_eq!((d.total, d.active, d.open_tasks, d.overdue_tasks), (1, 1, 1, 1));
        let mut old = input("Parked"); old.status = "archived".into();
        let q = create_project(&c, &old).unwrap();
        let mut t = crate::tasks::TaskInput::new(&q.id, "ignored"); t.due_date = Some("2020-01-01".into()); t.status = "blocked".into();
        crate::tasks::create_task(&c, &t).unwrap();
        let d = dashboard(&c, "2026-01-01").unwrap();
        assert_eq!((d.open_tasks, d.blocked_tasks, d.overdue_tasks), (1, 0, 1)); // archived project's tasks are not counted
    }

    #[test]
    fn discovered_projects_still_work_after_personal_workspace_is_deleted() {
        let c = memory();
        delete_workspace(&c, "ws-personal").unwrap();
        let root = std::env::temp_dir().join(format!("projos-ws-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(root.join("proj")).unwrap();
        std::fs::write(root.join("proj").join("go.mod"), "").unwrap();
        let r = crate::scan::add_root(&c, root.to_str().unwrap()).unwrap();
        let found = crate::scan::scan_root(&c, r.id).unwrap().candidates;
        assert_eq!(add_discovered(&c, &found[0], None).unwrap().workspace_id, None); // no workspace left: unassigned, not an error
        std::fs::remove_dir_all(&root).ok();
        assert!(create_domain(&c, "missing", "Design").unwrap_err().contains("Workspace not found"));
    }

    #[test]
    fn discovered_project_must_be_inside_approved_root() {
        let c = memory();
        let root = std::env::temp_dir().join(format!("projos-add-{}", uuid::Uuid::new_v4()));
        let proj = root.join("proj");
        std::fs::create_dir_all(&proj).unwrap();
        std::fs::write(proj.join("go.mod"), "").unwrap();
        let cand = |p: &std::path::Path| Candidate { path: p.to_string_lossy().to_string(), name: "proj".into(), markers: vec![], language: "Go".into(),
            git_remote: None, last_modified: None, already_tracked: false, ignored: false, possible_match: None };
        assert!(add_discovered(&c, &cand(&proj), None).unwrap_err().contains("approved"));
        let r0 = crate::scan::add_root(&c, proj.to_str().unwrap()).unwrap();
        let escape = proj.join("..").join("..");
        assert!(add_discovered(&c, &cand(&escape), None).unwrap_err().contains("approved")); // ".." can't climb out of a root
        crate::scan::remove_root(&c, r0.id).unwrap();
        let r = crate::scan::add_root(&c, root.to_str().unwrap()).unwrap();
        let found = crate::scan::scan_root(&c, r.id).unwrap().candidates;
        let p = add_discovered(&c, &found[0], None).unwrap();
        assert_eq!(p.workspace_id.as_deref(), Some("ws-personal"));
        assert!(add_discovered(&c, &found[0], None).unwrap_err().contains("already tracked"));
        assert!(add_discovered(&c, &cand(&proj.join("..").join("proj")), None).unwrap_err().contains("already tracked")); // `..` spelling of the same folder
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn project_folders_must_be_full_local_paths() {
        let c = memory();
        for bad in [r"\\host\share\app", "D:/", "D:", "relative/folder", "/rooted", "D:rel", r"D:\..\..\x"] {
            let mut i = input("X"); i.path = Some(bad.into());
            assert!(create_project(&c, &i).is_err(), "{bad}");
        }
        assert_eq!(list_projects(&c).unwrap().len(), 0);
        let mut ok = input("Ok"); ok.path = Some(r"D:\dev\r\x\..\x".into());
        let p = create_project(&c, &ok).unwrap();
        let mut dup = input("Dup"); dup.path = Some(r"d:/dev/r/x".into());
        assert!(create_project(&c, &dup).unwrap_err().contains("already assigned")); // `..` collapses before the duplicate check
        // a relative folder saved by an older build stays editable while it is unchanged
        c.execute("UPDATE project_locations SET path='old/rel', normalized_path='old\\rel' WHERE project_id=?1", [&p.id]).unwrap();
        ok.name = "Renamed".into(); ok.path = Some("old/rel".into());
        assert_eq!(update_project(&c, &p.id, &ok).unwrap().name, "Renamed");
    }

    #[test]
    fn executable_and_scan_path_settings_are_audited() {
        let c = memory();
        for (k, v) in [("terminal.custom_shell", r"C:\tools\sh.exe"), ("env.video_player", r"C:\Program Files\vlc.exe"), ("claude.dir", r"D:\claude"), ("scan.exclude", "node_modules"), ("ui.theme", "dark")] {
            set_setting(&c, k, v).unwrap();
        }
        let n: i64 = c.query_row("SELECT COUNT(*) FROM audit_log WHERE action='setting.change'", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 4); // the theme is not security-relevant
    }

    #[test]
    fn settings_whitelist() {
        let c = memory();
        assert!(set_setting(&c, "evil", "x").is_err());
        assert!(set_setting(&c, "ui.motion", "subtle").is_ok() && set_setting(&c, "ui.motion", "warp9").is_err());
        assert!(set_setting(&c, "preview.auto_minutes", "5000").is_err() && set_setting(&c, "preview.apps", "[1]").is_err());
        set_setting(&c, "ui.theme", "dark").unwrap();
        assert_eq!(get_setting(&c, "ui.theme").unwrap().as_deref(), Some("dark"));
    }
}
