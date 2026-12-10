//! Preview capture: picks the most meaningful real visual of what a project is doing, captures it, and stores it
//! under `<data dir>/previews/<project id>/`. A failed capture is recorded with its reason but never replaces the
//! latest valid one. Planning (needs the DB) and capturing (slow, no DB) are separate so the UI lock is never held.
use crate::{activity::project_dir, projects::get_project, util::*};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::{collections::HashSet, path::{Path, PathBuf}, process::Stdio, sync::Mutex, time::{Duration, Instant, SystemTime}};

type R<T> = Result<T, String>;

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Capture {
    pub id: String, pub project_id: String, pub captured_at: i64, pub project_type: String, pub capture_type: String,
    pub source_application: String, pub source_description: String, pub file_path: Option<String>, pub thumbnail_path: Option<String>,
    pub is_valid: bool, pub error: Option<String>, pub trigger: String,
}

/// Optional pointers from the caller (UI, CLI or the Claude skill). Each one is validated against the project.
#[derive(Debug, Deserialize, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Hints { pub url: Option<String>, pub file: Option<String>, pub window_title: Option<String> }

#[derive(Debug, Clone, PartialEq)]
pub enum Target {
    Web(String),
    Window(isize),
    Video(PathBuf),
    Image(PathBuf),
    /// Real text (terminal output, README, folder listing) rendered to an image after redaction.
    Text { title: String, body: String },
}

#[derive(Debug, Clone)]
pub struct Plan {
    pub project_id: String, pub project_type: String, pub target: Target,
    pub capture_type: String, pub source_application: String, pub source_description: String,
}

const MEDIA_VIDEO: &[&str] = &["mp4", "mov", "webm", "mkv", "avi"];
const MEDIA_IMAGE: &[&str] = &["png", "jpg", "jpeg", "webp", "gif", "bmp"];
const ARTIFACT_MAX_AGE: i64 = 7 * 86400;
const ARTIFACT_MIN_BYTES: u64 = 20 * 1024; // skips icons and tiny assets
const KEEP_VALID: usize = 12;
const KEEP_FAILED: usize = 20;
const THUMB_WIDTH: u32 = 480;

static IN_PROGRESS: Mutex<Option<HashSet<String>>> = Mutex::new(None);

/// Held while a project is being captured; a second request for the same project is refused instead of queued.
pub struct Busy(String);
impl Busy {
    pub fn take(project_id: &str) -> R<Busy> {
        let mut g = IN_PROGRESS.lock().map_err(|_| "Capture state unavailable")?;
        if !g.get_or_insert_with(HashSet::new).insert(project_id.to_string()) { return Err("A capture is already running for this project".into()); }
        Ok(Busy(project_id.to_string()))
    }
}
impl Drop for Busy { fn drop(&mut self) { if let Ok(mut g) = IN_PROGRESS.lock() { if let Some(s) = g.as_mut() { s.remove(&self.0); } } } }

// ---------- planning ----------

fn is_local_url(u: &str) -> bool {
    let Some(rest) = u.strip_prefix("http://").or_else(|| u.strip_prefix("https://")) else { return false };
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    let host = if host.starts_with('[') { host.split(']').next().map(|h| format!("{h}]")).unwrap_or_default() } else { host.split(':').next().unwrap_or("").to_string() };
    !rest.contains('@') && matches!(host.as_str(), "localhost" | "127.0.0.1" | "[::1]")
}

fn mtime(p: &Path) -> i64 {
    std::fs::symlink_metadata(p).and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok()).map_or(0, |d| d.as_secs() as i64)
}

fn ext(p: &Path) -> String { p.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default() }

/// Newest recent video/image the project produced. Never follows symlinks and skips dependency/build folders.
pub fn newest_artifact(dir: &Path, excludes: &HashSet<String>, now: i64) -> Option<PathBuf> {
    fn walk(d: &Path, depth: usize, ex: &HashSet<String>, now: i64, best: &mut Option<(i64, PathBuf)>) {
        if depth > 4 { return; }
        let Ok(rd) = std::fs::read_dir(d) else { return };
        for e in rd.flatten() {
            let Ok(ft) = e.file_type() else { continue };
            let name = e.file_name().to_string_lossy().to_lowercase();
            if ft.is_dir() { if !name.starts_with('.') && !ex.contains(&name) { walk(&e.path(), depth + 1, ex, now, best); } continue; }
            if !ft.is_file() { continue; }
            let p = e.path();
            let x = ext(&p);
            if !MEDIA_VIDEO.contains(&x.as_str()) && !MEDIA_IMAGE.contains(&x.as_str()) { continue; }
            if e.metadata().map(|m| m.len()).unwrap_or(0) < ARTIFACT_MIN_BYTES { continue; }
            let t = mtime(&p);
            if now - t > ARTIFACT_MAX_AGE { continue; }
            if best.as_ref().is_none_or(|(bt, _)| t > *bt) { *best = Some((t, p)); }
        }
    }
    let mut best = None;
    walk(dir, 0, excludes, now, &mut best);
    best.map(|(_, p)| p)
}

/// Masks values that look like secrets before any text is rendered into a preview.
pub fn redact(text: &str) -> String {
    const KEYS: &[&str] = &["password", "passwd", "secret", "token", "api_key", "apikey", "api-key", "authorization", "bearer", "private_key", "credential", "_key"];
    let (mut out, mut in_pem) = (Vec::new(), false);
    for line in text.lines() {
        if in_pem { in_pem = !line.contains("-----END"); continue; } // key material is never shown, nor the lines inside the block
        if line.contains("-----BEGIN") && line.to_uppercase().contains("PRIVATE KEY") {
            in_pem = !line.contains("-----END");
            out.push("[private key hidden]".to_string());
            continue;
        }
        let low = line.to_lowercase();
        if KEYS.iter().any(|k| low.contains(k)) {
            if let Some(i) = line.find([':', '=']) { out.push(format!("{} ••••••", &line[..=i])); } else { out.push("•••••• (line hidden: may contain a secret)".to_string()); }
            continue;
        }
        out.push(line.split(' ').map(redact_word).collect::<Vec<_>>().join(" "));
    }
    out.join("\n")
}

