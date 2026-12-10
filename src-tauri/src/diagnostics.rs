//! Settings → Diagnostics: read-only health checks of the app, its database and the tools it drives.
//! Nothing secret is returned: credentials are only checked for existence, never read.
use crate::util::*;
use rusqlite::Connection;
use serde::Serialize;
use std::{io::Read, path::{Path, PathBuf}, process::Stdio, time::{Duration, Instant}};

type R<T> = Result<T, String>;
fn e<T: ToString>(x: T) -> String { x.to_string() }

#[derive(Debug, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ToolCheck { pub found: bool, pub path: Option<String>, pub version: Option<String>, pub error: Option<String> }

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Diagnostics {
    pub app_version: String,
    pub db_path: String, pub db_bytes: u64, pub schema_version: i64, pub schema_expected: i64, pub integrity: String,
    pub claude: ToolCheck, pub claude_credentials: bool,
    pub git: ToolCheck, pub git_user: Option<String>, pub git_email: Option<String>, pub ssh_public_keys: Vec<String>,
    pub scheduled_jobs: i64, pub registered_tasks: Option<i64>, pub running_runs: i64, pub waiting_runs: i64, pub recovered_runs: i64,
    pub preview_files: u64, pub preview_bytes: u64,
    pub recent_errors: Vec<crate::automation::AuditEntry>,
}

/// Runs a program and returns its trimmed stdout (or stderr when stdout is empty), killing it after `secs`.
pub fn output_of(program: &Path, args: &[&str], secs: u64) -> R<String> {
    let mut cmd = std::process::Command::new(program);
    cmd.args(args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)] { use std::os::windows::process::CommandExt; cmd.creation_flags(0x0800_0000); }
    let mut child = cmd.spawn().map_err(|x| format!("Could not start: {x}"))?;
    // Drain both pipes while the program runs: a program that writes more than the pipe buffer (~64 KB) would otherwise
    // block forever, look hung and be killed. Bytes are decoded lossily because Windows tools often print non-UTF-8.
    fn drain<T: Read + Send + 'static>(pipe: Option<T>) -> std::thread::JoinHandle<String> {
        std::thread::spawn(move || { let mut b = Vec::new(); if let Some(mut p) = pipe { let _ = p.read_to_end(&mut b); } String::from_utf8_lossy(&b).into_owned() })
    }
    let (out, err) = (drain(child.stdout.take()), drain(child.stderr.take()));
    let start = Instant::now();
    loop {
        if child.try_wait().map_err(e)?.is_some() { break; }
        if start.elapsed() > Duration::from_secs(secs) { let _ = child.kill(); return Err(format!("Timed out after {secs} s")); }
        std::thread::sleep(Duration::from_millis(50));
    }
    let (out, err) = (out.join().unwrap_or_default(), err.join().unwrap_or_default());
    Ok(if out.trim().is_empty() { err.trim().to_string() } else { out.trim().to_string() })
}

fn check(program: Option<PathBuf>, args: &[&str]) -> ToolCheck {
    match program {
        None => ToolCheck { found: false, error: Some("Not found".into()), ..Default::default() },
        Some(p) => match output_of(&p, args, 8) {
            Ok(v) => ToolCheck { found: true, path: Some(p.to_string_lossy().into()), version: Some(v.lines().next().unwrap_or("").to_string()), error: None },
            Err(x) => ToolCheck { found: true, path: Some(p.to_string_lossy().into()), version: None, error: Some(x) },
        },
    }
}

fn dir_size(dir: &Path) -> (u64, u64) {
    let mut acc = (0, 0);
    if let Ok(rd) = std::fs::read_dir(dir) {
        for en in rd.flatten() {
            let Ok(ft) = en.file_type() else { continue };
            if ft.is_dir() { let (f, b) = dir_size(&en.path()); acc.0 += f; acc.1 += b; }
            else if ft.is_file() { acc.0 += 1; acc.1 += en.metadata().map(|m| m.len()).unwrap_or(0); }
        }
    }
    acc
}

