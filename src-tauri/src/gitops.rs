//! GitManager: status, diffs, staging, commits, branches, pull/push/merge for a registered project's folder.
//! Always argv (no shell), always the folder from the database. Destructive operations (reset, clean, force push,
//! discarding changes) are deliberately not offered. Every write is recorded in the audit log with its output.
use crate::activity::project_dir;
use crate::util::*;
use rusqlite::Connection;
use serde::Serialize;
use std::{io::Read, path::Path, process::Stdio, time::{Duration, Instant}};

type R<T> = Result<T, String>;

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FileChange { pub path: String, pub orig_path: Option<String>, pub index: String, pub worktree: String, pub conflict: bool }

#[derive(Debug, Serialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RepoStatus {
    pub branch: Option<String>, pub upstream: Option<String>, pub ahead: i64, pub behind: i64,
    pub files: Vec<FileChange>, pub remotes: Vec<(String, String)>, pub last_commit: Option<(String, String, i64)>, pub merging: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpResult { pub ok: bool, pub output: String }

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Branch { pub name: String, pub remote: bool, pub upstream: String, pub committed_at: i64, pub current: bool }

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LogEntry { pub hash: String, pub author: String, pub at: i64, pub subject: String, pub refs: String }

/// Reads (status, log, diff) are quick; writes may run hooks and pull/push/fetch use the network, so they get a long limit.
const READ_LIMIT: Duration = Duration::from_secs(60);
const WRITE_LIMIT: Duration = Duration::from_secs(600);

fn run(dir: &Path, args: &[&str]) -> R<(bool, String, String)> { run_for(dir, args, READ_LIMIT) }

/// Runs git without a shell and without prompts. A git that hangs (a credential helper window, a dead network share) is
/// killed with its children after `limit`, because every caller holds the UI's database lock or a worker thread.
/// `--literal-pathspecs`: file names from `git status` such as `a[1].txt` are never treated as patterns.
fn run_for(dir: &Path, args: &[&str], limit: Duration) -> R<(bool, String, String)> {
    let mut child = quiet_command("git").args(["--no-optional-locks", "--literal-pathspecs", "-c", "core.fsmonitor=false", "-c", "color.ui=false", "-C"]).arg(dir).args(args)
        .env("GIT_TERMINAL_PROMPT", "0").stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|_| "Git is not installed or not on PATH".to_string())?;
    let drain = |mut p: Box<dyn Read + Send>| std::thread::spawn(move || { let mut v = Vec::new(); let _ = p.read_to_end(&mut v); String::from_utf8_lossy(&v).into_owned() });
    let (out_t, err_t) = (drain(Box::new(child.stdout.take().ok_or("Git output unavailable")?)), drain(Box::new(child.stderr.take().ok_or("Git output unavailable")?)));
    let start = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(st)) => break Some(st),
            Ok(None) if start.elapsed() > limit => {
                let _ = quiet_command("taskkill").args(["/T", "/F", "/PID", &child.id().to_string()]).output();
                let _ = child.kill();
                let _ = child.wait();
                break None;
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(10)),
            Err(x) => return Err(x.to_string()),
        }
    };
    let (out, err) = (out_t.join().unwrap_or_default(), err_t.join().unwrap_or_default());
    match status {
        Some(st) => Ok((st.success(), out, err)),
        None => Err(format!("git {} did not finish within {} s and was stopped. Check for a credential prompt or an unreachable remote and try again.", args.iter().find(|a| !a.starts_with('-') && !a.contains('=')).unwrap_or(&""), limit.as_secs())),
    }
}

fn read(dir: &Path, args: &[&str]) -> R<String> {
    let (ok, out, err) = run(dir, args)?;
    if ok { Ok(out) } else { Err(err.trim().to_string()) }
}

fn repo(conn: &Connection, project_id: &str) -> R<std::path::PathBuf> {
    let dir = project_dir(conn, project_id)?;
    if !dir.join(".git").exists() { return Err("The project folder is not a Git repository".into()); }
    Ok(dir)
}