/// One space-separated word: `scheme://user:password@host` loses its credentials, and a token with a well-known prefix
/// is masked even behind `NAME=` or a quote.
fn redact_word(w: &str) -> String {
    // (prefix, minimum length of the token)
    const PREFIXES: &[(&str, usize)] = &[("sk-", 16), ("sk_live_", 16), ("sk_test_", 16), ("ghp_", 16), ("gho_", 16), ("ghs_", 16), ("github_pat_", 16), ("xox", 16),
        ("akia", 16), ("eyj", 16), ("glpat-", 16), ("aiza", 16), ("npm_", 30)];
    if let Some(p) = w.find("://") {
        let rest = &w[p + 3..];
        if let Some(at) = rest.find('@') {
            let cred = &rest[..at];
            if cred.contains(':') && !cred.contains('/') { return format!("{}••••••{}", &w[..p + 3], &rest[at..]); }
        }
    }
    let starts = std::iter::once(0).chain(w.char_indices().filter(|(_, c)| "=:\"'(,".contains(*c)).map(|(i, c)| i + c.len_utf8()));
    for i in starts {
        let tail = &w[i..];
        let tok = tail.trim_end_matches(['"', '\'', ')', ',', ';']);
        let low = tok.to_lowercase();
        if PREFIXES.iter().any(|(p, min)| tok.len() >= *min && low.starts_with(p)) { return format!("{}[redacted]{}", &w[..i], &tail[tok.len()..]); }
    }
    w.to_string()
}

/// Strips ANSI escape sequences from terminal output.
pub fn strip_ansi(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut it = s.chars().peekable();
    while let Some(c) = it.next() {
        if c == '\x1b' {
            match it.peek() {
                Some('[') => { it.next(); while let Some(&n) = it.peek() { it.next(); if ('@'..='~').contains(&n) { break; } } }
                Some(']') => { it.next(); while let Some(n) = it.next() { if n == '\x07' { break; } if n == '\x1b' { it.next(); break; } } }
                _ => { it.next(); }
            }
        } else if c == '\r' || (c.is_control() && c != '\n' && c != '\t') { continue } else { out.push(c); }
    }
    out
}

fn tail_lines(s: &str, n: usize) -> String { let v: Vec<&str> = s.lines().collect(); v[v.len().saturating_sub(n)..].join("\n") }

fn structure(dir: &Path, excludes: &HashSet<String>) -> String {
    let mut v: Vec<(bool, String)> = std::fs::read_dir(dir).map(|rd| rd.flatten().filter_map(|e| {
        let ft = e.file_type().ok()?;
        let n = e.file_name().to_string_lossy().to_string();
        (!excludes.contains(&n.to_lowercase())).then_some((ft.is_dir(), n))
    }).collect()).unwrap_or_default();
    v.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.to_lowercase().cmp(&b.1.to_lowercase())));
    v.iter().take(60).map(|(d, n)| if *d { format!("▸ {n}/") } else { format!("  {n}") }).collect::<Vec<_>>().join("\n")
}

/// Inputs the planner needs from outside the DB (the in-app terminal manager). The CLI passes none.
#[derive(Default)]
pub struct Live { pub terminal_pids: Vec<u32>, pub terminal_text: Option<String> }

/// Decides what to capture, most meaningful first: a running local web app, a project-owned window, a recent
/// generated video/image, the deployed site, recent terminal output, the README, and finally the folder layout.
pub fn plan(conn: &Connection, project_id: &str, hints: &Hints, live: &Live) -> R<Plan> {
    let p = get_project(conn, project_id)?;
    let dir = project_dir(conn, project_id)?;
    let excludes = crate::scan::excludes(conn).map_err(|e| e.to_string())?;
    let mk = |target: Target, ctype: &str, app: &str, desc: String| Plan {
        project_id: p.id.clone(), project_type: p.project_type.clone(), target,
        capture_type: ctype.into(), source_application: app.into(), source_description: desc,
    };
    let project_urls: Vec<String> = {
        let mut s = conn.prepare("SELECT preview_url, health_url, port FROM run_configs WHERE project_id=?1 ORDER BY updated_at DESC").map_err(|e| e.to_string())?;
        let rows = s.query_map([project_id], |r| Ok((r.get::<_, Option<String>>(0)?, r.get::<_, Option<String>>(1)?, r.get::<_, Option<i64>>(2)?))).map_err(|e| e.to_string())?;
        rows.flatten().filter_map(|(pv, h, port)| pv.or(h).or(port.map(|port| format!("http://localhost:{port}/")))).collect()
    };

    // Hints from the caller are honoured only when they point at this project.
    if let Some(u) = hints.url.as_deref().map(str::trim).filter(|u| !u.is_empty()) {
        if !(is_local_url(u) || p.live_url.as_deref() == Some(u)) || u.contains(char::is_whitespace) { return Err("Hint URL must be a localhost URL or the project's live URL".into()); }
        return Ok(mk(Target::Web(u.into()), "browser", "Microsoft Edge (headless)", format!("Page at {u}")));
    }
    if let Some(f) = hints.file.as_deref().filter(|f| !f.trim().is_empty()) {
        let root = dir.canonicalize().map_err(|e| e.to_string())?;
        let path = root.join(f).canonicalize().map_err(|_| "Hint file not found".to_string())?;
        if !path.starts_with(&root) || std::fs::symlink_metadata(&path).map(|m| !m.is_file()).unwrap_or(true) { return Err("Hint file must be a file inside the project folder".into()); }
        let x = ext(&path);
        let rel = path.strip_prefix(&root).unwrap_or(&path).to_string_lossy().to_string();
        if MEDIA_VIDEO.contains(&x.as_str()) { return Ok(mk(Target::Video(path), "video-frame", "ffmpeg", format!("Frame from {rel}"))); }
        if MEDIA_IMAGE.contains(&x.as_str()) { return Ok(mk(Target::Image(path), "generated-image", "", format!("Image {rel}"))); }
        // HTML/SVG/PDF are not accepted: rendered by the browser, repository markup could embed other local files.
        return Err("Hint file must be a video or an image".into());
    }
    let windows = project_windows(conn, &p.id, &dir, &live.terminal_pids);
    if let Some(t) = hints.window_title.as_deref().filter(|t| !t.trim().is_empty()) {
        let w = windows.iter().find(|w| w.title.to_lowercase().contains(&t.to_lowercase())).ok_or("No window with that title belongs to this project")?;
        if w.minimized { return Err(format!("“{}” is minimized; restore it and capture again", w.title)); }
        return Ok(mk(Target::Window(w.hwnd), "application-window", &w.app, format!("Window “{}”", w.title)));
    }

    for u in project_urls.iter().filter(|u| is_local_url(u)) {
        if u.starts_with("http://") && crate::devenv::health(u).is_ok_and(|s| s < 500) {
            return Ok(mk(Target::Web(u.clone()), "browser", "Microsoft Edge (headless)", format!("Running app at {u}")));
        }
    }
    if let Some(w) = windows.iter().filter(|w| !w.minimized).max_by_key(|w| w.area) {
        return Ok(mk(Target::Window(w.hwnd), "application-window", &w.app, format!("Window “{}”", w.title)));
    }
    if let Some(a) = newest_artifact(&dir, &excludes, now()) {
        let rel = a.strip_prefix(&dir).unwrap_or(&a).to_string_lossy().to_string();
        return Ok(if MEDIA_VIDEO.contains(&ext(&a).as_str()) { mk(Target::Video(a), "video-frame", "ffmpeg", format!("Frame from {rel}")) }
            else { mk(Target::Image(a), "generated-image", "", format!("Recent image {rel}")) });
    }
    if let Some(u) = p.live_url.as_deref().filter(|u| u.starts_with("https://") || u.starts_with("http://")) {
        return Ok(mk(Target::Web(u.into()), "browser", "Microsoft Edge (headless)", format!("Deployed site {u}")));
    }
    if let Some(t) = live.terminal_text.as_deref().map(|t| tail_lines(strip_ansi(t).trim_end(), 60)).filter(|t| !t.trim().is_empty()) {
        return Ok(mk(Target::Text { title: format!("{} — terminal output", p.name), body: redact(&t) }, "terminal-output", "Project OS terminal", "Latest terminal output".into()));
    }
    for name in ["README.md", "readme.md", "README.txt", "README"] {
        if let Some(s) = read_plain_file(&dir.join(name), 64 * 1024) {
            let body: String = s.lines().take(70).collect::<Vec<_>>().join("\n");
            return Ok(mk(Target::Text { title: format!("{} — {name}", p.name), body: redact(&body) }, "documentation", "", format!("{name} (fallback: nothing running or recently generated)")));
        }
    }
    Ok(mk(Target::Text { title: format!("{} — project folder", p.name), body: structure(&dir, &excludes) }, "project-structure", "", "Folder layout (fallback: nothing running or recently generated)".into()))
}

