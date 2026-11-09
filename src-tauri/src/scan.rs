//! Read-only repository discovery restricted to user-approved scan roots.
use crate::util::{normalize_path, now};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::{collections::{HashMap, HashSet}, fs, path::Path, time::UNIX_EPOCH};

pub const DEFAULT_EXCLUDES: &str =
    "node_modules,target,dist,build,out,.next,.venv,venv,__pycache__,vendor,coverage,.cache,.git";
const MAX_DEPTH: usize = 5;
const MAX_RESULTS: usize = 250;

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

fn walk(dir: &Path, depth: usize, excludes: &HashSet<String>, out: &mut Vec<Candidate>) {
    if depth > MAX_DEPTH || out.len() >= MAX_RESULTS { return; }
    if let Some((markers, language)) = marker_info(dir) {
        let last_modified = fs::metadata(dir).ok().and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_secs() as i64);
        out.push(Candidate {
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
        walk(&entry.path(), depth + 1, excludes, out);
    }
}

/// Pure filesystem walk; does not touch the database.
pub fn discover(root: &Path, excludes: &HashSet<String>) -> Vec<Candidate> {
    let mut out = Vec::new();
    walk(root, 0, excludes, &mut out);
    out.sort_by_key(|c| c.name.to_lowercase());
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

pub fn scan_root(conn: &Connection, root_id: i64) -> Result<Vec<Candidate>, String> {
    let root: String = conn.query_row("SELECT path FROM scan_roots WHERE id=?1", [root_id], |r| r.get(0))
        .optional().map_err(|e| e.to_string())?.ok_or("Scan root is not approved")?;
    let root_path = Path::new(&root);
    if !root_path.is_dir() { return Err("Approved scan root no longer exists".into()); }
    let ex = excludes(conn).map_err(|e| e.to_string())?;
    let mut found = discover(root_path, &ex);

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
    for c in &mut found {
        let n = normalize_path(&c.path);
        c.already_tracked = tracked.contains(&n);
        c.ignored = ignored.contains(&n);
        if !c.already_tracked {
            c.possible_match = c.git_remote.as_ref().and_then(|r| by_remote.get(&r.to_lowercase()))
                .or_else(|| by_name.get(&c.name.to_lowercase())).cloned();
        }
    }
    let new_count = found.iter().filter(|c| !c.already_tracked && !c.ignored).count() as i64;
    conn.execute("INSERT INTO scan_history(root_path,found,new_candidates,scanned_at) VALUES(?1,?2,?3,?4)",
        params![root, found.len() as i64, new_count, now()]).map_err(|e| e.to_string())?;
    Ok(found)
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
    fn finds_projects_and_skips_excluded_dirs() {
        let root = tmp("scan");
        fs::create_dir_all(root.join("app")).unwrap();
        fs::write(root.join("app/package.json"), "{}").unwrap();
        fs::create_dir_all(root.join("node_modules/dep")).unwrap();
        fs::write(root.join("node_modules/dep/package.json"), "{}").unwrap();
        fs::create_dir_all(root.join("lib/.git")).unwrap();
        fs::create_dir_all(root.join("app/nested")).unwrap();
        fs::write(root.join("app/nested/Cargo.toml"), "").unwrap();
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
        let found = scan_root(&c, r.id).unwrap();
        assert_eq!(found.len(), 1);
        assert_eq!(history(&c).unwrap().len(), 1);
        fs::remove_dir_all(&root).ok();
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