/// Runs a write operation, audits it with its output, and reports failure as data (the output explains recovery).
fn op(conn: &Connection, project_id: &str, action: &str, dir: &Path, args: &[&str]) -> R<OpResult> {
    let (ok, out, err) = run_for(dir, args, WRITE_LIMIT)?;
    let output = format!("{}{}", out, err).trim().to_string();
    crate::automation::audit(conn, "user", &format!("git.{action}"), project_id, &format!("{} → {}", args.join(" "), if ok { "ok" } else { "failed" }))?;
    if ok { crate::projects::event(conn, project_id, "git", &format!("Git {action}")).map_err(|e| e.to_string())?; }
    Ok(OpResult { ok, output })
}

/// Parses `git status --porcelain=v1 -b -z`.
pub fn parse_status(raw: &str) -> RepoStatus {
    let mut s = RepoStatus::default();
    let mut parts = raw.split('\0').filter(|p| !p.is_empty());
    while let Some(rec) = parts.next() {
        if let Some(h) = rec.strip_prefix("## ") {
            let (head, track) = h.split_once(" [").map(|(a, b)| (a, Some(b.trim_end_matches(']')))).unwrap_or((h, None));
            let (branch, upstream) = head.split_once("...").map(|(a, b)| (a, Some(b))).unwrap_or((head, None));
            let branch = branch.strip_prefix("No commits yet on ").or_else(|| branch.strip_prefix("Initial commit on ")).unwrap_or(branch); // the second wording is older Git
            s.branch = (!branch.starts_with("HEAD (no branch)")).then(|| branch.to_string());
            s.upstream = upstream.map(String::from);
            for t in track.unwrap_or("").split(", ") {
                if let Some(n) = t.strip_prefix("ahead ") { s.ahead = n.parse().unwrap_or(0); }
                if let Some(n) = t.strip_prefix("behind ") { s.behind = n.parse().unwrap_or(0); }
            }
            continue;
        }
        if rec.len() < 4 { continue; }
        let (x, y, path) = (&rec[0..1], &rec[1..2], rec[3..].to_string());
        // the original path follows a rename/copy in either column (an unstaged one appears for files added with `git add -N`)
        let orig_path = if matches!(x, "R" | "C") || matches!(y, "R" | "C") { parts.next().map(String::from) } else { None };
        let conflict = matches!(&rec[0..2], "DD" | "AU" | "UD" | "UA" | "DU" | "AA" | "UU");
        s.files.push(FileChange { path, orig_path, index: x.into(), worktree: y.into(), conflict });
    }
    s
}

pub fn status(conn: &Connection, project_id: &str) -> R<RepoStatus> {
    let dir = repo(conn, project_id)?;
    let mut s = parse_status(&read(&dir, &["status", "--porcelain=v1", "-b", "-z", "--untracked-files=all"])?);
    s.remotes = read(&dir, &["remote", "-v"]).unwrap_or_default().lines().filter(|l| l.ends_with("(fetch)"))
        .filter_map(|l| { let mut f = l.split_whitespace(); Some((f.next()?.to_string(), f.next()?.to_string())) }).collect();
    s.last_commit = read(&dir, &["log", "-1", "--pretty=format:%h%x1f%s%x1f%at"]).ok().and_then(|l| {
        let mut f = l.split('\x1f'); Some((f.next()?.to_string(), f.next()?.to_string(), f.next()?.trim().parse().ok()?)) });
    s.merging = dir.join(".git").join("MERGE_HEAD").exists();
    Ok(s)
}

/// A repo-relative path from `git status` (never absolute, never escaping the repo).
fn safe_rel(path: &str) -> R<&str> {
    let p = Path::new(path);
    if path.is_empty() || p.is_absolute() || path.contains(':') || p.components().any(|c| matches!(c, std::path::Component::ParentDir)) { return Err("Invalid file path".into()); }
    Ok(path)
}

