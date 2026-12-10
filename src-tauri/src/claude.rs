//! Claude Code integration. Level 1 (observe): read session transcripts' metadata read-only and match them to projects.
//! Level 2 (assist): open a terminal running `claude` / `claude --resume <id>` in a registered project folder.
use crate::activity::project_dir;
use crate::util::*;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::{fs, io::{BufRead, BufReader}, path::{Path, PathBuf}, time::UNIX_EPOCH};

type R<T> = Result<T, String>;
fn e<T: ToString>(x: T) -> String { x.to_string() }

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub id: String, pub cwd: Option<String>, pub started_at: Option<i64>, pub ended_at: Option<i64>, pub user_messages: i64,
    pub first_prompt: String, pub summary: String, pub file_mtime: i64, pub links: Vec<SessionLink>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionLink { pub project_id: String, pub status: String, pub method: String }

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveryResult { pub available: bool, pub reason: String, pub root: String, pub scanned: i64, pub updated: i64 }

#[derive(Debug, Default, PartialEq)]
pub struct Parsed { pub id: Option<String>, pub cwd: Option<String>, pub started_at: Option<i64>, pub ended_at: Option<i64>, pub user_messages: i64, pub first_prompt: String }

#[derive(Deserialize)]
struct Line { #[serde(rename = "type")] kind: Option<String>, #[serde(rename = "sessionId")] session_id: Option<String>,
    timestamp: Option<String>, cwd: Option<String>, message: Option<serde_json::Value>, #[serde(rename = "isMeta")] is_meta: Option<bool> }

/// Where Claude Code keeps transcripts: setting `claude.dir`, else $CLAUDE_CONFIG_DIR, else ~/.claude.
pub fn claude_root(conn: &Connection) -> R<PathBuf> {
    if let Some(dir) = crate::projects::get_setting(conn, "claude.dir")?.filter(|d| !d.trim().is_empty()) { return Ok(PathBuf::from(dir.trim())); }
    if let Ok(dir) = std::env::var("CLAUDE_CONFIG_DIR") { if !dir.is_empty() { return Ok(PathBuf::from(dir)); } }
    let home = std::env::var("USERPROFILE").or_else(|_| std::env::var("HOME")).map_err(|_| "Cannot locate the home folder".to_string())?;
    Ok(Path::new(&home).join(".claude"))
}

fn prompt_text(v: &serde_json::Value) -> Option<String> {
    let c = v.get("content")?;
    let text = if let Some(s) = c.as_str() { s.to_string() }
        else { c.as_array()?.iter().find_map(|b| (b.get("type")?.as_str()? == "text").then(|| b.get("text")?.as_str().map(String::from)).flatten())? };
    let t = clean_title(&text);
    // Skip command wrappers / system-injected messages; they are not what the user asked.
    if t.is_empty() || t.starts_with('<') { return None; }
    Some(t)
}

/// Blocks the harness adds to a user message (pasted attachments, reminders, command wrappers): not what the user typed.
const HARNESS_TAGS: [&str; 8] = ["pasted_content", "system-reminder", "command-name", "command-message", "command-args",
    "local-command-stdout", "local-command-caveat", "tools-used-before-summary"];

/// Session title from a raw prompt: harness blocks removed, whitespace collapsed, a prompt recorded twice in a row
/// (the transcript itself sometimes holds the same text doubled, with no separator) kept once, at most 200 characters.
pub fn clean_title(raw: &str) -> String {
    let mut t = raw.to_string();
    for tag in HARNESS_TAGS {
        let (open, close) = (format!("<{tag}"), format!("</{tag}"));
        while let Some(a) = t.find(&open) {
            // closing tags can repeat the attributes (`</pasted_content id="54be">`); an unclosed block runs to the end
            let b = t[a..].find(&close).and_then(|c| t[a + c..].find('>').map(|g| a + c + g + 1)).unwrap_or(t.len());
            t.replace_range(a..b, " ");
        }
    }
    let mut t = t.split_whitespace().collect::<Vec<_>>().join(" ");
    while t.len() >= 16 && t.len() % 2 == 0 && t.is_char_boundary(t.len() / 2) && t[..t.len() / 2] == t[t.len() / 2..] { t.truncate(t.len() / 2); }
    t.chars().take(200).collect::<String>().trim_end().to_string()
}

/// Titles stored by earlier versions can still carry harness markup or a doubled prompt; clean them in place.
/// Returns how many rows changed.
fn clean_stored_titles(conn: &Connection) -> R<i64> {
    let mut s = conn.prepare("SELECT id, first_prompt FROM claude_sessions WHERE first_prompt <> ''").map_err(e)?;
    let rows: Vec<(String, String)> = s.query_map([], |r| Ok((r.get(0)?, r.get(1)?))).map_err(e)?.collect::<rusqlite::Result<_>>().map_err(e)?;
    let mut changed = 0;
    for (id, old) in rows {
        let new = clean_title(&old);
        if new != old { conn.execute("UPDATE claude_sessions SET first_prompt=?1 WHERE id=?2", params![new, id]).map_err(e)?; changed += 1; }
    }
    Ok(changed)
}

/// Streams a transcript and keeps only metadata: id, cwd, first/last timestamp, prompt count, first prompt (≤200 chars).
pub fn parse_transcript(reader: impl BufRead) -> Parsed {
    let mut p = Parsed::default();
    // A line that is not valid UTF-8 is skipped; any other read error ends the file (it would repeat forever).
    let lines = reader.lines().map_while(|l| match l { Ok(s) => Some(Some(s)), Err(x) if x.kind() == std::io::ErrorKind::InvalidData => Some(None), Err(_) => None }).flatten();
    for line in lines {
        if !line.contains("\"sessionId\"") { continue; }
        let Ok(l) = serde_json::from_str::<Line>(&line) else { continue };
        if p.id.is_none() { p.id = l.session_id; }
        if p.cwd.is_none() { p.cwd = l.cwd; }
        if let Some(t) = l.timestamp.as_deref().and_then(iso_to_unix) {
            p.started_at = Some(p.started_at.map_or(t, |s| s.min(t)));
            p.ended_at = Some(p.ended_at.map_or(t, |s| s.max(t)));
        }
        if l.kind.as_deref() == Some("user") && l.is_meta != Some(true) {
            if let Some(text) = l.message.as_ref().and_then(prompt_text) {
                p.user_messages += 1;
                if p.first_prompt.is_empty() { p.first_prompt = text; }
            }
        }
    }
    p
}

/// Read-only scan of `<root>/projects/*/*.jsonl`. Unchanged files (same mtime) are skipped.
pub fn discover_sessions(conn: &Connection) -> R<DiscoveryResult> {
    let root = claude_root(conn)?;
    let projects = root.join("projects");
    let root_s = root.to_string_lossy().to_string();
    let (mut scanned, mut updated) = (0, clean_stored_titles(conn)?);
    if !projects.is_dir() {
        return Ok(DiscoveryResult { available: false, reason: format!("No Claude Code transcripts found at {}", projects.display()), root: root_s, scanned, updated });
    }
    for dir in fs::read_dir(&projects).map_err(e)?.flatten() {
        if !dir.file_type().map(|t| t.is_dir()).unwrap_or(false) { continue; }
        let Ok(files) = fs::read_dir(dir.path()) else { continue }; // one unreadable folder must not stop discovery of the others
        for f in files.flatten() {
            let path = f.path();
            if path.extension().and_then(|x| x.to_str()) != Some("jsonl") || !f.file_type().map(|t| t.is_file()).unwrap_or(false) { continue; }
            scanned += 1;
            let mtime = f.metadata().ok().and_then(|m| m.modified().ok()).and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_secs() as i64).unwrap_or(0);
            let file_s = path.to_string_lossy().to_string();
            let known: Option<i64> = conn.query_row("SELECT file_mtime FROM claude_sessions WHERE file_path=?1", [&file_s], |r| r.get(0)).optional().map_err(e)?;
            if known == Some(mtime) { continue; }
            let Ok(file) = fs::File::open(&path) else { continue };
            let p = parse_transcript(BufReader::new(file));
            let id = p.id.clone().unwrap_or_else(|| path.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default());
            if id.is_empty() { continue; }
            conn.execute("INSERT INTO claude_sessions(id,file_path,cwd,started_at,ended_at,user_messages,first_prompt,file_mtime,discovered_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9)
                ON CONFLICT(id) DO UPDATE SET file_path=excluded.file_path,cwd=excluded.cwd,started_at=excluded.started_at,ended_at=excluded.ended_at,
                user_messages=excluded.user_messages,first_prompt=excluded.first_prompt,file_mtime=excluded.file_mtime",
                params![id, file_s, p.cwd, p.started_at, p.ended_at, p.user_messages, p.first_prompt, mtime, now()]).map_err(e)?;
            updated += 1;
            match_session(conn, &id, p.cwd.as_deref())?;
        }
    }
    rematch_all(conn)?; // projects added since the last scan may now match older sessions
    Ok(DiscoveryResult { available: true, reason: String::new(), root: root_s, scanned, updated })
}

