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
    let t = text.trim();
    // Skip command wrappers / system-injected messages; they are not what the user asked.
    if t.is_empty() || t.starts_with('<') { return None; }
    Some(t.chars().take(200).collect())
}

/// Streams a transcript and keeps only metadata: id, cwd, first/last timestamp, prompt count, first prompt (≤200 chars).
pub fn parse_transcript(reader: impl BufRead) -> Parsed {
    let mut p = Parsed::default();
    for line in reader.lines().map_while(Result::ok) {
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
    if !projects.is_dir() {
        return Ok(DiscoveryResult { available: false, reason: format!("No Claude Code transcripts found at {}", projects.display()), root: root_s, scanned: 0, updated: 0 });
    }
    let (mut scanned, mut updated) = (0, 0);
    for dir in fs::read_dir(&projects).map_err(e)?.flatten() {
        if !dir.file_type().map(|t| t.is_dir()).unwrap_or(false) { continue; }
        for f in fs::read_dir(dir.path()).map_err(e)?.flatten() {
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

/// Opens a visible terminal in the project's folder. Project OS does not control the session afterwards.
pub fn launch(conn: &Connection, project_id: &str, resume: Option<&str>) -> R<()> {
    let dir = project_dir(conn, project_id)?;
    if let Some(id) = resume {
        let known: i64 = conn.query_row("SELECT COUNT(*) FROM claude_sessions WHERE id=?1", [id], |r| r.get(0)).map_err(e)?;
        if known == 0 { return Err("Unknown session".into()); }
    }
    let claude = crate::projects::get_setting(conn, "automation.claude_path")?.filter(|s| !s.trim().is_empty())
        .or_else(resolve_claude).ok_or("Could not find claude on PATH; set its full path in Settings")?;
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
    fn parses_transcript_metadata_only() {
        let p = parse_transcript(SAMPLE.as_bytes());
        assert_eq!(p.id.as_deref(), Some("11111111-2222-3333-4444-555555555555"));
        assert_eq!(p.cwd.as_deref(), Some("D:\\dev\\app"));
        assert_eq!(p.user_messages, 1);
        assert_eq!(p.first_prompt, "Fix the login bug");
        assert_eq!(p.ended_at.unwrap() - p.started_at.unwrap(), 360);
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
