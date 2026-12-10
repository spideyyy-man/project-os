//! AnalyticsEngine: daily series from recorded data only. Every metric states its provenance, and time from
//! overlapping sources (integrated terminal, timer, Claude session spans) is merged so it is never counted twice.
use crate::util::*;
use rusqlite::{params, Connection};
use serde::Serialize;
use std::collections::BTreeMap;

type R<T> = Result<T, String>;
fn e<T: ToString>(x: T) -> String { x.to_string() }

#[derive(Debug, Serialize, Default, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Day {
    pub day: String, pub tasks_completed: i64, pub tasks_created: i64, pub personal_completed: i64, pub commits: i64,
    pub claude_sessions: i64, pub terminal_sessions: i64, pub manual_minutes: i64, pub measured_minutes: i64,
    pub jobs_completed: i64, pub jobs_failed: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectRow { pub project_id: String, pub name: String, pub commits: i64, pub tasks_completed: i64, pub minutes: i64, pub progress: Option<f64> }

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Analytics {
    pub days: Vec<Day>, pub projects: Vec<ProjectRow>, pub approval_wait_minutes: Option<f64>, pub open_tasks: i64, pub overdue_tasks: i64,
    pub status_counts: Vec<(String, i64)>, pub provenance: Vec<(String, String)>,
}

/// Merges overlapping [start, end) intervals and returns the covered seconds per UTC day.
pub fn union_by_day(mut iv: Vec<(i64, i64)>) -> BTreeMap<String, i64> {
    iv.retain(|(a, b)| b > a);
    iv.sort();
    let mut merged: Vec<(i64, i64)> = Vec::new();
    for (a, b) in iv {
        match merged.last_mut() { Some(last) if a <= last.1 => last.1 = last.1.max(b), _ => merged.push((a, b)) }
    }
    let mut out = BTreeMap::new();
    for (mut a, b) in merged {
        while a < b {
            let next_midnight = (a.div_euclid(86400) + 1) * 86400;
            let end = b.min(next_midnight);
            *out.entry(unix_to_day(a)).or_insert(0) += end - a;
            a = end;
        }
    }
    out
}

fn counts(conn: &Connection, sql: &str, from: i64, to: i64, project: Option<&str>) -> R<BTreeMap<String, i64>> {
    let mut s = conn.prepare(sql).map_err(e)?;
    let rows = s.query_map(params![from, to, project], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?))).map_err(e)?;
    let mut m = BTreeMap::new();
    for r in rows { let (t, n) = r.map_err(e)?; *m.entry(unix_to_day(t)).or_insert(0) += n; }
    Ok(m)
}

