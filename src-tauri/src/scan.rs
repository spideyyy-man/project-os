//! Read-only repository discovery restricted to user-approved scan roots.
use crate::util::{normalize_path, now};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::{collections::{HashMap, HashSet}, fs, path::{Path, PathBuf}, time::UNIX_EPOCH};

pub const DEFAULT_EXCLUDES: &str =
    "node_modules,target,dist,build,out,.next,.venv,venv,__pycache__,vendor,coverage,.cache,.git";
const MAX_DEPTH: usize = 5;
const MAX_RESULTS: usize = 250;
/// A deep scan follows folder trees much further down (whole drives, nested workspaces).
const DEEP_DEPTH: usize = 12;
const DEEP_RESULTS: usize = 2000;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    pub path: String,
    pub name: String,
    pub markers: Vec<String>,
    pub language: String,
    pub git_remote: Option<String>,
    pub last_modified: Option<i64>,
    #[serde(default)]
    pub already_tracked: bool,
    #[serde(default)]
    pub ignored: bool,
    /// Name of an existing project with the same Git remote or folder name (possible duplicate).
    #[serde(default)]
    pub possible_match: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanRoot { pub id: i64, pub path: String, pub created_at: i64 }

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanHistory { pub id: i64, pub root_path: String, pub found: i64, pub new_candidates: i64, pub scanned_at: i64 }

/// What a scan found, plus everything it left out: limits are reported, never silent.
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanReport {
    pub candidates: Vec<Candidate>,
    /// Set when the scan stopped early at this many results in one approved folder; the folders after that were not examined.
    pub stopped_at: Option<usize>,
    pub depth_limit: usize,
    /// Folders deeper than `depth_limit` levels: they were not opened.
    pub too_deep: Vec<String>,
    /// Approved folders that no longer exist (only `scan_all` skips them; scanning one is an error).
    pub missing: Vec<String>,
}

fn marker_info(path: &Path) -> Option<(Vec<String>, String)> {
    let markers = ["package.json", "Cargo.toml", "pom.xml", "build.gradle", "build.gradle.kts", "pyproject.toml",
        "requirements.txt", "Pipfile", "go.mod", "composer.json", "Gemfile", "deno.json", "bun.lockb"];
    let mut found: Vec<String> = markers.iter().filter(|m| path.join(m).is_file()).map(|m| (*m).to_string()).collect();
    if path.join(".git").exists() { found.push(".git".into()); }
    if found.is_empty() { return None; }
    let has = |n: &str| found.iter().any(|m| m == n);
    let language = if has("Cargo.toml") && !has("package.json") { "Rust" }
        else if has("package.json") || has("bun.lockb") || has("deno.json") { "JavaScript / TypeScript" }
        else if has("pyproject.toml") || has("requirements.txt") || has("Pipfile") { "Python" }
        else if has("pom.xml") || has("build.gradle") || has("build.gradle.kts") { "Java" }
        else if has("go.mod") { "Go" }
        else if has("composer.json") { "PHP" }
        else if has("Gemfile") { "Ruby" }
        else { "Git repository" };
    Some((found, language.into()))
}

pub fn read_git_remote(root: &Path) -> Option<String> {
    let config = fs::read_to_string(root.join(".git").join("config")).ok()?;
    let mut in_origin = false;
    for line in config.lines() {
        let line = line.trim();
        if line.starts_with('[') { in_origin = line.eq_ignore_ascii_case("[remote \"origin\"]"); }
        else if in_origin && line.starts_with("url") {
            return line.split_once('=').map(|(_, v)| v.trim().to_string());
        }
    }
    None
}

