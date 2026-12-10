//! TerminalManager: real PTY (Windows ConPTY via portable-pty) sessions owned by the backend, so they keep running
//! while pages change or the window is hidden. Output is streamed as `term-data` events and kept in a bounded buffer
//! so a re-mounted view can replay it. Programs are resolved to absolute paths; nothing is run through a shell string
//! except `.cmd`/`.bat` launchers, whose arguments are refused if cmd.exe would interpret them.
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use rusqlite::{params, Connection};
use serde::Serialize;
use std::{collections::HashMap, io::{Read, Write}, path::{Path, PathBuf}, sync::{Arc, Mutex}};
use tauri::{AppHandle, Emitter};

type R<T> = Result<T, String>;
const BUFFER_CAP: usize = 512 * 1024;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TermInfo {
    pub id: String, pub project_id: Option<String>, pub kind: String, pub title: String, pub cwd: String,
    pub pid: Option<u32>, pub running: bool, pub exit_code: Option<i64>, pub started_at: i64,
}

#[derive(Clone, Serialize)]
struct DataEvent { id: String, seq: u64, data: String }

struct Output { bytes: Vec<u8>, seq: u64 }

struct Term {
    info: Arc<Mutex<TermInfo>>, writer: Box<dyn Write + Send>, master: Box<dyn MasterPty + Send>,
    killer: Box<dyn ChildKiller + Send + Sync>, out: Arc<Mutex<Output>>,
}

#[derive(Default)]
pub struct Terminals(Mutex<HashMap<String, Term>>);

/// What to run. `program` must already be an absolute path (see `resolve_program`).
#[derive(Debug, Clone)]
pub struct Spawn { pub program: PathBuf, pub args: Vec<String>, pub cwd: PathBuf, pub env: Vec<(String, String)>, pub title: String, pub kind: String, pub project_id: Option<String> }

/// Characters cmd.exe interprets even inside an argument; refused when a `.cmd`/`.bat` launcher is involved.
pub fn cmd_safe(s: &str) -> bool { !s.contains(['"', '%', '^', '&', '|', '<', '>', '\n', '\r', '!']) }

/// Finds `name` (with Windows executable extensions) on PATH, only in absolute directories, never the current folder.
pub fn which(name: &str) -> Option<PathBuf> {
    let p = Path::new(name);
    if p.is_absolute() { return p.is_file().then(|| p.to_path_buf()); }
    let exts: &[&str] = if p.extension().is_some() { &[""] } else { &[".exe", ".cmd", ".bat", ""] };
    std::env::split_paths(&std::env::var_os("PATH")?).filter(|d| d.is_absolute())
        .find_map(|d| exts.iter().map(|x| d.join(format!("{name}{x}"))).find(|f| f.is_file()))
}

/// Resolves the built-in shells by id; anything else must be found on PATH.
pub fn resolve_program(name: &str) -> R<PathBuf> {
    let sys = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into());
    let builtin = match name {
        "powershell" => Some(PathBuf::from(&sys).join("System32\\WindowsPowerShell\\v1.0\\powershell.exe")),
        "cmd" => Some(std::env::var("ComSpec").map(PathBuf::from).unwrap_or_else(|_| PathBuf::from(&sys).join("System32\\cmd.exe"))),
        _ => None,
    };
    if let Some(b) = builtin { return if b.is_file() { Ok(b) } else { Err(format!("{name} was not found at {}", b.display())) }; }
    which(name).ok_or_else(|| format!("Could not find `{name}` on PATH"))
}

/// Turns a resolved program + args into the actual argv; `.cmd`/`.bat` go through cmd.exe /C with checked arguments.
pub fn argv(program: &Path, args: &[String]) -> R<(PathBuf, Vec<String>)> {
    let ext = program.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    if ext == "cmd" || ext == "bat" {
        let p = program.to_string_lossy().to_string();
        if !cmd_safe(&p) || !args.iter().all(|a| cmd_safe(a)) { return Err("This command contains characters (\" % ^ & | < > !) that cannot be passed safely to a .cmd launcher".into()); }
        let mut v = vec!["/D".to_string(), "/C".to_string(), p];
        v.extend(args.iter().cloned());
        return Ok((resolve_program("cmd")?, v));
    }
    Ok((program.to_path_buf(), args.to_vec()))
}

/// Appends `chunk` to the bounded buffer and returns the text that is complete UTF-8 (a split character is carried over).
fn take_utf8(carry: &mut Vec<u8>, chunk: &[u8]) -> String {
    carry.extend_from_slice(chunk);
    let valid = match std::str::from_utf8(carry) { Ok(_) => carry.len(), Err(e) if e.error_len().is_none() => e.valid_up_to(), Err(_) => carry.len() };
    let text = String::from_utf8_lossy(&carry[..valid]).into_owned();
    carry.drain(..valid);
    text
}