/// Reads up to `max` bytes of a regular file. Symlinks (which could point anywhere on the disk) are refused.
fn read_plain_file(path: &Path, max: u64) -> Option<String> {
    if !std::fs::symlink_metadata(path).ok()?.is_file() { return None; }
    let mut buf = Vec::new();
    std::io::Read::read_to_end(&mut std::io::Read::take(std::fs::File::open(path).ok()?, max), &mut buf).ok()?;
    Some(String::from_utf8_lossy(&buf).into_owned())
}


// ---------- windows owned by the project ----------

#[derive(Debug, Clone)]
pub struct Win { pub hwnd: isize, pub title: String, pub app: String, pub area: i64, pub minimized: bool }

/// Visible top-level windows whose process is (a) started from one of this project's terminals, (b) an executable
/// inside the project folder, or (c) the capture application the user named for this project. Nothing else.
fn project_windows(conn: &Connection, project_id: &str, dir: &Path, terminal_pids: &[u32]) -> Vec<Win> {
    let app: Option<String> = crate::projects::get_setting(conn, "preview.apps").ok().flatten()
        .and_then(|s| serde_json::from_str::<std::collections::HashMap<String, String>>(&s).ok()).and_then(|m| m.get(project_id).map(|a| a.trim().to_lowercase()));
    win::windows(dir, terminal_pids, app.as_deref())
}

#[cfg(windows)]
mod win {
    use super::Win;
    use std::{collections::{HashMap, HashSet}, path::Path};
    use windows_sys::core::BOOL;
    use windows_sys::Win32::{Foundation::*, Graphics::Gdi::*, Storage::Xps::PrintWindow, System::{Diagnostics::ToolHelp::*, Threading::*}, UI::WindowsAndMessaging::*};

    fn processes() -> HashMap<u32, (u32, String)> {
        let mut m = HashMap::new();
        unsafe {
            let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if snap == INVALID_HANDLE_VALUE { return m; }
            let mut e: PROCESSENTRY32W = std::mem::zeroed();
            e.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
            let mut ok = Process32FirstW(snap, &mut e);
            while ok != 0 {
                let n = e.szExeFile.iter().position(|&c| c == 0).unwrap_or(e.szExeFile.len());
                m.insert(e.th32ProcessID, (e.th32ParentProcessID, String::from_utf16_lossy(&e.szExeFile[..n])));
                ok = Process32NextW(snap, &mut e);
            }
            CloseHandle(snap);
        }
        m
    }

    fn exe_path(pid: u32) -> Option<String> {
        unsafe {
            let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if h.is_null() { return None; }
            let mut buf = [0u16; 1024];
            let mut len = buf.len() as u32;
            let ok = QueryFullProcessImageNameW(h, 0, buf.as_mut_ptr(), &mut len);
            CloseHandle(h);
            (ok != 0).then(|| String::from_utf16_lossy(&buf[..len as usize]))
        }
    }

    pub fn windows(dir: &Path, terminal_pids: &[u32], app: Option<&str>) -> Vec<Win> {
        let procs = processes();
        let mut allowed: HashSet<u32> = terminal_pids.iter().copied().collect();
        loop { // every descendant of a project terminal
            let before = allowed.len();
            for (pid, (ppid, _)) in &procs { if allowed.contains(ppid) { allowed.insert(*pid); } }
            if allowed.len() == before { break; }
        }
        let root = crate::util::normalize_path(&crate::devenv::plain(dir.canonicalize().unwrap_or(dir.to_path_buf())).to_string_lossy());
        let mut hwnds: Vec<HWND> = Vec::new();
        unsafe extern "system" fn cb(h: HWND, l: LPARAM) -> BOOL { unsafe { (*(l as *mut Vec<HWND>)).push(h); } 1 }
        unsafe { EnumWindows(Some(cb), &mut hwnds as *mut Vec<HWND> as LPARAM); }
        let mut out = Vec::new();
        for h in hwnds {
            unsafe {
                if IsWindowVisible(h) == 0 { continue; }
                let mut pid = 0u32;
                GetWindowThreadProcessId(h, &mut pid);
                if pid == std::process::id() && !allowed.contains(&pid) { // Project OS itself only if it was launched from the project
                    if exe_path(pid).map(|p| !crate::util::normalize_path(&p).starts_with(&format!("{root}\\"))).unwrap_or(true) { continue; }
                }
                let name = procs.get(&pid).map(|p| p.1.clone()).unwrap_or_default();
                let owned = allowed.contains(&pid)
                    || app.is_some_and(|a| name.to_lowercase() == a || name.to_lowercase().trim_end_matches(".exe") == a.trim_end_matches(".exe"))
                    || exe_path(pid).is_some_and(|p| crate::util::normalize_path(&p).starts_with(&format!("{root}\\")));
                if !owned { continue; }
                let mut t = [0u16; 512];
                let n = GetWindowTextW(h, t.as_mut_ptr(), t.len() as i32);
                if n <= 0 { continue; }
                let mut r: RECT = std::mem::zeroed();
                GetWindowRect(h, &mut r);
                let (w, ht) = ((r.right - r.left) as i64, (r.bottom - r.top) as i64);
                let minimized = IsIconic(h) != 0;
                if !minimized && (w < 200 || ht < 150) { continue; }
                out.push(Win { hwnd: h as isize, title: String::from_utf16_lossy(&t[..n as usize]), app: name, area: w * ht, minimized });
            }
        }
        out
    }