fn walk(dir: &Path, depth: usize, max_results: usize, excludes: &HashSet<String>, out: &mut ScanReport) {
    if out.candidates.len() >= max_results { out.stopped_at = Some(max_results); return; }
    if depth > out.depth_limit { out.too_deep.push(dir.to_string_lossy().to_string()); return; }
    // A Python install (e.g. C:\Python313) ships sample projects in its test suite; it is never a project itself.
    if dir.join("python.exe").is_file() { return; }
    if let Some((markers, language)) = marker_info(dir) {
        let last_modified = fs::metadata(dir).ok().and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_secs() as i64);
        out.candidates.push(Candidate {
            path: dir.to_string_lossy().to_string(),
            name: dir.file_name().and_then(|n| n.to_str()).unwrap_or("Untitled project").to_string(),
            markers, language, git_remote: read_git_remote(dir), last_modified,
            already_tracked: false, ignored: false, possible_match: None,
        });
        return; // a detected project is a boundary; nested folders are not proposed separately
    }
    let Ok(entries) = fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        // file_type() does not follow symlinks, so the scan cannot escape the approved root.
        let Ok(ft) = entry.file_type() else { continue };
        if !ft.is_dir() { continue; }
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') || excludes.contains(&name.to_lowercase()) { continue; }
        walk(&entry.path(), depth + 1, max_results, excludes, out);
    }
}

/// Pure filesystem walk; does not touch the database.
#[cfg(test)]
fn discover(root: &Path, excludes: &HashSet<String>) -> Vec<Candidate> { discover_with(root, excludes, false).candidates }

pub fn discover_with(root: &Path, excludes: &HashSet<String>, deep: bool) -> ScanReport {
    let (depth_limit, max_results) = if deep { (DEEP_DEPTH, DEEP_RESULTS) } else { (MAX_DEPTH, MAX_RESULTS) };
    let mut out = ScanReport { depth_limit, ..Default::default() };
    walk(root, 0, max_results, excludes, &mut out);
    out.candidates.sort_by_key(|c| c.name.to_lowercase());
    out
}

pub fn excludes(conn: &Connection) -> rusqlite::Result<HashSet<String>> {
    let raw: Option<String> = conn.query_row("SELECT value FROM settings WHERE key='scan.exclude'", [], |r| r.get(0)).optional()?;
    Ok(raw.as_deref().unwrap_or(DEFAULT_EXCLUDES).split(',').map(|s| s.trim().to_lowercase()).filter(|s| !s.is_empty()).collect())
}

