//! Milestones, work sessions (planned vs actual time) and explained next-task recommendations.
use crate::projects::event;
use crate::tasks::{list_all_tasks, Task};
use crate::util::*;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

type R<T> = Result<T, String>;
fn e<T: ToString>(x: T) -> String { x.to_string() }

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Milestone {
    pub id: String, pub project_id: String, pub phase_id: Option<String>, pub title: String,
    pub due_date: Option<String>, pub completed_at: Option<i64>, pub created_at: i64, pub weight: f64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkSession {
    pub id: i64, pub project_id: String, pub task_id: Option<String>, pub kind: String, pub source: String,
    pub day: String, pub minutes: i64, pub note: String, pub created_at: i64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkSessionInput { pub project_id: String, pub task_id: Option<String>, pub kind: String, pub day: String, pub minutes: i64, pub note: String }

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TimeSummary { pub planned_minutes: i64, pub actual_minutes: i64 }

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Recommendation { pub task: Task, pub project_name: String, pub score: i64, pub reasons: Vec<String> }

// ---------- milestones ----------
const MSELECT: &str = "SELECT id,project_id,phase_id,title,due_date,completed_at,created_at,weight FROM milestones";
fn mread(r: &rusqlite::Row<'_>) -> rusqlite::Result<Milestone> {
    Ok(Milestone { id: r.get(0)?, project_id: r.get(1)?, phase_id: r.get(2)?, title: r.get(3)?, due_date: r.get(4)?, completed_at: r.get(5)?, created_at: r.get(6)?, weight: r.get(7)? })
}

pub fn list_milestones(conn: &Connection, project_id: Option<&str>) -> R<Vec<Milestone>> {
    let mut s = conn.prepare(&format!("{MSELECT} WHERE ?1 IS NULL OR project_id=?1 ORDER BY due_date IS NULL, due_date, created_at")).map_err(e)?;
    let rows = s.query_map([project_id], mread).map_err(e)?;
    rows.collect::<rusqlite::Result<_>>().map_err(e)
}

pub fn add_milestone(conn: &Connection, project_id: &str, title: &str, due_date: Option<String>, phase_id: Option<String>) -> R<Milestone> {
    let title = title.trim();
    if title.is_empty() || title.chars().count() > 120 { return Err("Milestone title is required (max 120 characters)".into()); }
    valid_date("Due date", &due_date)?;
    if let Some(ph) = phase_id.as_deref() {
        let ok: i64 = conn.query_row("SELECT COUNT(*) FROM phases WHERE id=?1 AND project_id=?2", params![ph, project_id], |r| r.get(0)).map_err(e)?;
        if ok == 0 { return Err("Phase does not belong to this project".into()); }
    }
    let id = uuid::Uuid::new_v4().to_string();
    let due = due_date.filter(|d| !d.is_empty());
    conn.execute("INSERT INTO milestones(id,project_id,phase_id,title,due_date,created_at) VALUES(?1,?2,?3,?4,?5,?6)", params![id, project_id, phase_id, title, due, now()])
        .map_err(|x| if x.to_string().contains("FOREIGN KEY") { "Project not found".into() } else { e(x) })?;
    event(conn, project_id, "milestone", &format!("Milestone added: {title}")).map_err(e)?;
    conn.query_row(&format!("{MSELECT} WHERE id=?1"), [id], mread).map_err(e)
}

/// Milestone completion is an explicit user action, never inferred from task status.
pub fn set_milestone_done(conn: &Connection, id: &str, done: bool) -> R<()> {
    let row: Option<(String, String)> = conn.query_row("SELECT project_id,title FROM milestones WHERE id=?1", [id], |r| Ok((r.get(0)?, r.get(1)?))).optional().map_err(e)?;
    let (project_id, title) = row.ok_or("Milestone not found")?;
    conn.execute("UPDATE milestones SET completed_at=?1 WHERE id=?2", params![done.then(now), id]).map_err(e)?;
    event(conn, &project_id, "milestone", &format!("Milestone {}: {title}", if done { "confirmed complete" } else { "reopened" })).map_err(e)?;
    Ok(())
}

/// Tasks linked to a deleted milestone are kept (milestone_id → NULL).
pub fn delete_milestone(conn: &Connection, id: &str) -> R<()> {
    conn.execute("DELETE FROM milestones WHERE id=?1", [id]).map_err(e)?;
    Ok(())
}

// ---------- work sessions ----------
pub fn add_work_session(conn: &Connection, i: &WorkSessionInput) -> R<WorkSession> {
    one_of("session kind", &i.kind, &["planned", "actual"])?;
    if i.day.is_empty() { return Err("Day is required".into()); }
    valid_date("Day", &Some(i.day.clone()))?;
    if !(1..=24 * 60).contains(&i.minutes) { return Err("Minutes must be between 1 and 1440".into()); }
    if i.note.chars().count() > 500 { return Err("Note is too long (max 500 characters)".into()); }
    if let Some(t) = i.task_id.as_deref() {
        let ok: i64 = conn.query_row("SELECT COUNT(*) FROM tasks WHERE id=?1 AND project_id=?2", params![t, i.project_id], |r| r.get(0)).map_err(e)?;
        if ok == 0 { return Err("Task does not belong to this project".into()); }
    }
    conn.execute("INSERT INTO work_sessions(project_id,task_id,kind,source,day,minutes,note,created_at) VALUES(?1,?2,?3,'manual',?4,?5,?6,?7)",
        params![i.project_id, i.task_id, i.kind, i.day, i.minutes, i.note.trim(), now()])
        .map_err(|x| if x.to_string().contains("FOREIGN KEY") { "Project not found".into() } else { e(x) })?;
    let id = conn.last_insert_rowid();
    conn.query_row("SELECT id,project_id,task_id,kind,source,day,minutes,note,created_at FROM work_sessions WHERE id=?1", [id], wread).map_err(e)
}

fn wread(r: &rusqlite::Row<'_>) -> rusqlite::Result<WorkSession> {
    Ok(WorkSession { id: r.get(0)?, project_id: r.get(1)?, task_id: r.get(2)?, kind: r.get(3)?, source: r.get(4)?, day: r.get(5)?, minutes: r.get(6)?, note: r.get(7)?, created_at: r.get(8)? })
}

pub fn list_work_sessions(conn: &Connection, project_id: Option<&str>) -> R<Vec<WorkSession>> {
    let mut s = conn.prepare("SELECT id,project_id,task_id,kind,source,day,minutes,note,created_at FROM work_sessions WHERE ?1 IS NULL OR project_id=?1 ORDER BY day DESC, id DESC LIMIT 500").map_err(e)?;
    let rows = s.query_map([project_id], wread).map_err(e)?;
    rows.collect::<rusqlite::Result<_>>().map_err(e)
}

pub fn delete_work_session(conn: &Connection, id: i64) -> R<()> {
    conn.execute("DELETE FROM work_sessions WHERE id=?1", [id]).map_err(e)?;
    Ok(())
}

/// Planned vs actual minutes from `since` (YYYY-MM-DD, inclusive). Only recorded time is counted — nothing is estimated.
pub fn time_summary(conn: &Connection, project_id: Option<&str>, since: &str) -> R<TimeSummary> {
    let sum = |kind: &str| -> R<i64> {
        conn.query_row("SELECT COALESCE(SUM(minutes),0) FROM work_sessions WHERE kind=?1 AND day>=?2 AND (?3 IS NULL OR project_id=?3)", params![kind, since, project_id], |r| r.get(0)).map_err(e)
    };
    Ok(TimeSummary { planned_minutes: sum("planned")?, actual_minutes: sum("actual")? })
}

// ---------- recommendations ----------
pub fn days_until(today: &str, date: &str) -> Option<i64> { days_between(today, date) }

/// Pure scoring so the explanation always matches the number. `available_minutes` is optional.
pub fn score_task(t: &Task, project_priority: &str, today: &str, unblocks: usize, available_minutes: Option<i64>) -> (i64, Vec<String>) {
    let mut score = 0;
    let mut why = Vec::new();
    let p = match t.priority.as_str() { "critical" => 40, "high" => 30, "medium" => 20, _ => 10 };
    score += p;
    why.push(format!("{} priority (+{p})", t.priority));
    let pp = match project_priority { "critical" => 15, "high" => 10, "medium" => 5, _ => 0 };
    if pp > 0 { score += pp; why.push(format!("{project_priority}-priority project (+{pp})")); }
    if let Some(d) = t.due_date.as_deref().and_then(|d| days_until(today, d)) {
        let (pts, msg) = match d {
            d if d < 0 => (35, format!("overdue by {} day(s)", -d)),
            0 => (30, "due today".to_string()),
            1..=3 => (20, format!("due in {d} day(s)")),
            4..=7 => (10, format!("due in {d} days")),
            _ => (0, String::new()),
        };
        if pts > 0 { score += pts; why.push(format!("{msg} (+{pts})")); }
    }
    match t.status.as_str() {
        "in_progress" => { score += 10; why.push("already in progress (+10)".into()); }
        "ready" => { score += 5; why.push("marked ready (+5)".into()); }
        _ => {}
    }
    if unblocks > 0 { let pts = (unblocks as i64 * 5).min(15); score += pts; why.push(format!("unblocks {unblocks} task(s) (+{pts})")); }
    if let (Some(avail), Some(est)) = (available_minutes, t.estimate_minutes) {
        if est <= avail { score += 5; why.push(format!("fits your {avail} min (+5)")); } else { score -= 10; why.push(format!("needs {est} min, more than available (−10)")); }
    }
    (score, why)
}

/// Suggestions only — nothing is reordered or changed. Excludes done/blocked/awaiting tasks, tasks with unmet
/// dependencies, parents that still have open subtasks, and projects that are not active.
pub fn recommend(conn: &Connection, today: &str, available_minutes: Option<i64>, limit: usize) -> R<Vec<Recommendation>> {
    let tasks = list_all_tasks(conn)?;
    let mut projects: HashMap<String, (String, String, String)> = HashMap::new();
    let mut s = conn.prepare("SELECT id,name,priority,status FROM projects").map_err(e)?;
    for r in s.query_map([], |r| Ok((r.get::<_, String>(0)?, (r.get(1)?, r.get(2)?, r.get(3)?)))).map_err(e)? { let (k, v) = r.map_err(e)?; projects.insert(k, v); }
    let status: HashMap<&str, &str> = tasks.iter().map(|t| (t.id.as_str(), t.status.as_str())).collect();
    let open_parents: HashSet<&str> = tasks.iter().filter(|t| !matches!(t.status.as_str(), "completed" | "cancelled")).filter_map(|t| t.parent_id.as_deref()).collect();
    let mut dependents: HashMap<&str, usize> = HashMap::new();
    // Only dependents that are still open can be unblocked; finished or cancelled ones must not inflate the score.
    for t in tasks.iter().filter(|t| !matches!(t.status.as_str(), "completed" | "cancelled")) { for d in &t.depends_on { *dependents.entry(d.as_str()).or_default() += 1; } }
    let mut out: Vec<Recommendation> = tasks.iter()
        .filter(|t| matches!(t.status.as_str(), "backlog" | "ready" | "in_progress"))
        .filter(|t| !open_parents.contains(t.id.as_str()))
        .filter(|t| t.depends_on.iter().all(|d| matches!(status.get(d.as_str()), Some(&"completed") | Some(&"cancelled"))))
        .filter_map(|t| {
            let (name, prio, pstatus) = projects.get(&t.project_id)?;
            if pstatus != "active" { return None; }
            let (score, reasons) = score_task(t, prio, today, dependents.get(t.id.as_str()).copied().unwrap_or(0), available_minutes);
            Some(Recommendation { task: t.clone(), project_name: name.clone(), score, reasons })
        }).collect();
    out.sort_by(|a, b| b.score.cmp(&a.score).then(a.task.created_at.cmp(&b.task.created_at)));
    out.truncate(limit);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::memory;
    use crate::projects::{create_project, tests_input};
    use crate::tasks::{create_task, set_dependencies, set_task_status, test_task, TaskInput};

    #[test]
    fn date_math() {
        assert_eq!(days_until("2026-11-10", "2026-11-12"), Some(2));
        assert_eq!(days_until("2026-12-31", "2027-01-01"), Some(1));
        assert_eq!(days_until("2026-03-01", "2026-02-28"), Some(-1));
        assert_eq!(days_until("2024-02-28", "2024-03-01"), Some(2)); // leap year
        assert_eq!(days_until("bad", "2026-01-01"), None);
    }

    #[test]
    fn scoring_explains_itself() {
        let mut t = test_task("a", None, None, "in_progress");
        t.priority = "high".into(); t.due_date = Some("2026-11-09".into()); t.estimate_minutes = Some(30);
        let (score, why) = score_task(&t, "critical", "2026-11-10", 2, Some(60));
        assert_eq!(score, 30 + 15 + 35 + 10 + 10 + 5);
        assert!(why.iter().any(|w| w.contains("overdue by 1")));
        assert_eq!(why.len(), 6);
    }

    #[test]
    fn recommend_skips_blocked_and_inactive() {
        let c = memory();
        let p = create_project(&c, &tests_input("Active")).unwrap();
        let mut paused = tests_input("Paused"); paused.status = "paused".into();
        let q = create_project(&c, &paused).unwrap();
        let a = create_task(&c, &TaskInput::new(&p.id, "first")).unwrap();
        let b = create_task(&c, &TaskInput::new(&p.id, "second")).unwrap();
        set_dependencies(&c, &b.id, &[a.id.clone()]).unwrap();
        let mut blocked = TaskInput::new(&p.id, "stuck"); blocked.status = "blocked".into();
        create_task(&c, &blocked).unwrap();
        create_task(&c, &TaskInput::new(&q.id, "paused work")).unwrap();
        let r = recommend(&c, "2026-11-10", None, 10).unwrap();
        assert_eq!(r.iter().map(|x| x.task.title.as_str()).collect::<Vec<_>>(), vec!["first"]);
        assert!(r[0].reasons.iter().any(|w| w.contains("unblocks 1")));
        let again = create_task(&c, &TaskInput::new(&p.id, "third")).unwrap();
        set_dependencies(&c, &again.id, &[a.id.clone()]).unwrap();
        set_task_status(&c, &again.id, "cancelled").unwrap();
        assert!(recommend(&c, "2026-11-10", None, 10).unwrap()[0].reasons.iter().any(|w| w.contains("unblocks 1 task")), "a cancelled dependent is not unblocked");
        set_task_status(&c, &a.id, "completed").unwrap();
        assert_eq!(recommend(&c, "2026-11-10", None, 10).unwrap()[0].task.title, "second");
    }

    #[test]
    fn milestones_and_time() {
        let c = memory();
        let p = create_project(&c, &tests_input("P")).unwrap();
        let m = add_milestone(&c, &p.id, "Beta", Some("2026-12-01".into()), None).unwrap();
        assert!(add_milestone(&c, &p.id, " ", None, None).is_err());
        assert!(add_milestone(&c, &p.id, "x", Some("12/01".into()), None).is_err());
        set_milestone_done(&c, &m.id, true).unwrap();
        assert!(list_milestones(&c, Some(&p.id)).unwrap()[0].completed_at.is_some());
        let mut i = TaskInput::new(&p.id, "t"); i.milestone_id = Some(m.id.clone());
        let t = create_task(&c, &i).unwrap();
        delete_milestone(&c, &m.id).unwrap();
        assert!(crate::tasks::get_task(&c, &t.id).unwrap().milestone_id.is_none());

        let ws = |kind: &str, day: &str, minutes| WorkSessionInput { project_id: p.id.clone(), task_id: None, kind: kind.into(), day: day.into(), minutes, note: "".into() };
        add_work_session(&c, &ws("planned", "2026-11-10", 120)).unwrap();
        add_work_session(&c, &ws("actual", "2026-11-10", 90)).unwrap();
        add_work_session(&c, &ws("actual", "2026-10-01", 60)).unwrap();
        assert!(add_work_session(&c, &ws("guess", "2026-11-10", 5)).is_err());
        assert!(add_work_session(&c, &ws("actual", "2026-11-10", 0)).is_err());
        assert_eq!(time_summary(&c, Some(&p.id), "2026-11-01").unwrap(), TimeSummary { planned_minutes: 120, actual_minutes: 90 });
        assert_eq!(time_summary(&c, None, "2026-01-01").unwrap().actual_minutes, 150);
    }
}
