//! Engineering activity: read-only Git integration, build/test/deploy events, task evidence and the timeline.
use crate::projects::event;
use crate::util::*;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use std::path::PathBuf;

type R<T> = Result<T, String>;
fn e<T: ToString>(x: T) -> String { x.to_string() }

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitCommit { pub hash: String, pub author: String, pub committed_at: i64, pub subject: String }

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitStatus { pub available: bool, pub reason: String, pub branch: Option<String>, pub uncommitted: i64, pub branches: Vec<(String, i64)>, pub imported: i64 }

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngEvent { pub id: i64, pub project_id: String, pub kind: String, pub status: String, pub note: String, pub source: String, pub occurred_at: i64 }

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Evidence { pub id: i64, pub task_id: String, pub kind: String, pub reference: String, pub note: String, pub classification: String, pub created_at: i64 }

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EvidenceSuggestion { pub task_id: String, pub task_title: String, pub task_status: String, pub kind: String, pub reference: String, pub detail: String, pub classification: String, pub reason: String }

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelineItem { pub kind: String, pub title: String, pub detail: String, pub at: i64 }

/// The project's primary folder, from the database (never from the caller), and only if it exists.
pub fn project_dir(conn: &Connection, project_id: &str) -> R<PathBuf> {
    let p: Option<String> = conn.query_row("SELECT path FROM project_locations WHERE project_id=?1 AND is_primary=1", [project_id], |r| r.get(0)).optional().map_err(e)?;
    let p = PathBuf::from(p.ok_or("This project has no local folder linked")?);
    if !p.is_dir() { return Err("The project's folder no longer exists".into()); }
    Ok(p)
}