pub fn diagnostics(conn: &Connection, db_path: &Path) -> R<Diagnostics> {
    let integrity: String = conn.query_row("PRAGMA quick_check", [], |r| r.get(0)).map_err(e)?;
    let schema_version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0)).map_err(e)?;
    let claude_path = crate::projects::get_setting(conn, "automation.claude_path")?.filter(|s| !s.trim().is_empty()).map(PathBuf::from)
        .or_else(|| crate::claude::resolve_claude().map(PathBuf::from));
    let config_dir = crate::projects::get_setting(conn, "automation.claude_config_dir")?.filter(|s| !s.trim().is_empty()).map(PathBuf::from)
        .or_else(|| std::env::var_os("CLAUDE_CONFIG_DIR").map(PathBuf::from))
        .or_else(|| std::env::var_os("USERPROFILE").map(|h| PathBuf::from(h).join(".claude")));
    let git = crate::terminal::which("git");
    let cfg = |key: &str| git.as_ref().and_then(|g| output_of(g, &["config", "--global", "--get", key], 5).ok()).filter(|v| !v.is_empty());
    let ssh_public_keys = std::env::var_os("USERPROFILE").map(|h| PathBuf::from(h).join(".ssh")).and_then(|d| std::fs::read_dir(d).ok())
        .map(|rd| rd.flatten().map(|en| en.file_name().to_string_lossy().to_string()).filter(|n| n.ends_with(".pub")).collect()).unwrap_or_default();
    let count = |sql: &str| conn.query_row(sql, [], |r| r.get::<_, i64>(0)).map_err(e);
    let registered_tasks = output_of(Path::new("schtasks"), &["/Query", "/FO", "CSV", "/NH"], 10).ok()
        .map(|o| o.lines().filter(|l| l.contains("\\ProjectOS\\")).count() as i64);
    let (preview_files, preview_bytes) = db_path.parent().map(|d| dir_size(&d.join("previews"))).unwrap_or((0, 0));
    let mut s = conn.prepare("SELECT id,actor,action,target,detail,created_at FROM audit_log WHERE action LIKE '%fail%' OR action LIKE '%denied%' OR action LIKE '%skipped%' OR action='job.recovered' ORDER BY id DESC LIMIT 20").map_err(e)?;
    let recent_errors = s.query_map([], |r| Ok(crate::automation::AuditEntry { id: r.get(0)?, actor: r.get(1)?, action: r.get(2)?, target: r.get(3)?, detail: r.get(4)?, created_at: r.get(5)? }))
        .map_err(e)?.collect::<rusqlite::Result<_>>().map_err(e)?;
    Ok(Diagnostics {
        app_version: env!("CARGO_PKG_VERSION").into(),
        db_path: db_path.to_string_lossy().into(), db_bytes: std::fs::metadata(db_path).map(|m| m.len()).unwrap_or(0),
        schema_version, schema_expected: crate::db::schema_version(), integrity,
        claude: check(claude_path, &["--version"]),
        claude_credentials: config_dir.is_some_and(|d| d.join(".credentials.json").is_file()),
        git_user: cfg("user.name"), git_email: cfg("user.email"), git: check(git, &["--version"]), ssh_public_keys,
        scheduled_jobs: count("SELECT COUNT(*) FROM scheduled_jobs WHERE status='scheduled'")?,
        registered_tasks,
        running_runs: count("SELECT COUNT(*) FROM job_executions WHERE status='executing'")?,
        waiting_runs: count("SELECT COUNT(*) FROM job_executions WHERE status IN ('pending_approval','awaiting_approval')")?,
        recovered_runs: count("SELECT COUNT(*) FROM audit_log WHERE action='job.recovered'")?,
        preview_files, preview_bytes, recent_errors,
    })
}

/// `gh auth status`, reduced to whether you are logged in and as which account. Token lines are never returned.
pub fn github_status() -> R<String> {
    let gh = crate::terminal::which("gh").ok_or("GitHub CLI (gh) is not installed; local Git works without it")?;
    let out = output_of(&gh, &["auth", "status"], 15)?;
    let lines: Vec<&str> = out.lines().map(str::trim).filter(|l| !l.to_lowercase().contains("token")).filter(|l| l.contains("Logged in") || l.contains("not logged") || l.contains("Failed")).collect();
    Ok(if lines.is_empty() { "Not logged in to GitHub".into() } else { lines.join("\n").replace('✓', "").trim().to_string() })
}