/// `from`/`to` are YYYY-MM-DD (inclusive, max 400 days); `project` narrows everything to one project.
pub fn analytics(conn: &Connection, from: &str, to: &str, project: Option<&str>) -> R<Analytics> {
    valid_date("from", &Some(from.into()))?; valid_date("to", &Some(to.into()))?;
    let (f, t) = (day_number(from).ok_or("Invalid from")?, day_number(to).ok_or("Invalid to")?);
    if t < f || t - f > 400 { return Err("Choose a range of 1 to 400 days".into()); }
    let (fs, ts) = (f * 86400, (t + 1) * 86400);
    let pf = "AND (?3 IS NULL OR project_id=?3)";
    let tasks_done = counts(conn, &format!("SELECT completed_at, 1 FROM tasks WHERE completed_at>=?1 AND completed_at<?2 {pf}"), fs, ts, project)?;
    let tasks_new = counts(conn, &format!("SELECT created_at, 1 FROM tasks WHERE created_at>=?1 AND created_at<?2 {pf}"), fs, ts, project)?;
    let personal = if project.is_none() { counts(conn, "SELECT completed_at, 1 FROM personal_tasks WHERE completed_at>=?1 AND completed_at<?2 AND ?3 IS NULL", fs, ts, None)? } else { BTreeMap::new() };
    let commits = counts(conn, &format!("SELECT committed_at, 1 FROM git_events WHERE committed_at>=?1 AND committed_at<?2 {pf}"), fs, ts, project)?;
    let sessions = counts(conn, "SELECT s.started_at, 1 FROM claude_sessions s WHERE s.started_at>=?1 AND s.started_at<?2
        AND (?3 IS NULL OR EXISTS(SELECT 1 FROM session_project_links l WHERE l.session_id=s.id AND l.project_id=?3 AND l.status='confirmed'))", fs, ts, project)?;
    let terms = counts(conn, &format!("SELECT started_at, 1 FROM terminal_log WHERE started_at>=?1 AND started_at<?2 {pf}"), fs, ts, project)?;
    let jobs_ok = counts(conn, "SELECT x.ended_at, 1 FROM job_executions x JOIN scheduled_jobs j ON j.id=x.job_id WHERE x.status='completed' AND x.ended_at>=?1 AND x.ended_at<?2 AND (?3 IS NULL OR j.project_id=?3)", fs, ts, project)?;
    let jobs_bad = counts(conn, "SELECT x.ended_at, 1 FROM job_executions x JOIN scheduled_jobs j ON j.id=x.job_id WHERE x.status='failed' AND x.ended_at>=?1 AND x.ended_at<?2 AND (?3 IS NULL OR j.project_id=?3)", fs, ts, project)?;

    // Manually entered minutes (no reliable clock time) are reported separately and never merged.
    let mut manual: BTreeMap<String, i64> = BTreeMap::new();
    let mut s = conn.prepare(&format!("SELECT day, SUM(minutes) FROM work_sessions WHERE kind='actual' AND source<>'timer' AND day>=?1 AND day<=?2 {pf} GROUP BY day")).map_err(e)?;
    for r in s.query_map(params![from, to, project], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))).map_err(e)? { let (d, m) = r.map_err(e)?; manual.insert(d, m); }

    // Measured intervals: integrated terminals, timer sessions, Claude session spans (confirmed links when filtered).
    let mut iv: Vec<(i64, i64)> = Vec::new();
    let mut q = |sql: &str| -> R<()> {
        let mut s = conn.prepare(sql).map_err(e)?;
        for r in s.query_map(params![fs, ts, project, now()], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?))).map_err(e)? { let (a, b) = r.map_err(e)?; iv.push((a.max(fs), b.min(ts))); }
        Ok(())
    };
    q(&format!("SELECT started_at, COALESCE(ended_at, ?4) FROM terminal_log WHERE started_at<?2 AND COALESCE(ended_at, ?4)>?1 {pf}"))?;
    q(&format!("SELECT created_at-minutes*60, created_at FROM work_sessions WHERE kind='actual' AND source='timer' AND created_at>?1 AND created_at-minutes*60<?2 {pf} AND ?4 IS NOT NULL"))?;
    // Claude spans longer than 12 h are treated as left open and not counted (they would inflate time).
    q("SELECT s.started_at, s.ended_at FROM claude_sessions s WHERE s.started_at IS NOT NULL AND s.ended_at IS NOT NULL AND s.ended_at-s.started_at<=43200
        AND s.started_at<?2 AND s.ended_at>?1 AND ?4 IS NOT NULL AND (?3 IS NULL OR EXISTS(SELECT 1 FROM session_project_links l WHERE l.session_id=s.id AND l.project_id=?3 AND l.status='confirmed'))")?;
    let measured = union_by_day(iv);

    let days = (f..=t).map(|n| {
        let d = unix_to_day(n * 86400);
        let g = |m: &BTreeMap<String, i64>| m.get(&d).copied().unwrap_or(0);
        Day { tasks_completed: g(&tasks_done), tasks_created: g(&tasks_new), personal_completed: g(&personal), commits: g(&commits), claude_sessions: g(&sessions),
            terminal_sessions: g(&terms), manual_minutes: g(&manual), measured_minutes: g(&measured) / 60, jobs_completed: g(&jobs_ok), jobs_failed: g(&jobs_bad), day: d }
    }).collect();

    let approval_wait_minutes: Option<f64> = conn.query_row("SELECT AVG(decided_at-created_at)/60.0 FROM approval_requests WHERE decided_at IS NOT NULL AND created_at>=?1 AND created_at<?2 AND (?3 IS NULL OR project_id=?3)",
        params![fs, ts, project], |r| r.get(0)).map_err(e)?;
    // Portfolio-wide counts skip archived projects (same rule as the dashboard); asking for one project always answers for it.
    let live = "AND (?1 IS NOT NULL OR project_id IN (SELECT id FROM projects WHERE status<>'archived'))";
    let open_tasks = conn.query_row(&format!("SELECT COUNT(*) FROM tasks WHERE status NOT IN ('completed','cancelled') AND (?1 IS NULL OR project_id=?1) {live}"), params![project], |r| r.get(0)).map_err(e)?;
    let overdue_tasks = conn.query_row(&format!("SELECT COUNT(*) FROM tasks WHERE status NOT IN ('completed','cancelled') AND due_date<?2 AND (?1 IS NULL OR project_id=?1) {live}"), params![project, unix_to_day(now())], |r| r.get(0)).map_err(e)?;
    let mut s = conn.prepare("SELECT status, COUNT(*) FROM projects WHERE ?1 IS NULL OR id=?1 GROUP BY status").map_err(e)?;
    let status_counts = s.query_map([project], |r| Ok((r.get(0)?, r.get(1)?))).map_err(e)?.collect::<rusqlite::Result<_>>().map_err(e)?;
    let mut s = conn.prepare("SELECT p.id, p.name,
        (SELECT COUNT(*) FROM git_events g WHERE g.project_id=p.id AND g.committed_at>=?1 AND g.committed_at<?2),
        (SELECT COUNT(*) FROM tasks k WHERE k.project_id=p.id AND k.completed_at>=?1 AND k.completed_at<?2),
        (SELECT COALESCE(SUM(minutes),0) FROM work_sessions w WHERE w.project_id=p.id AND w.kind='actual' AND w.day>=?4 AND w.day<=?5),
        (SELECT displayed FROM progress_history h WHERE h.project_id=p.id ORDER BY day DESC LIMIT 1)
        FROM projects p WHERE p.status<>'archived' AND (?3 IS NULL OR p.id=?3) ORDER BY p.name").map_err(e)?;
    let projects = s.query_map(params![fs, ts, project, from, to], |r| Ok(ProjectRow { project_id: r.get(0)?, name: r.get(1)?, commits: r.get(2)?, tasks_completed: r.get(3)?, minutes: r.get(4)?, progress: r.get(5)? }))
        .map_err(e)?.collect::<rusqlite::Result<_>>().map_err(e)?;
    let provenance = [
        ("Tasks completed", "measured: task status changes recorded by Project OS"),
        ("Commits", "measured: imported from Git (only after a Git sync)"),
        ("Claude sessions", "measured: Claude Code transcript timestamps"),
        ("Measured time", "measured: integrated-terminal lifetimes, timer sessions and Claude session spans ≤12 h, merged so overlaps count once"),
        ("Manual time", "manually entered work sessions (not merged; may overlap measured time)"),
        ("Scheduled prompts", "measured: execution records"),
        ("Progress", "calculated by the progress engine; snapshots exist only for days the project was viewed"),
    ].iter().map(|(a, b)| (a.to_string(), b.to_string())).collect();
    Ok(Analytics { days, projects, approval_wait_minutes, open_tasks, overdue_tasks, status_counts, provenance })
}

/// Windows device names are not files: opening `CON.csv` or `NUL.json` talks to the device (the extension is ignored).
fn is_reserved_name(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or("").trim_end().to_ascii_uppercase();
    matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL") || ["COM", "LPT"].iter().any(|p| stem.strip_prefix(p).is_some_and(|n| matches!(n, "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9")))
}

/// Writes `content` to `<dir>/<name>`, or `<dir>/<stem> (n).<ext>` when that exists. An existing file is never overwritten.
fn export_to(dir: &std::path::Path, name: &str, content: &str) -> R<String> {
    use std::io::Write;
    if name.is_empty() || name.contains(['/', '\\', ':']) || name.contains("..") || name.ends_with(['.', ' ']) { return Err("Invalid file name".into()); }
    if is_reserved_name(name) { return Err("That file name is reserved by Windows; choose another".into()); }
    if ![".csv", ".json", ".md"].iter().any(|x| name.to_ascii_lowercase().ends_with(x)) { return Err("Exports must be .csv, .json or .md files".into()); }
    std::fs::create_dir_all(dir).map_err(e)?;
    let dot = name.rfind('.').unwrap_or(name.len());
    let (stem, ext) = name.split_at(dot);
    for n in 0..1000 {
        let file = dir.join(if n == 0 { name.to_string() } else { format!("{stem} ({n}){ext}") });
        match std::fs::OpenOptions::new().write(true).create_new(true).open(&file) {
            Ok(mut f) => { f.write_all(content.as_bytes()).map_err(e)?; return Ok(file.to_string_lossy().into()); }
            Err(x) if x.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(x) => return Err(e(x)),
        }
    }
    Err("Too many exports with that name; delete some from Downloads".into())
}

/// Writes an export into the user's Downloads folder (file name only; no paths from the caller).
pub fn write_export(name: &str, content: &str) -> R<String> {
    // PROJECT_OS_EXPORT_DIR lets end-to-end tests keep exports out of the real Downloads folder.
    let dir = match std::env::var_os("PROJECT_OS_EXPORT_DIR") {
        Some(d) => std::path::PathBuf::from(d),
        None => std::path::Path::new(&std::env::var("USERPROFILE").map_err(|_| "Cannot find the Downloads folder".to_string())?).join("Downloads"),
    };
    export_to(&dir, name, content)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::memory;
    use crate::projects::{create_project, tests_input};

    #[test]
    fn overlapping_time_is_counted_once_and_split_at_midnight() {
        let d0 = day_number("2026-11-09").unwrap() * 86400;
        // terminal 10:00–11:00, Claude 10:30–11:30 inside it → 90 min, not 120; a span crossing midnight is split.
        let m = union_by_day(vec![(d0 + 36000, d0 + 39600), (d0 + 37800, d0 + 41400), (d0 + 86400 - 600, d0 + 86400 + 1200)]);
        assert_eq!(m.get("2026-11-09"), Some(&(90 * 60 + 600)));
        assert_eq!(m.get("2026-11-10"), Some(&1200));
    }

    #[test]
    fn series_from_real_records_only() {
        let c = memory();
        let p = create_project(&c, &tests_input("A")).unwrap();
        let a = analytics(&c, "2026-11-01", "2026-11-07", None).unwrap();
        assert_eq!(a.days.len(), 7);
        assert!(a.days.iter().all(|d| *d == Day { day: d.day.clone(), ..Default::default() })); // nothing invented
        let t = day_number("2026-11-03").unwrap() * 86400 + 3600;
        c.execute("INSERT INTO git_events(project_id,hash,author,committed_at,subject) VALUES(?1,'abcdef1','me',?2,'x')", params![p.id, t]).unwrap();
        c.execute("INSERT INTO terminal_log(id,project_id,kind,title,cwd,started_at,ended_at) VALUES('t',?1,'shell','x','.',?2,?3)", params![p.id, t, t + 1800]).unwrap();
        let a = analytics(&c, "2026-11-01", "2026-11-07", Some(&p.id)).unwrap();
        let d = a.days.iter().find(|d| d.day == "2026-11-03").unwrap();
        assert_eq!((d.commits, d.terminal_sessions, d.measured_minutes), (1, 1, 30));
        assert!(analytics(&c, "2026-11-07", "2026-11-01", None).is_err());
    }

    #[test]
    fn open_and_overdue_counts_skip_archived_projects_unless_asked_for() {
        let c = memory();
        let mut i = tests_input("Parked"); i.status = "archived".into();
        let parked = create_project(&c, &i).unwrap();
        let live = create_project(&c, &tests_input("Live")).unwrap();
        for p in [&parked, &live] {
            let mut t = crate::tasks::TaskInput::new(&p.id, "late"); t.due_date = Some("2020-01-01".into());
            crate::tasks::create_task(&c, &t).unwrap();
        }
        let all = analytics(&c, "2026-11-01", "2026-11-02", None).unwrap();
        assert_eq!((all.open_tasks, all.overdue_tasks), (1, 1));
        let one = analytics(&c, "2026-11-01", "2026-11-02", Some(&parked.id)).unwrap();
        assert_eq!((one.open_tasks, one.overdue_tasks), (1, 1));
    }

    #[test]
    fn exports_never_overwrite_and_refuse_device_names() {
        let dir = std::env::temp_dir().join(format!("projos-export-{}", uuid::Uuid::new_v4()));
        let a = export_to(&dir, "report.csv", "one").unwrap();
        let b = export_to(&dir, "report.csv", "two").unwrap();
        assert!(a.ends_with("report.csv") && b.ends_with("report (1).csv"));
        assert_eq!((std::fs::read_to_string(&a).unwrap(), std::fs::read_to_string(&b).unwrap()), ("one".into(), "two".into()));
        for bad in ["CON.csv", "nul.json", "Com1.md", "lpt9.csv", "aux .csv", "report.csv."] { assert!(export_to(&dir, bad, "").is_err(), "{bad}"); }
        assert!(export_to(&dir, "console.csv", "").is_ok() && export_to(&dir, "com10.csv", "").is_ok()); // only the exact device names
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn export_names_are_restricted() {
        for bad in ["", "x.bat", "x.csv.lnk", "a:b.csv", "../x.csv", r"sub\x.csv"] { assert!(write_export(bad, "").is_err(), "{bad}"); }
    }
}