pub fn add_root(conn: &Connection, path: &str) -> Result<ScanRoot, String> {
    let p = Path::new(path.trim());
    if !p.is_dir() { return Err("Scan location does not exist or is not a directory".into()); }
    let canonical = fs::canonicalize(p).map_err(|e| e.to_string())?;
    // Strip the Windows verbatim prefix so paths match what users see.
    let display = canonical.to_string_lossy().trim_start_matches(r"\\?\").to_string();
    let n = normalize_path(&display);
    conn.execute("INSERT OR IGNORE INTO scan_roots(path,normalized_path,created_at) VALUES(?1,?2,?3)", params![display, n, now()])
        .map_err(|e| e.to_string())?;
    conn.query_row("SELECT id,path,created_at FROM scan_roots WHERE normalized_path=?1", [n],
        |r| Ok(ScanRoot { id: r.get(0)?, path: r.get(1)?, created_at: r.get(2)? })).map_err(|e| e.to_string())
}

pub fn list_roots(conn: &Connection) -> rusqlite::Result<Vec<ScanRoot>> {
    let mut s = conn.prepare("SELECT id,path,created_at FROM scan_roots ORDER BY path")?;
    let rows = s.query_map([], |r| Ok(ScanRoot { id: r.get(0)?, path: r.get(1)?, created_at: r.get(2)? }))?;
    rows.collect()
}

/// Removing a root only forgets the approval; it never touches files or registered projects.
pub fn remove_root(conn: &Connection, id: i64) -> rusqlite::Result<()> {
    conn.execute("DELETE FROM scan_roots WHERE id=?1", [id])?;
    Ok(())
}

pub fn scan_root(conn: &Connection, root_id: i64) -> Result<ScanReport, String> { scan_root_with(conn, root_id, false) }

/// Scans every approved root (deep or normal); a folder reached from two nested roots is listed once.
/// Roots that no longer exist are skipped and named in the report.
pub fn scan_all(conn: &Connection, deep: bool) -> Result<ScanReport, String> {
    let roots = list_roots(conn).map_err(|e| e.to_string())?;
    if roots.is_empty() { return Err("Approve at least one folder to scan first".into()); }
    let norm: Vec<String> = roots.iter().map(|r| normalize_path(&r.path)).collect();
    let mut seen = HashSet::new();
    let mut out = ScanReport::default();
    for (i, r) in roots.iter().enumerate() {
        if !Path::new(&r.path).is_dir() { out.missing.push(r.path.clone()); continue; } // a removed drive or folder is not fatal
        let part = scan_root_with(conn, r.id, deep)?;
        out.depth_limit = part.depth_limit;
        out.stopped_at = out.stopped_at.or(part.stopped_at);
        for c in part.candidates { if seen.insert(normalize_path(&c.path)) { out.candidates.push(c); } }
        // A too-deep folder inside a nested approved root is left out here: that root's own scan covers it from its top.
        out.too_deep.extend(part.too_deep.into_iter().filter(|p| {
            let n = normalize_path(p);
            !norm.iter().any(|b| b.len() > norm[i].len() && (n == *b || n.starts_with(&format!("{b}\\"))))
        }));
    }
    out.candidates.sort_by_key(|c| c.name.to_lowercase());
    Ok(out)
}

/// The project folder for `start`: the nearest folder at or above it with project markers (.git, package.json, …).
/// Read-only; walks parents only, so nothing below `start` is touched.
pub fn project_root_for(start: &Path) -> Option<(std::path::PathBuf, String)> {
    start.ancestors().find_map(|d| marker_info(d).map(|(_, lang)| (d.to_path_buf(), lang)))
}

fn scan_root_with(conn: &Connection, root_id: i64, deep: bool) -> Result<ScanReport, String> {
    let root: String = conn.query_row("SELECT path FROM scan_roots WHERE id=?1", [root_id], |r| r.get(0))
        .optional().map_err(|e| e.to_string())?.ok_or("Scan root is not approved")?;
    let root_path = Path::new(&root);
    if !root_path.is_dir() { return Err("Approved scan root no longer exists".into()); }
    let ex = excludes(conn).map_err(|e| e.to_string())?;
    let mut report = discover_with(root_path, &ex, deep);
    mark(conn, &mut report.candidates)?;
    let found = &report.candidates;
    let new_count = found.iter().filter(|c| !c.already_tracked && !c.ignored).count() as i64;
    conn.execute("INSERT INTO scan_history(root_path,found,new_candidates,scanned_at) VALUES(?1,?2,?3,?4)",
        params![root, found.len() as i64, new_count, now()]).map_err(|e| e.to_string())?;
    Ok(report)
}

/// Sets `already_tracked`, `ignored` and `possible_match` on candidates from the database.
fn mark(conn: &Connection, found: &mut [Candidate]) -> Result<(), String> {
    let q = |sql: &str| -> rusqlite::Result<HashSet<String>> {
        conn.prepare(sql)?.query_map([], |r| r.get::<_, String>(0))?.collect()
    };
    let tracked = q("SELECT normalized_path FROM project_locations").map_err(|e| e.to_string())?;
    let ignored = q("SELECT normalized_path FROM ignored_candidates").map_err(|e| e.to_string())?;
    let mut by_remote: HashMap<String, String> = HashMap::new();
    let mut by_name: HashMap<String, String> = HashMap::new();
    let mut s = conn.prepare("SELECT p.name, (SELECT url FROM project_links WHERE project_id=p.id AND kind='github') FROM projects p")
        .map_err(|e| e.to_string())?;
    for row in s.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?))).map_err(|e| e.to_string())? {
        let (name, remote) = row.map_err(|e| e.to_string())?;
        by_name.insert(name.to_lowercase(), name.clone());
        if let Some(r) = remote { by_remote.insert(r.to_lowercase(), name); }
    }
    for c in found.iter_mut() {
        let n = normalize_path(&c.path);
        c.already_tracked = tracked.contains(&n);
        c.ignored = ignored.contains(&n);
        if !c.already_tracked {
            c.possible_match = c.git_remote.as_ref().and_then(|r| by_remote.get(&r.to_lowercase()))
                .or_else(|| by_name.get(&c.name.to_lowercase())).cloned();
        }
    }
    Ok(())
}

