//! Automatic previews. A project with no valid preview gets one without the user asking: when it has a dev script and
//! its dependencies are installed, the script runs hidden, the local URL it prints is screenshotted, and the whole
//! process tree is stopped. Otherwise the normal capture chain (window, recent media, live site, README, folder) runs.
//! On by default; the `preview.auto_run` setting "0" turns it off.
use crate::activity::project_dir;
use crate::devenv::RunConfigInput;
use rusqlite::Connection;
use std::{io::Read, path::{Path, PathBuf}, process::{Child, Stdio}, sync::{Arc, Mutex}, time::{Duration, Instant}};

type R<T> = Result<T, String>;

/// A failed automatic attempt is not retried for this long.
const RETRY_SECS: i64 = 24 * 3600;

pub fn enabled(conn: &Connection) -> R<bool> { Ok(crate::projects::get_setting(conn, "preview.auto_run")?.as_deref() != Some("0")) }

/// Projects whose folder exists, with no valid preview and no automatic attempt in the last day. Most recently updated first.
pub fn due(conn: &Connection, now: i64) -> R<Vec<String>> {
    let mut s = conn.prepare("SELECT p.id, l.path FROM projects p JOIN project_locations l ON l.project_id=p.id AND l.is_primary=1
        WHERE p.status<>'archived'
          AND NOT EXISTS (SELECT 1 FROM preview_captures c WHERE c.project_id=p.id AND c.is_valid=1)
          AND NOT EXISTS (SELECT 1 FROM preview_captures c WHERE c.project_id=p.id AND c.trigger='auto' AND c.captured_at>?1)
        ORDER BY p.updated_at DESC").map_err(|e| e.to_string())?;
    let rows = s.query_map([now - RETRY_SECS], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).map_err(|e| e.to_string())?;
    Ok(rows.flatten().filter(|(_, path)| Path::new(path).is_dir()).map(|(id, _)| id).collect())
}

/// The dev command to run for a preview, with the project folder. npm scripts need `node_modules`: nothing is installed.
pub fn dev_command(conn: &Connection, project_id: &str) -> R<Option<(RunConfigInput, PathBuf)>> {
    let dir = project_dir(conn, project_id)?;
    let pick = crate::devenv::suggest_configs(conn, project_id)?.into_iter().find(|c| c.program != "npm" || dir.join("node_modules").is_dir());
    Ok(pick.map(|c| (c, dir)))
}

/// The first local web address a dev server prints (Vite, Next, CRA, Django, …), as `http://localhost:<port>/`.
pub fn local_url(output: &str) -> Option<String> {
    let text = crate::capture::strip_ansi(output);
    ["http://localhost:", "http://127.0.0.1:", "http://0.0.0.0:", "http://[::1]:"].iter()
        .filter_map(|p| text.find(p).map(|i| (i, &text[i + p.len()..])))
        .filter_map(|(i, rest)| {
            let port: String = rest.chars().take_while(char::is_ascii_digit).collect();
            // keep a base path (Vite `base`, Angular `baseHref`): not every server redirects `/` to it
            let path: String = rest[port.len()..].chars().take_while(|c| !c.is_whitespace() && !"\"'<>(),".contains(*c)).collect();
            port.parse::<u16>().ok().map(|p| (i, p, if path.starts_with('/') { path } else { "/".into() }))
        })
        .min_by_key(|(i, ..)| *i).map(|(_, port, path)| format!("http://localhost:{port}{path}"))
}

/// A hidden dev server started for one capture.
pub struct Server { child: Child }

impl Drop for Server {
    /// npm starts node as a child, so the whole tree is killed, not just npm.
    fn drop(&mut self) {
        let _ = crate::util::quiet_command("taskkill").args(["/T", "/F", "/PID", &self.child.id().to_string()]).output();
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// The hidden dev server's process: program resolved to an absolute path on PATH (never the project folder), no console, piped output.
/// `NoDefaultCurrentDirectoryInExePath=1` (as in the integrated terminal) keeps `npm.cmd` from running a `node.exe` planted in the repo.
fn server_command(cmd: &RunConfigInput, dir: &Path) -> R<std::process::Command> {
    let cwd = dir.join(&cmd.cwd);
    let mut c = crate::util::quiet_command(&crate::terminal::resolve_program(cmd.program.trim())?.to_string_lossy());
    c.args(&cmd.args).current_dir(&cwd).stdout(Stdio::piped()).stderr(Stdio::piped())
        .env("BROWSER", "none").env("FORCE_COLOR", "0").env("NO_COLOR", "1") // no browser tab, plain output
        .env("NoDefaultCurrentDirectoryInExePath", "1");
    for (k, v) in &cmd.env { c.env(k, v); }
    Ok(c)
}

/// Starts the command hidden and waits (up to `wait`) for it to print a local URL. The server stops when the result is dropped.
pub fn start(cmd: &RunConfigInput, dir: &Path, wait: Duration) -> R<(Server, String)> {
    let mut c = server_command(cmd, dir)?;
    let mut child = c.spawn().map_err(|e| format!("Could not start {}: {e}", cmd.name))?;
    let log = Arc::new(Mutex::new(String::new()));
    let pipes: Vec<Box<dyn Read + Send>> = [child.stdout.take().map(|p| Box::new(p) as Box<dyn Read + Send>), child.stderr.take().map(|p| Box::new(p) as Box<dyn Read + Send>)]
        .into_iter().flatten().collect();
    for mut pipe in pipes {
        let log = log.clone();
        std::thread::spawn(move || {
            let mut buf = [0u8; 4096];
            while let Ok(n) = pipe.read(&mut buf) {
                if n == 0 { break; }
                if let Ok(mut l) = log.lock() { if l.len() < 256 * 1024 { l.push_str(&String::from_utf8_lossy(&buf[..n])); } }
            }
        });
    }
    let mut server = Server { child };
    let started = Instant::now();
    loop {
        let text = log.lock().map(|l| l.clone()).unwrap_or_default();
        if let Some(url) = local_url(&text) { return Ok((server, url)); }
        if let Ok(Some(st)) = server.child.try_wait() {
            let tail: Vec<&str> = text.lines().rev().take(3).collect();
            return Err(format!("{} exited ({}) before serving a page: {}", cmd.name, st.code().unwrap_or(-1), tail.into_iter().rev().collect::<Vec<_>>().join(" / ")));
        }
        if started.elapsed() > wait { return Err(format!("{} did not print a local address within {} s", cmd.name, wait.as_secs())); }
        std::thread::sleep(Duration::from_millis(300));
    }
}

/// Waits until the URL answers with a non-error status (dev servers print the address before the first build is ready).
pub fn wait_healthy(url: &str, wait: Duration) -> bool {
    let started = Instant::now();
    while started.elapsed() < wait {
        if crate::devenv::health(url).is_ok_and(|s| s < 500) { return true; }
        std::thread::sleep(Duration::from_millis(500));
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::memory;

    #[test]
    fn finds_the_first_local_address_in_dev_server_output() {
        assert_eq!(local_url("\x1b[32m  ➜  Local:\x1b[0m   http://localhost:\x1b[1m5174\x1b[22m/\n  ➜  Network: use --host"), Some("http://localhost:5174/".into()));
        assert_eq!(local_url("- Local:        http://127.0.0.1:3000\n- Network: http://192.168.1.4:3000"), Some("http://localhost:3000/".into()));
        assert_eq!(local_url("Starting development server at http://127.0.0.1:8000/"), Some("http://localhost:8000/".into()));
        assert_eq!(local_url("compiling… see https://example.com:443/docs"), None);
        assert_eq!(local_url("http://localhost:/broken"), None);
        assert_eq!(local_url("  ➜  Local:   http://localhost:\x1b[1m5299\x1b[22m/dev/factory-dc/\n"), Some("http://localhost:5299/dev/factory-dc/".into()));
        assert_eq!(local_url("listening (http://localhost:4200/app), ready"), Some("http://localhost:4200/app".into()));
    }

    #[test]
    fn the_hidden_server_is_protected_from_planted_executables() {
        let input = RunConfigInput { name: "dev".into(), program: "cmd".into(), args: vec!["/C".into(), "echo".into()], cwd: String::new(), env: vec![("X".into(), "1".into())], port: None, health_url: None, preview_url: None };
        let c = server_command(&input, &std::env::temp_dir()).unwrap();
        let env: std::collections::HashMap<_, _> = c.get_envs().map(|(k, v)| (k.to_string_lossy().to_string(), v.map(|v| v.to_string_lossy().to_string()))).collect();
        assert_eq!(env.get("NoDefaultCurrentDirectoryInExePath"), Some(&Some("1".to_string())));
        assert_eq!(env.get("X"), Some(&Some("1".to_string())));
        assert!(Path::new(c.get_program()).is_absolute(), "the program is resolved on PATH, not looked up in the project folder");
        assert!(server_command(&RunConfigInput { program: "definitely-not-a-program-xyz".into(), ..input }, &std::env::temp_dir()).is_err());
    }

    #[test]
    fn due_skips_projects_with_a_preview_a_recent_attempt_or_no_folder() {
        let c = memory();
        let dir = std::env::temp_dir().join(format!("projos-auto-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut i = crate::projects::tests_input("Has folder");
        i.path = Some(dir.to_string_lossy().to_string());
        let p = crate::projects::create_project(&c, &i).unwrap();
        let mut j = crate::projects::tests_input("Folder gone");
        j.path = Some("Z:/not/here".into());
        crate::projects::create_project(&c, &j).unwrap();
        crate::projects::create_project(&c, &crate::projects::tests_input("No folder")).unwrap();
        assert_eq!(due(&c, 10_000_000).unwrap(), vec![p.id.clone()]);
        c.execute("INSERT INTO preview_captures(id,project_id,captured_at,capture_type,is_valid,error,trigger) VALUES('x',?1,9999000,'browser',0,'boom','auto')", [&p.id]).unwrap();
        assert!(due(&c, 10_000_000).unwrap().is_empty(), "a failed automatic attempt waits a day");
        assert_eq!(due(&c, 9_999_000 + RETRY_SECS + 1).unwrap(), vec![p.id.clone()]);
        assert!(enabled(&c).unwrap());
        crate::projects::set_setting(&c, "preview.auto_run", "0").unwrap();
        assert!(!enabled(&c).unwrap());
        // npm scripts are only proposed when dependencies are installed
        std::fs::write(dir.join("package.json"), r#"{"scripts":{"dev":"vite"},"devDependencies":{"vite":"5"}}"#).unwrap();
        assert!(dev_command(&c, &p.id).unwrap().is_none());
        std::fs::create_dir_all(dir.join("node_modules")).unwrap();
        assert_eq!(dev_command(&c, &p.id).unwrap().map(|(x, _)| x.name), Some("npm run dev".into()));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