/// Matching rules: cwd equal to or inside exactly one project folder → confirmed ("path");
/// inside several (nested projects) → suggested for each, needing the user's confirmation.
/// Existing links (including ones the user rejected or set by hand) are never overwritten.
pub fn match_session(conn: &Connection, session_id: &str, cwd: Option<&str>) -> R<()> {
    let Some(cwd) = cwd else { return Ok(()) };
    let n = normalize_path(cwd);
    let mut s = conn.prepare("SELECT project_id, normalized_path FROM project_locations").map_err(e)?;
    let hits: Vec<String> = s.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).map_err(e)?
        .filter_map(Result::ok).filter(|(_, loc)| n == *loc || n.starts_with(&format!("{loc}\\"))).map(|(p, _)| p).collect();
    let status = if hits.len() == 1 { "confirmed" } else { "suggested" };
    for p in hits {
        conn.execute("INSERT OR IGNORE INTO session_project_links(session_id,project_id,status,method) VALUES(?1,?2,?3,'path')", params![session_id, p, status]).map_err(e)?;
    }
    Ok(())
}

/// Folders that never become projects on their own: drive roots, the home folder itself, the Claude config folder,
/// Windows/Program Files and temp folders (and anything inside the last three). Paths are normalized.
pub fn refused_folder(n: &str, home: Option<&str>, claude: &str, system: &[String]) -> bool {
    let inside = |root: &str| !root.is_empty() && (n == root || n.starts_with(&format!("{root}\\")));
    let drive_root = n.len() <= 3 && n.contains(':');
    drive_root || home == Some(n) || inside(claude) || system.iter().any(|s| inside(s))
}

fn system_folders() -> Vec<String> {
    ["SystemRoot", "ProgramFiles", "ProgramFiles(x86)", "ProgramData", "TEMP", "TMP", "LOCALAPPDATA"].iter()
        .filter_map(|v| std::env::var(v).ok()).map(|p| normalize_path(&p)).collect()
}