/// Unified diff for one file. Untracked files are shown as fully added (text files ≤ 256 KB).
pub fn diff(conn: &Connection, project_id: &str, path: &str, staged: bool) -> R<String> {
    let dir = repo(conn, project_id)?;
    let path = safe_rel(path)?;
    let mut args = vec!["diff", "--no-ext-diff", "--no-textconv"];
    if staged { args.push("--cached"); }
    args.extend(["--", path]);
    let d = read(&dir, &args)?;
    if !d.is_empty() || staged { return Ok(d); }
    let untracked = !read(&dir, &["ls-files", "--others", "--exclude-standard", "--", path])?.trim().is_empty();
    if !untracked { return Ok(d); }
    let full = dir.join(path);
    let meta = std::fs::symlink_metadata(&full).map_err(|e| e.to_string())?;
    if !meta.is_file() { return Ok("(new symlink or special file — not previewed)".into()); }
    if meta.len() > 256 * 1024 { return Ok(format!("(new file, {} KB — too large to preview)", meta.len() / 1024)); }
    let text = String::from_utf8(std::fs::read(&full).map_err(|e| e.to_string())?).map_err(|_| "(new binary file)".to_string())?;
    let lines: Vec<&str> = text.lines().collect();
    Ok(format!("--- /dev/null\n+++ b/{path}\n@@ -0,0 +1,{} @@\n{}", lines.len(), lines.iter().map(|l| format!("+{l}\n")).collect::<String>()))
}

pub fn stage(conn: &Connection, project_id: &str, paths: &[String]) -> R<OpResult> {
    let dir = repo(conn, project_id)?;
    let mut args = vec!["add", "--"];
    for p in paths { args.push(safe_rel(p)?); }
    op(conn, project_id, "stage", &dir, &args)
}

pub fn unstage(conn: &Connection, project_id: &str, paths: &[String]) -> R<OpResult> {
    let dir = repo(conn, project_id)?;
    // Before the first commit there is no HEAD to restore from; the index entry is removed instead (the file itself stays).
    let mut args = if run(&dir, &["rev-parse", "--verify", "-q", "HEAD"])?.0 { vec!["restore", "--staged", "--"] } else { vec!["rm", "--cached", "-f", "-q", "--"] };
    for p in paths { args.push(safe_rel(p)?); }
    op(conn, project_id, "unstage", &dir, &args)
}

pub fn commit(conn: &Connection, project_id: &str, message: &str) -> R<OpResult> {
    let message = message.trim();
    if message.is_empty() { return Err("Commit message is required".into()); }
    let dir = repo(conn, project_id)?;
    let r = op(conn, project_id, "commit", &dir, &["commit", "-m", message])?;
    if r.ok { let _ = crate::activity::sync_git(conn, project_id); }
    Ok(r)
}

fn valid_branch(dir: &Path, name: &str) -> R<()> {
    if name.starts_with('-') || !run(dir, &["check-ref-format", "--branch", name])?.0 { return Err(format!("“{name}” is not a valid branch name")); }
    Ok(())
}

pub fn branches(conn: &Connection, project_id: &str) -> R<Vec<Branch>> {
    let dir = repo(conn, project_id)?;
    Ok(read(&dir, &["for-each-ref", "--sort=-committerdate", "--format=%(refname)%1f%(refname:short)%1f%(upstream:short)%1f%(committerdate:unix)%1f%(HEAD)", "refs/heads", "refs/remotes"])?
        .lines().filter_map(|l| {
            let f: Vec<&str> = l.split('\x1f').collect();
            if f.len() < 5 || f[0].ends_with("/HEAD") { return None; }
            Some(Branch { name: f[1].into(), remote: f[0].starts_with("refs/remotes/"), upstream: f[2].into(), committed_at: f[3].trim().parse().unwrap_or(0), current: f[4].trim() == "*" })
        }).collect())
}