    /// Captures one window's own pixels (PrintWindow with full-content rendering), so overlapping windows are not included.
    pub fn capture(hwnd: isize) -> Result<(u32, u32, Vec<u8>), String> {
        unsafe {
            let h = hwnd as HWND;
            if IsWindow(h) == 0 { return Err("The window has closed".into()); }
            if IsIconic(h) != 0 { return Err("The window is minimized; restore it and capture again".into()); }
            let mut r: RECT = std::mem::zeroed();
            GetWindowRect(h, &mut r);
            let (w, ht) = (r.right - r.left, r.bottom - r.top);
            if w <= 0 || ht <= 0 { return Err("The window has no visible area".into()); }
            let screen = GetDC(std::ptr::null_mut());
            let mem = CreateCompatibleDC(screen);
            let bmp = CreateCompatibleBitmap(screen, w, ht);
            let old = SelectObject(mem, bmp as HGDIOBJ);
            let printed = PrintWindow(h, mem, 2 /* PW_RENDERFULLCONTENT */);
            let mut bi: BITMAPINFO = std::mem::zeroed();
            bi.bmiHeader = BITMAPINFOHEADER { biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32, biWidth: w, biHeight: -ht, biPlanes: 1, biBitCount: 32, biCompression: BI_RGB, ..std::mem::zeroed() };
            let mut px = vec![0u8; (w * ht * 4) as usize];
            let lines = GetDIBits(mem, bmp, 0, ht as u32, px.as_mut_ptr().cast(), &mut bi, DIB_RGB_COLORS);
            SelectObject(mem, old);
            DeleteObject(bmp as HGDIOBJ);
            DeleteDC(mem);
            ReleaseDC(std::ptr::null_mut(), screen);
            if printed == 0 || lines == 0 { return Err("Windows could not render this window".into()); }
            for c in px.chunks_exact_mut(4) { c.swap(0, 2); c[3] = 255; } // BGRA → RGBA, opaque
            Ok((w as u32, ht as u32, px))
        }
    }
}

#[cfg(not(windows))]
mod win {
    use super::Win;
    pub fn windows(_: &std::path::Path, _: &[u32], _: Option<&str>) -> Vec<Win> { Vec::new() }
    pub fn capture(_: isize) -> Result<(u32, u32, Vec<u8>), String> { Err("Window capture is only supported on Windows".into()) }
}

// ---------- capturing ----------

fn find_browser() -> Option<PathBuf> {
    let mut c = Vec::new();
    for var in ["ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"] {
        if let Some(base) = std::env::var_os(var) {
            c.push(PathBuf::from(&base).join(r"Microsoft\Edge\Application\msedge.exe"));
            c.push(PathBuf::from(&base).join(r"Google\Chrome\Application\chrome.exe"));
        }
    }
    c.into_iter().find(|p| p.is_file())
}

/// Runs a capture tool with a hard timeout; the whole process tree is killed if it overruns.
fn run_with_timeout(mut cmd: std::process::Command, secs: u64, what: &str) -> R<()> {
    cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    #[cfg(windows)] { use std::os::windows::process::CommandExt; cmd.creation_flags(0x0800_0000); }
    let mut child = cmd.spawn().map_err(|e| format!("Could not start {what}: {e}"))?;
    let start = Instant::now();
    loop {
        if let Some(st) = child.try_wait().map_err(|e| e.to_string())? { return if st.success() { Ok(()) } else { Err(format!("{what} failed (exit {})", st.code().unwrap_or(-1))) }; }
        if start.elapsed() > Duration::from_secs(secs) {
            let _ = quiet_command("taskkill").args(["/T", "/F", "/PID", &child.id().to_string()]).output();
            let _ = child.kill();
            return Err(format!("{what} timed out after {secs} s"));
        }
        std::thread::sleep(Duration::from_millis(150));
    }
}

fn edge_screenshot(url: &str, out: &Path, work: &Path) -> R<()> {
    let browser = find_browser().ok_or("Web captures need Microsoft Edge or Google Chrome, and neither was found")?;
    let profile = work.join("profile");
    let mut cmd = std::process::Command::new(&browser);
    // A throwaway profile: no cookies, history or sign-ins from the user's own browser are used.
    cmd.args(["--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--hide-scrollbars", "--mute-audio",
        "--window-size=1440,900", "--virtual-time-budget=4000"])
        .arg(format!("--user-data-dir={}", profile.display())).arg(format!("--screenshot={}", out.display())).arg(url);
    let r = run_with_timeout(cmd, 30, "the headless browser");
    let _ = std::fs::remove_dir_all(&profile); // best effort: a locked temp profile is harmless and removed with `work`
    r?;
    if !out.is_file() { return Err("The browser did not produce a screenshot".into()); }
    Ok(())
}

fn ffmpeg() -> Option<PathBuf> { crate::terminal::which("ffmpeg") }

fn video_frame(src: &Path, out: &Path) -> R<()> {
    let ff = ffmpeg().ok_or("Video previews need ffmpeg on PATH (winget install Gyan.FFmpeg)")?;
    for at in ["1", "0"] { // a clip shorter than 1 s has no frame at 1 s
        let mut c = std::process::Command::new(&ff);
        c.args(["-y", "-loglevel", "error", "-protocol_whitelist", "file", "-ss", at, "-i"]).arg(src).args(["-frames:v", "1", "-vf", "scale='min(1600,iw)':-2"]).arg(out);
        if run_with_timeout(c, 30, "ffmpeg").is_ok() && out.is_file() { return Ok(()); }
    }
    Err("ffmpeg could not read a frame from this video".into())
}

fn image_to_png(src: &Path, out: &Path) -> R<()> {
    if ext(src) == "png" { std::fs::copy(src, out).map_err(|e| e.to_string())?; return Ok(()); }
    let ff = ffmpeg().ok_or("Previews of non-PNG images need ffmpeg on PATH")?;
    let mut c = std::process::Command::new(&ff);
    c.args(["-y", "-loglevel", "error", "-protocol_whitelist", "file", "-i"]).arg(src).args(["-frames:v", "1", "-vf", "scale='min(1600,iw)':-2"]).arg(out);
    run_with_timeout(c, 30, "ffmpeg")
}

