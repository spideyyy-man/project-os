//! Integrated calendar: time blocks (planned work sessions with a start time), reminders and conflict detection.
use crate::util::*;
use rusqlite::{params, Connection};
use serde::Serialize;

type R<T> = Result<T, String>;
fn e<T: ToString>(x: T) -> String { x.to_string() }

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reminder { pub id: i64, pub project_id: Option<String>, pub title: String, pub day: String, pub time: Option<String>, pub done: bool, pub created_at: i64 }

#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Block { pub id: i64, pub project_id: String, pub task_id: Option<String>, pub day: String, pub start_time: Option<String>, pub minutes: i64, pub kind: String, pub note: String }

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Conflict { pub day: String, pub a: i64, pub b: i64, pub overlap_minutes: i64 }

/// "HH:MM" → minutes after midnight.
pub fn minutes_of(t: &str) -> Option<i64> {
    let (h, m) = t.split_once(':')?;
    let (h, m): (i64, i64) = (h.parse().ok()?, m.parse().ok()?);
    ((0..24).contains(&h) && (0..60).contains(&m) && t.len() == 5).then_some(h * 60 + m)
}

pub fn valid_time(field: &str, v: &Option<String>) -> R<()> {
    match v.as_deref().filter(|s| !s.is_empty()) { Some(t) if minutes_of(t).is_none() => Err(format!("{field} must be HH:MM")), _ => Ok(()) }
}

pub fn add_block(conn: &Connection, project_id: &str, task_id: Option<String>, day: &str, start_time: &str, minutes: i64, note: &str) -> R<Block> {
    if minutes_of(start_time).is_none() { return Err("Start time must be HH:MM".into()); }
    // One transaction: a failed start-time write must not leave a planned session without its time behind.
    let tx = conn.unchecked_transaction().map_err(e)?;
    let s = crate::planning::add_work_session(&tx, &crate::planning::WorkSessionInput { project_id: project_id.into(), task_id, kind: "planned".into(), day: day.into(), minutes, note: note.into() })?;
    tx.execute("UPDATE work_sessions SET start_time=?1 WHERE id=?2", params![start_time, s.id]).map_err(e)?;
    tx.commit().map_err(e)?;
    Ok(Block { id: s.id, project_id: s.project_id, task_id: s.task_id, day: s.day, start_time: Some(start_time.into()), minutes: s.minutes, kind: s.kind, note: s.note })
}

pub fn list_blocks(conn: &Connection, from: &str, to: &str) -> R<Vec<Block>> {
    let mut s = conn.prepare("SELECT id,project_id,task_id,day,start_time,minutes,kind,note FROM work_sessions WHERE day BETWEEN ?1 AND ?2 ORDER BY day, start_time").map_err(e)?;
    let rows = s.query_map(params![from, to], |r| Ok(Block { id: r.get(0)?, project_id: r.get(1)?, task_id: r.get(2)?, day: r.get(3)?, start_time: r.get(4)?, minutes: r.get(5)?, kind: r.get(6)?, note: r.get(7)? })).map_err(e)?;
    rows.collect::<rusqlite::Result<_>>().map_err(e)
}

/// Overlapping planned blocks on the same day (blocks without a start time cannot conflict).
pub fn conflicts(blocks: &[Block]) -> Vec<Conflict> {
    let timed: Vec<(&Block, i64, i64)> = blocks.iter().filter(|b| b.kind == "planned")
        .filter_map(|b| { let s = minutes_of(b.start_time.as_deref()?)?; Some((b, s, s + b.minutes)) }).collect();
    let mut out = Vec::new();
    for (i, (a, as_, ae)) in timed.iter().enumerate() {
        for (b, bs, be) in &timed[i + 1..] {
            if a.day == b.day { let o = ae.min(be) - as_.max(bs); if o > 0 { out.push(Conflict { day: a.day.clone(), a: a.id, b: b.id, overlap_minutes: o }); } }
        }
    }
    out
}

