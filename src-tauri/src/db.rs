//! SQLite open + versioned migrations (PRAGMA user_version).
use rusqlite::Connection;

/// Migration v1 is the original scaffold schema, kept verbatim so existing databases upgrade in place.
const V1: &str = "
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active', priority TEXT NOT NULL DEFAULT 'medium',
  start_date TEXT, target_date TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS project_locations (
  id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  path TEXT NOT NULL, normalized_path TEXT NOT NULL UNIQUE, is_primary INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS project_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, url TEXT NOT NULL, UNIQUE(project_id, kind)
);
CREATE TABLE IF NOT EXISTS project_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL, message TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS ignored_candidates (
  normalized_path TEXT PRIMARY KEY, path TEXT NOT NULL, ignored_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_projects_updated ON projects(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_events_project ON project_events(project_id, created_at DESC);
";

/// v2: workspaces, domains, tags, project type/stack, phases, tasks, approved scan roots, scan history, settings.
const V2: &str = "
CREATE TABLE workspaces (
  id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, color TEXT NOT NULL DEFAULT '#7569e8',
  sort_order INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE TABLE domains (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL, UNIQUE(workspace_id, name)
);
ALTER TABLE projects ADD COLUMN workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL;
ALTER TABLE projects ADD COLUMN domain_id TEXT REFERENCES domains(id) ON DELETE SET NULL;
ALTER TABLE projects ADD COLUMN project_type TEXT NOT NULL DEFAULT 'other';
ALTER TABLE projects ADD COLUMN tech_stack TEXT NOT NULL DEFAULT '';
CREATE TABLE tags (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE COLLATE NOCASE);
CREATE TABLE project_tags (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE, PRIMARY KEY(project_id, tag_id)
);
CREATE TABLE phases (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0, weight REAL NOT NULL DEFAULT 1.0,
  created_at INTEGER NOT NULL
);
CREATE TABLE tasks (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  phase_id TEXT REFERENCES phases(id) ON DELETE SET NULL,
  parent_id TEXT REFERENCES tasks(id) ON DELETE CASCADE,
  title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'backlog', priority TEXT NOT NULL DEFAULT 'medium',
  due_date TEXT, estimate_minutes INTEGER,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, completed_at INTEGER
);
CREATE TABLE scan_roots (
  id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL, normalized_path TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);
CREATE TABLE scan_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT, root_path TEXT NOT NULL, found INTEGER NOT NULL,
  new_candidates INTEGER NOT NULL, scanned_at INTEGER NOT NULL
);
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE INDEX idx_projects_workspace ON projects(workspace_id);
CREATE INDEX idx_tasks_project ON tasks(project_id, status);
CREATE INDEX idx_tasks_parent ON tasks(parent_id);
CREATE INDEX idx_phases_project ON phases(project_id, position);
INSERT INTO workspaces(id,name,color,sort_order,created_at)
  VALUES('ws-personal','Personal','#7569e8',0,CAST(strftime('%s','now') AS INTEGER));
UPDATE projects SET workspace_id='ws-personal' WHERE workspace_id IS NULL;
";

/// v3 (Stage 2): milestones, dependencies, task history, work sessions, extra task fields.
const V3: &str = "
CREATE TABLE milestones (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  phase_id TEXT REFERENCES phases(id) ON DELETE SET NULL, title TEXT NOT NULL, due_date TEXT,
  completed_at INTEGER, created_at INTEGER NOT NULL
);
ALTER TABLE tasks ADD COLUMN milestone_id TEXT REFERENCES milestones(id) ON DELETE SET NULL;
ALTER TABLE tasks ADD COLUMN actual_minutes INTEGER;
ALTER TABLE tasks ADD COLUMN assignee TEXT;
ALTER TABLE tasks ADD COLUMN blocker TEXT NOT NULL DEFAULT '';
CREATE TABLE task_dependencies (
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  depends_on TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  PRIMARY KEY(task_id, depends_on), CHECK(task_id <> depends_on)
);
CREATE TABLE task_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  from_status TEXT, to_status TEXT NOT NULL, changed_at INTEGER NOT NULL
);
CREATE TABLE work_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK(kind IN ('planned','actual')), source TEXT NOT NULL DEFAULT 'manual',
  day TEXT NOT NULL, minutes INTEGER NOT NULL CHECK(minutes > 0), note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_milestones_project ON milestones(project_id);
CREATE INDEX idx_deps_on ON task_dependencies(depends_on);
CREATE INDEX idx_history_task ON task_history(task_id);
CREATE INDEX idx_sessions_project ON work_sessions(project_id, day);
";

/// v4 (Stage 3): git activity, engineering (build/test/deploy) events, Claude sessions, evidence.
const V4: &str = "
CREATE TABLE git_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  hash TEXT NOT NULL, author TEXT NOT NULL, committed_at INTEGER NOT NULL, subject TEXT NOT NULL,
  UNIQUE(project_id, hash)
);
CREATE TABLE engineering_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('build','test','deploy')), status TEXT NOT NULL CHECK(status IN ('passed','failed')),
  note TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT 'manual', occurred_at INTEGER NOT NULL
);
CREATE TABLE claude_sessions (
  id TEXT PRIMARY KEY, file_path TEXT NOT NULL, cwd TEXT, started_at INTEGER, ended_at INTEGER,
  user_messages INTEGER NOT NULL DEFAULT 0, first_prompt TEXT NOT NULL DEFAULT '', summary TEXT NOT NULL DEFAULT '',
  file_mtime INTEGER NOT NULL DEFAULT 0, discovered_at INTEGER NOT NULL
);
CREATE TABLE session_project_links (
  session_id TEXT NOT NULL REFERENCES claude_sessions(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK(status IN ('confirmed','suggested','rejected')), method TEXT NOT NULL,
  PRIMARY KEY(session_id, project_id)
);
CREATE TABLE task_evidence (
  id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, reference TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
  classification TEXT NOT NULL CHECK(classification IN ('verified','inferred','unverified')), created_at INTEGER NOT NULL
);
CREATE INDEX idx_git_project ON git_events(project_id, committed_at DESC);
CREATE INDEX idx_eng_project ON engineering_events(project_id, occurred_at DESC);
CREATE INDEX idx_links_project ON session_project_links(project_id);
CREATE INDEX idx_evidence_task ON task_evidence(task_id);
";

/// v5 (Stage 4): project knowledge with provenance + revisions, decision records, technical debt / known issues.
const V5: &str = "
CREATE TABLE knowledge_items (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '',
  reliability TEXT NOT NULL CHECK(reliability IN ('verified','inferred','unverified','outdated')),
  source TEXT NOT NULL, source_ref TEXT NOT NULL DEFAULT '', confidence REAL,
  superseded_by TEXT REFERENCES knowledge_items(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE knowledge_revisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, item_id TEXT NOT NULL REFERENCES knowledge_items(id) ON DELETE CASCADE,
  title TEXT NOT NULL, body TEXT NOT NULL, reliability TEXT NOT NULL, changed_at INTEGER NOT NULL
);
CREATE TABLE decisions (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL, context TEXT NOT NULL DEFAULT '', options TEXT NOT NULL DEFAULT '', selected TEXT NOT NULL DEFAULT '',
  reasoning TEXT NOT NULL DEFAULT '', decided_on TEXT NOT NULL,
  related_task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL, related_milestone_id TEXT REFERENCES milestones(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'accepted' CHECK(status IN ('accepted','superseded')),
  superseded_by TEXT REFERENCES decisions(id) ON DELETE SET NULL, created_at INTEGER NOT NULL
);
CREATE TABLE tech_debt (
  id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('debt','bug','issue','limitation')), title TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '',
  severity TEXT NOT NULL CHECK(severity IN ('low','medium','high')), status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','resolved')),
  created_at INTEGER NOT NULL, resolved_at INTEGER
);
CREATE INDEX idx_knowledge_project ON knowledge_items(project_id, kind);
CREATE INDEX idx_decisions_project ON decisions(project_id, decided_on DESC);
CREATE INDEX idx_debt_project ON tech_debt(project_id, status);
";

/// v6 (Stage 5): time blocks, reminders, scheduled Claude jobs, executions, approvals, audit log.
const V6: &str = "
ALTER TABLE work_sessions ADD COLUMN start_time TEXT;
CREATE TABLE reminders (
  id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL, day TEXT NOT NULL, time TEXT, done INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE TABLE scheduled_jobs (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL, name TEXT NOT NULL, prompt TEXT NOT NULL,
  schedule TEXT NOT NULL CHECK(schedule IN ('manual','once','daily','weekly')), run_day TEXT, run_time TEXT, weekday INTEGER,
  permission_mode TEXT NOT NULL DEFAULT 'plan' CHECK(permission_mode IN ('plan','acceptEdits')),
  requires_approval INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','scheduled','paused')),
  os_task TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE job_executions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, job_id TEXT NOT NULL REFERENCES scheduled_jobs(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK(status IN ('pending_approval','executing','awaiting_approval','completed','failed','cancelled','rejected')),
  trigger TEXT NOT NULL, attempt INTEGER NOT NULL DEFAULT 1, pid INTEGER, started_at INTEGER, ended_at INTEGER,
  exit_code INTEGER, output TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL
);
CREATE TABLE approval_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL CHECK(kind IN ('run_job','job_result')), execution_id INTEGER NOT NULL REFERENCES job_executions(id) ON DELETE CASCADE,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE, summary TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')), note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL, decided_at INTEGER
);
CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL
);
CREATE INDEX idx_exec_job ON job_executions(job_id, id DESC);
CREATE INDEX idx_approvals_status ON approval_requests(status);
CREATE INDEX idx_reminders_day ON reminders(day);
";

/// v7: each execution records the exact prompt and permission mode it was requested/approved with.
const V7: &str = "
ALTER TABLE job_executions ADD COLUMN prompt TEXT NOT NULL DEFAULT '';
ALTER TABLE job_executions ADD COLUMN permission_mode TEXT NOT NULL DEFAULT 'plan';
";

/// v8 (v2 command center): notifications, notes/scratchpad, personal tasks, calendar events, run configs (previews),
/// terminal session log, progress weights/override/history, timer, job session targeting + retry limit.
const V8: &str = "
CREATE TABLE notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT, category TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '',
  target TEXT NOT NULL DEFAULT '', priority TEXT NOT NULL DEFAULT 'normal' CHECK(priority IN ('low','normal','high')),
  read INTEGER NOT NULL DEFAULT 0, dismissed INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE TABLE notes (
  id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '', folder TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '', pinned INTEGER NOT NULL DEFAULT 0, project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE personal_tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, priority TEXT NOT NULL DEFAULT 'medium', due_date TEXT,
  labels TEXT NOT NULL DEFAULT '', recurrence TEXT NOT NULL DEFAULT 'none' CHECK(recurrence IN ('none','daily','weekly','monthly')),
  done INTEGER NOT NULL DEFAULT 0, completed_at INTEGER, created_at INTEGER NOT NULL
);
CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, day TEXT NOT NULL, start_time TEXT, minutes INTEGER NOT NULL DEFAULT 60 CHECK(minutes > 0),
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE, notes TEXT NOT NULL DEFAULT '',
  recurrence TEXT NOT NULL DEFAULT 'none' CHECK(recurrence IN ('none','daily','weekly','monthly')), created_at INTEGER NOT NULL
);
CREATE TABLE run_configs (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, name TEXT NOT NULL,
  program TEXT NOT NULL, args TEXT NOT NULL DEFAULT '[]', cwd TEXT NOT NULL DEFAULT '', env TEXT NOT NULL DEFAULT '{}',
  port INTEGER, health_url TEXT, preview_url TEXT, approved_hash TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE terminal_log (
  id TEXT PRIMARY KEY, project_id TEXT REFERENCES projects(id) ON DELETE SET NULL, kind TEXT NOT NULL, title TEXT NOT NULL,
  cwd TEXT NOT NULL, pid INTEGER, started_at INTEGER NOT NULL, ended_at INTEGER, exit_code INTEGER
);
CREATE TABLE progress_history (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, day TEXT NOT NULL, automatic REAL, displayed REAL,
  PRIMARY KEY(project_id, day)
);
CREATE TABLE active_timer (
  id INTEGER PRIMARY KEY CHECK(id = 1), project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL, note TEXT NOT NULL DEFAULT '',
  running_since INTEGER, accumulated INTEGER NOT NULL DEFAULT 0, started_at INTEGER NOT NULL
);
ALTER TABLE projects ADD COLUMN progress_override REAL;
ALTER TABLE projects ADD COLUMN task_weight REAL;
ALTER TABLE tasks ADD COLUMN weight REAL NOT NULL DEFAULT 1.0;
ALTER TABLE milestones ADD COLUMN weight REAL NOT NULL DEFAULT 1.0;
ALTER TABLE scheduled_jobs ADD COLUMN session_id TEXT;
ALTER TABLE scheduled_jobs ADD COLUMN max_retries INTEGER NOT NULL DEFAULT 0;
CREATE INDEX idx_notifications_created ON notifications(dismissed, created_at DESC);
CREATE INDEX idx_notes_updated ON notes(pinned DESC, updated_at DESC);
CREATE INDEX idx_events_day ON events(day);
CREATE INDEX idx_run_configs_project ON run_configs(project_id);
CREATE INDEX idx_git_time ON git_events(committed_at);
CREATE INDEX idx_tasks_completed ON tasks(completed_at);
";

/// v3 preview capture: one row per attempt. Failed attempts keep their reason and never replace the latest valid capture.
const V9: &str = "
CREATE TABLE preview_captures (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, captured_at INTEGER NOT NULL,
  project_type TEXT NOT NULL DEFAULT '', capture_type TEXT NOT NULL, source_application TEXT NOT NULL DEFAULT '',
  source_description TEXT NOT NULL DEFAULT '', file_path TEXT, thumbnail_path TEXT,
  is_valid INTEGER NOT NULL CHECK(is_valid IN (0,1)), error TEXT, trigger TEXT NOT NULL DEFAULT 'manual',
  CHECK(is_valid = 0 OR (file_path IS NOT NULL AND thumbnail_path IS NOT NULL))
);
CREATE INDEX idx_preview_project ON preview_captures(project_id, is_valid, captured_at DESC);
";

/// v3 scheduler: one active prompt per project, enforced by the database (not the UI).
/// Existing duplicates are paused (newest scheduled job kept) and the pause is audited, so the index can be created.
const V10: &str = "
INSERT INTO audit_log(actor,action,target,detail,created_at)
  SELECT 'system','job.pause',j.id,'Paused by the v10 upgrade: only one active scheduled prompt per project is allowed',CAST(strftime('%s','now') AS INTEGER)
  FROM scheduled_jobs j WHERE j.status='scheduled' AND EXISTS (SELECT 1 FROM scheduled_jobs k WHERE k.project_id=j.project_id AND k.status='scheduled'
    AND (k.updated_at>j.updated_at OR (k.updated_at=j.updated_at AND k.id>j.id)));
UPDATE scheduled_jobs SET status='paused' WHERE id IN (SELECT j.id FROM scheduled_jobs j WHERE j.status='scheduled' AND EXISTS (SELECT 1 FROM scheduled_jobs k
  WHERE k.project_id=j.project_id AND k.status='scheduled' AND (k.updated_at>j.updated_at OR (k.updated_at=j.updated_at AND k.id>j.id))));
CREATE UNIQUE INDEX idx_one_active_job_per_project ON scheduled_jobs(project_id) WHERE status='scheduled';
CREATE TRIGGER trg_one_running_prompt_per_project BEFORE INSERT ON job_executions
  WHEN NEW.status IN ('executing','pending_approval')
  BEGIN
    SELECT RAISE(ABORT, 'Another prompt for this project is already running or waiting for approval')
    WHERE EXISTS (SELECT 1 FROM job_executions x JOIN scheduled_jobs a ON a.id=x.job_id
      WHERE x.status IN ('executing','pending_approval') AND a.project_id=(SELECT project_id FROM scheduled_jobs WHERE id=NEW.job_id));
  END;
ALTER TABLE scheduled_jobs ADD COLUMN repo_path TEXT;
ALTER TABLE job_executions ADD COLUMN session_used TEXT;
";

/// v3 notes desk: archiving and a free position on the desk. `folder` keeps serving as the note's category.
const V11: &str = "
ALTER TABLE notes ADD COLUMN archived INTEGER NOT NULL DEFAULT 0;
ALTER TABLE notes ADD COLUMN pos_x REAL;
ALTER TABLE notes ADD COLUMN pos_y REAL;
";

/// v5 projects inbox: what the automatic drive scan found (read-only), kept between runs.
const V12: &str = "
CREATE TABLE inbox_candidates (
  normalized_path TEXT PRIMARY KEY, path TEXT NOT NULL, name TEXT NOT NULL, language TEXT NOT NULL, markers TEXT NOT NULL DEFAULT '[]',
  git_remote TEXT, last_modified INTEGER, first_seen INTEGER NOT NULL, seen_at INTEGER NOT NULL
);
";

/// Indexes for lookups that scanned whole tables: date-range reads of the calendar/analytics, the one-running-prompt trigger,
/// foreign-key children that are searched on every delete (phase, milestone, knowledge item, execution).
const V13: &str = "
CREATE INDEX IF NOT EXISTS idx_events_time ON project_events(created_at);
CREATE INDEX IF NOT EXISTS idx_terminal_started ON terminal_log(started_at);
CREATE INDEX IF NOT EXISTS idx_claude_started ON claude_sessions(started_at);
CREATE INDEX IF NOT EXISTS idx_sessions_day ON work_sessions(day);
CREATE INDEX IF NOT EXISTS idx_exec_status ON job_executions(status);
CREATE INDEX IF NOT EXISTS idx_tasks_due ON tasks(due_date);
CREATE INDEX IF NOT EXISTS idx_tasks_phase ON tasks(phase_id);
CREATE INDEX IF NOT EXISTS idx_tasks_milestone ON tasks(milestone_id);
CREATE INDEX IF NOT EXISTS idx_revisions_item ON knowledge_revisions(item_id);
CREATE INDEX IF NOT EXISTS idx_approvals_exec ON approval_requests(execution_id);
";

const MIGRATIONS: &[&str] = &[V1, V2, V3, V4, V5, V6, V7, V8, V9, V10, V11, V12, V13, include_str!("palace_worlds.sql"), include_str!("palace_registry.sql"), include_str!("palace_workforce.sql"), include_str!("palace_work.sql"), include_str!("palace_policy.sql"), include_str!("palace_local.sql"), include_str!("palace_skills.sql"),include_str!("company.sql")];
/// The schema version this build migrates to.
pub fn schema_version() -> i64 { MIGRATIONS.len() as i64 }

pub fn migrate(conn: &mut Connection) -> rusqlite::Result<()> {
    conn.execute_batch("PRAGMA foreign_keys=ON;")?;
    let current = conn.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))? as usize;
    // An older build must not run against a newer schema: it would read and write tables it does not understand.
    if current > MIGRATIONS.len() {
        return Err(rusqlite::Error::ToSqlConversionFailure(format!("This database was created by a newer version of Project OS (schema v{current}; this build supports v{}). Update the app. The database was not changed.", MIGRATIONS.len()).into()));
    }
    for (i, sql) in MIGRATIONS.iter().enumerate().skip(current) {
        // Each migration is atomic: schema change and version bump commit together.
        let tx = conn.transaction()?;
        tx.execute_batch(sql)?;
        tx.execute_batch(&format!("PRAGMA user_version={};", i + 1))?;
        tx.commit()?;
    }
    Ok(())
}