fn esc(s: &str) -> String { s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;") }

fn text_html(title: &str, body: &str) -> String {
    format!(r#"<!doctype html><meta charset="utf-8"><body style="margin:0;background:#101318;color:#d7dce4;font:15px/1.5 Consolas,'Cascadia Mono',monospace">
<div style="padding:14px 22px;background:#181c23;border-bottom:1px solid #262c36;font:600 14px 'Segoe UI',sans-serif;color:#9aa4b2">{}</div>
<pre style="margin:0;padding:18px 22px;white-space:pre-wrap;word-break:break-word">{}</pre></body>"#, esc(title), esc(body))
}

pub fn read_png(path: &Path) -> R<(u32, u32, Vec<u8>)> {
    let mut dec = png::Decoder::new(std::io::BufReader::new(std::fs::File::open(path).map_err(|e| e.to_string())?));
    dec.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16); // palette/16-bit → 8-bit
    let mut reader = dec.read_info().map_err(|e| format!("Not a valid PNG: {e}"))?;
    let (iw, ih) = (reader.info().width as u64, reader.info().height as u64);
    if iw * ih > 64_000_000 { return Err(format!("Image is too large to preview ({iw}×{ih})")); } // checked before allocating
    let mut buf = vec![0; reader.output_buffer_size()];
    let info = reader.next_frame(&mut buf).map_err(|e| format!("Not a valid PNG: {e}"))?;
    buf.truncate(info.buffer_size());
    let (w, h) = (info.width, info.height);
    let rgba = match (info.color_type, info.bit_depth) {
        (png::ColorType::Rgba, png::BitDepth::Eight) => buf,
        (png::ColorType::Rgb, png::BitDepth::Eight) => buf.chunks_exact(3).flat_map(|c| [c[0], c[1], c[2], 255]).collect(),
        (png::ColorType::Grayscale, png::BitDepth::Eight) => buf.iter().flat_map(|&g| [g, g, g, 255]).collect(),
        (png::ColorType::GrayscaleAlpha, png::BitDepth::Eight) => buf.chunks_exact(2).flat_map(|c| [c[0], c[0], c[0], c[1]]).collect(),
        _ => return Err("Unsupported PNG format (only 8-bit images can be previewed)".into()),
    };
    Ok((w, h, rgba))
}

pub fn write_png(path: &Path, w: u32, h: u32, rgba: &[u8]) -> R<()> {
    let f = std::io::BufWriter::new(std::fs::File::create(path).map_err(|e| e.to_string())?);
    let mut enc = png::Encoder::new(f, w, h);
    enc.set_color(png::ColorType::Rgba);
    enc.set_depth(png::BitDepth::Eight);
    enc.write_header().and_then(|mut wr| wr.write_image_data(rgba)).map_err(|e| e.to_string())
}

/// An image is rejected when it is tiny or a single flat colour (a blank page, a black window, a failed render).
pub fn validate(w: u32, h: u32, rgba: &[u8]) -> R<()> {
    if w < 64 || h < 64 { return Err(format!("Captured image is too small ({w}×{h})")); }
    let first = &rgba[0..3];
    // Every pixel is checked: a real page can be almost empty (e.g. a short line of text on white).
    let distinct = rgba.chunks_exact(4).any(|p| p[..3].iter().zip(first).any(|(a, b)| a.abs_diff(*b) > 6));
    if !distinct { return Err("Captured image is blank (a single colour)".into()); }
    Ok(())
}

/// Box-filter downscale to `THUMB_WIDTH` wide.
pub fn thumbnail(w: u32, h: u32, rgba: &[u8]) -> (u32, u32, Vec<u8>) {
    if w <= THUMB_WIDTH { return (w, h, rgba.to_vec()); }
    let tw = THUMB_WIDTH;
    let th = ((h as u64 * tw as u64) / w as u64).max(1) as u32;
    let mut out = vec![0u8; (tw * th * 4) as usize];
    for ty in 0..th {
        let (y0, y1) = ((ty as u64 * h as u64 / th as u64) as u32, (((ty + 1) as u64 * h as u64 / th as u64) as u32).max(ty * h / th + 1));
        for tx in 0..tw {
            let (x0, x1) = ((tx as u64 * w as u64 / tw as u64) as u32, (((tx + 1) as u64 * w as u64 / tw as u64) as u32).max(tx * w / tw + 1));
            let mut acc = [0u64; 4];
            let mut n = 0u64;
            for y in y0..y1.min(h) { for x in x0..x1.min(w) { let i = ((y * w + x) * 4) as usize; for c in 0..4 { acc[c] += rgba[i + c] as u64; } n += 1; } }
            let o = ((ty * tw + tx) * 4) as usize;
            for c in 0..4 { out[o + c] = (acc[c] / n.max(1)) as u8; }
        }
    }
    (tw, th, out)
}

/// Performs the capture described by `plan` and writes `<id>.png` + `<id>.thumb.png` into `folder`. No DB access.
pub fn execute(plan: &Plan, folder: &Path, id: &str) -> R<(PathBuf, PathBuf)> {
    std::fs::create_dir_all(folder).map_err(|e| e.to_string())?;
    let work = std::env::temp_dir().join(format!("projos-capture-{id}"));
    std::fs::create_dir_all(&work).map_err(|e| e.to_string())?;
    let raw = work.join("raw.png");
    let result = (|| -> R<(PathBuf, PathBuf)> {
        match &plan.target {
            Target::Web(u) => edge_screenshot(u, &raw, &work)?,
            Target::Text { title, body } => {
                let html = work.join("preview.html");
                std::fs::write(&html, text_html(title, body)).map_err(|e| e.to_string())?;
                edge_screenshot(&format!("file:///{}", html.to_string_lossy().replace('\\', "/")), &raw, &work)?
            }
            Target::Video(p) => video_frame(p, &raw)?,
            Target::Image(p) => image_to_png(p, &raw)?,
            Target::Window(h) => { let (w, ht, px) = win::capture(*h)?; write_png(&raw, w, ht, &px)?; }
        }
        let (w, h, px) = read_png(&raw)?;
        validate(w, h, &px)?;
        let (file, thumb) = (folder.join(format!("{id}.png")), folder.join(format!("{id}.thumb.png")));
        write_png(&file, w, h, &px)?;
        let (tw, th, tp) = thumbnail(w, h, &px);
        write_png(&thumb, tw, th, &tp)?;
        Ok((file, thumb))
    })();
    // A killed browser can hold its profile files for a moment: retry, and sweep what earlier runs could not remove.
    for _ in 0..5 { if std::fs::remove_dir_all(&work).is_ok() || !work.exists() { break; } std::thread::sleep(Duration::from_millis(400)); }
    sweep_stale(&std::env::temp_dir(), "projos-capture-", Duration::from_secs(3600));
    result
}

/// Removes `<prefix>*` folders in `dir` last modified at least `min_age` ago (leftovers of captures that were killed or crashed).
/// Only folders with this app's own prefix; a capture in progress is far younger than the limit.
fn sweep_stale(dir: &Path, prefix: &str, min_age: Duration) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        let old = e.metadata().and_then(|m| m.modified()).map(|t| t.elapsed().unwrap_or_default() >= min_age).unwrap_or(false);
        if e.file_type().is_ok_and(|t| t.is_dir()) && e.file_name().to_string_lossy().starts_with(prefix) && old { let _ = std::fs::remove_dir_all(e.path()); }
    }
}