/// Opens the project's newest video render (or image) with the configured player, or the Windows default app.
pub fn open_latest_render(conn: &Connection, project_id: &str) -> R<String> {
    let dir = crate::activity::project_dir(conn, project_id)?;
    let ex = crate::scan::excludes(conn).map_err(e)?;
    let file = crate::capture::newest_artifact(&dir, &ex, now()).ok_or("No video or image from the last 7 days was found in this project")?;
    let player: Option<String> = crate::projects::get_setting(conn, "env.video_player")?.filter(|s| !s.trim().is_empty());
    match player {
        Some(p) => {
            let p = PathBuf::from(p.trim());
            if !p.is_absolute() || !p.is_file() { return Err("The video player in Settings must be the full path of an existing program".into()); }
            std::process::Command::new(&p).arg(&file).spawn().map_err(|x| format!("Could not open the player: {x}"))?;
        }
        None => { std::process::Command::new("explorer").arg(&file).spawn().map_err(|x| format!("Could not open the file: {x}"))?; }
    }
    Ok(file.to_string_lossy().into())
}

/// Deletes older valid previews beyond `keep` per project (files only inside the previews folder).
pub fn prune_previews(conn: &Connection, root: &Path, keep: usize) -> R<usize> {
    let before: i64 = conn.query_row("SELECT COUNT(*) FROM preview_captures", [], |r| r.get(0)).map_err(e)?;
    let ids: Vec<String> = conn.prepare("SELECT DISTINCT project_id FROM preview_captures").map_err(e)?.query_map([], |r| r.get(0)).map_err(e)?.collect::<rusqlite::Result<_>>().map_err(e)?;
    for id in ids { crate::capture::prune_keep(conn, root, &id, keep.max(1))?; }
    let after: i64 = conn.query_row("SELECT COUNT(*) FROM preview_captures", [], |r| r.get(0)).map_err(e)?;
    Ok((before - after).max(0) as usize)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::memory;

    #[test]
    fn diagnostics_report_real_state_without_secrets() {
        let c = memory();
        let dir = std::env::temp_dir().join(format!("projos-diag-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join("previews/p")).unwrap();
        std::fs::write(dir.join("previews/p/a.png"), [0u8; 10]).unwrap();
        crate::automation::audit(&c, "system", "preview.capture_failed", "p", "timed out").unwrap();
        crate::automation::audit(&c, "user", "job.create", "j", "ok").unwrap();
        let d = diagnostics(&c, &dir.join("project-os.sqlite")).unwrap();
        assert_eq!((d.integrity.as_str(), d.schema_version, d.schema_expected), ("ok", crate::db::schema_version(), crate::db::schema_version()));
        assert_eq!((d.preview_files, d.preview_bytes), (1, 10));
        assert_eq!(d.recent_errors.len(), 1); // only failures, not ordinary actions
        assert!(!d.app_version.is_empty());
    }

    #[test]
    fn output_of_does_not_hang_on_large_output() {
        let dir = std::env::temp_dir().join(format!("projos-big-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let big = dir.join("big.txt");
        std::fs::write(&big, "x".repeat(300_000)).unwrap(); // far more than a pipe buffer holds
        let cmd = crate::terminal::which("cmd").unwrap();
        let out = output_of(&cmd, &["/C", "type", big.to_str().unwrap()], 10).unwrap();
        assert_eq!(out.len(), 300_000);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn output_of_times_out_and_captures_stdout() {
        let cmd = crate::terminal::which("cmd").unwrap();
        assert_eq!(output_of(&cmd, &["/C", "echo", "hi"], 5).unwrap(), "hi");
        assert!(output_of(&cmd, &["/C", "ping", "-n", "6", "127.0.0.1"], 1).unwrap_err().contains("Timed out"));
    }
}