pub fn add_reminder(conn: &Connection, project_id: Option<String>, title: &str, day: &str, time: Option<String>) -> R<Reminder> {
    if title.trim().is_empty() || title.chars().count() > 200 { return Err("Reminder title is required (max 200 characters)".into()); }
    if day.is_empty() { return Err("Day is required".into()); }
    valid_date("Day", &Some(day.into()))?;
    valid_time("Time", &time)?;
    let time = time.filter(|t| !t.is_empty());
    conn.execute("INSERT INTO reminders(project_id,title,day,time,created_at) VALUES(?1,?2,?3,?4,?5)", params![project_id, title.trim(), day, time, now()])
        .map_err(|x| if x.to_string().contains("FOREIGN KEY") { "Project not found".into() } else { e(x) })?;
    let id = conn.last_insert_rowid();
    Ok(Reminder { id, project_id, title: title.trim().into(), day: day.into(), time, done: false, created_at: now() })
}

pub fn list_reminders(conn: &Connection, from: &str, to: &str) -> R<Vec<Reminder>> {
    let mut s = conn.prepare("SELECT id,project_id,title,day,time,done,created_at FROM reminders WHERE day BETWEEN ?1 AND ?2 ORDER BY day, time").map_err(e)?;
    let rows = s.query_map(params![from, to], |r| Ok(Reminder { id: r.get(0)?, project_id: r.get(1)?, title: r.get(2)?, day: r.get(3)?, time: r.get(4)?, done: r.get::<_, i64>(5)? != 0, created_at: r.get(6)? })).map_err(e)?;
    rows.collect::<rusqlite::Result<_>>().map_err(e)
}

pub fn set_reminder_done(conn: &Connection, id: i64, done: bool) -> R<()> {
    conn.execute("UPDATE reminders SET done=?1 WHERE id=?2", params![done as i64, id]).map_err(e)?;
    Ok(())
}

pub fn delete_reminder(conn: &Connection, id: i64) -> R<()> {
    conn.execute("DELETE FROM reminders WHERE id=?1", [id]).map_err(e)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::memory;
    use crate::projects::{create_project, tests_input};

    fn b(id: i64, day: &str, t: Option<&str>, m: i64) -> Block { Block { id, project_id: "p".into(), task_id: None, day: day.into(), start_time: t.map(Into::into), minutes: m, kind: "planned".into(), note: "".into() } }

    #[test]
    fn times() {
        assert_eq!(minutes_of("09:30"), Some(570));
        assert_eq!(minutes_of("24:00"), None);
        assert_eq!(minutes_of("9:30"), None);
    }

    #[test]
    fn detects_overlaps_only() {
        let c = conflicts(&[b(1, "2026-11-10", Some("09:00"), 90), b(2, "2026-11-10", Some("10:00"), 60), b(3, "2026-11-10", Some("10:30"), 30),
            b(4, "2026-11-11", Some("09:00"), 60), b(5, "2026-11-10", None, 600)]);
        assert_eq!(c, vec![Conflict { day: "2026-11-10".into(), a: 1, b: 2, overlap_minutes: 30 }, Conflict { day: "2026-11-10".into(), a: 2, b: 3, overlap_minutes: 30 }]);
        assert!(conflicts(&[b(1, "d", Some("09:00"), 60), b(2, "d", Some("10:00"), 60)]).is_empty()); // touching is fine
    }

    #[test]
    fn a_failed_block_leaves_no_half_written_session() {
        let c = memory();
        let p = create_project(&c, &tests_input("P")).unwrap();
        c.execute_batch("CREATE TRIGGER fail_start BEFORE UPDATE OF start_time ON work_sessions BEGIN SELECT RAISE(ABORT,'boom'); END;").unwrap();
        assert!(add_block(&c, &p.id, None, "2026-11-10", "09:00", 60, "").is_err());
        assert_eq!(c.query_row("SELECT COUNT(*) FROM work_sessions", [], |r| r.get::<_, i64>(0)).unwrap(), 0);
    }

    #[test]
    fn blocks_and_reminders_persist() {
        let c = memory();
        let p = create_project(&c, &tests_input("P")).unwrap();
        add_block(&c, &p.id, None, "2026-11-10", "09:00", 60, "").unwrap();
        assert!(add_block(&c, &p.id, None, "2026-11-10", "9am", 60, "").is_err());
        let blocks = list_blocks(&c, "2026-11-01", "2026-11-30").unwrap();
        assert_eq!(blocks[0].start_time.as_deref(), Some("09:00"));
        // a planned block counts toward planned time
        assert_eq!(crate::planning::time_summary(&c, Some(&p.id), "2026-11-01").unwrap().planned_minutes, 60);
        let r = add_reminder(&c, Some(p.id.clone()), "Renew cert", "2026-11-12", Some("08:00".into())).unwrap();
        assert!(add_reminder(&c, None, "x", "2026-11-12", Some("25:00".into())).is_err());
        set_reminder_done(&c, r.id, true).unwrap();
        assert!(list_reminders(&c, "2026-11-01", "2026-11-30").unwrap()[0].done);
    }
}