// ---------- persistence ----------

const COLS: &str = "id,project_id,captured_at,project_type,capture_type,source_application,source_description,file_path,thumbnail_path,is_valid,error,trigger";

fn read_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<Capture> {
    Ok(Capture { id: r.get(0)?, project_id: r.get(1)?, captured_at: r.get(2)?, project_type: r.get(3)?, capture_type: r.get(4)?, source_application: r.get(5)?,
        source_description: r.get(6)?, file_path: r.get(7)?, thumbnail_path: r.get(8)?, is_valid: r.get::<_, i64>(9)? == 1, error: r.get(10)?, trigger: r.get(11)? })
}

/// Records the outcome and trims history. Files are only ever deleted from inside `previews_root`.
pub fn record(conn: &Connection, previews_root: &Path, plan: &Plan, id: &str, trigger: &str, outcome: Result<(PathBuf, PathBuf), String>) -> R<Capture> {
    let (file, thumb, err) = match &outcome { Ok((f, t)) => (Some(f.to_string_lossy().to_string()), Some(t.to_string_lossy().to_string()), None), Err(e) => (None, None, Some(e.clone())) };
    conn.execute(&format!("INSERT INTO preview_captures({COLS}) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)"),
        params![id, plan.project_id, now(), plan.project_type, plan.capture_type, plan.source_application, plan.source_description, file, thumb, outcome.is_ok() as i64, err, trigger])
        .map_err(|e| e.to_string())?;
    let kind = if outcome.is_ok() { "preview.captured" } else { "preview.capture_failed" };
    crate::automation::audit(conn, trigger, kind, &plan.project_id, &format!("{}: {}", plan.capture_type, err.as_deref().unwrap_or(&plan.source_description)))?;
    prune(conn, previews_root, &plan.project_id)?;
    conn.query_row(&format!("SELECT {COLS} FROM preview_captures WHERE id=?1"), [id], read_row).map_err(|e| e.to_string())
}

fn prune(conn: &Connection, root: &Path, project_id: &str) -> R<()> { prune_keep(conn, root, project_id, KEEP_VALID) }

