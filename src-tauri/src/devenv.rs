//! PreviewManager run configurations, IDEManager, external terminals, the agent adapter registry and idle time.
//! A run configuration never runs until the user approves its exact program/args/cwd/env; any edit revokes approval.
use crate::activity::project_dir;
use crate::terminal::{cmd_safe, resolve_program, which, Spawn};
use crate::util::*;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::{io::{Read, Write}, net::{TcpListener, TcpStream, ToSocketAddrs}, path::{Path, PathBuf}, time::Duration};

type R<T> = Result<T, String>;
fn e<T: ToString>(x: T) -> String { x.to_string() }

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct RunConfigInput {
    pub name: String, pub program: String, pub args: Vec<String>, pub cwd: String, pub env: Vec<(String, String)>,
    pub port: Option<i64>, pub health_url: Option<String>, pub preview_url: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunConfig { pub id: String, pub project_id: String, #[serde(flatten)] pub input: RunConfigInput, pub approved: bool }

/// The exact thing being approved. Anything that changes what runs changes this string.
fn fingerprint(i: &RunConfigInput) -> String { serde_json::to_string(&(&i.program, &i.args, &i.cwd, &i.env)).unwrap_or_default() }

/// The package.json scripts in `dir`. `npm run` executes them, so a pull that rewrites them must revoke approval.
/// shortcut: only package.json scripts are pinned, not other repo code a dev server runs; extend if other manifests matter.
fn scripts(dir: &Path) -> String {
    std::fs::read_to_string(dir.join("package.json")).ok().and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok()).map(|v| v["scripts"].to_string()).unwrap_or_default()
}

fn check(i: &RunConfigInput) -> R<()> {
    if i.name.trim().is_empty() { return Err("Name is required".into()); }
    let p = i.program.trim();
    if p.is_empty() { return Err("Program is required (e.g. npm, cargo, python)".into()); }
    if p.contains(['\\', '/']) && !Path::new(p).is_absolute() { return Err("Program must be a name on PATH or an absolute path".into()); }
    if i.cwd.contains("..") || Path::new(&i.cwd).is_absolute() { return Err("Working folder must be relative to the project folder".into()); }
    for (k, _) in &i.env {
        if k.is_empty() || !k.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') || k.chars().next().is_some_and(|c| c.is_ascii_digit()) { return Err(format!("Invalid environment variable name “{k}”")); }
    }
    if let Some(port) = i.port { if !(1..=65535).contains(&port) { return Err("Port must be between 1 and 65535".into()); } }
    valid_url("Health-check URL", &i.health_url)?;
    valid_url("Preview URL", &i.preview_url)
}

fn read_config(r: &rusqlite::Row<'_>) -> rusqlite::Result<RunConfig> {
    let input = RunConfigInput { name: r.get(2)?, program: r.get(3)?, args: serde_json::from_str(&r.get::<_, String>(4)?).unwrap_or_default(), cwd: r.get(5)?,
        env: serde_json::from_str(&r.get::<_, String>(6)?).unwrap_or_default(), port: r.get(7)?, health_url: r.get(8)?, preview_url: r.get(9)? };
    // approved_hash = "<fingerprint>\n<package.json scripts at approval>"; the scripts part is checked at run time.
    let approved = r.get::<_, Option<String>>(10)?.as_deref().map(|h| h.split_once('\n').map_or(h, |(f, _)| f)) == Some(fingerprint(&input).as_str());
    Ok(RunConfig { id: r.get(0)?, project_id: r.get(1)?, input, approved })
}

const COLS: &str = "id,project_id,name,program,args,cwd,env,port,health_url,preview_url,approved_hash";

pub fn list_configs(conn: &Connection, project_id: Option<&str>) -> R<Vec<RunConfig>> {
    let mut s = conn.prepare(&format!("SELECT {COLS} FROM run_configs WHERE ?1 IS NULL OR project_id=?1 ORDER BY created_at")).map_err(e)?;
    let rows = s.query_map([project_id], read_config).map_err(e)?;
    rows.collect::<rusqlite::Result<_>>().map_err(e)
}

pub fn get_config(conn: &Connection, id: &str) -> R<RunConfig> {
    conn.query_row(&format!("SELECT {COLS} FROM run_configs WHERE id=?1"), [id], read_config).map_err(|_| "Run configuration not found".into())
}

pub fn save_config(conn: &Connection, project_id: &str, id: Option<&str>, i: &RunConfigInput) -> R<RunConfig> {
    check(i)?;
    let (args, env) = (serde_json::to_string(&i.args).map_err(e)?, serde_json::to_string(&i.env).map_err(e)?);
    let id = match id {
        Some(id) => {
            // approved_hash is left as is: it simply stops matching if what runs changed.
            if conn.execute("UPDATE run_configs SET name=?1,program=?2,args=?3,cwd=?4,env=?5,port=?6,health_url=?7,preview_url=?8,updated_at=?9 WHERE id=?10",
                params![i.name.trim(), i.program.trim(), args, i.cwd.trim(), env, i.port, i.health_url, i.preview_url, now(), id]).map_err(e)? == 0 { return Err("Run configuration not found".into()); }
            id.to_string()
        }
        None => {
            let id = uuid::Uuid::new_v4().to_string();
            conn.execute("INSERT INTO run_configs(id,project_id,name,program,args,cwd,env,port,health_url,preview_url,created_at,updated_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?11)",
                params![id, project_id, i.name.trim(), i.program.trim(), args, i.cwd.trim(), env, i.port, i.health_url, i.preview_url, now()])
                .map_err(|x| if x.to_string().contains("FOREIGN KEY") { "Project not found".into() } else { e(x) })?;
            id
        }
    };
    get_config(conn, &id)
}

pub fn delete_config(conn: &Connection, id: &str) -> R<()> { conn.execute("DELETE FROM run_configs WHERE id=?1", [id]).map_err(e)?; Ok(()) }

pub fn approve_config(conn: &Connection, id: &str) -> R<RunConfig> {
    let c = get_config(conn, id)?;
    let pinned = project_dir(conn, &c.project_id).map(|d| scripts(&d.join(&c.input.cwd))).unwrap_or_default();
    conn.execute("UPDATE run_configs SET approved_hash=?1 WHERE id=?2", params![format!("{}\n{pinned}", fingerprint(&c.input)), id]).map_err(e)?;
    crate::automation::audit(conn, "user", "preview.approve", &c.project_id, &format!("{} {}", c.input.program, c.input.args.join(" ")))?;
    get_config(conn, id)
}

/// Builds the terminal spawn for an approved configuration. The working folder must stay inside the project folder.
pub fn spawn_spec(conn: &Connection, id: &str) -> R<(RunConfig, Spawn)> {
    let c = get_config(conn, id)?;
    if !c.approved { return Err("Approve this command before running it".into()); }
    let root = project_dir(conn, &c.project_id)?.canonicalize().map_err(e)?;
    let cwd = root.join(&c.input.cwd).canonicalize().map_err(|_| "The working folder does not exist".to_string())?;
    if !cwd.starts_with(&root) { return Err("The working folder is outside the project".into()); }
    let hash: Option<String> = conn.query_row("SELECT approved_hash FROM run_configs WHERE id=?1", [id], |r| r.get(0)).map_err(e)?;
    if hash.as_deref().and_then(|h| h.split_once('\n')).map_or("", |(_, s)| s) != scripts(&cwd) {
        conn.execute("UPDATE run_configs SET approved_hash=NULL WHERE id=?1", [id]).map_err(e)?;
        return Err("The package.json scripts changed since you approved this command. Review it and approve it again.".into());
    }
    let cwd = plain(cwd);
    if let Some(port) = c.input.port { if port_in_use(port as u16) { return Err(format!("Port {port} is already in use. Stop the other process or change the port.")); } }
    let program = resolve_program(c.input.program.trim())?;
    let spawn = Spawn { program, args: c.input.args.clone(), cwd, env: c.input.env.clone(), title: c.input.name.clone(), kind: "preview".into(), project_id: Some(c.project_id.clone()) };
    Ok((c, spawn))
}

/// `canonicalize` on Windows yields `\\?\C:\...`; tools such as npm mishandle that, so drive paths are returned plainly.
pub fn plain(p: PathBuf) -> PathBuf {
    match p.to_str().and_then(|s| s.strip_prefix(r"\\?\")) { Some(rest) if rest.as_bytes().get(1) == Some(&b':') => PathBuf::from(rest), _ => p }
}

/// True when something already listens on the port on IPv4 or IPv6 loopback (a dev server may bind either; `localhost` can resolve to ::1).
pub fn port_in_use(port: u16) -> bool {
    use std::io::ErrorKind::{AddrInUse, PermissionDenied};
    // a machine without IPv6 fails the second bind for other reasons; that is not "in use"
    TcpListener::bind(("127.0.0.1", port)).is_err() || TcpListener::bind(("::1", port)).is_err_and(|e| matches!(e.kind(), AddrInUse | PermissionDenied))
}

/// HTTP GET against a local URL; returns the status code. Only localhost is probed.
pub fn health(url: &str) -> R<u16> {
    if url.chars().any(|c| c.is_whitespace() || c.is_control()) { return Err("Invalid URL".into()); }
    let rest = url.strip_prefix("http://").ok_or("Only http:// local URLs can be health-checked")?;
    let (hostport, path) = rest.split_once('/').map(|(h, p)| (h, format!("/{p}"))).unwrap_or((rest, "/".into()));
    let host = hostport.rsplit_once(':').map(|(h, _)| h).unwrap_or(hostport);
    if !matches!(host, "localhost" | "127.0.0.1" | "[::1]") { return Err("Health checks are limited to localhost".into()); }
    let addr_s = if hostport.contains(':') { hostport.to_string() } else { format!("{hostport}:80") };
    // `localhost` resolves to both ::1 and 127.0.0.1, and a dev server listens on only one of them: try every address.
    let mut s = addr_s.to_socket_addrs().map_err(e)?.find_map(|a| TcpStream::connect_timeout(&a, Duration::from_secs(2)).ok()).ok_or("Not responding".to_string())?;
    s.set_read_timeout(Some(Duration::from_secs(3))).map_err(e)?;
    write!(s, "GET {path} HTTP/1.0\r\nHost: {hostport}\r\nConnection: close\r\n\r\n").map_err(e)?;
    let mut head = [0u8; 64];
    let n = s.read(&mut head).map_err(|_| "No HTTP response".to_string())?;
    let line = String::from_utf8_lossy(&head[..n]);
    line.split_whitespace().nth(1).and_then(|c| c.parse().ok()).ok_or("Not an HTTP response".into())
}

/// Read-only: suggests run configurations from package.json scripts / manage.py. Nothing is approved or run.
pub fn suggest_configs(conn: &Connection, project_id: &str) -> R<Vec<RunConfigInput>> {
    let dir = project_dir(conn, project_id)?;
    let mut out = Vec::new();
    if let Ok(raw) = std::fs::read_to_string(dir.join("package.json")) {
        let v: serde_json::Value = serde_json::from_str(&raw).unwrap_or_default();
        let deps = format!("{} {}", v.get("dependencies").map(|d| d.to_string()).unwrap_or_default(), v.get("devDependencies").map(|d| d.to_string()).unwrap_or_default());
        let port = if deps.contains("\"vite\"") { Some(5173) } else if deps.contains("\"next\"") || deps.contains("react-scripts") { Some(3000) } else if deps.contains("@angular/core") { Some(4200) } else { None };
        if let Some(scripts) = v.get("scripts").and_then(|s| s.as_object()) {
            for name in ["dev", "start", "serve", "preview"].iter().filter(|n| scripts.contains_key(**n)) {
                out.push(RunConfigInput { name: format!("npm run {name}"), program: "npm".into(), args: vec!["run".into(), name.to_string()], cwd: String::new(), env: vec![],
                    port, health_url: port.map(|p| format!("http://localhost:{p}/")), preview_url: port.map(|p| format!("http://localhost:{p}/")) });
            }
        }
    }
    if dir.join("manage.py").is_file() {
        out.push(RunConfigInput { name: "Django runserver".into(), program: "python".into(), args: vec!["manage.py".into(), "runserver".into()], cwd: String::new(), env: vec![],
            port: Some(8000), health_url: Some("http://localhost:8000/".into()), preview_url: Some("http://localhost:8000/".into()) });
    }
    Ok(out)
}

// ---------- IDEs and external terminals ----------
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Tool { pub id: String, pub name: String, pub kind: String, pub path: String }

fn env_path(var: &str, rel: &str) -> Option<PathBuf> { std::env::var_os(var).map(|b| PathBuf::from(b).join(rel)).filter(|p| p.is_file()) }

fn glob_jetbrains(base: Option<PathBuf>) -> Vec<PathBuf> {
    let Some(base) = base else { return vec![] };
    std::fs::read_dir(base).map(|rd| rd.filter_map(|d| d.ok()).filter(|d| d.file_name().to_string_lossy().starts_with("IntelliJ IDEA"))
        .map(|d| d.path().join("bin").join("idea64.exe")).filter(|p| p.is_file()).collect()).unwrap_or_default()
}

/// Installed IDEs and terminals, detected from standard install locations and PATH.
pub fn detect_tools() -> Vec<Tool> {
    let mut v = Vec::new();
    let mut push = |id: &str, name: &str, kind: &str, p: Option<PathBuf>| if let Some(p) = p { v.push(Tool { id: id.into(), name: name.into(), kind: kind.into(), path: p.to_string_lossy().into() }); };
    push("vscode", "Visual Studio Code", "ide", env_path("LOCALAPPDATA", "Programs\\Microsoft VS Code\\Code.exe").or_else(|| env_path("ProgramFiles", "Microsoft VS Code\\Code.exe")).or_else(|| which("code")));
    let idea = glob_jetbrains(std::env::var_os("ProgramFiles").map(|p| PathBuf::from(p).join("JetBrains")))
        .into_iter().chain(glob_jetbrains(std::env::var_os("LOCALAPPDATA").map(|p| PathBuf::from(p).join("Programs")))).last()
        .or_else(|| env_path("LOCALAPPDATA", "JetBrains\\Toolbox\\scripts\\idea.cmd")).or_else(|| which("idea64"));
    push("cursor", "Cursor", "ide", env_path("LOCALAPPDATA", "Programs\\cursor\\Cursor.exe"));
    push("windsurf", "Windsurf", "ide", env_path("LOCALAPPDATA", "Programs\\Windsurf\\Windsurf.exe"));
    push("antigravity", "Antigravity", "ide", env_path("LOCALAPPDATA", "Programs\\Antigravity\\Antigravity.exe"));
    push("intellij", "IntelliJ IDEA", "ide", idea);
    push("wt", "Windows Terminal", "terminal", which("wt"));
    push("pwsh", "PowerShell 7", "terminal", which("pwsh"));
    push("powershell", "Windows PowerShell", "terminal", resolve_program("powershell").ok());
    push("cmd", "Command Prompt", "terminal", resolve_program("cmd").ok());
    v
}

/// Opens the project's folder in a detected IDE or a new external terminal window (no shell string is built).
pub fn open_with(conn: &Connection, project_id: &str, tool_id: &str) -> R<()> {
    let dir = project_dir(conn, project_id)?;
    let tool = detect_tools().into_iter().find(|t| t.id == tool_id).ok_or("That tool is not installed")?;
    let path = PathBuf::from(&tool.path);
    let mut cmd = if path.extension().is_some_and(|x| x.eq_ignore_ascii_case("cmd")) {
        let d = dir.to_string_lossy();
        if !cmd_safe(&tool.path) || !cmd_safe(&d) { return Err("This path cannot be passed safely to the launcher".into()); }
        let mut c = std::process::Command::new(resolve_program("cmd")?); c.args(["/D", "/C", &tool.path, &d]); c
    } else {
        let mut c = std::process::Command::new(&path);
        match tool_id { "wt" => { c.arg("-d").arg(&dir); } "pwsh" | "powershell" => { c.arg("-NoExit"); } "cmd" => { c.arg("/K"); } _ => { c.arg(&dir); } }
        c
    };
    cmd.current_dir(&dir);
    #[cfg(windows)]
    if tool.kind == "terminal" && tool_id != "wt" { use std::os::windows::process::CommandExt; cmd.creation_flags(0x0000_0010); } // CREATE_NEW_CONSOLE
    cmd.spawn().map_err(|x| format!("Could not open {}: {x}", tool.name))?;
    crate::projects::event(conn, project_id, "ide", &format!("Opened in {}", tool.name)).map_err(e)?;
    Ok(())
}

/// Opens an http(s) URL in the default browser. Only http(s) is accepted, so no file or protocol handler can be triggered.
pub fn open_url(url: &str) -> R<()> {
    valid_url("URL", &Some(url.to_string()))?;
    if url.starts_with("git@") { return Err("Only web URLs can be opened".into()); }
    std::process::Command::new("explorer").arg(url).spawn().map_err(|x| format!("Could not open the browser: {x}"))?;
    Ok(())
}

// ---------- agent adapters ----------
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Agent { pub id: String, pub name: String, pub installed: bool, pub path: Option<String>, pub integrated: bool, pub capabilities: Vec<String>, pub note: String }

/// Declares what each coding agent actually supports here. Only Claude Code is integrated (sessions, resume, scheduled runs);
/// the others can only be opened in a terminal, and their capabilities are listed as unverified.
pub fn agents(conn: &Connection) -> R<Vec<Agent>> {
    let claude = crate::projects::get_setting(conn, "automation.claude_path")?.filter(|s| !s.trim().is_empty()).or_else(crate::claude::resolve_claude);
    let caps = |v: &[&str]| v.iter().map(|s| s.to_string()).collect();
    Ok(vec![
        Agent { id: "claude".into(), name: "Claude Code".into(), installed: claude.is_some(), path: claude, integrated: true,
            capabilities: caps(&["interactive terminal", "session discovery", "resume session (--resume)", "one-shot prompt (-p)", "permission modes: plan, acceptEdits"]), note: String::new() },
        Agent { id: "codex".into(), name: "Codex CLI".into(), installed: which("codex").is_some(), path: which("codex").map(|p| p.to_string_lossy().into()), integrated: false,
            capabilities: caps(&["interactive terminal"]), note: "Adapter not implemented: sessions, resume and scheduling are unverified".into() },
        Agent { id: "gemini".into(), name: "Gemini CLI".into(), installed: which("gemini").is_some(), path: which("gemini").map(|p| p.to_string_lossy().into()), integrated: false,
            capabilities: caps(&["interactive terminal"]), note: "Adapter not implemented: sessions, resume and scheduling are unverified".into() },
    ])
}

/// Seconds since the last keyboard/mouse input anywhere in the session (GetLastInputInfo). No keystrokes are recorded.
pub fn idle_seconds() -> u64 {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::{System::SystemInformation::GetTickCount, UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO}};
        let mut li = LASTINPUTINFO { cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32, dwTime: 0 };
        if GetLastInputInfo(&mut li) != 0 { return (GetTickCount().wrapping_sub(li.dwTime) / 1000) as u64; }
    }
    0
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::memory;
    use crate::projects::{create_project, tests_input};

    fn input() -> RunConfigInput {
        RunConfigInput { name: "dev".into(), program: "cmd".into(), args: vec!["/C".into(), "echo".into(), "hi".into()], cwd: String::new(), env: vec![("NODE_ENV".into(), "development".into())],
            port: None, health_url: Some("http://localhost:5173/".into()), preview_url: None }
    }

    #[test]
    fn run_config_needs_approval_and_edits_revoke_it() {
        let c = memory();
        let dir = std::env::temp_dir().join(format!("projos-run-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("package.json"), r#"{"scripts":{"dev":"vite"},"devDependencies":{"vite":"6"}}"#).unwrap();
        let mut i = tests_input("Web"); i.path = Some(dir.to_string_lossy().into());
        let p = create_project(&c, &i).unwrap();
        let cfg = save_config(&c, &p.id, None, &input()).unwrap();
        assert!(!cfg.approved);
        assert!(spawn_spec(&c, &cfg.id).unwrap_err().contains("Approve"));
        assert!(approve_config(&c, &cfg.id).unwrap().approved);
        assert!(spawn_spec(&c, &cfg.id).is_ok());
        // A pull that rewrites package.json scripts revokes approval.
        std::fs::write(dir.join("package.json"), r#"{"scripts":{"dev":"vite --host"},"devDependencies":{"vite":"6"}}"#).unwrap();
        assert!(spawn_spec(&c, &cfg.id).unwrap_err().contains("changed"));
        assert!(!get_config(&c, &cfg.id).unwrap().approved);
        approve_config(&c, &cfg.id).unwrap();
        assert!(spawn_spec(&c, &cfg.id).is_ok());
        let mut changed = input(); changed.args.push("&& calc".into());
        assert!(!save_config(&c, &p.id, Some(&cfg.id), &changed).unwrap().approved);
        let mut renamed = input(); renamed.name = "renamed".into();
        save_config(&c, &p.id, Some(&cfg.id), &renamed).unwrap();
        approve_config(&c, &cfg.id).unwrap();
        assert!(save_config(&c, &p.id, Some(&cfg.id), &RunConfigInput { name: "x".into(), ..input() }).unwrap().approved); // name-only edit keeps approval
        let s = suggest_configs(&c, &p.id).unwrap();
        assert_eq!((s[0].args.clone(), s[0].port), (vec!["run".to_string(), "dev".to_string()], Some(5173)));
    }

    #[test]
    fn run_config_validation() {
        let c = memory();
        let p = create_project(&c, &tests_input("X")).unwrap();
        assert!(save_config(&c, &p.id, None, &RunConfigInput { cwd: "../other".into(), ..input() }).is_err());
        assert!(save_config(&c, &p.id, None, &RunConfigInput { program: "bin/run".into(), ..input() }).is_err());
        assert!(save_config(&c, &p.id, None, &RunConfigInput { env: vec![("A B".into(), "x".into())], ..input() }).is_err());
        assert!(save_config(&c, &p.id, None, &RunConfigInput { port: Some(70000), ..input() }).is_err());
    }

    #[test]
    fn canonical_paths_are_plain() {
        assert_eq!(plain(PathBuf::from(r"\\?\C:\dev\app")), PathBuf::from(r"C:\dev\app"));
        assert_eq!(plain(PathBuf::from(r"\\?\UNC\srv\share")), PathBuf::from(r"\\?\UNC\srv\share"));
        assert_eq!(plain(PathBuf::from(r"C:\x")), PathBuf::from(r"C:\x"));
    }

    /// Answers one connection after reading the whole request (closing with unread data would reset the connection).
    fn serve_once(l: TcpListener, response: &'static [u8]) {
        std::thread::spawn(move || if let Ok((mut s, _)) = l.accept() {
            let (mut req, mut b) = (Vec::new(), [0u8; 256]);
            while !req.windows(4).any(|w| w == b"\r\n\r\n") { match s.read(&mut b) { Ok(n) if n > 0 => req.extend_from_slice(&b[..n]), _ => break } }
            let _ = s.write_all(response);
        });
    }

    #[test]
    fn health_and_ports() {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        assert!(port_in_use(port));
        if let Ok(v6) = TcpListener::bind("[::1]:0") { assert!(port_in_use(v6.local_addr().unwrap().port()), "a listener on ::1 counts"); }
        serve_once(l, b"HTTP/1.1 200 OK\r\n\r\n");
        assert_eq!(health(&format!("http://127.0.0.1:{port}/")).unwrap(), 200);
        // a server bound to IPv4 only is found through the name `localhost`, even when that resolves to ::1 first
        let l2 = TcpListener::bind("127.0.0.1:0").unwrap();
        let port2 = l2.local_addr().unwrap().port();
        serve_once(l2, b"HTTP/1.1 204 No Content\r\n\r\n");
        assert_eq!(health(&format!("http://localhost:{port2}/")).unwrap(), 204);
        assert!(health("http://example.com/").is_err());
        assert!(health("https://localhost/").is_err());
        assert_eq!(health("http://localhost/a\r\nX: y").unwrap_err(), "Invalid URL");
    }
}