/// Kills a process and everything it started (a dev server's node children included).
pub fn kill_tree(pid: Option<u32>) {
    #[cfg(windows)]
    if let Some(pid) = pid { let _ = crate::util::quiet_command("taskkill").args(["/T", "/F", "/PID", &pid.to_string()]).status(); }
    #[cfg(not(windows))]
    let _ = pid;
}

impl Terminals {
    pub fn spawn(&self, app: &AppHandle, db_path: PathBuf, conn: &Connection, s: Spawn, rows: u16, cols: u16) -> R<TermInfo> {
        if !s.cwd.is_dir() { return Err(format!("Working folder does not exist: {}", s.cwd.display())); }
        let (program, args) = argv(&s.program, &s.args)?;
        let pair = native_pty_system().openpty(PtySize { rows: rows.max(5), cols: cols.max(20), pixel_width: 0, pixel_height: 0 }).map_err(|e| format!("Could not open a terminal: {e}"))?;
        let mut cmd = CommandBuilder::new(&program);
        cmd.args(&args);
        cmd.cwd(&s.cwd);
        for (k, v) in &s.env { cmd.env(k, v); }
        // A .cmd launcher (npm.cmd → node) would otherwise run a node.exe/node.cmd planted in the repo folder before PATH.
        if program != s.program { cmd.env("NoDefaultCurrentDirectoryInExePath", "1"); }
        let mut child = pair.slave.spawn_command(cmd).map_err(|e| format!("Could not start {}: {e}", program.display()))?;
        drop(pair.slave);
        let id = uuid::Uuid::new_v4().to_string();
        let info = TermInfo { id: id.clone(), project_id: s.project_id.clone(), kind: s.kind.clone(), title: s.title.clone(), cwd: s.cwd.to_string_lossy().into(),
            pid: child.process_id(), running: true, exit_code: None, started_at: crate::util::now() };
        // The process is already running: if the log or the pipes cannot be set up, stop it instead of leaving it unmanaged and invisible.
        let setup = (|| -> R<_> {
            conn.execute("INSERT INTO terminal_log(id,project_id,kind,title,cwd,pid,started_at) VALUES(?1,?2,?3,?4,?5,?6,?7)",
                params![info.id, info.project_id, info.kind, info.title, info.cwd, info.pid, info.started_at]).map_err(|e| e.to_string())?;
            Ok((pair.master.try_clone_reader().map_err(|e| e.to_string())?, pair.master.take_writer().map_err(|e| e.to_string())?))
        })();
        let (mut reader, writer) = match setup { Ok(x) => x, Err(err) => { kill_tree(info.pid); let _ = child.kill(); return Err(err); } };
        let killer = child.clone_killer();
        let out = Arc::new(Mutex::new(Output { bytes: Vec::new(), seq: 0 }));
        let shared = Arc::new(Mutex::new(info.clone()));

        let (app_r, out_r, id_r) = (app.clone(), out.clone(), id.clone());
        std::thread::spawn(move || {
            let (mut buf, mut carry) = ([0u8; 8192], Vec::new());
            while let Ok(n) = reader.read(&mut buf) {
                if n == 0 { break; }
                let text = take_utf8(&mut carry, &buf[..n]);
                if text.is_empty() { continue; }
                let seq = {
                    let mut o = out_r.lock().unwrap();
                    o.bytes.extend_from_slice(text.as_bytes());
                    if o.bytes.len() > BUFFER_CAP { let cut = o.bytes.len() - BUFFER_CAP; o.bytes.drain(..cut); }
                    o.seq += 1; o.seq
                };
                let _ = app_r.emit("term-data", DataEvent { id: id_r.clone(), seq, data: text });
            }
        });
        let (app_w, info_w) = (app.clone(), shared.clone());
        std::thread::spawn(move || {
            let code = child.wait().ok().map(|s| s.exit_code() as i64);
            let snapshot = { let mut i = info_w.lock().unwrap(); i.running = false; i.exit_code = code; i.clone() };
            if let Ok(c) = crate::db::open(&db_path) {
                let _ = c.execute("UPDATE terminal_log SET ended_at=?1, exit_code=?2 WHERE id=?3", params![crate::util::now(), code, snapshot.id]);
            }
            let _ = app_w.emit("term-exit", snapshot);
        });
        self.0.lock().map_err(|_| "Terminal manager unavailable")?.insert(id, Term { info: shared, writer, master: pair.master, killer, out });
        Ok(info)
    }