pub fn create_branch(conn: &Connection, project_id: &str, name: &str, switch: bool) -> R<OpResult> {
    let dir = repo(conn, project_id)?;
    valid_branch(&dir, name)?;
    if switch { op(conn, project_id, "create-branch", &dir, &["switch", "-c", name]) } else { op(conn, project_id, "create-branch", &dir, &["branch", name]) }
}

/// `git switch` refuses to overwrite local changes, so nothing is discarded.
pub fn checkout(conn: &Connection, project_id: &str, name: &str) -> R<OpResult> {
    let dir = repo(conn, project_id)?;
    if name.is_empty() || name.starts_with('-') { return Err("Invalid branch name".into()); }
    // A remote branch name like `origin/x` switches to (or creates) the local tracking branch `x`.
    let local = branches(conn, project_id)?.into_iter().find(|b| b.remote && b.name == name).map(|_| name.split_once('/').map(|(_, l)| l).unwrap_or(name));
    op(conn, project_id, "checkout", &dir, &["switch", local.unwrap_or(name)])
}

pub fn pull(conn: &Connection, project_id: &str) -> R<OpResult> {
    let dir = repo(conn, project_id)?;
    let r = op(conn, project_id, "pull", &dir, &["pull", "--ff-only"])?;
    if r.ok { let _ = crate::activity::sync_git(conn, project_id); }
    Ok(r)
}

pub fn fetch(conn: &Connection, project_id: &str) -> R<OpResult> { let dir = repo(conn, project_id)?; op(conn, project_id, "fetch", &dir, &["fetch", "--prune"]) }

/// Never forces. Without an upstream the current branch is published to `origin` and tracked.
pub fn push(conn: &Connection, project_id: &str) -> R<OpResult> {
    let dir = repo(conn, project_id)?;
    let s = parse_status(&read(&dir, &["status", "--porcelain=v1", "-b", "-z"])?);
    let branch = s.branch.ok_or("Detached HEAD: check out a branch before pushing")?;
    if s.upstream.is_some() { op(conn, project_id, "push", &dir, &["push"]) } else { op(conn, project_id, "push", &dir, &["push", "-u", "origin", &branch]) }
}

pub fn merge(conn: &Connection, project_id: &str, branch: &str) -> R<OpResult> {
    let dir = repo(conn, project_id)?;
    if branch.is_empty() || branch.starts_with('-') { return Err("Invalid branch name".into()); }
    op(conn, project_id, "merge", &dir, &["merge", "--no-edit", branch])
}

/// The one recovery step offered: abort an in-progress merge (restores the pre-merge state).
pub fn merge_abort(conn: &Connection, project_id: &str) -> R<OpResult> { let dir = repo(conn, project_id)?; op(conn, project_id, "merge-abort", &dir, &["merge", "--abort"]) }

pub fn log(conn: &Connection, project_id: &str, rev: Option<&str>, limit: i64) -> R<Vec<LogEntry>> {
    let dir = repo(conn, project_id)?;
    let n = limit.clamp(1, 1000).to_string();
    let mut args = vec!["log", "-n", &n, "--pretty=format:%H%x1f%an%x1f%at%x1f%s%x1f%D%x1e"];
    if let Some(r) = rev { if r.starts_with('-') { return Err("Invalid revision".into()); } args.push(r); args.push("--"); }
    let raw = match read(&dir, &args) { Ok(r) => r, Err(e) if e.contains("does not have any commits") => String::new(), Err(e) => return Err(e) };
    Ok(raw.split('\x1e').filter_map(|rec| {
        let f: Vec<&str> = rec.trim_matches(['\n', '\r']).split('\x1f').collect();
        (f.len() >= 5).then(|| LogEntry { hash: f[0].into(), author: f[1].into(), at: f[2].trim().parse().unwrap_or(0), subject: f[3].into(), refs: f[4].into() })
    }).collect())
}