fn git(dir: &PathBuf, args: &[&str]) -> R<String> {
    // --no-optional-locks: don't refresh the index; fsmonitor off: a repo's config can't make `git status` run a program.
    let out = quiet_command("git").args(["--no-optional-locks", "-c", "core.fsmonitor=false", "-C"]).arg(dir).args(args).output()
        .map_err(|_| "Git is not installed or not on PATH".to_string())?;
    if !out.status.success() { return Err(String::from_utf8_lossy(&out.stderr).trim().to_string()); }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

/// Parses `git log --pretty=format:%H%x1f%an%x1f%at%x1f%s%x1e`.
pub fn parse_log(raw: &str) -> Vec<GitCommit> {
    raw.split('\x1e').filter_map(|rec| {
        let mut f = rec.trim_matches(['\n', '\r']).split('\x1f');
        let (hash, author, at, subject) = (f.next()?, f.next()?, f.next()?, f.next().unwrap_or(""));
        if hash.len() < 7 { return None; }
        Some(GitCommit { hash: hash.into(), author: author.into(), committed_at: at.trim().parse().ok()?, subject: subject.into() })
    }).collect()
}

/// Read-only: `git log`, `git status`, `git for-each-ref`. Never fetches, checks out or writes.
pub fn sync_git(conn: &Connection, project_id: &str) -> R<GitStatus> {
    let unavailable = |reason: String| GitStatus { available: false, reason, branch: None, uncommitted: 0, branches: vec![], imported: 0 };
    let dir = match project_dir(conn, project_id) { Ok(d) => d, Err(r) => return Ok(unavailable(r)) };
    if !dir.join(".git").exists() { return Ok(unavailable("The project folder is not a Git repository".into())); }
    let log = match git(&dir, &["log", "-n", "300", "--pretty=format:%H%x1f%an%x1f%at%x1f%s%x1e"]) {
        Ok(l) => l,
        Err(r) if r.contains("does not have any commits") => String::new(),
        Err(r) => return Ok(unavailable(r)),
    };
    let tx = conn.unchecked_transaction().map_err(e)?;
    let mut imported = 0;
    for c in parse_log(&log) {
        imported += tx.execute("INSERT OR IGNORE INTO git_events(project_id,hash,author,committed_at,subject) VALUES(?1,?2,?3,?4,?5)",
            params![project_id, c.hash, c.author, c.committed_at, c.subject]).map_err(e)? as i64;
    }
    if imported > 0 { event(&tx, project_id, "git", &format!("Imported {imported} new commit(s) from Git")).map_err(e)?; }
    tx.commit().map_err(e)?;
    let branch = git(&dir, &["rev-parse", "--abbrev-ref", "HEAD"]).ok().map(|s| s.trim().to_string());
    let uncommitted = git(&dir, &["status", "--porcelain"]).map(|s| s.lines().count() as i64).unwrap_or(0);
    let branches = git(&dir, &["for-each-ref", "--sort=-committerdate", "--count=8", "--format=%(refname:short)%1f%(committerdate:unix)", "refs/heads"])
        .unwrap_or_default().lines().filter_map(|l| { let (n, t) = l.split_once('\x1f')?; Some((n.to_string(), t.trim().parse().ok()?)) }).collect();
    Ok(GitStatus { available: true, reason: String::new(), branch, uncommitted, branches, imported })
}

pub fn list_commits(conn: &Connection, project_id: Option<&str>, limit: i64) -> R<Vec<(String, GitCommit)>> {
    let mut s = conn.prepare("SELECT project_id,hash,author,committed_at,subject FROM git_events WHERE ?1 IS NULL OR project_id=?1 ORDER BY committed_at DESC LIMIT ?2").map_err(e)?;
    let rows = s.query_map(params![project_id, limit], |r| Ok((r.get(0)?, GitCommit { hash: r.get(1)?, author: r.get(2)?, committed_at: r.get(3)?, subject: r.get(4)? }))).map_err(e)?;
    rows.collect::<rusqlite::Result<_>>().map_err(e)
}

// ---------- build / test / deploy ----------
pub fn record_eng_event(conn: &Connection, project_id: &str, kind: &str, status: &str, note: &str) -> R<EngEvent> {
    one_of("kind", kind, &["build", "test", "deploy"])?;
    one_of("status", status, &["passed", "failed"])?;
    if note.chars().count() > 1000 { return Err("Note is too long (max 1000 characters)".into()); }
    conn.execute("INSERT INTO engineering_events(project_id,kind,status,note,source,occurred_at) VALUES(?1,?2,?3,?4,'manual',?5)", params![project_id, kind, status, note.trim(), now()])
        .map_err(|x| if x.to_string().contains("FOREIGN KEY") { "Project not found".into() } else { e(x) })?;
    let id = conn.last_insert_rowid();
    event(conn, project_id, kind, &format!("{kind} {status} (recorded manually)")).map_err(e)?;
    conn.query_row("SELECT id,project_id,kind,status,note,source,occurred_at FROM engineering_events WHERE id=?1", [id], eread).map_err(e)
}

fn eread(r: &rusqlite::Row<'_>) -> rusqlite::Result<EngEvent> {
    Ok(EngEvent { id: r.get(0)?, project_id: r.get(1)?, kind: r.get(2)?, status: r.get(3)?, note: r.get(4)?, source: r.get(5)?, occurred_at: r.get(6)? })
}

pub fn list_eng_events(conn: &Connection, project_id: Option<&str>) -> R<Vec<EngEvent>> {
    let mut s = conn.prepare("SELECT id,project_id,kind,status,note,source,occurred_at FROM engineering_events WHERE ?1 IS NULL OR project_id=?1 ORDER BY occurred_at DESC, id DESC LIMIT 200").map_err(e)?;
    let rows = s.query_map([project_id], eread).map_err(e)?;
    rows.collect::<rusqlite::Result<_>>().map_err(e)
}

// ---------- evidence ----------
fn task_project(conn: &Connection, task_id: &str) -> R<(String, String, String)> {
    conn.query_row("SELECT project_id,title,status FROM tasks WHERE id=?1", [task_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).optional().map_err(e)?.ok_or_else(|| "Task not found".into())
}

/// The classification is decided here from what can be observed, never taken from the caller:
/// a commit that exists in this project's imported history or a passed build/test/deploy → verified;
/// a Claude session linked to the project → inferred (a session shows work happened, not that it is done);
/// anything else (manual note, unknown reference) → unverified.
pub fn classify(conn: &Connection, project_id: &str, kind: &str, reference: &str) -> R<&'static str> {
    let count = |sql: &str| -> R<i64> { conn.query_row(sql, params![project_id, reference], |r| r.get(0)).map_err(e) };
    let is_hash = (7..=40).contains(&reference.len()) && reference.chars().all(|c| c.is_ascii_hexdigit());
    Ok(match kind {
        "commit" if is_hash && count("SELECT COUNT(*) FROM git_events WHERE project_id=?1 AND hash LIKE ?2 || '%'")? > 0 => "verified",
        "build" | "test" | "deploy" if count("SELECT COUNT(*) FROM engineering_events WHERE project_id=?1 AND CAST(id AS TEXT)=?2 AND status='passed'")? > 0 => "verified",
        "session" if count("SELECT COUNT(*) FROM session_project_links WHERE project_id=?1 AND session_id=?2 AND status<>'rejected'")? > 0 => "inferred",
        _ => "unverified",
    })
}

pub fn attach_evidence(conn: &Connection, task_id: &str, kind: &str, reference: &str, note: &str) -> R<Evidence> {
    one_of("evidence kind", kind, &["commit", "session", "build", "test", "deploy", "manual"])?;
    if reference.chars().count() > 200 || note.chars().count() > 1000 { return Err("Evidence reference or note is too long".into()); }
    let (project_id, title, _) = task_project(conn, task_id)?;
    let class = classify(conn, &project_id, kind, reference.trim())?;
    let mut reference = reference.trim().to_string();
    if kind == "commit" && class == "verified" {
        // Store the full hash so later suggestions recognise the commit as already attached.
        reference = conn.query_row("SELECT hash FROM git_events WHERE project_id=?1 AND hash LIKE ?2 || '%' ORDER BY committed_at DESC LIMIT 1",
            params![project_id, reference], |r| r.get(0)).map_err(e)?;
    }
    conn.execute("INSERT INTO task_evidence(task_id,kind,reference,note,classification,created_at) VALUES(?1,?2,?3,?4,?5,?6)",
        params![task_id, kind, reference, note.trim(), class, now()]).map_err(e)?;
    let id = conn.last_insert_rowid();
    event(conn, &project_id, "evidence", &format!("{class} evidence ({kind}) attached to “{title}”")).map_err(e)?;
    conn.query_row("SELECT id,task_id,kind,reference,note,classification,created_at FROM task_evidence WHERE id=?1", [id], evread).map_err(e)
}

fn evread(r: &rusqlite::Row<'_>) -> rusqlite::Result<Evidence> {
    Ok(Evidence { id: r.get(0)?, task_id: r.get(1)?, kind: r.get(2)?, reference: r.get(3)?, note: r.get(4)?, classification: r.get(5)?, created_at: r.get(6)? })
}

pub fn list_evidence(conn: &Connection, project_id: &str) -> R<Vec<Evidence>> {
    let mut s = conn.prepare("SELECT e.id,e.task_id,e.kind,e.reference,e.note,e.classification,e.created_at FROM task_evidence e JOIN tasks t ON t.id=e.task_id WHERE t.project_id=?1 ORDER BY e.id DESC").map_err(e)?;
    let rows = s.query_map([project_id], evread).map_err(e)?;
    rows.collect::<rusqlite::Result<_>>().map_err(e)
}

pub fn remove_evidence(conn: &Connection, id: i64) -> R<()> {
    conn.execute("DELETE FROM task_evidence WHERE id=?1", [id]).map_err(e)?;
    Ok(())
}

/// Proposals only. A commit that names the task's short id (first 8 chars, e.g. "fix login [a1b2c3d4]") is an explicit link;
/// a commit whose subject contains the task title is a weaker, inferred match. Already-attached commits are skipped.
pub fn suggest_evidence(conn: &Connection, project_id: &str) -> R<Vec<EvidenceSuggestion>> {
    let tasks = crate::tasks::list_tasks(conn, project_id)?;
    let attached: std::collections::HashSet<(String, String)> = {
        let mut s = conn.prepare("SELECT e.task_id, e.reference FROM task_evidence e JOIN tasks t ON t.id=e.task_id WHERE t.project_id=?1 AND e.kind='commit'").map_err(e)?;
        let rows = s.query_map([project_id], |r| Ok((r.get(0)?, r.get(1)?))).map_err(e)?;
        rows.collect::<rusqlite::Result<_>>().map_err(e)?
    };
    let mut out = Vec::new();
    for (_, c) in list_commits(conn, Some(project_id), 300)? {
        let subj = c.subject.to_lowercase();
        for t in tasks.iter().filter(|t| t.status != "cancelled") {
            if attached.contains(&(t.id.clone(), c.hash.clone())) { continue; }
            let short = &t.id[..8.min(t.id.len())];
            let title = t.title.to_lowercase();
            let (class, reason) = if subj.contains(short) { ("verified", format!("commit message references task id {short}")) }
                else if title.chars().count() >= 6 && subj.contains(&title) { ("inferred", "commit message contains the task title".to_string()) }
                else { continue };
            out.push(EvidenceSuggestion { task_id: t.id.clone(), task_title: t.title.clone(), task_status: t.status.clone(), kind: "commit".into(),
                reference: c.hash.clone(), detail: c.subject.clone(), classification: class.into(), reason });
        }
    }
    Ok(out)
}

// ---------- timeline ----------
pub fn timeline(conn: &Connection, project_id: &str, limit: usize) -> R<Vec<TimelineItem>> {
    let mut items = Vec::new();
    let mut push = |sql: &str, f: &dyn Fn(&rusqlite::Row<'_>) -> rusqlite::Result<TimelineItem>| -> R<()> {
        let mut s = conn.prepare(sql).map_err(e)?;
        for r in s.query_map([project_id], |r| f(r)).map_err(e)? { items.push(r.map_err(e)?); }
        Ok(())
    };
    push("SELECT event_type,message,created_at FROM project_events WHERE project_id=?1 AND event_type<>'git' ORDER BY id DESC LIMIT 200",
        &|r| Ok(TimelineItem { kind: r.get(0)?, title: r.get(1)?, detail: "Project OS".into(), at: r.get(2)? }))?;
    push("SELECT hash,author,committed_at,subject FROM git_events WHERE project_id=?1 ORDER BY committed_at DESC LIMIT 200",
        &|r| { let h: String = r.get(0)?; Ok(TimelineItem { kind: "commit".into(), title: r.get(3)?, detail: format!("{} · {}", &h[..7.min(h.len())], r.get::<_, String>(1)?), at: r.get(2)? }) })?;
    push("SELECT s.id,s.first_prompt,COALESCE(s.ended_at,s.started_at,0),s.user_messages FROM claude_sessions s JOIN session_project_links l ON l.session_id=s.id WHERE l.project_id=?1 AND l.status<>'rejected' ORDER BY 3 DESC LIMIT 100",
        &|r| Ok(TimelineItem { kind: "session".into(), title: { let p: String = r.get(1)?; if p.is_empty() { "Claude Code session".into() } else { p } }, detail: format!("{} prompts", r.get::<_, i64>(3)?), at: r.get(2)? }))?;
    items.sort_by(|a, b| b.at.cmp(&a.at));
    items.truncate(limit);
    Ok(items)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::memory;
    use crate::projects::{create_project, tests_input};
    use crate::tasks::{create_task, TaskInput};

    #[test]
    fn parses_git_log_records() {
        let raw = "abc1234def\x1fAda\x1f1700000000\x1fFix login [12345678]\x1e\nfff0000aaa\x1fBob\x1f1700000100\x1f\x1e\n";
        let c = parse_log(raw);
        assert_eq!(c.len(), 2);
        assert_eq!(c[0].subject, "Fix login [12345678]");
        assert_eq!(c[1].subject, "");
        assert!(parse_log("garbage").is_empty());
    }

    #[test]
    fn evidence_classification_is_decided_by_backend() {
        let c = memory();
        let p = create_project(&c, &tests_input("P")).unwrap();
        let t = create_task(&c, &TaskInput::new(&p.id, "Implement login flow")).unwrap();
        c.execute("INSERT INTO git_events(project_id,hash,author,committed_at,subject) VALUES(?1,'deadbeefcafe','me',1,?2)",
            params![p.id, format!("wip [{}]", &t.id[..8])]).unwrap();
        c.execute("INSERT INTO git_events(project_id,hash,author,committed_at,subject) VALUES(?1,'0123456789ab','me',2,'Implement login flow for users')", [&p.id]).unwrap();
        let v = attach_evidence(&c, &t.id, "commit", "deadbee", "").unwrap();
        assert_eq!((v.classification.as_str(), v.reference.as_str()), ("verified", "deadbeefcafe"));
        assert_eq!(attach_evidence(&c, &t.id, "commit", "notreal", "").unwrap().classification, "unverified");
        assert_eq!(attach_evidence(&c, &t.id, "commit", "%%%%%%%", "").unwrap().classification, "unverified"); // no LIKE wildcards
        assert_eq!(attach_evidence(&c, &t.id, "manual", "", "Claude said it works").unwrap().classification, "unverified");
        let ev = record_eng_event(&c, &p.id, "test", "passed", "cargo test").unwrap();
        assert_eq!(attach_evidence(&c, &t.id, "test", &ev.id.to_string(), "").unwrap().classification, "verified");
        let failed = record_eng_event(&c, &p.id, "build", "failed", "").unwrap();
        assert_eq!(attach_evidence(&c, &t.id, "build", &failed.id.to_string(), "").unwrap().classification, "unverified");
        assert!(attach_evidence(&c, &t.id, "rumour", "", "").is_err());
        // suggestions: the attached commit is not proposed again; the title match is only "inferred"
        let s = suggest_evidence(&c, &p.id).unwrap();
        assert!(s.iter().any(|x| x.reference == "0123456789ab" && x.classification == "inferred"));
        assert!(!s.iter().any(|x| x.reference == "deadbeefcafe"));
        assert_eq!(crate::tasks::get_task(&c, &t.id).unwrap().status, "backlog"); // nothing auto-completed
    }

    #[test]
    fn eng_events_validate_and_timeline_merges() {
        let c = memory();
        let p = create_project(&c, &tests_input("P")).unwrap();
        assert!(record_eng_event(&c, &p.id, "build", "maybe", "").is_err());
        record_eng_event(&c, &p.id, "deploy", "passed", "v1").unwrap();
        c.execute("INSERT INTO git_events(project_id,hash,author,committed_at,subject) VALUES(?1,'aaaaaaaaaa','me',4102444800,'future commit')", [&p.id]).unwrap();
        let tl = timeline(&c, &p.id, 50).unwrap();
        assert_eq!(tl[0].kind, "commit");
        assert!(tl.iter().any(|i| i.kind == "deploy"));
    }

    #[test]
    fn git_sync_reports_unavailable_honestly() {
        let c = memory();
        let p = create_project(&c, &tests_input("P")).unwrap();
        let s = sync_git(&c, &p.id).unwrap();
        assert!(!s.available && s.reason.contains("no local folder"));
    }

    #[test]
    fn git_sync_imports_real_repo_when_git_exists() {
        if quiet_command("git").arg("--version").output().is_err() { return; }
        let dir = std::env::temp_dir().join(format!("projos-git-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let g = |args: &[&str]| quiet_command("git").arg("-C").arg(&dir).args(args).output().unwrap();
        g(&["init", "-q"]);
        std::fs::write(dir.join("a.txt"), "x").unwrap();
        g(&["add", "."]);
        g(&["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "first commit"]);
        let c = memory();
        let mut i = tests_input("Repo"); i.path = Some(dir.to_string_lossy().to_string());
        let p = create_project(&c, &i).unwrap();
        let s = sync_git(&c, &p.id).unwrap();
        assert!(s.available, "{}", s.reason);
        assert_eq!(s.imported, 1);
        assert_eq!(sync_git(&c, &p.id).unwrap().imported, 0); // idempotent
        assert_eq!(list_commits(&c, Some(&p.id), 10).unwrap()[0].1.subject, "first commit");
        std::fs::remove_dir_all(&dir).ok();
    }
}

// ---------- v3: project summaries for the Projects page ----------

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSummary {
    pub project_id: String,
    /// Newest recorded activity of any kind, and which kind it was. None = nothing recorded.
    pub last_activity: Option<i64>, pub last_activity_kind: Option<String>,
    pub folder_exists: bool, pub branch: Option<String>, pub progress: Option<f64>,
    pub claude_last: Option<i64>, pub claude_summary: Option<String>,
    /// A linked transcript was written in the last 10 minutes.
    pub claude_active: bool,
    pub last_commit: Option<i64>,
    /// Outcome of the newest capture attempt (None = never captured).
    pub last_capture_ok: Option<bool>,
}

/// Current branch from `.git/HEAD` without starting a process; a detached HEAD shows its short hash.
pub fn read_branch(dir: &std::path::Path) -> Option<String> {
    let dotgit = dir.join(".git");
    let gitdir = if dotgit.is_dir() { dotgit } else {
        // worktrees/submodules: ".git" is a file containing "gitdir: <path>"
        let s = std::fs::read_to_string(&dotgit).ok()?;
        let p = std::path::PathBuf::from(s.strip_prefix("gitdir:")?.trim());
        if p.is_absolute() { p } else { dir.join(p) }
    };
    let head = std::fs::read_to_string(gitdir.join("HEAD")).ok()?;
    let head = head.trim();
    match head.strip_prefix("ref: refs/heads/") { Some(b) => Some(b.to_string()), None => (head.len() >= 7 && head.chars().all(|c| c.is_ascii_hexdigit())).then(|| format!("detached @ {}", &head[..7])) }
}

/// Every project with its activity evidence, ordered: an active Claude session first, then the newest recorded activity.
pub fn project_summaries(conn: &Connection, only: Option<&str>) -> R<Vec<ProjectSummary>> {
    let now = now();
    let mut s = conn.prepare(
        "SELECT p.id, p.updated_at, l.path,
           (SELECT MAX(MAX(COALESCE(c.ended_at,0), c.file_mtime)) FROM claude_sessions c JOIN session_project_links k ON k.session_id=c.id AND k.status='confirmed' WHERE k.project_id=p.id),
           (SELECT c.summary || char(31) || c.first_prompt FROM claude_sessions c JOIN session_project_links k ON k.session_id=c.id AND k.status='confirmed' WHERE k.project_id=p.id ORDER BY MAX(COALESCE(c.ended_at,0), c.file_mtime) DESC LIMIT 1),
           (SELECT MAX(committed_at) FROM git_events WHERE project_id=p.id),
           (SELECT MAX(created_at) FROM project_events WHERE project_id=p.id),
           (SELECT MAX(MAX(started_at, COALESCE(ended_at,0))) FROM terminal_log WHERE project_id=p.id),
           (SELECT is_valid FROM preview_captures WHERE project_id=p.id ORDER BY captured_at DESC, rowid DESC LIMIT 1)
         FROM projects p LEFT JOIN project_locations l ON l.project_id=p.id AND l.is_primary=1 WHERE ?1 IS NULL OR p.id=?1").map_err(e)?;
    type Row = (String, i64, Option<String>, Option<i64>, Option<String>, Option<i64>, Option<i64>, Option<i64>, Option<i64>);
    let rows: Vec<Row> = s.query_map([only], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?, r.get(8)?))).map_err(e)?
        .collect::<rusqlite::Result<_>>().map_err(e)?;
    let mut out: Vec<(ProjectSummary, i64)> = Vec::new();
    for (id, updated, path, claude, claude_text, commit, event, term, capture) in rows {
        let dir = path.map(std::path::PathBuf::from);
        let folder_exists = dir.as_ref().is_some_and(|d| d.is_dir());
        let candidates = [(claude, "Claude session"), (commit, "Git commit"), (event, "Project event"), (term, "Terminal")];
        let (last_activity, last_activity_kind) = candidates.iter().filter_map(|(t, k)| t.filter(|t| *t > 0).map(|t| (t, *k)))
            .max_by_key(|(t, _)| *t).map_or((None, None), |(t, k)| (Some(t), Some(k.to_string())));
        let claude_summary = claude_text.map(|t| { let (sum, first) = t.split_once('\x1f').unwrap_or((&t, "")); if sum.trim().is_empty() { first.chars().take(120).collect() } else { sum.to_string() } }).filter(|s| !s.trim().is_empty());
        let progress = crate::tasks::project_progress(conn, &id).ok().and_then(|p| p.percent);
        out.push((ProjectSummary {
            branch: if folder_exists { dir.as_deref().and_then(read_branch) } else { None },
            project_id: id, last_activity, last_activity_kind, folder_exists, progress,
            claude_active: claude.is_some_and(|t| now - t <= 600), claude_last: claude.filter(|t| *t > 0), claude_summary, last_commit: commit,
            last_capture_ok: capture.map(|v| v == 1),
        }, updated));
    }
    out.sort_by(|(a, au), (b, bu)| b.claude_active.cmp(&a.claude_active).then(b.last_activity.cmp(&a.last_activity)).then(bu.cmp(au)));
    Ok(out.into_iter().map(|(s, _)| s).collect())
}

#[cfg(test)]
mod summary_tests {
    use super::*;
    use crate::db::memory;
    use crate::projects::{create_project, tests_input};

    #[test]
    fn summaries_order_by_real_activity_and_read_branch() {
        let c = memory();
        let dir = std::env::temp_dir().join(format!("projos-sum-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join(".git")).unwrap();
        std::fs::write(dir.join(".git/HEAD"), "ref: refs/heads/feature/x\n").unwrap();
        let mut i = tests_input("Repo"); i.path = Some(dir.to_string_lossy().into());
        let repo = create_project(&c, &i).unwrap();
        let quiet = create_project(&c, &tests_input("Quiet")).unwrap();
        let busy = create_project(&c, &tests_input("Claude")).unwrap();
        let t = now();
        c.execute("INSERT INTO git_events(project_id,hash,author,committed_at,subject) VALUES(?1,'abc1234','me',?2,'x')", params![repo.id, t + 5]).unwrap(); // newer than the 'created' events
        c.execute("INSERT INTO claude_sessions(id,file_path,first_prompt,file_mtime,discovered_at) VALUES('s1','f','Fix the parser',?1,?1)", [t - 60]).unwrap();
        c.execute("INSERT INTO session_project_links(session_id,project_id,status,method) VALUES('s1',?1,'confirmed','folder')", [&busy.id]).unwrap();
        let s = project_summaries(&c, None).unwrap();
        assert_eq!(project_summaries(&c, Some(&repo.id)).unwrap().len(), 1);
        let ids: Vec<&str> = s.iter().map(|x| x.project_id.as_str()).collect();
        assert_eq!(&ids[..2], &[busy.id.as_str(), repo.id.as_str()]);
        assert!(s[0].claude_active && s[0].claude_summary.as_deref() == Some("Fix the parser"));
        assert_eq!((s[1].branch.as_deref(), s[1].last_activity_kind.as_deref(), s[1].folder_exists), (Some("feature/x"), Some("Git commit"), true));
        let q = s.iter().find(|x| x.project_id == quiet.id).unwrap();
        assert_eq!((q.last_activity_kind.as_deref(), q.branch.as_deref()), (Some("Project event"), None)); // only its creation is recorded
        std::fs::write(dir.join(".git/HEAD"), "0123456789abcdef0123456789abcdef01234567\n").unwrap();
        assert_eq!(read_branch(&dir).as_deref(), Some("detached @ 0123456"));
    }
}