// ---------- projects inbox: an automatic scan of every fixed drive plus the approved folders ----------

/// Folders a drive scan never opens, on top of the user's excludes: the OS, installed programs, per-user app data, caches.
pub const SYSTEM_EXCLUDES: &[&str] = &["windows", "program files", "program files (x86)", "programdata", "appdata", "$recycle.bin",
    "system volume information", "recovery", "perflogs", "$windows.~bt", "$windows.~ws", "windowsapps", "msocache", "site-packages", "scoop"];

static INBOX_SCANNING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Fixed drives (no removable, network or optical drives), e.g. `C:\`. Empty off Windows.
pub fn fixed_drives() -> Vec<PathBuf> {
    #[cfg(windows)]
    {
        use windows_sys::Win32::Storage::FileSystem::{GetDriveTypeW, GetLogicalDrives};
        let mask = unsafe { GetLogicalDrives() };
        (0..26u8).filter(|i| mask & (1 << i) != 0).map(|i| format!("{}:\\", (b'A' + i) as char))
            .filter(|d| { let w: Vec<u16> = d.encode_utf16().chain([0]).collect(); (unsafe { GetDriveTypeW(w.as_ptr()) }) == 3 }) // DRIVE_FIXED
            .map(PathBuf::from).collect()
    }
    #[cfg(not(windows))]
    { Vec::new() }
}

/// What the inbox scan covers: every fixed drive (unless `scan.drives` is "0") and the approved folders.
pub fn inbox_roots(conn: &Connection) -> Result<Vec<PathBuf>, String> {
    let drives = crate::projects::get_setting(conn, "scan.drives")?.as_deref() != Some("0");
    let mut roots = if drives { fixed_drives() } else { Vec::new() };
    roots.extend(list_roots(conn).map_err(|e| e.to_string())?.into_iter().map(|r| PathBuf::from(r.path)));
    Ok(roots)
}

/// Deep walk of `roots` with system folders skipped; a folder reached from two roots is listed once. No database access.
pub fn collect(roots: &[PathBuf], user_excludes: &HashSet<String>) -> ScanReport {
    let mut ex = user_excludes.clone();
    ex.extend(SYSTEM_EXCLUDES.iter().map(|s| s.to_string()));
    let mut seen = HashSet::new();
    let mut out = ScanReport { depth_limit: DEEP_DEPTH, ..Default::default() };
    for r in roots {
        if !r.is_dir() { out.missing.push(r.to_string_lossy().to_string()); continue; }
        let part = discover_with(r, &ex, true);
        out.stopped_at = out.stopped_at.or(part.stopped_at);
        out.too_deep.extend(part.too_deep);
        for c in part.candidates { if seen.insert(normalize_path(&c.path)) { out.candidates.push(c); } }
    }
    out
}

/// Replaces the inbox with a scan's findings and returns how many are new: not in the inbox before, not tracked, not ignored.
/// `keep(normalized path)` protects entries the scan could not have seen (an offline drive, results cut off by the limit):
/// they stay instead of vanishing and reappearing as "new" later.
pub fn store_inbox(conn: &Connection, found: &[Candidate], keep: &dyn Fn(&str) -> bool) -> Result<usize, String> {
    let s = |x: rusqlite::Error| x.to_string();
    let before: HashSet<String> = conn.prepare("SELECT normalized_path FROM inbox_candidates").map_err(s)?
        .query_map([], |r| r.get(0)).map_err(s)?.collect::<rusqlite::Result<_>>().map_err(s)?;
    let mut marked = found.to_vec();
    mark(conn, &mut marked)?;
    let t = now();
    let tx = conn.unchecked_transaction().map_err(s)?;
    for c in &marked {
        tx.execute("INSERT INTO inbox_candidates(normalized_path,path,name,language,markers,git_remote,last_modified,first_seen,seen_at)
            VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?8) ON CONFLICT(normalized_path) DO UPDATE SET path=?2,name=?3,language=?4,markers=?5,git_remote=?6,last_modified=?7,seen_at=?8",
            params![normalize_path(&c.path), c.path, c.name, c.language, serde_json::to_string(&c.markers).unwrap_or_default(), c.git_remote, c.last_modified, t]).map_err(s)?;
    }
    let now_found: HashSet<String> = marked.iter().map(|c| normalize_path(&c.path)).collect();
    for gone in before.difference(&now_found).filter(|g| !keep(g)) { // folders that are gone leave the inbox
        tx.execute("DELETE FROM inbox_candidates WHERE normalized_path=?1", [gone]).map_err(s)?;
    }
    tx.commit().map_err(s)?;
    Ok(marked.iter().filter(|c| !c.already_tracked && !c.ignored && !before.contains(&normalize_path(&c.path))).count())
}

/// Everything the last scan found, newest first, with tracked/ignored/possible-duplicate marks (the UI filters).
pub fn inbox(conn: &Connection) -> Result<Vec<Candidate>, String> {
    let s = |x: rusqlite::Error| x.to_string();
    let mut st = conn.prepare("SELECT path,name,language,markers,git_remote,last_modified FROM inbox_candidates ORDER BY last_modified DESC, name").map_err(s)?;
    let mut out: Vec<Candidate> = st.query_map([], |r| Ok(Candidate {
        path: r.get(0)?, name: r.get(1)?, language: r.get(2)?, markers: serde_json::from_str(&r.get::<_, String>(3)?).unwrap_or_default(),
        git_remote: r.get(4)?, last_modified: r.get(5)?, already_tracked: false, ignored: false, possible_match: None,
    })).map_err(s)?.collect::<rusqlite::Result<_>>().map_err(s)?;
    mark(conn, &mut out)?;
    Ok(out)
}

/// True when the app's own inbox scan found this folder (adding it needs no separately approved root).
pub fn in_inbox(conn: &Connection, normalized: &str) -> Result<bool, String> {
    conn.query_row("SELECT COUNT(*) FROM inbox_candidates WHERE normalized_path=?1", [normalized], |r| r.get::<_, i64>(0))
        .map(|n| n > 0).map_err(|e| e.to_string())
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InboxStatus { pub scanning: bool, pub last_scan: Option<i64>, pub last_duration: Option<i64>, pub note: String, pub roots: Vec<String>, pub drives: bool }

pub fn inbox_status(conn: &Connection) -> Result<InboxStatus, String> {
    let get = |k: &str| crate::projects::get_setting(conn, k);
    Ok(InboxStatus {
        scanning: INBOX_SCANNING.load(std::sync::atomic::Ordering::SeqCst),
        last_scan: get("inbox.last_scan")?.and_then(|v| v.parse().ok()),
        last_duration: get("inbox.last_duration")?.and_then(|v| v.parse().ok()),
        note: get("inbox.last_note")?.unwrap_or_default(),
        roots: inbox_roots(conn)?.iter().map(|p| p.to_string_lossy().to_string()).collect(),
        drives: get("scan.drives")?.as_deref() != Some("0"),
    })
}

/// Whether an inbox entry the scan did not find stays: it lies on a drive or folder that was offline, or the scan stopped at its
/// result limit and the folder still exists. A folder under an excluded name (user or system) never stays: the scan would skip it anyway.
fn keep_unseen(n: &str, offline: &[String], cut: bool, user_excludes: &HashSet<String>) -> bool {
    if n.split('\\').skip(1).any(|c| c.starts_with('.') || user_excludes.contains(c) || SYSTEM_EXCLUDES.contains(&c)) { return false; }
    offline.iter().any(|m| n == m || n.starts_with(&format!("{m}\\"))) || (cut && Path::new(n).exists())
}

/// One full inbox scan on the caller's connection (the background thread has its own). Returns the number of new finds,
/// or `None` when a scan is already running.
pub fn run_inbox_scan(conn: &Connection) -> Result<Option<usize>, String> {
    use std::sync::atomic::Ordering::SeqCst;
    if INBOX_SCANNING.swap(true, SeqCst) { return Ok(None); }
    let started = std::time::Instant::now();
    let result = (|| {
        let roots = inbox_roots(conn)?;
        let ex = excludes(conn).map_err(|e| e.to_string())?;
        let report = collect(&roots, &ex);
        let offline: Vec<String> = report.missing.iter().map(|m| normalize_path(m)).collect();
        let cut = report.stopped_at.is_some();
        let new = store_inbox(conn, &report.candidates, &|n| keep_unseen(n, &offline, cut, &ex))?;
        let mut note = Vec::new();
        if report.stopped_at.is_some() { note.push(format!("Stopped at {} results on one drive or folder; approve narrower folders in Discovery to see the rest.", DEEP_RESULTS)); }
        if !report.too_deep.is_empty() { note.push(format!("{} folders deeper than {} levels were not opened.", report.too_deep.len(), DEEP_DEPTH)); }
        if !report.missing.is_empty() { note.push(format!("Not found: {}.", report.missing.join(", "))); }
        crate::projects::set_setting(conn, "inbox.last_scan", &now().to_string())?;
        crate::projects::set_setting(conn, "inbox.last_note", &note.join(" "))?;
        crate::projects::set_setting(conn, "inbox.last_duration", &started.elapsed().as_secs().to_string())?; // whole seconds, walk + store
        Ok(Some(new))
    })();
    INBOX_SCANNING.store(false, SeqCst);
    result
}

pub fn history(conn: &Connection) -> rusqlite::Result<Vec<ScanHistory>> {
    let mut s = conn.prepare("SELECT id,root_path,found,new_candidates,scanned_at FROM scan_history ORDER BY id DESC LIMIT 20")?;
    let rows = s.query_map([], |r| Ok(ScanHistory { id: r.get(0)?, root_path: r.get(1)?, found: r.get(2)?, new_candidates: r.get(3)?, scanned_at: r.get(4)? }))?;
    rows.collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::memory;

    fn tmp(name: &str) -> std::path::PathBuf {
        let p = std::env::temp_dir().join(format!("projos-{name}-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&p).unwrap();
        p
    }

    #[test]
    fn deep_scan_reaches_further_and_scan_all_lists_each_folder_once() {
        let root = tmp("deep");
        let deep = root.join("a").join("b").join("c").join("d").join("e").join("f").join("g").join("app"); // 8 levels down
        fs::create_dir_all(&deep).unwrap(); fs::write(deep.join("package.json"), "{}").unwrap();
        let shallow = root.join("near"); fs::create_dir_all(&shallow).unwrap(); fs::write(shallow.join("Cargo.toml"), "").unwrap();
        let ex = HashSet::new();
        let normal = discover_with(&root, &ex, false);
        assert_eq!(normal.candidates.iter().map(|c| c.name.as_str()).collect::<Vec<_>>(), vec!["near"]);
        // the normal scan names the folder it did not open (level 6) instead of silently missing `app`
        let level6 = root.join("a").join("b").join("c").join("d").join("e").join("f");
        assert_eq!((normal.depth_limit, normal.too_deep, normal.stopped_at), (5, vec![level6.to_string_lossy().to_string()], None));
        let full = discover_with(&root, &ex, true);
        assert_eq!((full.candidates.len(), full.too_deep.len(), full.depth_limit), (2, 0, 12));
        let c = memory();
        assert!(scan_all(&c, true).is_err(), "nothing approved yet");
        add_root(&c, &root.to_string_lossy()).unwrap();
        add_root(&c, &root.join("a").to_string_lossy()).unwrap(); // nested approved root reaches `app` again
        let all = scan_all(&c, true).unwrap();
        assert_eq!(all.candidates.len(), 2, "a folder reached from two roots is listed once");
        // normal depth: `f` is too deep from the outer root but the nested root `a` opens it, so only `a`'s own cut-off (`g`) is reported
        let cut = scan_all(&c, false).unwrap();
        assert_eq!(cut.too_deep.iter().map(|p| normalize_path(p)).collect::<Vec<_>>(), vec![normalize_path(&level6.join("g").to_string_lossy())]);
        // the project folder for a path is the nearest marked folder above it
        let sub = deep.join("src").join("x"); fs::create_dir_all(&sub).unwrap();
        assert_eq!(project_root_for(&sub).map(|(p, l)| (p, l)), Some((deep.clone(), "JavaScript / TypeScript".to_string())));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn finds_projects_and_skips_excluded_dirs() {
        let root = tmp("scan");
        fs::create_dir_all(root.join("app")).unwrap();
        fs::write(root.join("app/package.json"), "{}").unwrap();
        fs::create_dir_all(root.join("node_modules/dep")).unwrap();
        fs::write(root.join("node_modules/dep/package.json"), "{}").unwrap();
        fs::create_dir_all(root.join("lib/.git")).unwrap();
        fs::create_dir_all(root.join("app/nested")).unwrap();
        fs::write(root.join("app/nested/Cargo.toml"), "").unwrap();
        fs::create_dir_all(root.join("Python313/Lib/test/sample")).unwrap(); // interpreter install: skipped whole
        fs::write(root.join("Python313/python.exe"), "").unwrap();
        fs::write(root.join("Python313/Lib/test/sample/pyproject.toml"), "").unwrap();
        let ex: HashSet<String> = DEFAULT_EXCLUDES.split(',').map(String::from).collect();
        let found = discover(&root, &ex);
        let names: Vec<_> = found.iter().map(|c| c.name.as_str()).collect();
        assert_eq!(names, vec!["app", "lib"]); // nested project is not separately proposed
        assert_eq!(found[0].language, "JavaScript / TypeScript");
        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn scan_requires_approved_root_and_records_history() {
        let c = memory();
        assert!(scan_root(&c, 999).is_err());
        let root = tmp("hist");
        fs::create_dir_all(root.join("p")).unwrap();
        fs::write(root.join("p/go.mod"), "").unwrap();
        let r = add_root(&c, root.to_str().unwrap()).unwrap();
        let again = add_root(&c, root.to_str().unwrap()).unwrap();
        assert_eq!(r.id, again.id); // duplicate approval collapses
        let found = scan_root(&c, r.id).unwrap().candidates;
        assert_eq!(found.len(), 1);
        assert_eq!(history(&c).unwrap().len(), 1);
        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn scan_reports_the_result_cap_and_missing_roots() {
        let (root, ex) = (tmp("cap"), HashSet::new());
        for i in 0..MAX_RESULTS + 2 { let d = root.join(format!("p{i}")); fs::create_dir_all(&d).unwrap(); fs::write(d.join("go.mod"), "").unwrap(); }
        let capped = discover_with(&root, &ex, false);
        assert_eq!((capped.candidates.len(), capped.stopped_at), (MAX_RESULTS, Some(MAX_RESULTS)));
        assert_eq!(discover_with(&root, &ex, true).stopped_at, None, "under the deep limit nothing is cut");
        // exactly at the limit with nothing left over is a complete scan, not a stopped one
        for i in MAX_RESULTS..MAX_RESULTS + 2 { fs::remove_dir_all(root.join(format!("p{i}"))).unwrap(); }
        assert_eq!(discover_with(&root, &ex, false).stopped_at, None);
        let c = memory();
        let gone = tmp("gone");
        add_root(&c, &root.to_string_lossy()).unwrap();
        let gone_path = add_root(&c, &gone.to_string_lossy()).unwrap().path;
        fs::remove_dir_all(&gone).unwrap();
        let all = scan_all(&c, false).unwrap();
        assert_eq!((all.candidates.len(), all.missing, all.stopped_at), (MAX_RESULTS, vec![gone_path], None));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn inbox_scan_lists_new_folders_once_and_forgets_removed_ones() {
        let (c, root) = (memory(), tmp("inbox"));
        crate::projects::set_setting(&c, "scan.drives", "0").unwrap(); // keep the test off the real drives
        for n in ["app", "tool"] { fs::create_dir_all(root.join(n)).unwrap(); fs::write(root.join(n).join("package.json"), "{}").unwrap(); }
        fs::create_dir_all(root.join("AppData").join("cache")).unwrap(); fs::write(root.join("AppData/cache/package.json"), "{}").unwrap();
        add_root(&c, &root.to_string_lossy()).unwrap();
        assert_eq!(run_inbox_scan(&c).unwrap(), Some(2), "system folders such as AppData are skipped");
        assert_eq!(run_inbox_scan(&c).unwrap(), Some(0), "a second scan reports nothing new");
        crate::projects::ignore_candidate(&c, &root.join("tool").to_string_lossy()).unwrap();
        let items = inbox(&c).unwrap();
        assert_eq!(items.iter().map(|x| (x.name.as_str(), x.ignored)).collect::<Vec<_>>().len(), 2);
        assert!(items.iter().any(|x| x.name == "tool" && x.ignored));
        assert!(in_inbox(&c, &normalize_path(&root.join("app").to_string_lossy())).unwrap());
        fs::remove_dir_all(root.join("app")).unwrap();
        run_inbox_scan(&c).unwrap();
        assert_eq!(inbox(&c).unwrap().len(), 1, "a deleted folder leaves the inbox");
        let st = inbox_status(&c).unwrap();
        assert!(!st.scanning && st.last_scan.is_some() && st.last_duration.is_some() && !st.drives);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn unseen_entries_under_excluded_folders_do_not_stay_when_the_scan_is_cut() {
        let ex: HashSet<String> = ["build".to_string()].into();
        let here = normalize_path(env!("CARGO_MANIFEST_DIR")); // exists, and no part of its path is an excluded name
        assert!(keep_unseen(&here, &[], true, &ex), "an existing folder stays while the scan hits its limit");
        assert!(!keep_unseen(&here, &[], false, &ex), "a complete scan that did not find it drops it");
        assert!(!keep_unseen(&format!("{here}\\build"), &[], true, &ex), "newly excluded by the user");
        assert!(!keep_unseen(&format!("{here}\\appdata\\x"), &[], true, &ex), "system folder");
        assert!(keep_unseen(r"z:\offline\app", &[r"z:\offline".to_string()], false, &ex));
    }

    #[test]
    fn inbox_keeps_entries_the_scan_could_not_see() {
        let c = memory();
        for p in [r"z:\offline\app", r"c:\gone\app"] {
            c.execute("INSERT INTO inbox_candidates(normalized_path,path,name,language,first_seen,seen_at) VALUES(?1,?1,'app','',0,0)", [p]).unwrap();
        }
        let keep_offline = |n: &str| n.starts_with(r"z:\");
        store_inbox(&c, &[], &keep_offline).unwrap();
        let left: Vec<String> = c.prepare("SELECT normalized_path FROM inbox_candidates").unwrap().query_map([], |r| r.get(0)).unwrap().map(Result::unwrap).collect();
        assert_eq!(left, vec![r"z:\offline\app".to_string()], "an offline drive's entries stay; a really removed folder leaves");
        store_inbox(&c, &[], &|_| false).unwrap();
        assert!(inbox(&c).unwrap().is_empty());
    }

    /// Measures the real drive scan on this machine: `cargo test real_drive_scan_timing -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn real_drive_scan_timing() {
        let ex: HashSet<String> = DEFAULT_EXCLUDES.split(',').map(|s| s.trim().to_lowercase()).collect();
        let t = std::time::Instant::now();
        let r = collect(&fixed_drives(), &ex);
        println!("drives {:?}: {} candidates, {} too deep, stopped {:?}, {:.2} s", fixed_drives(), r.candidates.len(), r.too_deep.len(), r.stopped_at, t.elapsed().as_secs_f64());
    }

    #[test]
    fn add_root_rejects_missing_dir() {
        assert!(add_root(&memory(), "Z:/definitely/not/here").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn does_not_follow_symlinks() {
        let root = tmp("sym");
        let outside = tmp("outside");
        fs::write(outside.join("package.json"), "{}").unwrap();
        std::os::unix::fs::symlink(&outside, root.join("link")).unwrap();
        assert!(discover(&root, &HashSet::new()).is_empty());
    }
}
