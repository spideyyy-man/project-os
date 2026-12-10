//! NotesManager, personal TaskManager, CalendarManager events, NotificationManager and the manual timer.
//! All of it works offline; nothing here talks to a network.
use crate::util::*;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

type R<T> = Result<T, String>;
fn e<T: ToString>(x: T) -> String { x.to_string() }

// ---------- notes + scratchpad ----------
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Note {
    pub id: String, pub title: String, pub body: String, pub folder: String, pub tags: String, pub pinned: bool, pub project_id: Option<String>, pub created_at: i64, pub updated_at: i64,
    pub archived: bool, pub pos_x: Option<f64>, pub pos_y: Option<f64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteInput { pub title: String, pub body: String, pub folder: String, pub tags: String, pub pinned: bool, pub project_id: Option<String>, #[serde(default)] pub archived: bool }

pub const SCRATCHPAD: &str = "scratchpad";
const NOTE_COLS: &str = "id,title,body,folder,tags,pinned,project_id,created_at,updated_at,archived,pos_x,pos_y";
fn read_note(r: &rusqlite::Row<'_>) -> rusqlite::Result<Note> {
    Ok(Note { id: r.get(0)?, title: r.get(1)?, body: r.get(2)?, folder: r.get(3)?, tags: r.get(4)?, pinned: r.get::<_, i64>(5)? == 1, project_id: r.get(6)?, created_at: r.get(7)?, updated_at: r.get(8)?,
        archived: r.get::<_, i64>(9)? == 1, pos_x: r.get(10)?, pos_y: r.get(11)? })
}

/// Notes (the scratchpad excluded), pinned first. `query` matches title, body and tags.
pub fn list_notes(conn: &Connection, query: &str, archived: bool) -> R<Vec<Note>> {
    let q = format!("%{}%", query.trim().replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_")); // escape the escape character first
    let mut s = conn.prepare(&format!("SELECT {NOTE_COLS} FROM notes WHERE id<>'{SCRATCHPAD}' AND (title LIKE ?1 ESCAPE '\\' OR body LIKE ?1 ESCAPE '\\' OR tags LIKE ?1 ESCAPE '\\') AND archived=?2 ORDER BY pinned DESC, updated_at DESC LIMIT 500")).map_err(e)?;
    let rows = s.query_map(params![q, archived as i64], read_note).map_err(e)?;
    rows.collect::<rusqlite::Result<_>>().map_err(e)
}

fn check_note(i: &NoteInput) -> R<()> {
    if i.title.chars().count() > 200 { return Err("Title must be 200 characters or fewer".into()); }
    if i.body.len() > 1_000_000 { return Err("Note is too large (1 MB max)".into()); }
    Ok(())
}

pub fn save_note(conn: &Connection, id: Option<&str>, i: &NoteInput) -> R<Note> {
    check_note(i)?;
    let id = id.map(String::from).unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    let t = now();
    conn.execute("INSERT INTO notes(id,title,body,folder,tags,pinned,project_id,created_at,updated_at,archived) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?8,?9)
        ON CONFLICT(id) DO UPDATE SET title=?2,body=?3,folder=?4,tags=?5,pinned=?6,project_id=?7,updated_at=?8,archived=?9",
        params![id, i.title.trim(), i.body, i.folder.trim(), i.tags.trim(), i.pinned as i64, i.project_id, t, i.archived as i64]).map_err(e)?;
    conn.query_row(&format!("SELECT {NOTE_COLS} FROM notes WHERE id=?1"), [&id], read_note).map_err(e)
}

/// Places a note on the desk. Moving is not an edit, so `updated_at` is left alone.
pub fn move_note(conn: &Connection, id: &str, x: f64, y: f64) -> R<()> {
    if !x.is_finite() || !y.is_finite() || !(0.0..=20_000.0).contains(&x) || !(0.0..=20_000.0).contains(&y) { return Err("Invalid position".into()); }
    if id == SCRATCHPAD { return Err("The scratchpad is not on the desk".into()); }
    if conn.execute("UPDATE notes SET pos_x=?1, pos_y=?2 WHERE id=?3", params![x, y, id]).map_err(e)? == 0 { return Err("Note not found".into()); }
    Ok(())
}

pub fn delete_note(conn: &Connection, id: &str) -> R<()> { conn.execute("DELETE FROM notes WHERE id=?1", [id]).map_err(e)?; Ok(()) }

pub fn scratchpad(conn: &Connection) -> R<String> {
    Ok(conn.query_row("SELECT body FROM notes WHERE id=?1", [SCRATCHPAD], |r| r.get(0)).optional().map_err(e)?.unwrap_or_default())
}

pub fn save_scratchpad(conn: &Connection, body: &str) -> R<()> {
    save_note(conn, Some(SCRATCHPAD), &NoteInput { title: "Scratchpad".into(), body: body.into(), folder: String::new(), tags: String::new(), pinned: false, project_id: None, archived: false }).map(|_| ())
}

// ---------- personal tasks ----------
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PersonalTask { pub id: i64, pub title: String, pub priority: String, pub due_date: Option<String>, pub labels: String, pub recurrence: String, pub done: bool, pub completed_at: Option<i64> }

pub fn list_personal(conn: &Connection) -> R<Vec<PersonalTask>> {
    let mut s = conn.prepare("SELECT id,title,priority,due_date,labels,recurrence,done,completed_at FROM personal_tasks ORDER BY done, due_date IS NULL, due_date, id DESC LIMIT 1000").map_err(e)?;
    let rows = s.query_map([], |r| Ok(PersonalTask { id: r.get(0)?, title: r.get(1)?, priority: r.get(2)?, due_date: r.get(3)?, labels: r.get(4)?, recurrence: r.get(5)?, done: r.get::<_, i64>(6)? == 1, completed_at: r.get(7)? })).map_err(e)?;
    rows.collect::<rusqlite::Result<_>>().map_err(e)
}

pub fn add_personal(conn: &Connection, title: &str, priority: &str, due_date: Option<String>, labels: &str, recurrence: &str) -> R<i64> {
    let title = title.trim();
    if title.is_empty() { return Err("Task title is required".into()); }
    one_of("priority", priority, PRIORITIES)?;
    one_of("recurrence", recurrence, &["none", "daily", "weekly", "monthly"])?;
    valid_date("Due date", &due_date)?;
    let due_date = due_date.filter(|d| !d.is_empty()); // "" must not be stored: it sorts before every real date and reads as overdue
    if recurrence != "none" && due_date.is_none() { return Err("A recurring task needs a due date".into()); }
    conn.execute("INSERT INTO personal_tasks(title,priority,due_date,labels,recurrence,created_at) VALUES(?1,?2,?3,?4,?5,?6)",
        params![title, priority, due_date, labels.trim(), recurrence, now()]).map_err(e)?;
    Ok(conn.last_insert_rowid())
}

/// The `k`-th occurrence after `day`, always counted from the original day so a month-end event does not drift
/// (Jan 31 -> Feb 28 -> Mar 31, not Mar 28).
pub fn nth_date(day: &str, recurrence: &str, k: i64) -> Option<String> {
    let n = day_number(day)?;
    match recurrence {
        "daily" => Some(unix_to_day((n + k) * 86400)),
        "weekly" => Some(unix_to_day((n + 7 * k) * 86400)),
        "monthly" => {
            let (y, m, d): (i64, i64, i64) = (day[0..4].parse().ok()?, day[5..7].parse().ok()?, day[8..10].parse().ok()?);
            let months = y * 12 + (m - 1) + k;
            let (y, m) = (months.div_euclid(12), months.rem_euclid(12) + 1);
            // Clamp to the month's last day (Jan 31 -> Feb 28/29).
            (0..4).map(|j| format!("{y:04}-{m:02}-{:02}", d - j)).find(|s| is_real_date(s))
        }
        _ => None,
    }
}

/// Next occurrence of a recurring date.
pub fn next_date(day: &str, recurrence: &str) -> Option<String> { nth_date(day, recurrence, 1) }

/// Completing a recurring task completes this occurrence and creates the next one.
pub fn set_personal_done(conn: &Connection, id: i64, done: bool) -> R<()> {
    let (title, priority, due, labels, rec): (String, String, Option<String>, String, String) = conn.query_row(
        "SELECT title,priority,due_date,labels,recurrence FROM personal_tasks WHERE id=?1", [id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))).map_err(|_| "Task not found".to_string())?;
    let tx = conn.unchecked_transaction().map_err(e)?;
    // A retry or double click on an already-done task must not spawn another next occurrence.
    let was_done = tx.query_row("SELECT done FROM personal_tasks WHERE id=?1", [id], |r| r.get::<_, i64>(0)).map_err(e)? == 1;
    tx.execute("UPDATE personal_tasks SET done=?1, completed_at=CASE WHEN ?1=1 AND done=1 THEN completed_at ELSE ?2 END WHERE id=?3", params![done as i64, done.then(now), id]).map_err(e)?;
    if done && !was_done && rec != "none" {
        if let Some(next) = due.as_deref().and_then(|d| next_date(d, &rec)) {
            tx.execute("INSERT INTO personal_tasks(title,priority,due_date,labels,recurrence,created_at) VALUES(?1,?2,?3,?4,?5,?6)", params![title, priority, next, labels, rec, now()]).map_err(e)?;
        }
    }
    tx.commit().map_err(e)
}

pub fn delete_personal(conn: &Connection, id: i64) -> R<()> { conn.execute("DELETE FROM personal_tasks WHERE id=?1", [id]).map_err(e)?; Ok(()) }

// ---------- calendar events ----------
#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Event { pub id: i64, pub title: String, pub day: String, pub start_time: Option<String>, pub minutes: i64, pub project_id: Option<String>, pub notes: String, pub recurrence: String }

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EventInput { pub title: String, pub day: String, pub start_time: Option<String>, pub minutes: i64, pub project_id: Option<String>, pub notes: String, pub recurrence: String }

/// `stored_day` is the event's current day when editing: an unchanged day is not re-validated, so an event saved by an older
/// build with a day like 2026-02-30 can still have its title edited.
fn check_event(i: &EventInput, stored_day: Option<&str>) -> R<()> {
    if i.title.trim().is_empty() { return Err("Event title is required".into()); }
    if i.day.is_empty() { return Err("Day is required".into()); }
    if stored_day != Some(i.day.as_str()) { valid_date("Day", &Some(i.day.clone()))?; }
    crate::calendar::valid_time("Start time", &i.start_time)?;
    if i.minutes <= 0 || i.minutes > 24 * 60 { return Err("Duration must be between 1 minute and 24 hours".into()); }
    one_of("recurrence", &i.recurrence, &["none", "daily", "weekly", "monthly"])
}

pub fn save_event(conn: &Connection, id: Option<i64>, i: &EventInput) -> R<()> {
    let stored: Option<String> = match id {
        Some(id) => conn.query_row("SELECT day FROM events WHERE id=?1", [id], |r| r.get(0)).optional().map_err(e)?,
        None => None,
    };
    check_event(i, stored.as_deref())?;
    let st = i.start_time.clone().filter(|s| !s.is_empty());
    match id {
        Some(id) => { if conn.execute("UPDATE events SET title=?1,day=?2,start_time=?3,minutes=?4,project_id=?5,notes=?6,recurrence=?7 WHERE id=?8",
            params![i.title.trim(), i.day, st, i.minutes, i.project_id, i.notes, i.recurrence, id]).map_err(e)? == 0 { return Err("Event not found".into()); } }
        None => { conn.execute("INSERT INTO events(title,day,start_time,minutes,project_id,notes,recurrence,created_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)",
            params![i.title.trim(), i.day, st, i.minutes, i.project_id, i.notes, i.recurrence, now()]).map_err(e)?; }
    }
    Ok(())
}

pub fn delete_event(conn: &Connection, id: i64) -> R<()> { conn.execute("DELETE FROM events WHERE id=?1", [id]).map_err(e)?; Ok(()) }

/// Events in [from, to], recurring ones expanded into each occurrence (capped at 500).
pub fn list_events(conn: &Connection, from: &str, to: &str) -> R<Vec<Event>> {
    valid_date("from", &Some(from.into()))?; valid_date("to", &Some(to.into()))?;
    let mut s = conn.prepare("SELECT id,title,day,start_time,minutes,project_id,notes,recurrence FROM events WHERE day<=?2 AND (day>=?1 OR recurrence<>'none')").map_err(e)?;
    let base = s.query_map([from, to], |r| Ok(Event { id: r.get(0)?, title: r.get(1)?, day: r.get(2)?, start_time: r.get(3)?, minutes: r.get(4)?, project_id: r.get(5)?, notes: r.get(6)?, recurrence: r.get(7)? }))
        .map_err(e)?.collect::<rusqlite::Result<Vec<_>>>().map_err(e)?;
    let mut out = Vec::new();
    for ev in base {
        // Every occurrence is computed from the original day (k = 0, 1, 2 ...), never from the previous occurrence.
        for k in 0.. {
            let Some(d) = (if k == 0 { Some(ev.day.clone()) } else { nth_date(&ev.day, &ev.recurrence, k) }) else { break };
            if d.as_str() > to || out.len() >= 500 { break; }
            if d.as_str() >= from { out.push(Event { day: d, ..ev.clone() }); }
        }
    }
    out.sort_by(|a, b| (&a.day, &a.start_time).cmp(&(&b.day, &b.start_time)));
    Ok(out)
}

// ---------- notifications ----------
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Notification { pub id: i64, pub category: String, pub title: String, pub body: String, pub target: String, pub priority: String, pub read: bool, pub created_at: i64 }

pub const CATEGORIES: &[&str] = &["prompt", "approval", "scheduler", "deadline", "task", "git", "preview", "agent", "backup", "calendar", "system"];

/// Records a notification unless its category is muted in setting `notify.muted` (comma list).
pub fn notify(conn: &Connection, category: &str, title: &str, body: &str, target: &str, priority: &str) -> R<Option<i64>> {
    one_of("category", category, CATEGORIES)?;
    let muted = crate::projects::get_setting(conn, "notify.muted")?.unwrap_or_default();
    if muted.split(',').any(|m| m.trim() == category) { return Ok(None); }
    conn.execute("INSERT INTO notifications(category,title,body,target,priority,created_at) VALUES(?1,?2,?3,?4,?5,?6)",
        params![category, title, body, target, priority, now()]).map_err(e)?;
    Ok(Some(conn.last_insert_rowid()))
}

pub fn list_notifications(conn: &Connection, after_id: i64) -> R<Vec<Notification>> {
    let mut s = conn.prepare("SELECT id,category,title,body,target,priority,read,created_at FROM notifications WHERE dismissed=0 AND id>?1 ORDER BY id DESC LIMIT 200").map_err(e)?;
    let rows = s.query_map([after_id], |r| Ok(Notification { id: r.get(0)?, category: r.get(1)?, title: r.get(2)?, body: r.get(3)?, target: r.get(4)?, priority: r.get(5)?, read: r.get::<_, i64>(6)? == 1, created_at: r.get(7)? })).map_err(e)?;
    rows.collect::<rusqlite::Result<_>>().map_err(e)
}

/// `id = None` applies to all.
pub fn mark_notifications(conn: &Connection, id: Option<i64>, dismiss: bool) -> R<()> {
    let col = if dismiss { "dismissed" } else { "read" };
    conn.execute(&format!("UPDATE notifications SET {col}=1 WHERE ?1 IS NULL OR id=?1"), [id]).map_err(e)?;
    Ok(())
}

/// Turns due reminders, deadlines and overdue items into notifications once per item per day.
pub fn scan_due(conn: &Connection, today: &str) -> R<usize> {
    valid_date("today", &Some(today.into()))?;
    let mut n = 0;
    let mut once = |key: String, cat: &str, title: String, body: String, target: String| -> R<()> {
        let seen: Option<String> = crate::projects::get_setting(conn, &key)?;
        if seen.as_deref() == Some(today) { return Ok(()); }
        conn.execute("INSERT INTO settings(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=?2", params![key, today]).map_err(e)?;
        if notify(conn, cat, &title, &body, &target, "normal")?.is_some() { n += 1; }
        Ok(())
    };
    let rows: Vec<(i64, String)> = conn.prepare("SELECT id,title FROM reminders WHERE done=0 AND day<=?1").map_err(e)?
        .query_map([today], |r| Ok((r.get(0)?, r.get(1)?))).map_err(e)?.collect::<rusqlite::Result<_>>().map_err(e)?;
    for (id, t) in rows { once(format!("seen.reminder.{id}"), "calendar", format!("Reminder: {t}"), "Due today or earlier".into(), "Calendar".into())?; }
    let rows: Vec<(String, String, String)> = conn.prepare("SELECT id,name,target_date FROM projects WHERE status IN ('active','planning') AND target_date IS NOT NULL AND target_date<=date(?1,'+3 days')").map_err(e)?
        .query_map([today], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).map_err(e)?.collect::<rusqlite::Result<_>>().map_err(e)?;
    for (id, name, d) in rows { once(format!("seen.deadline.{id}"), "deadline", format!("Deadline: {name}"), format!("Target date {d}"), format!("project:{id}"))?; }
    let overdue: i64 = conn.query_row("SELECT COUNT(*) FROM tasks WHERE due_date<?1 AND status NOT IN ('completed','cancelled') AND project_id IN (SELECT id FROM projects WHERE status<>'archived')", [today], |r| r.get(0)).map_err(e)?;
    let personal: i64 = conn.query_row("SELECT COUNT(*) FROM personal_tasks WHERE done=0 AND due_date<>'' AND due_date<?1", [today], |r| r.get(0)).map_err(e)?;
    if overdue + personal > 0 { once("seen.overdue".into(), "task", format!("{} overdue task(s)", overdue + personal), "Open Tasks & Notes to review them".into(), "Tasks".into())?; }
    Ok(n)
}

// ---------- manual timer ----------
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Timer { pub project_id: String, pub task_id: Option<String>, pub note: String, pub running: bool, pub elapsed_seconds: i64, pub started_at: i64 }

pub fn timer(conn: &Connection) -> R<Option<Timer>> {
    conn.query_row("SELECT project_id,task_id,note,running_since,accumulated,started_at FROM active_timer WHERE id=1", [], |r| {
        let since: Option<i64> = r.get(3)?; let acc: i64 = r.get(4)?;
        Ok(Timer { project_id: r.get(0)?, task_id: r.get(1)?, note: r.get(2)?, running: since.is_some(), elapsed_seconds: acc + since.map(|s| (now() - s).max(0)).unwrap_or(0), started_at: r.get(5)? })
    }).optional().map_err(e)
}

pub fn timer_start(conn: &Connection, project_id: &str, task_id: Option<String>, note: &str) -> R<Timer> {
    if timer(conn)?.is_some() { return Err("A timer is already running; stop it first".into()); }
    if let Some(t) = task_id.as_deref() {
        let ok: i64 = conn.query_row("SELECT COUNT(*) FROM tasks WHERE id=?1 AND project_id=?2", params![t, project_id], |r| r.get(0)).map_err(e)?;
        if ok == 0 { return Err("Task does not belong to this project".into()); }
    }
    conn.execute("INSERT INTO active_timer(id,project_id,task_id,note,running_since,accumulated,started_at) VALUES(1,?1,?2,?3,?4,0,?4)", params![project_id, task_id, note, now()])
        .map_err(|x| if x.to_string().contains("FOREIGN KEY") { "Project or task not found".into() } else { e(x) })?;
    timer(conn)?.ok_or("Timer did not start".into())
}

pub fn timer_pause(conn: &Connection, pause: bool) -> R<Timer> {
    let t = timer(conn)?.ok_or("No timer is running")?;
    if pause && t.running { conn.execute("UPDATE active_timer SET accumulated=accumulated+(?1-running_since), running_since=NULL WHERE id=1", [now()]).map_err(e)?; }
    if !pause && !t.running { conn.execute("UPDATE active_timer SET running_since=?1 WHERE id=1", [now()]).map_err(e)?; }
    timer(conn)?.ok_or("No timer".into())
}

/// Stops the timer and records the time as an actual work session (source `timer`), minus `exclude_seconds` of idle time.
pub fn timer_stop(conn: &Connection, exclude_seconds: i64) -> R<i64> {
    let t = timer(conn)?.ok_or("No timer is running")?;
    let minutes = ((t.elapsed_seconds - exclude_seconds.max(0)).max(0) + 30) / 60;
    let tx = conn.unchecked_transaction().map_err(e)?;
    if minutes > 0 {
        let start = unix_to_day(t.started_at);
        tx.execute("INSERT INTO work_sessions(project_id,task_id,kind,source,day,minutes,note,created_at) VALUES(?1,?2,'actual','timer',?3,?4,?5,?6)",
            params![t.project_id, t.task_id, start, minutes, t.note, now()]).map_err(e)?;
    }
    tx.execute("DELETE FROM active_timer", []).map_err(e)?;
    tx.commit().map_err(e)?;
    Ok(minutes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::memory;
    use crate::projects::{create_project, tests_input};

    #[test]
    fn notes_save_search_and_scratchpad_is_separate() {
        let c = memory();
        let n = save_note(&c, None, &NoteInput { title: "Deploy steps".into(), body: "run cargo build".into(), archived: false, folder: "ops".into(), tags: "release".into(), pinned: true, project_id: None }).unwrap();
        save_scratchpad(&c, "quick thought").unwrap();
        assert_eq!(list_notes(&c, "cargo", false).unwrap().len(), 1);
        assert_eq!(list_notes(&c, "", false).unwrap().len(), 1); // scratchpad not listed
        assert_eq!(scratchpad(&c).unwrap(), "quick thought");
        assert_eq!(list_notes(&c, "100%", false).unwrap().len(), 0); // LIKE wildcards escaped
        save_note(&c, Some(&n.id), &NoteInput { title: "Deploy".into(), body: "".into(), folder: "".into(), tags: "".into(), pinned: false, project_id: None, archived: false }).unwrap();
        assert_eq!(list_notes(&c, "", false).unwrap()[0].title, "Deploy");
        // v3 desk: moving keeps the edit date; archiving moves it out of the desk list; bad positions are refused
        c.execute("UPDATE notes SET updated_at=1 WHERE id=?1", [&n.id]).unwrap();
        move_note(&c, &n.id, 120.5, 64.0).unwrap();
        let moved = &list_notes(&c, "", false).unwrap()[0];
        assert_eq!((moved.pos_x, moved.pos_y, moved.updated_at), (Some(120.5), Some(64.0), 1));
        assert!(move_note(&c, &n.id, f64::NAN, 0.0).is_err() && move_note(&c, &n.id, -5.0, 0.0).is_err() && move_note(&c, SCRATCHPAD, 1.0, 1.0).is_err());
        save_note(&c, Some(&n.id), &NoteInput { title: "Deploy".into(), body: "".into(), folder: "Ideas".into(), tags: "".into(), pinned: false, project_id: None, archived: true }).unwrap();
        assert_eq!((list_notes(&c, "", false).unwrap().len(), list_notes(&c, "", true).unwrap().len()), (0, 1));
    }

    #[test]
    fn recurring_personal_task_rolls_forward() {
        let c = memory();
        assert!(add_personal(&c, "Pay", "medium", None, "", "monthly").is_err());
        let id = add_personal(&c, "Pay", "medium", Some("2026-01-31".into()), "", "monthly").unwrap();
        set_personal_done(&c, id, true).unwrap();
        let all = list_personal(&c).unwrap();
        assert_eq!(all.len(), 2);
        assert_eq!(all.iter().find(|t| !t.done).unwrap().due_date.as_deref(), Some("2026-02-28"));
        assert_eq!(next_date("2026-12-15", "monthly").as_deref(), Some("2027-01-15"));
        // completing again (retry / double click) does not create a second next occurrence; "" is not stored as a date
        set_personal_done(&c, id, true).unwrap();
        assert_eq!(list_personal(&c).unwrap().len(), 2);
        let plain = add_personal(&c, "No date", "low", Some("".into()), "", "none").unwrap();
        assert_eq!(list_personal(&c).unwrap().iter().find(|t| t.id == plain).unwrap().due_date, None);
        assert!(add_personal(&c, "Rec", "low", Some("".into()), "", "daily").is_err());
    }

    #[test]
    fn month_end_events_do_not_drift_and_events_need_a_day() {
        let c = memory();
        assert_eq!(nth_date("2026-01-31", "monthly", 1).as_deref(), Some("2026-02-28"));
        assert_eq!(nth_date("2026-01-31", "monthly", 2).as_deref(), Some("2026-03-31"));
        assert_eq!(nth_date("2026-11-30", "monthly", 3).as_deref(), Some("2027-02-28"));
        let ev = |day: &str, rec: &str| EventInput { title: "Rent".into(), day: day.into(), start_time: None, minutes: 30, project_id: None, notes: "".into(), recurrence: rec.into() };
        save_event(&c, None, &ev("2026-01-31", "monthly")).unwrap();
        let days: Vec<String> = list_events(&c, "2026-01-01", "2026-05-31").unwrap().into_iter().map(|e| e.day).collect();
        assert_eq!(days, vec!["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30", "2026-05-31"]);
        assert!(save_event(&c, None, &ev("", "none")).is_err() && save_event(&c, None, &ev("2026-02-30", "none")).is_err());
        // an impossible day stored by an older build still reads, and the event can be edited without touching the day
        c.execute("INSERT INTO events(title,day,minutes,created_at) VALUES('Old','2026-02-28',30,1)", []).unwrap();
        let id: i64 = c.query_row("SELECT id FROM events WHERE title='Old'", [], |r| r.get(0)).unwrap();
        c.execute("UPDATE events SET day='2026-02-30' WHERE id=?1", [id]).unwrap();
        assert!(list_events(&c, "2026-02-01", "2026-03-31").unwrap().iter().any(|x| x.title == "Old")); // the stored row still reads
        save_event(&c, Some(id), &ev("2026-02-30", "none")).unwrap();
        assert!(save_event(&c, Some(id), &ev("2026-02-31", "none")).is_err()); // changing it to another impossible day is refused
    }

    #[test]
    fn notes_search_treats_backslash_literally_and_timer_task_must_match_project() {
        let c = memory();
        let note = |t: &str| NoteInput { title: t.into(), body: "".into(), folder: "".into(), tags: "".into(), pinned: false, project_id: None, archived: false };
        save_note(&c, None, &note(r"C:\temp")).unwrap();
        save_note(&c, None, &note("C:temp")).unwrap();
        assert_eq!(list_notes(&c, r"C:\temp", false).unwrap().len(), 1);
        let p = create_project(&c, &tests_input("A")).unwrap();
        let q = create_project(&c, &tests_input("B")).unwrap();
        let t = crate::tasks::create_task(&c, &crate::tasks::TaskInput::new(&q.id, "other project's task")).unwrap();
        assert!(timer_start(&c, &p.id, Some(t.id.clone()), "").unwrap_err().contains("does not belong"));
        assert!(timer(&c).unwrap().is_none());
        timer_start(&c, &q.id, Some(t.id), "").unwrap();
    }

    #[test]
    fn due_scan_ignores_archived_projects() {
        let c = memory();
        let mut i = tests_input("Parked"); i.status = "archived".into();
        let p = create_project(&c, &i).unwrap();
        let mut t = crate::tasks::TaskInput::new(&p.id, "old"); t.due_date = Some("2020-01-01".into());
        crate::tasks::create_task(&c, &t).unwrap();
        c.execute("INSERT INTO personal_tasks(title,due_date,created_at) VALUES('legacy undated','',1)", []).unwrap(); // rows stored by older builds
        assert_eq!(scan_due(&c, "2026-11-10").unwrap(), 0); // neither an archived project's task nor an undated one is overdue
    }

    #[test]
    fn events_expand_recurrence_within_range() {
        let c = memory();
        save_event(&c, None, &EventInput { title: "Standup".into(), day: "2026-11-02".into(), start_time: Some("09:00".into()), minutes: 15, project_id: None, notes: "".into(), recurrence: "weekly".into() }).unwrap();
        save_event(&c, None, &EventInput { title: "One".into(), day: "2026-11-20".into(), start_time: None, minutes: 60, project_id: None, notes: "".into(), recurrence: "none".into() }).unwrap();
        let v = list_events(&c, "2026-11-08", "2026-11-30").unwrap();
        assert_eq!(v.iter().filter(|e| e.title == "Standup").count(), 4); // 9th, 16th, 23rd, 30th
        assert_eq!(v.len(), 5);
        assert!(save_event(&c, None, &EventInput { title: "".into(), day: "2026-11-02".into(), start_time: None, minutes: 15, project_id: None, notes: "".into(), recurrence: "none".into() }).is_err());
    }

    #[test]
    fn notifications_respect_mutes_and_due_scan_is_once_per_day() {
        let c = memory();
        crate::projects::set_setting(&c, "notify.muted", "git").unwrap();
        assert!(notify(&c, "git", "x", "", "", "normal").unwrap().is_none());
        assert!(notify(&c, "nope", "x", "", "", "normal").is_err());
        crate::calendar::add_reminder(&c, None, "Call", "2026-11-10", None).unwrap();
        assert_eq!(scan_due(&c, "2026-11-10").unwrap(), 1);
        assert_eq!(scan_due(&c, "2026-11-10").unwrap(), 0);
        mark_notifications(&c, None, true).unwrap();
        assert!(list_notifications(&c, 0).unwrap().is_empty());
    }

    #[test]
    fn timer_records_work_session_minus_idle() {
        let c = memory();
        let p = create_project(&c, &tests_input("T")).unwrap();
        timer_start(&c, &p.id, None, "focus").unwrap();
        assert!(timer_start(&c, &p.id, None, "").is_err());
        c.execute("UPDATE active_timer SET running_since=running_since-3600", []).unwrap();
        assert_eq!(timer_stop(&c, 600).unwrap(), 50);
        let src: String = c.query_row("SELECT source FROM work_sessions", [], |r| r.get(0)).unwrap();
        assert_eq!(src, "timer");
        assert!(timer(&c).unwrap().is_none());
    }
}