pub fn open(path: &std::path::Path) -> rusqlite::Result<Connection> {
    let mut conn = Connection::open(path)?;
    conn.busy_timeout(std::time::Duration::from_secs(5))?; // the UI and background job runs share the file
    conn.execute_batch("PRAGMA journal_mode=WAL;")?;
    let current = conn.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))? as usize;
    if current > 0 && current < MIGRATIONS.len() {
        // Snapshot before upgrading an existing database so a bad migration can be rolled back by hand.
        let bak = path.with_extension(format!("sqlite.pre-v{}.bak", MIGRATIONS.len()));
        if !bak.exists() { conn.execute("VACUUM INTO ?1", [bak.to_string_lossy()])?; }
    }
    migrate(&mut conn)?;
    Ok(conn)
}

/// Consistent online copy of the database (`VACUUM INTO`) under `<dir>/backups/`. Restore = close the app and copy it back.
pub fn backup(conn: &Connection, data_dir: &std::path::Path) -> Result<String, String> {
    let dir = data_dir.join("backups");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    // Names are per second; a suffix keeps two backups in the same second (e.g. backup then restore) from colliding.
    let stamp = crate::util::now();
    let file = (0..).map(|n| dir.join(if n == 0 { format!("project-os-{stamp}.sqlite") } else { format!("project-os-{stamp}-{n}.sqlite") })).find(|f| !f.exists()).unwrap();
    conn.execute("VACUUM INTO ?1", [file.to_string_lossy()]).map_err(|e| e.to_string())?;
    Ok(file.to_string_lossy().to_string())
}