// ---------- v3: read-only activity history for the calendar ----------

#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HistoryItem {
    pub at: i64, pub end: Option<i64>,
    /// claude | commit | prompt | terminal | task | project
    pub kind: String,
    pub title: String, pub detail: String,
    pub project_id: Option<String>, pub project_name: Option<String>,
    /// Only for Claude sessions: the transcript was written in the last 10 minutes.
    pub ongoing: bool,
}

/// Everything recorded in [from, to) (unix seconds; the caller passes local-day boundaries), oldest first.
/// Only stored records are returned; nothing is inferred. Project events that mirror another source
/// ("claude" launches, "git" imports) are left out so the same work is not counted twice.
pub fn history(conn: &Connection, from: i64, to: i64) -> R<Vec<HistoryItem>> {
    if to <= from || to - from > 62 * 86400 { return Err("Choose a range of up to two months".into()); }
    let now = crate::util::now();
    let mut out: Vec<HistoryItem> = Vec::new();
    let pname = "(SELECT name FROM projects WHERE id=";
    // Claude sessions overlapping the range (one row per session, its confirmed project if any).
    let mut s = conn.prepare(&format!(
        "SELECT x.id, x.st, x.en, x.summary, x.first_prompt, x.user_messages, x.file_mtime, x.pid, {pname}x.pid)
         FROM (SELECT c.*, COALESCE(c.started_at, c.file_mtime) AS st, MAX(COALESCE(c.ended_at,0), c.file_mtime) AS en,
                 (SELECT project_id FROM session_project_links WHERE session_id=c.id AND status='confirmed' ORDER BY project_id LIMIT 1) AS pid
               FROM claude_sessions c) x
         WHERE x.st < ?2 AND x.en >= ?1")).map_err(e)?;
    let rows = s.query_map(params![from, to], |r| Ok((r.get::<_, i64>(1)?, r.get::<_, i64>(2)?, r.get::<_, String>(3)?, r.get::<_, String>(4)?, r.get::<_, i64>(5)?, r.get::<_, i64>(6)?, r.get::<_, Option<String>>(7)?, r.get::<_, Option<String>>(8)?))).map_err(e)?;
    for row in rows {
        let (start, end, summary, first, prompts, mtime, pid, pn) = row.map_err(e)?;
        let title = if summary.trim().is_empty() { first.chars().take(140).collect() } else { summary };
        out.push(HistoryItem { at: start, end: (end > start).then_some(end), kind: "claude".into(), title: if title.trim().is_empty() { "Claude session".into() } else { title },
            detail: format!("{prompts} prompt{}", if prompts == 1 { "" } else { "s" }), project_id: pid, project_name: pn, ongoing: now - mtime <= 600 });
    }
    let simple: [(&str, String); 5] = [
        ("commit", format!("SELECT committed_at, NULL, subject, substr(hash,1,7) || ' · ' || author, project_id, {pname}project_id) FROM git_events WHERE committed_at >= ?1 AND committed_at < ?2")),
        ("prompt", format!("SELECT COALESCE(x.started_at, x.created_at), x.ended_at, j.name, 'Scheduled prompt · ' || replace(x.status,'_',' '), j.project_id, {pname}j.project_id)
            FROM job_executions x JOIN scheduled_jobs j ON j.id=x.job_id WHERE COALESCE(x.started_at, x.created_at) >= ?1 AND COALESCE(x.started_at, x.created_at) < ?2")),
        ("terminal", format!("SELECT started_at, ended_at, title, CASE kind WHEN 'preview' THEN 'Dev server' ELSE 'Terminal' END, project_id, {pname}project_id)
            FROM terminal_log WHERE kind <> 'claude' AND started_at >= ?1 AND started_at < ?2")),
        ("task", format!("SELECT completed_at, NULL, title, 'Task completed', project_id, {pname}project_id) FROM tasks WHERE completed_at >= ?1 AND completed_at < ?2")),
        ("project", format!("SELECT created_at, NULL, message, event_type, project_id, {pname}project_id) FROM project_events WHERE event_type NOT IN ('claude','git') AND created_at >= ?1 AND created_at < ?2")),
    ];
    for (kind, sql) in simple {
        let mut s = conn.prepare(&sql).map_err(e)?;
        let rows = s.query_map(params![from, to], |r| Ok(HistoryItem { at: r.get(0)?, end: r.get(1)?, kind: kind.into(), title: r.get(2)?, detail: r.get(3)?,
            project_id: r.get(4)?, project_name: r.get(5)?, ongoing: false })).map_err(e)?;
        for row in rows { out.push(row.map_err(e)?); }
    }
    out.sort_by(|a, b| a.at.cmp(&b.at).then(a.kind.cmp(&b.kind)));
    out.truncate(3000);
    Ok(out)
}

#[cfg(test)]
mod history_tests {
    use super::*;
    use crate::db::memory;
    use crate::projects::{create_project, tests_input};

    #[test]
    fn history_returns_only_records_in_range_without_double_counting() {
        let c = memory();
        let p = create_project(&c, &tests_input("Atlas")).unwrap();
        let day = 1_600_000_000; // a fixed past day (not today, so the project "created" event falls outside it)
        c.execute("INSERT INTO git_events(project_id,hash,author,committed_at,subject) VALUES(?1,'abcdef1234','me',?2,'Fix parser')", params![p.id, day + 3600]).unwrap();
        c.execute("INSERT INTO git_events(project_id,hash,author,committed_at,subject) VALUES(?1,'bbbbbbb999','me',?2,'Next day')", params![p.id, day + 90000]).unwrap();
        c.execute("INSERT INTO claude_sessions(id,file_path,started_at,ended_at,first_prompt,user_messages,file_mtime,discovered_at) VALUES('s1','f',?1,?2,'Refactor auth',3,?2,0)", params![day - 600, day + 1200]).unwrap();
        c.execute("INSERT INTO session_project_links(session_id,project_id,status,method) VALUES('s1',?1,'confirmed','folder')", [&p.id]).unwrap();
        c.execute("INSERT INTO terminal_log(id,project_id,kind,title,cwd,started_at) VALUES('t1',?1,'claude','claude','.',?2)", params![p.id, day + 100]).unwrap(); // same work as the session
        c.execute("INSERT INTO project_events(project_id,event_type,message,created_at) VALUES(?1,'git','Imported 2 commits',?2)", params![p.id, day + 4000]).unwrap(); // mirrors commits
        let h = history(&c, day, day + 86400).unwrap();
        let kinds: Vec<&str> = h.iter().map(|x| x.kind.as_str()).collect();
        assert_eq!(kinds, vec!["claude", "commit"]); // session overlapping midnight counts; mirrored records do not; tomorrow's commit does not
        assert_eq!((h[0].title.as_str(), h[0].project_name.as_deref(), h[0].detail.as_str()), ("Refactor auth", Some("Atlas"), "3 prompts"));
        assert_eq!(h[1].detail, "abcdef1 · me");
        assert!(history(&c, day, day).is_err() && history(&c, day, day + 90 * 86400).is_err());
    }
}