/// When a NEW Claude session (started after the feature was enabled) runs in a folder no project covers, register
/// that folder as a project and link the session. Settings: `claude.auto_projects` ("off" disables) and
/// `claude.auto_projects_since` (sessions that started earlier are history and never create projects).
/// Returns the created (project id, name) pairs; at most 5 per pass so a burst can't flood the portfolio.
pub fn auto_create_projects(conn: &Connection) -> R<Vec<(String, String)>> {
    let home = std::env::var("USERPROFILE").or_else(|_| std::env::var("HOME")).ok().map(|h| normalize_path(&h));
    auto_create_with(conn, home.as_deref(), &system_folders())
}

/// Sessions whose project could not be created. The watcher runs every 20 s, so each is tried (and its error reported) once per app run.
static CREATE_FAILED: std::sync::Mutex<Option<std::collections::HashSet<String>>> = std::sync::Mutex::new(None);

fn auto_create_with(conn: &Connection, home: Option<&str>, system: &[String]) -> R<Vec<(String, String)>> {
    if crate::projects::get_setting(conn, "claude.auto_projects")?.as_deref() == Some("off") { return Ok(vec![]); }
    let since = match crate::projects::get_setting(conn, "claude.auto_projects_since")?.and_then(|v| v.parse::<i64>().ok()) {
        Some(t) => t,
        None => { let t = now(); conn.execute("INSERT OR REPLACE INTO settings(key,value) VALUES('claude.auto_projects_since',?1)", [t.to_string()]).map_err(e)?; t }
    };
    let mut s = conn.prepare("SELECT s.id, s.cwd FROM claude_sessions s WHERE s.cwd IS NOT NULL AND s.started_at >= ?1
        AND NOT EXISTS (SELECT 1 FROM session_project_links l WHERE l.session_id = s.id) ORDER BY s.started_at").map_err(e)?;
    let sessions: Vec<(String, String)> = s.query_map([since], |r| Ok((r.get(0)?, r.get(1)?))).map_err(e)?.filter_map(Result::ok).collect();
    let claude = normalize_path(&claude_root(conn)?.to_string_lossy());
    // "Personal" may have been deleted: same fallback as `add_discovered` (first existing workspace, else none).
    let workspace: Option<String> = conn.query_row("SELECT id FROM workspaces ORDER BY id='ws-personal' DESC, sort_order, name LIMIT 1", [], |r| r.get(0)).optional().map_err(e)?;
    let mut created = Vec::new();
    let mut first_err = None;
    for (sid, cwd) in sessions {
        if created.len() >= 5 { break; }
        if CREATE_FAILED.lock().is_ok_and(|g| g.as_ref().is_some_and(|f| f.contains(&sid))) { continue; }
        let Ok(real) = fs::canonicalize(&cwd) else { continue }; // folder gone: nothing to register
        let real = PathBuf::from(real.to_string_lossy().trim_start_matches(r"\\?\").to_string());
        if !real.is_dir() { continue; }
        let (root, language) = crate::scan::project_root_for(&real).unwrap_or((real.clone(), String::new()));
        let n = normalize_path(&root.to_string_lossy());
        if refused_folder(&n, home, &claude, system) { continue; }
        let covered: bool = conn.query_row(
            // exact folder, inside a tracked folder, a workspace folder above tracked ones or above folders the drive scan found
            // (after a reset nothing is tracked, so a department folder like `D:\Work` would otherwise become a project),
            // inside a folder the drive scan found (a monorepo's `apps\server` waits for the inbox), or ignored
            "SELECT EXISTS(SELECT 1 FROM project_locations WHERE normalized_path=?1
                OR substr(?1,1,length(normalized_path)+1) = normalized_path || char(92)
                OR substr(normalized_path,1,length(?1)+1) = ?1 || char(92))
             OR EXISTS(SELECT 1 FROM inbox_candidates WHERE substr(normalized_path,1,length(?1)+1) = ?1 || char(92)
                OR substr(?1,1,length(normalized_path)+1) = normalized_path || char(92))
             OR EXISTS(SELECT 1 FROM ignored_candidates WHERE normalized_path=?1)", [&n], |r| r.get(0)).map_err(e)?;
        if covered { match_session(conn, &sid, Some(&cwd))?; continue; } // already tracked, inside one, a workspace above some, or ignored
        // project names are limited to 80 characters; a longer folder name must not make every pass fail on this session
        let name: String = root.file_name().map(|f| f.to_string_lossy().chars().take(80).collect()).unwrap_or_else(|| "Untitled project".into());
        let input = crate::projects::ProjectInput {
            name: name.clone(), description: "Created automatically when a Claude Code session started in this folder".into(),
            status: "active".into(), priority: "medium".into(), project_type: "other".into(), tech_stack: language,
            workspace_id: workspace.clone(), domain_id: None, tags: vec![], start_date: None, target_date: None,
            path: Some(root.to_string_lossy().to_string()), github_url: None, live_url: None, create_folder: false,
        };
        // a session that cannot become a project must not block the ones after it; the error is reported if nothing else was created
        let p = match crate::projects::create_project(conn, &input) { Ok(p) => p, Err(x) => {
            if let Ok(mut g) = CREATE_FAILED.lock() { g.get_or_insert_with(Default::default).insert(sid.clone()); }
            first_err.get_or_insert(x);
            continue;
        } };
        crate::projects::event(conn, &p.id, "auto-created", &format!("Registered automatically from Claude session {}", sid.chars().take(8).collect::<String>())).map_err(e)?;
        match_session(conn, &sid, Some(&cwd))?;
        created.push((p.id, name));
    }
    match first_err { Some(x) if created.is_empty() => Err(x), _ => Ok(created) }
}

/// Re-run matching for every known session (e.g. after adding a project).
pub fn rematch_all(conn: &Connection) -> R<()> {
    let mut s = conn.prepare("SELECT id, cwd FROM claude_sessions").map_err(e)?;
    let rows: Vec<(String, Option<String>)> = s.query_map([], |r| Ok((r.get(0)?, r.get(1)?))).map_err(e)?.filter_map(Result::ok).collect();
    for (id, cwd) in rows { match_session(conn, &id, cwd.as_deref())?; }
    Ok(())
}

pub fn set_link(conn: &Connection, session_id: &str, project_id: &str, status: &str) -> R<()> {
    one_of("link status", status, &["confirmed", "suggested", "rejected"])?;
    conn.execute("INSERT INTO session_project_links(session_id,project_id,status,method) VALUES(?1,?2,?3,'manual')
        ON CONFLICT(session_id,project_id) DO UPDATE SET status=excluded.status, method='manual'", params![session_id, project_id, status])
        .map_err(|x| if x.to_string().contains("FOREIGN KEY") { "Session or project not found".into() } else { e(x) })?;
    Ok(())
}

pub fn set_summary(conn: &Connection, session_id: &str, summary: &str) -> R<()> {
    if summary.chars().count() > 4000 { return Err("Summary is too long (max 4000 characters)".into()); }
    let n = conn.execute("UPDATE claude_sessions SET summary=?1 WHERE id=?2", params![summary.trim(), session_id]).map_err(e)?;
    if n == 0 { Err("Session not found".into()) } else { Ok(()) }
}

pub fn list_sessions(conn: &Connection, project_id: Option<&str>, limit: i64) -> R<Vec<Session>> {
    let sql = "SELECT s.id,s.cwd,s.started_at,s.ended_at,s.user_messages,s.first_prompt,s.summary,s.file_mtime FROM claude_sessions s
        WHERE ?1 IS NULL OR EXISTS(SELECT 1 FROM session_project_links l WHERE l.session_id=s.id AND l.project_id=?1 AND l.status<>'rejected')
        ORDER BY COALESCE(s.ended_at, s.file_mtime) DESC LIMIT ?2";
    let mut s = conn.prepare(sql).map_err(e)?;
    let mut ls = conn.prepare("SELECT project_id,status,method FROM session_project_links WHERE session_id=?1").map_err(e)?;
    let rows: Vec<Session> = s.query_map(params![project_id, limit], |r| Ok(Session { id: r.get(0)?, cwd: r.get(1)?, started_at: r.get(2)?, ended_at: r.get(3)?,
        user_messages: r.get(4)?, first_prompt: r.get(5)?, summary: r.get(6)?, file_mtime: r.get(7)?, links: vec![] })).map_err(e)?
        .collect::<rusqlite::Result<_>>().map_err(e)?;
    rows.into_iter().map(|mut x| {
        x.links = ls.query_map([&x.id], |r| Ok(SessionLink { project_id: r.get(0)?, status: r.get(1)?, method: r.get(2)? })).map_err(e)?
            .collect::<rusqlite::Result<_>>().map_err(e)?;
        Ok(x)
    }).collect()
}

/// Absolute path of the `claude` executable from PATH (never the current folder, so a `claude.bat` inside a repo is ignored).
pub fn resolve_claude() -> Option<String> {
    let path = std::env::var_os("PATH")?;
    std::env::split_paths(&path).filter(|d| d.is_absolute()).find_map(|d| {
        ["claude.exe", "claude.cmd", "claude.bat"].iter().map(|n| d.join(n)).find(|p| p.is_file()).map(|p| p.to_string_lossy().to_string())
    })
}

pub fn is_uuid(s: &str) -> bool {
    s.len() == 36 && s.chars().enumerate().all(|(i, c)| if [8, 13, 18, 23].contains(&i) { c == '-' } else { c.is_ascii_hexdigit() })
}

/// Builds the `cmd` command line used to open a new console running Claude Code.
/// Paths containing characters that cmd would interpret even inside quotes are refused.
pub fn launch_command_line(dir: &str, claude: &str, resume: Option<&str>) -> R<String> {
    let unsafe_chars = |s: &str| s.contains(['"', '%', '^', '\n', '\r']);
    if unsafe_chars(dir) || unsafe_chars(claude) { return Err("This path contains characters that cannot be passed safely to the terminal".into()); }
    if let Some(id) = resume { if !is_uuid(id) { return Err("Invalid session id".into()); } }
    let resume = resume.map(|id| format!(" --resume {id}")).unwrap_or_default();
    Ok(format!("/C start \"Claude Code\" /D \"{dir}\" cmd /K \"\"{claude}\"{resume}\""))
}

/// Windows Terminal arguments: a new tab in the folder running `cmd /K claude [--resume id]` (cmd keeps the tab open when
/// Claude exits). Windows Terminal splits its command line at `;` and quotes would be re-parsed, so both are refused.
pub fn wt_args(dir: &str, claude: &str, resume: Option<&str>) -> R<Vec<String>> {
    if [dir, claude].iter().any(|s| s.contains([';', '"', '\n', '\r'])) { return Err("This path cannot be passed safely to Windows Terminal".into()); }
    if let Some(id) = resume { if !is_uuid(id) { return Err("Invalid session id".into()); } }
    let mut v: Vec<String> = ["-w", "new", "-d", dir, "--title", "Claude Code", "cmd", "/K", claude].iter().map(|s| s.to_string()).collect();
    if let Some(id) = resume { v.extend(["--resume".to_string(), id.to_string()]); }
    Ok(v)
}

/// Opens Claude Code in a real terminal in the project's folder: Windows Terminal when installed, otherwise a console
/// window. Project OS does not control the session afterwards.
pub fn launch(conn: &Connection, project_id: &str, resume: Option<&str>) -> R<()> {
    let dir = project_dir(conn, project_id)?;
    if let Some(id) = resume {
        let known: i64 = conn.query_row("SELECT COUNT(*) FROM claude_sessions WHERE id=?1", [id], |r| r.get(0)).map_err(e)?;
        if known == 0 { return Err("Unknown session".into()); }
    }
    let claude = crate::projects::get_setting(conn, "automation.claude_path")?.filter(|s| !s.trim().is_empty())
        .or_else(resolve_claude).ok_or("Could not find claude on PATH; set its full path in Settings")?;
    let wt = crate::terminal::which("wt").and_then(|wt| Some((wt, wt_args(&dir.to_string_lossy(), &claude, resume).ok()?)));
    if let Some((wt, args)) = wt {
        if std::process::Command::new(wt).args(args).current_dir(&dir).spawn().is_ok() {
            crate::projects::event(conn, project_id, "claude", if resume.is_some() { "Resumed a Claude Code session" } else { "Opened Claude Code" }).map_err(e)?;
            return Ok(());
        } // a broken Windows Terminal install falls back to the console window below
    }
    let line = launch_command_line(&dir.to_string_lossy(), &claude, resume)?;
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        std::process::Command::new("cmd").raw_arg(line).spawn().map_err(|x| format!("Could not open a terminal: {x}"))?;
    }
    #[cfg(not(windows))]
    { let _ = line; return Err("Launching Claude Code is only implemented on Windows".into()); }
    crate::projects::event(conn, project_id, "claude", if resume.is_some() { "Resumed a Claude Code session" } else { "Opened Claude Code" }).map_err(e)?;
    Ok(())
}

/// Spawn spec for Claude Code inside the integrated terminal (new session, or `--resume <id>` after validating it).
/// The session's config folder is passed as CLAUDE_CONFIG_DIR so resume looks where discovery found the transcript.
pub fn terminal_spawn(conn: &Connection, project_id: &str, resume: Option<&str>) -> R<crate::terminal::Spawn> {
    let dir = project_dir(conn, project_id)?;
    let mut args = Vec::new();
    if let Some(id) = resume {
        if !is_uuid(id) { return Err("Invalid session id".into()); }
        let file: Option<String> = conn.query_row("SELECT file_path FROM claude_sessions WHERE id=?1", [id], |r| r.get(0)).optional().map_err(e)?;
        let file = file.ok_or("Unknown session")?;
        if !Path::new(&file).is_file() { return Err("This session's transcript no longer exists, so it cannot be resumed".into()); }
        args = vec!["--resume".to_string(), id.to_string()];
    }
    let claude = crate::projects::get_setting(conn, "automation.claude_path")?.filter(|s| !s.trim().is_empty())
        .or_else(resolve_claude).ok_or("Could not find claude on PATH; set its full path in Settings")?;
    let mut env = Vec::new();
    let cfg = crate::projects::get_setting(conn, "claude.dir")?.or(crate::projects::get_setting(conn, "automation.claude_config_dir")?).filter(|s| !s.trim().is_empty());
    if let Some(c) = cfg { env.push(("CLAUDE_CONFIG_DIR".to_string(), c.trim().to_string())); }
    crate::projects::event(conn, project_id, "claude", if resume.is_some() { "Resumed a Claude Code session in the integrated terminal" } else { "Started Claude Code in the integrated terminal" }).map_err(e)?;
    Ok(crate::terminal::Spawn { program: PathBuf::from(claude), args, cwd: dir, env, title: if resume.is_some() { "Claude (resumed)".into() } else { "Claude Code".into() }, kind: "claude".into(), project_id: Some(project_id.into()) })
}

pub fn open_folder(conn: &Connection, project_id: &str) -> R<()> {
    let dir = project_dir(conn, project_id)?;
    std::process::Command::new("explorer").arg(dir).spawn().map_err(|x| format!("Could not open the folder: {x}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::memory;
    use crate::projects::{create_project, tests_input};

    const SAMPLE: &str = r#"{"type":"session-owner","sessionId":"11111111-2222-3333-4444-555555555555"}
{"type":"user","sessionId":"11111111-2222-3333-4444-555555555555","cwd":"D:\\dev\\app","timestamp":"2026-11-09T10:00:00.000Z","message":{"role":"user","content":"<command-name>/model</command-name>"}}
{"type":"user","sessionId":"11111111-2222-3333-4444-555555555555","cwd":"D:\\dev\\app","timestamp":"2026-11-09T10:01:00.000Z","message":{"role":"user","content":[{"type":"text","text":"Fix the login bug"}]}}
{"type":"assistant","sessionId":"11111111-2222-3333-4444-555555555555","timestamp":"2026-11-09T10:05:00.000Z","message":{"content":[]}}
not json at all
{"type":"user","sessionId":"11111111-2222-3333-4444-555555555555","isMeta":true,"timestamp":"2026-11-09T10:06:00.000Z","message":{"content":"meta"}}
"#;

    #[test]
    fn refused_folders_never_become_projects() {
        let sys = vec![normalize_path(r"C:\Windows"), normalize_path(r"C:\Users\me\AppData\Local\Temp")];
        let (home, claude) = (Some(r"c:\users\me"), normalize_path(r"C:\Users\me\.claude"));
        for n in [r"d:", r"d:\", r"c:\users\me", r"c:\users\me\.claude\projects", r"c:\windows\system32", r"c:\users\me\appdata\local\temp\x"] {
            assert!(refused_folder(n, home, &claude, &sys), "{n} must be refused");
        }
        assert!(!refused_folder(r"d:\dev\app", home, &claude, &sys));
        assert!(!refused_folder(r"c:\users\me\code\app", home, &claude, &sys), "folders inside home are fine");
    }

    #[test]
    fn new_sessions_in_untracked_folders_become_projects_once() {
        let c = memory();
        let root = std::env::temp_dir().join(format!("projos-auto-{}", uuid::Uuid::new_v4()));
        let (tracked, repo, plain, ws) = (root.join("ws").join("tracked"), root.join("repo"), root.join("plain"), root.join("ws"));
        for d in [&tracked.join("src"), &repo.join("src").join("deep"), &plain] { fs::create_dir_all(d).unwrap(); }
        fs::create_dir_all(repo.join(".git")).unwrap();
        c.execute("INSERT INTO settings(key,value) VALUES('claude.dir',?1)", [root.join("cfg").to_string_lossy().to_string()]).unwrap();
        let mut i = tests_input("Tracked"); i.path = Some(tracked.to_string_lossy().to_string()); create_project(&c, &i).unwrap();
        c.execute("INSERT INTO settings(key,value) VALUES('claude.auto_projects_since','1000')", []).unwrap();
        let s = |id: &str, cwd: &std::path::Path, at: i64| { c.execute("INSERT INTO claude_sessions(id,file_path,cwd,started_at,discovered_at) VALUES(?1,'f',?2,?3,0)", params![id, cwd.to_string_lossy().to_string(), at]).unwrap(); };
        s("old", &plain, 500);                            // before the feature was enabled: history, ignored
        s("deep", &repo.join("src").join("deep"), 2000);  // inside a Git repo: the repo root becomes the project
        s("inside", &tracked.join("src"), 2000);          // inside a tracked project: linked, nothing created
        s("workspace", &ws, 2000);                        // contains tracked projects: a workspace, not a project
        s("gone", &root.join("missing"), 2000);           // folder no longer exists
        let made = auto_create_with(&c, None, &[]).unwrap();
        assert_eq!(made.iter().map(|(_, n)| n.as_str()).collect::<Vec<_>>(), vec!["repo"]);
        let loc: String = c.query_row("SELECT path FROM project_locations WHERE project_id=?1", [&made[0].0], |r| r.get(0)).unwrap();
        assert_eq!(normalize_path(&loc), normalize_path(&repo.to_string_lossy()));
        let link: String = c.query_row("SELECT status FROM session_project_links WHERE session_id='deep'", [], |r| r.get(0)).unwrap();
        assert_eq!(link, "confirmed");
        assert!(auto_create_with(&c, None, &[]).unwrap().is_empty(), "a second pass creates nothing new");
        // a later session in the same repo links to the existing project instead of creating another
        s("again", &repo, 3000);
        assert!(auto_create_with(&c, None, &[]).unwrap().is_empty());
        let again: i64 = c.query_row("SELECT COUNT(*) FROM session_project_links WHERE session_id='again'", [], |r| r.get(0)).unwrap();
        assert_eq!(again, 1);
        // a folder holding projects the drive scan found (none tracked yet) is a workspace, not a project
        let hub = root.join("hub"); fs::create_dir_all(hub.join("app")).unwrap();
        let app = normalize_path(&hub.join("app").to_string_lossy());
        c.execute("INSERT INTO inbox_candidates(normalized_path,path,name,language,first_seen,seen_at) VALUES(?1,?1,'app','',0,0)", [&app]).unwrap();
        s("hub", &hub, 3000);
        assert!(auto_create_with(&c, None, &[]).unwrap().is_empty(), "a folder above scanned projects is not registered");
        // a sub-package inside a scanned project waits for that project to be approved in the inbox
        let sub = hub.join("app").join("server"); fs::create_dir_all(&sub).unwrap(); fs::write(sub.join("package.json"), "{}").unwrap();
        s("sub", &sub, 3000);
        assert!(auto_create_with(&c, None, &[]).unwrap().is_empty(), "a folder inside a scanned project is not registered");
        // ignored folders and the off switch are respected
        s("plain-new", &plain, 3000);
        crate::projects::ignore_candidate(&c, &plain.to_string_lossy()).unwrap();
        assert!(auto_create_with(&c, None, &[]).unwrap().is_empty());
        crate::projects::unignore_candidate(&c, &plain.to_string_lossy()).unwrap();
        crate::projects::set_setting(&c, "claude.auto_projects", "off").unwrap();
        assert!(auto_create_with(&c, None, &[]).unwrap().is_empty());
        crate::projects::set_setting(&c, "claude.auto_projects", "on").unwrap();
        assert!(auto_create_with(&c, None, &[]).unwrap().is_empty(), "switching back on starts from now: sessions from while it was off stay untouched");
        s("plain-later", &plain, now() + 5);
        assert_eq!(auto_create_with(&c, None, &[]).unwrap().len(), 1, "a folder without markers is registered as-is");
        assert!(crate::projects::set_setting(&c, "claude.auto_projects", "maybe").is_err());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn long_folder_names_and_odd_session_ids_do_not_block_automatic_projects() {
        let c = memory();
        let root = std::env::temp_dir().join(format!("projos-long-{}", uuid::Uuid::new_v4()));
        let long = root.join("x".repeat(90));
        fs::create_dir_all(&long).unwrap();
        c.execute("INSERT INTO settings(key,value) VALUES('claude.dir',?1)", [root.join("cfg").to_string_lossy().to_string()]).unwrap();
        c.execute("INSERT INTO settings(key,value) VALUES('claude.auto_projects_since','1000')", []).unwrap();
        // the id is cut at 8 bytes in the event text: that falls inside the multi-byte "é"
        c.execute("INSERT INTO claude_sessions(id,file_path,cwd,started_at,discovered_at) VALUES('aaaaaaaé','f',?1,2000,0)", [long.to_string_lossy().to_string()]).unwrap();
        let made = auto_create_with(&c, None, &[]).unwrap();
        assert_eq!(made.len(), 1);
        assert_eq!(made[0].1.chars().count(), 80);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn automatic_projects_still_work_when_the_personal_workspace_was_deleted() {
        let c = memory();
        let root = std::env::temp_dir().join(format!("projos-ws-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(root.join("plain")).unwrap();
        c.execute("INSERT INTO settings(key,value) VALUES('claude.dir',?1)", [root.join("cfg").to_string_lossy().to_string()]).unwrap();
        c.execute("INSERT INTO settings(key,value) VALUES('claude.auto_projects_since','1000')", []).unwrap();
        c.execute("DELETE FROM workspaces WHERE id='ws-personal'", []).unwrap();
        c.execute("INSERT INTO claude_sessions(id,file_path,cwd,started_at,discovered_at) VALUES('no-personal','f',?1,2000,0)", [root.join("plain").to_string_lossy().to_string()]).unwrap();
        let made = auto_create_with(&c, None, &[]).unwrap();
        assert_eq!(made.len(), 1);
        let ws: Option<String> = c.query_row("SELECT workspace_id FROM projects WHERE id=?1", [&made[0].0], |r| r.get(0)).unwrap();
        let first: Option<String> = c.query_row("SELECT id FROM workspaces ORDER BY sort_order, name LIMIT 1", [], |r| r.get(0)).optional().unwrap();
        assert_eq!(ws, first, "the first remaining workspace, or none when there is none");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn transcripts_with_invalid_utf8_keep_parsing() {
        let mut raw = SAMPLE.as_bytes()[..SAMPLE.find("not json").unwrap()].to_vec();
        raw.extend_from_slice(&[b'b', b'a', b'd', 0xff, 0xfe, 10]); // not valid UTF-8, then a newline
        raw.extend_from_slice(&SAMPLE.as_bytes()[SAMPLE.find("not json").unwrap()..]);
        raw.extend_from_slice(br#"{"type":"user","sessionId":"11111111-2222-3333-4444-555555555555","timestamp":"2026-11-09T10:30:00.000Z","message":{"content":"after the bad bytes"}}"#);
        let p = parse_transcript(&raw[..]);
        assert_eq!((p.user_messages, p.ended_at.unwrap() - p.started_at.unwrap()), (2, 1800), "lines after invalid bytes are still read");
    }

    #[test]
    fn parses_transcript_metadata_only() {
        let p = parse_transcript(SAMPLE.as_bytes());
        assert_eq!(p.id.as_deref(), Some("11111111-2222-3333-4444-555555555555"));
        assert_eq!(p.cwd.as_deref(), Some("D:\\dev\\app"));
        assert_eq!(p.user_messages, 1);
        assert_eq!(p.first_prompt, "Fix the login bug");
        assert_eq!(p.ended_at.unwrap() - p.started_at.unwrap(), 360);
    }

    #[test]
    fn titles_drop_harness_markup_and_doubled_prompts() {
        assert_eq!(clean_title("do these changes : 

<pasted_content id=\"54be\">
# MASTER PROMPT
long text
</pasted_content id=\"54be\">
 then  test"), "do these changes : then test");
        assert_eq!(clean_title("fix it <pasted_content id=\"1\"> cut off by the old 200-character limit"), "fix it", "an unclosed block runs to the end");
        assert_eq!(clean_title("<system-reminder>injected</system-reminder>Fix the
 login   bug"), "Fix the login bug");
        assert_eq!(clean_title("<command-name>/model</command-name>
<command-args></command-args>"), "");
        assert_eq!(clean_title("Command Center transformation resumeCommand Center transformation resume"), "Command Center transformation resume");
        assert_eq!(clean_title("Vec<String> and <T> stay"), "Vec<String> and <T> stay", "only harness tags are removed");
        assert_eq!(clean_title("hahahaha"), "hahahaha", "short repeats are left alone");
        assert_eq!(clean_title(&(0..150).map(|i| format!("é{i}")).collect::<String>()).chars().count(), 200);
        // the same rules apply when a transcript is parsed
        let line = |text: &str| serde_json::json!({"type":"user","sessionId":"s","message":{"content":text}}).to_string();
        let p = parse_transcript(format!("{}
{}
", line("<local-command-caveat>x</local-command-caveat>"), line("Resume the workResume the work")).as_bytes());
        assert_eq!((p.user_messages, p.first_prompt.as_str()), (1, "Resume the work"));
    }

    #[test]
    fn stored_titles_are_cleaned_on_the_next_discovery() {
        let c = memory();
        crate::projects::set_setting(&c, "claude.dir", "Z:/nope").unwrap();
        c.execute("INSERT INTO claude_sessions(id,file_path,first_prompt,summary,discovered_at) VALUES('a','fa','analyze this : <pasted_content id=\"54be\"> # MASTER PROMPT','mine',0),
            ('b','fb','Resume the workResume the work','',0), ('c','fc','Fix the login bug','',0)", []).unwrap();
        assert_eq!(discover_sessions(&c).unwrap().updated, 2);
        let rows: Vec<(String, String)> = c.prepare("SELECT first_prompt, summary FROM claude_sessions ORDER BY id").unwrap().query_map([], |r| Ok((r.get(0)?, r.get(1)?))).unwrap().map(Result::unwrap).collect();
        assert_eq!(rows, vec![("analyze this :".into(), "mine".into()), ("Resume the work".into(), String::new()), ("Fix the login bug".into(), String::new())]);
        assert_eq!(discover_sessions(&c).unwrap().updated, 0, "already clean: nothing is rewritten");
    }

    #[test]
    fn discovery_matches_sessions_to_projects() {
        let c = memory();
        let root = std::env::temp_dir().join(format!("projos-claude-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(root.join("projects/D--dev-app")).unwrap();
        fs::write(root.join("projects/D--dev-app/s.jsonl"), SAMPLE).unwrap();
        crate::projects::set_setting(&c, "claude.dir", &root.to_string_lossy()).unwrap();
        let mut i = tests_input("App"); i.path = Some("D:/dev/app".into());
        let app = create_project(&c, &i).unwrap();
        let r = discover_sessions(&c).unwrap();
        assert!(r.available);
        assert_eq!((r.scanned, r.updated), (1, 1));
        assert_eq!(discover_sessions(&c).unwrap().updated, 0); // unchanged file skipped
        let s = list_sessions(&c, Some(&app.id), 10).unwrap();
        assert_eq!(s.len(), 1);
        assert_eq!(s[0].links[0].status, "confirmed");
        // user rejection is respected by later re-matching
        set_link(&c, &s[0].id, &app.id, "rejected").unwrap();
        rematch_all(&c).unwrap();
        assert!(list_sessions(&c, Some(&app.id), 10).unwrap().is_empty());
        set_summary(&c, &s[0].id, "Fixed login").unwrap();
        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn nested_projects_only_get_suggestions() {
        let c = memory();
        let mut a = tests_input("Mono"); a.path = Some("D:/dev".into());
        let mut b = tests_input("App"); b.path = Some("D:/dev/app".into());
        create_project(&c, &a).unwrap(); create_project(&c, &b).unwrap();
        c.execute("INSERT INTO claude_sessions(id,file_path,cwd,discovered_at) VALUES('s','f','D:\\dev\\app\\src',0)", []).unwrap();
        match_session(&c, "s", Some("D:\\dev\\app\\src")).unwrap();
        let st: Vec<String> = c.prepare("SELECT status FROM session_project_links").unwrap().query_map([], |r| r.get(0)).unwrap().map(Result::unwrap).collect();
        assert_eq!(st, vec!["suggested", "suggested"]);
    }

    #[test]
    fn missing_transcript_dir_is_reported_not_faked() {
        let c = memory();
        crate::projects::set_setting(&c, "claude.dir", "Z:/nope").unwrap();
        let r = discover_sessions(&c).unwrap();
        assert!(!r.available && r.reason.contains("No Claude Code transcripts"));
    }

    #[test]
    fn launch_command_is_safe() {
        let exe = "C:\\Users\\me\\.local\\bin\\claude.exe";
        assert_eq!(launch_command_line("D:\\dev\\my app", exe, None).unwrap(), format!("/C start \"Claude Code\" /D \"D:\\dev\\my app\" cmd /K \"\"{exe}\"\""));
        assert!(launch_command_line("D:\\dev\\a\" & calc", exe, None).is_err());
        assert!(launch_command_line("D:\\%PATH%", exe, None).is_err());
        assert!(launch_command_line("D:\\dev", exe, Some("x & calc")).is_err());
        assert!(launch_command_line("D:\\dev", exe, Some("11111111-2222-3333-4444-555555555555")).unwrap().ends_with("--resume 11111111-2222-3333-4444-555555555555\""));
        // Windows Terminal: separate arguments, no command string; `;` would split the tab command
        let id = "11111111-2222-3333-4444-555555555555";
        assert_eq!(wt_args("D:\\dev\\my app", exe, Some(id)).unwrap(),
            ["-w", "new", "-d", "D:\\dev\\my app", "--title", "Claude Code", "cmd", "/K", exe, "--resume", id].map(String::from).to_vec());
        assert!(wt_args("D:\\dev;calc", exe, None).is_err());
        assert!(wt_args("D:\\dev", exe, Some("not-a-uuid")).is_err());
    }
}

#[cfg(test)]
mod real_data {
    /// Manual check against this machine's transcripts (read-only, in-memory DB): `cargo test real_transcripts -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn real_transcripts() {
        let c = crate::db::memory();
        let r = super::discover_sessions(&c).unwrap();
        println!("available={} root={} scanned={} updated={} reason={}", r.available, r.root, r.scanned, r.updated, r.reason);
        for s in super::list_sessions(&c, None, 5).unwrap() {
            println!("{} | {:?} | prompts={} | {}", &s.id[..8], s.cwd, s.user_messages, s.first_prompt.chars().take(60).collect::<String>());
        }
    }
}