/// Backup file names under `<dir>/backups/`, newest first.
pub fn list_backups(data_dir: &std::path::Path) -> Vec<(String, u64)> {
    let mut v: Vec<(String, u64)> = std::fs::read_dir(data_dir.join("backups")).map(|rd| rd.filter_map(|e| {
        let e = e.ok()?; let name = e.file_name().to_string_lossy().to_string();
        name.ends_with(".sqlite").then(|| (name, e.metadata().map(|m| m.len()).unwrap_or(0)))
    }).collect()).unwrap_or_default();
    v.sort_by(|a, b| b.0.cmp(&a.0));
    v
}

/// Restores a backup (by file name, only from `<dir>/backups/`) into the open connection.
/// The backup is integrity-checked first and the current database is backed up before it is overwritten.
pub fn restore(conn: &mut Connection, data_dir: &std::path::Path, name: &str) -> Result<String, String> {
    // ':' blocks drive-relative names such as "C:x.sqlite", which join() would resolve outside backups/.
    if name.contains(['/', '\\', ':']) || name.contains("..") || !name.ends_with(".sqlite") { return Err("Invalid backup name".into()); }
    let file = data_dir.join("backups").join(name);
    if !file.is_file() { return Err("Backup not found".into()); }
    {
        let src = Connection::open_with_flags(&file, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(|e| e.to_string())?;
        let ok: String = src.query_row("PRAGMA integrity_check", [], |r| r.get(0)).map_err(|e| e.to_string())?;
        let ver: i64 = src.query_row("PRAGMA user_version", [], |r| r.get(0)).map_err(|e| e.to_string())?;
        if ok != "ok" { return Err(format!("Backup failed its integrity check: {ok}")); }
        if ver < 1 || ver as usize > MIGRATIONS.len() { return Err("Backup is from an unknown or newer version of Project OS".into()); }
    }
    let safety = backup(conn, data_dir)?;
    conn.restore(rusqlite::MAIN_DB, &file, None::<fn(rusqlite::backup::Progress)>).map_err(|e| format!("Restore failed: {e}"))?;
    migrate(conn).map_err(|e| e.to_string())?;
    Ok(safety)
}

#[cfg(test)]
pub fn memory() -> Connection {
    let mut c = Connection::open_in_memory().unwrap();
    migrate(&mut c).unwrap();
    c
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn v14_worlds_get_a_baseline_without_claiming_host_projects() {
        let mut conn = Connection::open_in_memory().unwrap();
        for sql in &MIGRATIONS[..14] { conn.execute_batch(sql).unwrap(); }
        conn.execute_batch("PRAGMA user_version=14;
            INSERT INTO palace_worlds(id,name,description,created_at) VALUES('legacy','Studio','Original','2026-01-01');
            INSERT INTO projects(id,name,created_at,updated_at) VALUES('p','Existing',1,1);").unwrap();
        migrate(&mut conn).unwrap();
        let entry: (String,String,i64) = conn.query_row("SELECT description,recorded_at,revision FROM palace_world_revisions
            WHERE world_id='legacy'", [], |r| Ok((r.get(0)?,r.get(1)?,r.get(2)?))).unwrap();
        assert_eq!(entry,("Original".into(),"2026-01-01".into(),1));
        assert_eq!(conn.query_row("SELECT count(*) FROM projects",[],|r|r.get::<_,i64>(0)).unwrap(),1);
        assert_eq!(conn.query_row("SELECT count(*) FROM palace_world_projects",[],|r|r.get::<_,i64>(0)).unwrap(),0);
        assert!(!conn.prepare("PRAGMA foreign_key_check").unwrap().exists([]).unwrap());
    }

    #[test]
    fn upgrading_a_v2_database_keeps_user_data_and_writes_a_snapshot() {
        let dir = std::env::temp_dir().join(format!("projos-upgrade-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("project-os.sqlite");
        {
            // A database exactly as v2 (schema 8) left it, with user data in the tables v3 changes.
            let c = Connection::open(&path).unwrap();
            c.execute_batch("PRAGMA foreign_keys=ON;").unwrap();
            for (i, sql) in MIGRATIONS.iter().enumerate().take(8) { c.execute_batch(sql).unwrap(); c.execute_batch(&format!("PRAGMA user_version={};", i + 1)).unwrap(); }
            c.execute("INSERT INTO projects(id,name,created_at,updated_at) VALUES('p','Atlas',1,1)", []).unwrap();
            c.execute("INSERT INTO notes(id,title,body,folder,created_at,updated_at) VALUES('n','Idea','body text','Ideas',1,1)", []).unwrap();
            c.execute("INSERT INTO scheduled_jobs(id,project_id,name,prompt,schedule,status,created_at,updated_at) VALUES('j','p','Nightly','review','daily','scheduled',1,1)", []).unwrap();
            c.execute("INSERT INTO job_executions(job_id,status,trigger,created_at) VALUES('j','completed','manual',1)", []).unwrap();
        }
        let c = open(&path).unwrap();
        assert_eq!(c.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0)).unwrap(), schema_version());
        assert!(dir.join(format!("project-os.sqlite.pre-v{}.bak", schema_version())).is_file(), "snapshot before upgrade");
        let note: (String, String, i64, Option<f64>) = c.query_row("SELECT title, folder, archived, pos_x FROM notes WHERE id='n'", [], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))).unwrap();
        assert_eq!(note, ("Idea".into(), "Ideas".into(), 0, None));
        let job: (String, Option<String>) = c.query_row("SELECT status, repo_path FROM scheduled_jobs WHERE id='j'", [], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
        assert_eq!(job, ("scheduled".into(), None)); // a single active job per project is untouched by v10
        let used: Option<String> = c.query_row("SELECT session_used FROM job_executions", [], |r| r.get(0)).unwrap();
        assert_eq!(used, None);
        let ok: String = c.query_row("PRAGMA integrity_check", [], |r| r.get(0)).unwrap();
        assert_eq!(ok, "ok");
        drop(c);
        let again = open(&path).unwrap(); // reopening an up-to-date database changes nothing
        assert_eq!(again.query_row("SELECT COUNT(*) FROM projects", [], |r| r.get::<_, i64>(0)).unwrap(), 1);
    }


    #[test]
    fn v10_upgrade_pauses_duplicate_active_prompts_instead_of_failing() {
        let mut c = Connection::open_in_memory().unwrap();
        c.execute_batch("PRAGMA foreign_keys=ON;").unwrap();
        for (i, sql) in MIGRATIONS.iter().enumerate().take(9) { c.execute_batch(sql).unwrap(); c.execute_batch(&format!("PRAGMA user_version={};", i + 1)).unwrap(); }
        c.execute("INSERT INTO projects(id,name,created_at,updated_at) VALUES('p','P',0,0)", []).unwrap();
        for (id, t) in [("old", 1), ("new", 2)] {
            c.execute("INSERT INTO scheduled_jobs(id,project_id,name,prompt,schedule,status,created_at,updated_at) VALUES(?1,'p',?1,'x','daily','scheduled',0,?2)", rusqlite::params![id, t]).unwrap();
        }
        migrate(&mut c).unwrap();
        let st = |id: &str| c.query_row("SELECT status FROM scheduled_jobs WHERE id=?1", [id], |r| r.get::<_, String>(0)).unwrap();
        assert_eq!((st("new").as_str(), st("old").as_str()), ("scheduled", "paused"));
        let audited: i64 = c.query_row("SELECT COUNT(*) FROM audit_log WHERE target='old' AND action='job.pause'", [], |r| r.get(0)).unwrap();
        assert_eq!(audited, 1);
    }


    #[test]
    fn migrates_fresh_db_to_latest() {
        let c = memory();
        let v = c.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0)).unwrap() as usize;
        assert_eq!(v, MIGRATIONS.len());
        let ws: i64 = c.query_row("SELECT COUNT(*) FROM workspaces", [], |r| r.get(0)).unwrap();
        assert_eq!(ws, 1);
    }

    #[test]
    fn upgrades_legacy_v1_db_preserving_projects() {
        let mut c = Connection::open_in_memory().unwrap();
        c.execute_batch(V1).unwrap();
        c.execute_batch("PRAGMA user_version=1;").unwrap();
        c.execute("INSERT INTO projects(id,name,created_at,updated_at) VALUES('p1','Old',1,1)", []).unwrap();
        migrate(&mut c).unwrap();
        let ws: String = c.query_row("SELECT workspace_id FROM projects WHERE id='p1'", [], |r| r.get(0)).unwrap();
        assert_eq!(ws, "ws-personal");
    }

    #[test]
    fn backup_and_restore_round_trip() {
        let dir = std::env::temp_dir().join(format!("projos-restore-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut c = open(&dir.join("db.sqlite")).unwrap();
        c.execute("INSERT INTO projects(id,name,created_at,updated_at) VALUES('p1','Keep',1,1)", []).unwrap();
        let file = backup(&c, &dir).unwrap();
        c.execute("DELETE FROM projects", []).unwrap();
        let name = std::path::Path::new(&file).file_name().unwrap().to_string_lossy().to_string();
        restore(&mut c, &dir, &name).unwrap();
        let n: i64 = c.query_row("SELECT COUNT(*) FROM projects", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 1);
        assert!(restore(&mut c, &dir, "../db.sqlite").is_err());
        assert_eq!(restore(&mut c, &dir, "C:db.sqlite").unwrap_err(), "Invalid backup name");
        assert_eq!(list_backups(&dir).len(), 2); // the original + the pre-restore safety copy
    }

    #[test]
    fn a_database_from_a_newer_build_is_refused_untouched() {
        let mut c = memory();
        c.execute_batch(&format!("PRAGMA user_version={};", schema_version() + 1)).unwrap();
        let err = migrate(&mut c).unwrap_err().to_string();
        assert!(err.contains("newer version"), "{err}");
        assert_eq!(c.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0)).unwrap(), schema_version() + 1);
    }

    #[test]
    fn v13_indexes_serve_range_and_status_lookups() {
        let c = memory();
        let plan = |sql: &str| -> String {
            let mut s = c.prepare(&format!("EXPLAIN QUERY PLAN {sql}")).unwrap();
            s.query_map([], |r| r.get::<_, String>(3)).unwrap().map(|r| r.unwrap()).collect::<Vec<_>>().join(" | ")
        };
        for (sql, index) in [
            ("SELECT * FROM project_events WHERE created_at >= 1 AND created_at < 2", "idx_events_time"),
            ("SELECT * FROM terminal_log WHERE started_at >= 1 AND started_at < 2", "idx_terminal_started"),
            ("SELECT * FROM claude_sessions WHERE started_at >= 1 AND started_at < 2", "idx_claude_started"),
            ("SELECT * FROM work_sessions WHERE day BETWEEN 'a' AND 'b'", "idx_sessions_day"),
            ("SELECT * FROM job_executions WHERE status IN ('executing','pending_approval')", "idx_exec_status"),
            ("SELECT * FROM tasks WHERE due_date < 'x'", "idx_tasks_due"),
            ("SELECT * FROM tasks WHERE phase_id = 'x'", "idx_tasks_phase"),
            ("SELECT * FROM knowledge_revisions WHERE item_id = 'x'", "idx_revisions_item"),
        ] { let p = plan(sql); assert!(p.contains(index), "{sql} -> {p}"); }
    }

    #[test]
    fn migrate_is_idempotent() {
        let mut c = memory();
        migrate(&mut c).unwrap();
    }
}