pub fn show(conn: &Connection, project_id: &str, hash: &str) -> R<String> {
    if hash.len() < 7 || hash.len() > 40 || !hash.chars().all(|c| c.is_ascii_hexdigit()) { return Err("Invalid commit hash".into()); }
    let dir = repo(conn, project_id)?;
    read(&dir, &["show", "--stat", "--patch", "--no-ext-diff", "--no-textconv", "--format=commit %H%nAuthor: %an <%ae>%nDate:   %ad%n%n%B", hash])
}

/// Commits on `b` not on `a`, and the files that differ between them.
pub fn compare(conn: &Connection, project_id: &str, a: &str, b: &str) -> R<(String, String)> {
    if a.starts_with('-') || b.starts_with('-') { return Err("Invalid branch".into()); }
    let dir = repo(conn, project_id)?;
    Ok((read(&dir, &["log", "--oneline", "-n", "200", &format!("{a}..{b}"), "--"])?, read(&dir, &["diff", "--stat", "--no-ext-diff", "--no-textconv", &format!("{a}...{b}"), "--"])?))
}

pub fn add_remote(conn: &Connection, project_id: &str, name: &str, url: &str) -> R<OpResult> {
    valid_url("Remote URL", &Some(url.to_string()))?;
    if name.is_empty() || name.starts_with('-') || !name.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c)) { return Err("Invalid remote name".into()); }
    let dir = repo(conn, project_id)?;
    op(conn, project_id, "remote-add", &dir, &["remote", "add", name, url])
}

// ---------- v3: commit timeline for Git Tracker and the project workspace ----------

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntry { pub hash: String, pub author: String, pub at: i64, pub subject: String, pub refs: String, pub files: i64, pub insertions: i64, pub deletions: i64 }

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
/// `insertions`/`deletions` are None for binary files (Git reports "-").
pub struct CommitFile { pub path: String, pub insertions: Option<i64>, pub deletions: Option<i64> }

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitDetail { pub hash: String, pub author: String, pub email: String, pub authored_at: i64, pub committed_at: i64, pub parents: Vec<String>, pub message: String, pub files: Vec<CommitFile> }

/// " 3 files changed, 10 insertions(+), 2 deletions(-)" → (3, 10, 2); missing parts are 0.
pub fn parse_shortstat(line: &str) -> (i64, i64, i64) {
    let num = |key: &str| line.split(',').find(|p| p.contains(key)).and_then(|p| p.trim().split(' ').next()?.parse().ok()).unwrap_or(0);
    (num("changed"), num("insertion"), num("deletion"))
}

/// Newest first; `since` (unix seconds) limits to commits at or after it, as Git itself filters.
pub fn history(conn: &Connection, project_id: &str, since: Option<i64>, limit: i64) -> R<Vec<HistoryEntry>> {
    let dir = repo(conn, project_id)?;
    let n = limit.clamp(1, 2000).to_string();
    let since_arg = since.map(|s| format!("--since=@{}", s.max(0)));
    let mut args = vec!["log", "-n", &n, "--shortstat", "--no-ext-diff", "--pretty=format:%x1e%H%x1f%an%x1f%at%x1f%s%x1f%D"];
    if let Some(s) = since_arg.as_deref() { args.push(s); }
    let raw = match read(&dir, &args) { Ok(r) => r, Err(e) if e.contains("does not have any commits") => String::new(), Err(e) => return Err(e) };
    Ok(raw.split('\x1e').filter(|r| !r.trim().is_empty()).filter_map(|rec| {
        let mut lines = rec.lines();
        let f: Vec<&str> = lines.next()?.split('\x1f').collect();
        if f.len() < 5 { return None; }
        let (files, insertions, deletions) = lines.find(|l| l.contains("changed")).map(parse_shortstat).unwrap_or((0, 0, 0));
        Some(HistoryEntry { hash: f[0].into(), author: f[1].into(), at: f[2].trim().parse().unwrap_or(0), subject: f[3].into(), refs: f[4].into(), files, insertions, deletions })
    }).collect())
}