    pub fn list(&self) -> Vec<TermInfo> {
        let mut v: Vec<TermInfo> = self.0.lock().map(|m| m.values().map(|t| t.info.lock().unwrap().clone()).collect()).unwrap_or_default();
        v.sort_by_key(|t| t.started_at);
        v
    }

    fn with<T>(&self, id: &str, f: impl FnOnce(&mut Term) -> R<T>) -> R<T> {
        let mut m = self.0.lock().map_err(|_| "Terminal manager unavailable")?;
        f(m.get_mut(id).ok_or("Terminal not found")?)
    }

    pub fn write(&self, id: &str, data: &str) -> R<()> { self.with(id, |t| t.writer.write_all(data.as_bytes()).and_then(|_| t.writer.flush()).map_err(|e| e.to_string())) }

    pub fn resize(&self, id: &str, rows: u16, cols: u16) -> R<()> {
        self.with(id, |t| t.master.resize(PtySize { rows: rows.max(5), cols: cols.max(20), pixel_width: 0, pixel_height: 0 }).map_err(|e| e.to_string()))
    }

    /// Replay buffer and the sequence number it ends at (events with seq ≤ this are already included).
    pub fn buffer(&self, id: &str) -> R<(String, u64)> { self.with(id, |t| { let o = t.out.lock().unwrap(); Ok((String::from_utf8_lossy(&o.bytes).into_owned(), o.seq)) }) }

    pub fn info(&self, id: &str) -> R<TermInfo> { self.with(id, |t| Ok(t.info.lock().unwrap().clone())) }

    /// Kills the whole process tree (a dev server's node children included), then the direct child as a fallback.
    pub fn kill(&self, id: &str) -> R<()> {
        self.with(id, |t| {
            let (running, pid) = { let i = t.info.lock().unwrap(); (i.running, i.pid) };
            if !running { return Ok(()); }
            kill_tree(pid);
            let _ = t.killer.kill();
            Ok(())
        })
    }

    /// Removes a finished terminal from the list (running ones must be killed first).
    pub fn close(&self, id: &str) -> R<()> {
        if self.info(id)?.running { return Err("Stop the process before closing this terminal".into()); }
        self.0.lock().map_err(|_| "Terminal manager unavailable")?.remove(id);
        Ok(())
    }

    pub fn kill_all(&self) { for t in self.list().into_iter().filter(|t| t.running) { let _ = self.kill(&t.id); } }
}

/// Terminals still marked running from a previous app run are closed in the log (their PTY died with the app).
pub fn recover_orphans(conn: &Connection) -> R<usize> {
    conn.execute("UPDATE terminal_log SET ended_at=?1 WHERE ended_at IS NULL", [crate::util::now()]).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn utf8_split_across_chunks_is_carried() {
        let mut carry = Vec::new();
        let euro = "€".as_bytes(); // 3 bytes
        assert_eq!(take_utf8(&mut carry, &[b'a', euro[0]]), "a");
        assert_eq!(take_utf8(&mut carry, &euro[1..]), "€");
        assert!(carry.is_empty());
    }

    #[test]
    fn cmd_launchers_refuse_metacharacters() {
        let launcher = std::env::temp_dir().join("x.cmd");
        assert!(argv(&launcher, &["run".into(), "dev".into()]).is_ok());
        assert!(argv(&launcher, &["dev & calc".into()]).is_err());
        assert!(argv(&launcher, &["%PATH%".into()]).is_err());
        let exe = std::env::temp_dir().join("x.exe");
        assert_eq!(argv(&exe, &["a&b".into()]).unwrap().1, vec!["a&b".to_string()]); // no shell involved
    }

    #[cfg(windows)]
    #[test]
    fn kill_tree_stops_the_process_and_its_children() {
        // cmd starts a long-running child (ping); killing only cmd would leave ping behind
        let mut child = crate::util::quiet_command("cmd").args(["/C", "ping", "-n", "30", "127.0.0.1"]).spawn().unwrap();
        std::thread::sleep(std::time::Duration::from_millis(500));
        kill_tree(Some(child.id()));
        let start = std::time::Instant::now();
        while child.try_wait().unwrap().is_none() { assert!(start.elapsed() < std::time::Duration::from_secs(5), "still running"); std::thread::sleep(std::time::Duration::from_millis(50)); }
        kill_tree(None); // nothing to stop is not an error
    }

    #[test]
    fn builtin_shells_resolve() {
        assert!(resolve_program("cmd").is_ok());
        assert!(resolve_program("definitely-not-a-program-xyz").is_err());
    }
}