/// Keeps the newest `keep_valid` valid captures (and the newest failures) of a project; older files are removed from inside `root` only.
pub fn prune_keep(conn: &Connection, root: &Path, project_id: &str, keep_valid: usize) -> R<()> {
    for (valid, keep) in [(1, keep_valid), (0, KEEP_FAILED)] {
        let old: Vec<(String, Option<String>, Option<String>)> = {
            let mut s = conn.prepare("SELECT id,file_path,thumbnail_path FROM preview_captures WHERE project_id=?1 AND is_valid=?2 ORDER BY captured_at DESC, rowid DESC LIMIT -1 OFFSET ?3").map_err(|e| e.to_string())?;
            let rows = s.query_map(params![project_id, valid, keep as i64], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).map_err(|e| e.to_string())?;
            rows.collect::<rusqlite::Result<_>>().map_err(|e| e.to_string())?
        };
        for (id, f, t) in old {
            for p in [f, t].into_iter().flatten().map(PathBuf::from) { if p.starts_with(root) { let _ = std::fs::remove_file(p); } } // already gone is fine
            conn.execute("DELETE FROM preview_captures WHERE id=?1", [&id]).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

pub fn history(conn: &Connection, project_id: &str) -> R<Vec<Capture>> {
    let mut s = conn.prepare(&format!("SELECT {COLS} FROM preview_captures WHERE project_id=?1 ORDER BY captured_at DESC, rowid DESC")).map_err(|e| e.to_string())?;
    let rows = s.query_map([project_id], read_row).map_err(|e| e.to_string())?;
    rows.collect::<rusqlite::Result<_>>().map_err(|e| e.to_string())
}

/// The newest valid capture of every project (for project cards).
pub fn latest_valid(conn: &Connection) -> R<Vec<Capture>> {
    let mut s = conn.prepare(&format!("SELECT {COLS} FROM preview_captures c WHERE is_valid=1 AND rowid=(SELECT rowid FROM preview_captures WHERE project_id=c.project_id AND is_valid=1 ORDER BY captured_at DESC, rowid DESC LIMIT 1)")).map_err(|e| e.to_string())?;
    let rows = s.query_map([], read_row).map_err(|e| e.to_string())?;
    rows.collect::<rusqlite::Result<_>>().map_err(|e| e.to_string())
}

/// The image as a data URL. Only files recorded in the table and inside `root` are read.
pub fn image_data_url(conn: &Connection, root: &Path, id: &str, thumb: bool) -> R<String> {
    let c = conn.query_row(&format!("SELECT {COLS} FROM preview_captures WHERE id=?1"), [id], read_row).optional().map_err(|e| e.to_string())?.ok_or("Preview not found")?;
    let p = PathBuf::from(if thumb { c.thumbnail_path } else { c.file_path }.ok_or("This capture has no image")?);
    if !p.starts_with(root) { return Err("Preview file is outside the preview folder".into()); }
    let bytes = std::fs::read(&p).map_err(|_| "The preview image file is missing".to_string())?;
    Ok(format!("data:image/png;base64,{}", base64(&bytes)))
}

pub fn base64(b: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut s = String::with_capacity(b.len().div_ceil(3) * 4);
    for c in b.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for i in 0..4 { s.push(if i <= c.len() { T[(n >> (18 - 6 * i) & 63) as usize] as char } else { '=' }); }
    }
    s
}

/// Plan → capture → record, for callers without a UI lock to release (CLI, background trigger with its own connection).
pub fn capture_now(conn: &Connection, previews_root: &Path, project_id: &str, hints: &Hints, live: &Live, trigger: &str) -> R<Capture> {
    let _busy = Busy::take(project_id)?;
    let plan = plan(conn, project_id, hints, live)?;
    let id = uuid::Uuid::new_v4().to_string();
    let outcome = execute(&plan, &previews_root.join(project_id), &id);
    record(conn, previews_root, &plan, &id, trigger, outcome)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::memory;
    use crate::projects::{create_project, tests_input};

    fn project_in(dir: &Path) -> (Connection, String) {
        let c = memory();
        let mut i = tests_input("Cap"); i.path = Some(dir.to_string_lossy().into());
        let p = create_project(&c, &i).unwrap();
        (c, p.id)
    }
    fn tmp(tag: &str) -> PathBuf { let d = std::env::temp_dir().join(format!("projos-cap-{tag}-{}", uuid::Uuid::new_v4())); std::fs::create_dir_all(&d).unwrap(); d }

    #[test]
    fn fallback_order_readme_then_structure_and_artifacts_win() {
        let dir = tmp("plan");
        let (c, id) = project_in(&dir);
        std::fs::create_dir_all(dir.join("src")).unwrap();
        let p = plan(&c, &id, &Hints::default(), &Live::default()).unwrap();
        assert_eq!(p.capture_type, "project-structure");
        assert!(matches!(&p.target, Target::Text { body, .. } if body.contains("▸ src/")));
        std::fs::write(dir.join("README.md"), "# Cap\napi_key = abc123\nhello").unwrap();
        let p = plan(&c, &id, &Hints::default(), &Live::default()).unwrap();
        assert_eq!(p.capture_type, "documentation");
        assert!(matches!(&p.target, Target::Text { body, .. } if !body.contains("abc123") && body.contains("hello")));
        let live = Live { terminal_pids: vec![], terminal_text: Some("\x1b[32mok\x1b[0m built in 2s\r\n".into()) };
        assert_eq!(plan(&c, &id, &Hints::default(), &live).unwrap().capture_type, "terminal-output");
        // a recent generated video beats README and terminal text; dependency folders and tiny files are ignored
        std::fs::create_dir_all(dir.join("node_modules/x")).unwrap();
        std::fs::write(dir.join("node_modules/x/big.mp4"), vec![1u8; 30_000]).unwrap();
        std::fs::write(dir.join("icon.png"), vec![1u8; 500]).unwrap();
        assert_eq!(plan(&c, &id, &Hints::default(), &live).unwrap().capture_type, "terminal-output");
        std::fs::create_dir_all(dir.join("renders")).unwrap();
        std::fs::write(dir.join("renders/final.mp4"), vec![1u8; 30_000]).unwrap();
        let p = plan(&c, &id, &Hints::default(), &live).unwrap();
        assert_eq!((p.capture_type.as_str(), p.target.clone()), ("video-frame", Target::Video(dir.join("renders").join("final.mp4"))));
    }

    #[test]
    fn hints_must_point_at_the_project() {
        let dir = tmp("hints");
        let (c, id) = project_in(&dir);
        let h = |url: &str| Hints { url: Some(url.into()), ..Default::default() };
        assert!(plan(&c, &id, &h("http://localhost:5173/"), &Live::default()).is_ok());
        assert!(plan(&c, &id, &h("https://evil.example/"), &Live::default()).is_err());
        assert!(plan(&c, &id, &h("http://localhost@evil.example/"), &Live::default()).is_err());
        assert!(plan(&c, &id, &Hints { file: Some("../outside.png".into()), ..Default::default() }, &Live::default()).is_err());
        std::fs::write(dir.join("shot.png"), b"x").unwrap();
        assert_eq!(plan(&c, &id, &Hints { file: Some("shot.png".into()), ..Default::default() }, &Live::default()).unwrap().capture_type, "generated-image");
        assert!(plan(&c, &id, &Hints { file: Some("README.exe".into()), ..Default::default() }, &Live::default()).is_err());
        std::fs::write(dir.join("page.html"), "<iframe src='file:///C:/Windows/win.ini'>").unwrap();
        assert!(plan(&c, &id, &Hints { file: Some("page.html".into()), ..Default::default() }, &Live::default()).unwrap_err().contains("video or an image"));
    }

    #[test]
    fn huge_png_is_refused_before_allocating() {
        let dir = tmp("huge");
        let f = dir.join("huge.png");
        {
            let mut enc = png::Encoder::new(std::fs::File::create(&f).unwrap(), 60_000, 60_000);
            enc.set_color(png::ColorType::Rgba);
            let _ = enc.write_header(); // header only: claims 3.6 gigapixels
        }
        assert!(read_png(&f).is_err()); // refused by the decoder limit or our own dimension check, never allocated
        assert_eq!(read_plain_file(&dir.join("missing"), 10), None);
        std::fs::write(dir.join("r.md"), "x".repeat(100)).unwrap();
        assert_eq!(read_plain_file(&dir.join("r.md"), 10).unwrap().len(), 10);
    }

    #[test]
    fn stale_capture_folders_are_swept_but_other_folders_and_fresh_ones_stay() {
        let base = tmp("sweep");
        for n in ["projos-capture-a", "other-folder"] { std::fs::create_dir_all(base.join(n).join("profile")).unwrap(); }
        std::fs::write(base.join("projos-capture-file"), b"x").unwrap();
        sweep_stale(&base, "projos-capture-", Duration::from_secs(3600));
        assert!(base.join("projos-capture-a").exists(), "a capture in progress is younger than the limit");
        sweep_stale(&base, "projos-capture-", Duration::ZERO);
        assert!(!base.join("projos-capture-a").exists());
        assert!(base.join("other-folder").exists() && base.join("projos-capture-file").exists(), "only this app's folders are removed");
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn redaction_and_ansi() {
        assert_eq!(redact("TOKEN=abc"), "TOKEN= ••••••");
        assert_eq!(redact("use ghp_0123456789abcdefXYZ now"), "use [redacted] now");
        assert_eq!(redact("plain line"), "plain line");
        // names that do not say "token", quoted values, other providers, key blocks and URL credentials
        assert_eq!(redact("OPENAI_KEY=sk-abcdefghijklmnopqrstuv"), "OPENAI_KEY= ••••••");
        assert_eq!(redact("AWS_ACCESS_KEY_ID=AKIAABCDEFGHIJKLMNOP"), "AWS_ACCESS_KEY_ID= ••••••");
        assert_eq!(redact(r#"const k = "sk-abcdefghijklmnopqrstuvwxyz";"#), r#"const k = "[redacted]";"#);
        assert_eq!(redact("export FOO=sk_live_abcdefghijklmnop done"), "export FOO=[redacted] done");
        assert_eq!(redact("use npm_abcdefghijklmnopqrstuvwxyz0123456789 now"), "use [redacted] now");
        assert_eq!(redact("npm_config_cache is fine"), "npm_config_cache is fine", "short words with the prefix are left alone");
        assert_eq!(redact("a\n-----BEGIN RSA PRIVATE KEY-----\nMIIEabc\ndef\n-----END RSA PRIVATE KEY-----\nb"), "a\n[private key hidden]\nb");
        assert_eq!(redact("clone postgres://admin:hunter2@db.local:5432/app now"), "clone postgres://••••••@db.local:5432/app now");
        assert_eq!(redact("see https://example.com/a@b and https://user@host/x"), "see https://example.com/a@b and https://user@host/x", "no password, nothing to hide");
        assert_eq!(strip_ansi("\x1b[1;32mgreen\x1b[0m\r\n\x1b]0;title\x07x"), "green\nx");
    }

    #[test]
    fn image_validation_thumbnail_base64() {
        let flat = vec![200u8; 100 * 100 * 4];
        assert!(validate(100, 100, &flat).unwrap_err().contains("blank"));
        assert!(validate(10, 10, &vec![0u8; 400]).is_err());
        let mut img = flat.clone(); img[4 * 5051] = 0; // one dark pixel, like a tiny word on a white page
        assert!(validate(100, 100, &img).is_ok());
        let big: Vec<u8> = (0..1000 * 500).flat_map(|i| [(i % 251) as u8, 0, 0, 255]).collect();
        let (w, h, px) = thumbnail(1000, 500, &big);
        assert_eq!((w, h, px.len()), (480, 240, 480 * 240 * 4));
        assert_eq!((base64(b"Man"), base64(b"Ma"), base64(b"M")), ("TWFu".into(), "TWE=".into(), "TQ==".into()));
    }

    #[test]
    fn failed_capture_never_replaces_latest_valid_and_history_is_pruned() {
        let dir = tmp("rec");
        let root = tmp("root");
        let (c, id) = project_in(&dir);
        let plan = plan(&c, &id, &Hints::default(), &Live::default()).unwrap();
        let folder = root.join(&id);
        std::fs::create_dir_all(&folder).unwrap();
        let mut ok_ids = vec![];
        for n in 0..(KEEP_VALID + 2) {
            let (f, t) = (folder.join(format!("{n}.png")), folder.join(format!("{n}.thumb.png")));
            std::fs::write(&f, b"x").unwrap(); std::fs::write(&t, b"x").unwrap();
            ok_ids.push(record(&c, &root, &plan, &format!("ok{n}"), "manual", Ok((f, t))).unwrap().id);
        }
        let failed = record(&c, &root, &plan, "bad", "manual", Err("timed out".into())).unwrap();
        assert!(!failed.is_valid && failed.error.as_deref() == Some("timed out"));
        let latest = latest_valid(&c).unwrap();
        assert_eq!(latest.len(), 1);
        assert_eq!(latest[0].id, *ok_ids.last().unwrap());
        assert_eq!(history(&c, &id).unwrap().iter().filter(|x| x.is_valid).count(), KEEP_VALID);
        assert!(!folder.join("0.png").exists() && folder.join(format!("{}.png", KEEP_VALID + 1)).exists());
        assert!(image_data_url(&c, &root, "ok13", true).unwrap().starts_with("data:image/png;base64,"));
        drop(Busy::take(&id).unwrap());
        assert!(Busy::take(&id).is_ok()); // released on drop
        let _held = Busy::take(&id).unwrap();
        assert!(Busy::take(&id).is_err());
    }

    /// Real capture: serves a page on localhost and screenshots it with headless Edge. Run with `--ignored`.
    #[test]
    #[ignore]
    fn real_web_capture() {
        use std::io::{Read, Write};
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        std::thread::spawn(move || for s in l.incoming().flatten().take(20) {
            let mut s = s; let mut b = [0u8; 2048]; let _ = s.read(&mut b);
            let _ = s.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nConnection: close\r\n\r\n<body style='background:#234;color:#fff;font:48px sans-serif'><h1>Live app</h1><p>real content</p></body>");
        });
        let dir = tmp("web");
        let (c, id) = project_in(&dir);
        let root = tmp("webroot");
        let cap = capture_now(&c, &root, &id, &Hints { url: Some(format!("http://localhost:{port}/")), ..Default::default() }, &Live::default(), "manual").unwrap();
        assert!(cap.is_valid, "{:?}", cap.error);
        let (w, h, _) = read_png(Path::new(cap.file_path.as_ref().unwrap())).unwrap();
        assert!(w >= 1000 && h >= 600, "{w}x{h}");
        eprintln!("captured {}", cap.file_path.unwrap());
    }

    /// Real capture: a window started from a "project terminal" (its pid), then README text rendered by Edge. Run with `--ignored`.
    #[test]
    #[ignore]
    fn real_window_and_text_capture() {
        let dir = tmp("win");
        let (c, id) = project_in(&dir);
        let root = tmp("winroot");
        let mut child = std::process::Command::new(r"C:\Windows\System32\charmap.exe").spawn().unwrap();
        std::thread::sleep(Duration::from_secs(2));
        let live = Live { terminal_pids: vec![child.id()], terminal_text: None };
        let cap = capture_now(&c, &root, &id, &Hints::default(), &live, "manual");
        let _ = child.kill();
        let cap = cap.unwrap();
        assert_eq!(cap.capture_type, "application-window");
        assert!(cap.is_valid, "{:?}", cap.error);
        eprintln!("window {}", cap.file_path.unwrap());
        std::fs::write(dir.join("README.md"), "# Demo\nA real readme line.\nSECRET_KEY=hunter2").unwrap();
        let cap = capture_now(&c, &root, &id, &Hints::default(), &Live::default(), "manual").unwrap();
        assert_eq!(cap.capture_type, "documentation");
        assert!(cap.is_valid, "{:?}", cap.error);
        eprintln!("text {}", cap.file_path.unwrap());
    }

    /// Real capture: a generated test video → ffmpeg frame. Run with `--ignored` (needs ffmpeg).
    #[test]
    #[ignore]
    fn real_video_capture() {
        let dir = tmp("vid");
        let ff = ffmpeg().expect("ffmpeg on PATH");
        let st = std::process::Command::new(ff).args(["-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=duration=3:size=640x360:rate=25"]).arg(dir.join("render.mp4")).status().unwrap();
        assert!(st.success());
        let (c, id) = project_in(&dir);
        let root = tmp("vidroot");
        let cap = capture_now(&c, &root, &id, &Hints::default(), &Live::default(), "manual").unwrap();
        assert_eq!(cap.capture_type, "video-frame");
        assert!(cap.is_valid, "{:?}", cap.error);
    }
}