fn valid_hash(hash: &str) -> R<()> {
    if hash.len() < 7 || hash.len() > 40 || !hash.chars().all(|c| c.is_ascii_hexdigit()) { return Err("Invalid commit hash".into()); }
    Ok(())
}

/// The path a numstat rename entry ends at: "a => b" → b, "src/{a => b}/x.rs" → "src/b/x.rs".
pub fn rename_target(path: &str) -> String {
    if let (Some(o), Some(c)) = (path.find('{'), path.find('}')) {
        if let Some((_, to)) = path[o + 1..c].split_once(" => ") { return format!("{}{}{}", &path[..o], to, &path[c + 1..]).replace("//", "/"); }
    }
    path.split_once(" => ").map_or(path.to_string(), |(_, to)| to.to_string())
}

pub fn commit_detail(conn: &Connection, project_id: &str, hash: &str) -> R<CommitDetail> {
    valid_hash(hash)?;
    let dir = repo(conn, project_id)?;
    let raw = read(&dir, &["show", "--numstat", "--no-ext-diff", "--no-textconv", "--format=%H%x1f%an%x1f%ae%x1f%at%x1f%ct%x1f%P%x1f%B%x1e", hash])?;
    let (head, stats) = raw.split_once('\x1e').ok_or("Unexpected git output")?;
    let f: Vec<&str> = head.splitn(7, '\x1f').collect();
    if f.len() < 7 { return Err("Unexpected git output".into()); }
    let files = stats.lines().filter_map(|l| {
        let mut p = l.splitn(3, '\t');
        let (a, d, path) = (p.next()?, p.next()?, p.next()?);
        Some(CommitFile { path: rename_target(path), insertions: a.parse().ok(), deletions: d.parse().ok() })
    }).collect();
    Ok(CommitDetail { hash: f[0].into(), author: f[1].into(), email: f[2].into(), authored_at: f[3].parse().unwrap_or(0), committed_at: f[4].parse().unwrap_or(0),
        parents: f[5].split_whitespace().map(String::from).collect(), message: f[6].trim_end().to_string(), files })
}

/// One file's change in one commit (repo-relative path only).
pub fn commit_file_diff(conn: &Connection, project_id: &str, hash: &str, path: &str) -> R<String> {
    valid_hash(hash)?;
    let path = safe_rel(path)?;
    let dir = repo(conn, project_id)?;
    read(&dir, &["show", "--no-ext-diff", "--no-textconv", "--format=", hash, "--", path])
}

/// `git branch -d`: Git itself refuses to delete a branch that is not fully merged, so no work can be lost.
pub fn delete_branch(conn: &Connection, project_id: &str, name: &str) -> R<OpResult> {
    let dir = repo(conn, project_id)?;
    valid_branch(&dir, name)?;
    if read(&dir, &["rev-parse", "--abbrev-ref", "HEAD"])?.trim() == name { return Err("This is the current branch. Switch to another branch before deleting it.".into()); }
    op(conn, project_id, "branch-delete", &dir, &["branch", "-d", name])
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::memory;
    use crate::projects::{create_project, tests_input};
    use std::process::Command;

    #[test]
    fn parses_porcelain_status() {
        let raw = "## main...origin/main [ahead 2, behind 1]\0M  src/a.rs\0 M b.txt\0R  new.rs\0old.rs\0UU conflict.txt\0?? notes.md\0";
        let s = parse_status(raw);
        assert_eq!((s.branch.as_deref(), s.upstream.as_deref(), s.ahead, s.behind), (Some("main"), Some("origin/main"), 2, 1));
        assert_eq!(s.files.len(), 5);
        assert_eq!(s.files[2].orig_path.as_deref(), Some("old.rs"));
        assert!(s.files[3].conflict);
        assert_eq!((s.files[4].index.as_str(), s.files[4].worktree.as_str()), ("?", "?"));
        assert_eq!(parse_status("## No commits yet on main\0").branch.as_deref(), Some("main"));
    }

    #[test]
    fn rejects_paths_outside_repo() {
        assert!(safe_rel("../x").is_err());
        assert!(safe_rel("C:\\x").is_err());
        assert!(safe_rel("src/ok.rs").is_ok());
    }

    #[test]
    fn stage_commit_branch_round_trip() {
        let dir = std::env::temp_dir().join(format!("projos-git-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let g = |a: &[&str]| Command::new("git").arg("-C").arg(&dir).args(a).output().unwrap();
        g(&["init", "-q", "-b", "main"]); g(&["config", "user.email", "t@t"]); g(&["config", "user.name", "t"]);
        std::fs::write(dir.join("a.txt"), "one\n").unwrap();
        let c = memory();
        let mut i = tests_input("Repo"); i.path = Some(dir.to_string_lossy().into());
        let p = create_project(&c, &i).unwrap();
        let s = status(&c, &p.id).unwrap();
        assert_eq!(s.files.len(), 1);
        assert!(diff(&c, &p.id, "a.txt", false).unwrap().contains("+one"));
        assert!(stage(&c, &p.id, &["a.txt".into()]).unwrap().ok);
        assert!(commit(&c, &p.id, "  ").is_err());
        assert!(commit(&c, &p.id, "first").unwrap().ok);
        assert!(status(&c, &p.id).unwrap().files.is_empty());
        assert!(create_branch(&c, &p.id, "feature/x", true).unwrap().ok);
        assert!(create_branch(&c, &p.id, "bad name", false).is_err());
        assert_eq!(status(&c, &p.id).unwrap().branch.as_deref(), Some("feature/x"));
        assert!(checkout(&c, &p.id, "main").unwrap().ok);
        assert_eq!(log(&c, &p.id, None, 10).unwrap().len(), 1);
        assert!(branches(&c, &p.id).unwrap().iter().any(|b| b.name == "feature/x" && !b.current));
        let audited: i64 = c.query_row("SELECT COUNT(*) FROM audit_log WHERE action LIKE 'git.%'", [], |r| r.get(0)).unwrap();
        assert!(audited >= 4);

        // v3 timeline: counts, filters, details, per-file diff, safe branch delete
        std::fs::write(dir.join("a.txt"), "one
two
three
").unwrap();
        std::fs::write(dir.join("b.bin"), [0u8, 1, 2, 0, 255]).unwrap();
        stage(&c, &p.id, &["a.txt".into(), "b.bin".into()]).unwrap();
        assert!(commit(&c, &p.id, "second

longer body").unwrap().ok);
        let h = history(&c, &p.id, None, 50).unwrap();
        assert_eq!((h.len(), h[0].subject.as_str(), h[0].files, h[0].insertions), (2, "second", 2, 2));
        assert_eq!(history(&c, &p.id, Some(crate::util::now() + 3600), 50).unwrap().len(), 0); // nothing after the future
        let d = commit_detail(&c, &p.id, &h[0].hash).unwrap();
        assert_eq!(d.message, "second

longer body");
        assert_eq!(d.parents.len(), 1);
        assert!(d.files.contains(&CommitFile { path: "a.txt".into(), insertions: Some(2), deletions: Some(0) }));
        assert!(d.files.contains(&CommitFile { path: "b.bin".into(), insertions: None, deletions: None }));
        assert!(commit_file_diff(&c, &p.id, &h[0].hash, "a.txt").unwrap().contains("+three"));
        assert!(commit_file_diff(&c, &p.id, &h[0].hash, "../x").is_err());
        assert!(commit_detail(&c, &p.id, "--evil").is_err());
        assert!(delete_branch(&c, &p.id, "main").is_err()); // current branch
        create_branch(&c, &p.id, "unmerged", true).unwrap();
        std::fs::write(dir.join("c.txt"), "x").unwrap(); stage(&c, &p.id, &["c.txt".into()]).unwrap(); commit(&c, &p.id, "on unmerged").unwrap();
        checkout(&c, &p.id, "main").unwrap();
        assert!(!delete_branch(&c, &p.id, "unmerged").unwrap().ok); // git -d refuses: the work survives
        assert!(branches(&c, &p.id).unwrap().iter().any(|b| b.name == "unmerged"));
    }

    #[test]
    fn status_parser_handles_detached_head_unstaged_renames_and_odd_names() {
        let s = parse_status("## HEAD (no branch)\0 R new name.rs\0old.rs\0?? dir/é ü.txt\0?? a[1].txt\0");
        assert_eq!((s.branch, s.upstream), (None, None));
        assert_eq!((s.files[0].path.as_str(), s.files[0].orig_path.as_deref(), s.files[0].worktree.as_str()), ("new name.rs", Some("old.rs"), "R"));
        assert_eq!(s.files.iter().map(|f| f.path.as_str()).collect::<Vec<_>>(), vec!["new name.rs", "dir/é ü.txt", "a[1].txt"], "-z output has no quoting, so non-ASCII names arrive as they are");
        assert_eq!(parse_status("## Initial commit on master\0").branch.as_deref(), Some("master"));
        assert_eq!(parse_status("## main...origin/main [gone]\0").upstream.as_deref(), Some("origin/main"));
    }

    #[test]
    fn a_hung_git_is_stopped_and_names_are_literal() {
        let tmp = std::env::temp_dir();
        let started = Instant::now();
        let err = run_for(&tmp, &["-c", "alias.zz=!sleep 30", "zz"], Duration::from_secs(1)).unwrap_err();
        assert!(err.contains("did not finish within 1 s") && err.starts_with("git zz"), "{err}");
        assert!(started.elapsed() < Duration::from_secs(15));
        // before the first commit: unstage works (there is no HEAD to restore from), and `a[1].txt` is not a pattern matching `a1.txt`
        let dir = tmp.join(format!("projos-git-fresh-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        Command::new("git").arg("-C").arg(&dir).args(["init", "-q", "-b", "main"]).output().unwrap();
        std::fs::write(dir.join("a1.txt"), "x").unwrap();
        std::fs::write(dir.join("a[1].txt"), "y").unwrap();
        let c = memory();
        let mut i = tests_input("Fresh"); i.path = Some(dir.to_string_lossy().into());
        let p = create_project(&c, &i).unwrap();
        assert!(stage(&c, &p.id, &["a[1].txt".into()]).unwrap().ok);
        let staged = |c: &Connection| status(c, &p.id).unwrap().files.into_iter().filter(|f| f.index == "A").map(|f| f.path).collect::<Vec<_>>();
        assert_eq!(staged(&c), vec!["a[1].txt".to_string()], "only the named file is staged");
        let u = unstage(&c, &p.id, &["a[1].txt".into()]).unwrap();
        assert!(u.ok, "{}", u.output);
        assert!(staged(&c).is_empty());
        assert_eq!(std::fs::read_to_string(dir.join("a[1].txt")).unwrap(), "y", "the file itself is untouched");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn shortstat_and_renames() {
        assert_eq!(parse_shortstat(" 3 files changed, 10 insertions(+), 2 deletions(-)"), (3, 10, 2));
        assert_eq!(parse_shortstat(" 1 file changed, 1 deletion(-)"), (1, 0, 1));
        assert_eq!(rename_target("old.rs => new.rs"), "new.rs");
        assert_eq!(rename_target("src/{a => b}/x.rs"), "src/b/x.rs");
        assert_eq!(rename_target("src/{ => sub}/x.rs"), "src/sub/x.rs");
        assert_eq!(rename_target("plain.rs"), "plain.rs");
    }
}
