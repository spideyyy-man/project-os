//! Phases, tasks, roadmap suggestions and transparent progress calculation.
use crate::projects::event;
use crate::util::*;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

type R<T> = Result<T, String>;
fn e<T: ToString>(x: T) -> String { x.to_string() }

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Phase { pub id: String, pub project_id: String, pub name: String, pub position: i64, pub weight: f64 }

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: String, pub project_id: String, pub phase_id: Option<String>, pub parent_id: Option<String>,
    pub title: String, pub description: String, pub status: String, pub priority: String,
    pub due_date: Option<String>, pub estimate_minutes: Option<i64>,
    pub created_at: i64, pub updated_at: i64, pub completed_at: Option<i64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskInput {
    pub project_id: String, pub phase_id: Option<String>, pub parent_id: Option<String>,
    pub title: String, pub description: String, pub status: String, pub priority: String,
    pub due_date: Option<String>, pub estimate_minutes: Option<i64>,
}

impl TaskInput {
    #[cfg(test)]
    pub fn new(project_id: &str, title: &str) -> Self {
        Self { project_id: project_id.into(), phase_id: None, parent_id: None, title: title.into(), description: "".into(),
            status: "backlog".into(), priority: "medium".into(), due_date: None, estimate_minutes: None }
    }
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PhaseProgress { pub phase_id: Option<String>, pub completed: i64, pub eligible: i64, pub percent: Option<f64> }

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Progress { pub percent: Option<f64>, pub completed: i64, pub eligible: i64, pub phases: Vec<PhaseProgress> }

/// Transparent progress rules:
/// * cancelled tasks are excluded; blocked tasks stay incomplete;
/// * a parent with at least one non-cancelled subtask is represented by its subtasks (no double counting);
/// * phase % = completed/eligible within the phase; project % = weighted mean of phases that have eligible work
///   (tasks without a phase form one unphased bucket with weight 1); no eligible work → unknown (None), never 0%/100%.
pub fn compute_progress(tasks: &[Task], phases: &[Phase]) -> Progress {
    let live_parents: HashSet<&str> = tasks.iter().filter(|t| t.status != "cancelled").filter_map(|t| t.parent_id.as_deref()).collect();
    let mut buckets: HashMap<Option<&str>, (i64, i64)> = HashMap::new();
    for t in tasks.iter().filter(|t| t.status != "cancelled" && !live_parents.contains(t.id.as_str())) {
        let b = buckets.entry(t.phase_id.as_deref()).or_insert((0, 0));
        b.1 += 1;
        if t.status == "completed" { b.0 += 1; }
    }
    let pct = |c: i64, n: i64| if n == 0 { None } else { Some(c as f64 / n as f64 * 100.0) };
    let mut out = Vec::new();
    let (mut wsum, mut acc, mut done, mut all) = (0.0, 0.0, 0, 0);
    let mut push = |id: Option<&str>, weight: f64, out: &mut Vec<PhaseProgress>| {
        let (c, n) = buckets.get(&id).copied().unwrap_or((0, 0));
        out.push(PhaseProgress { phase_id: id.map(String::from), completed: c, eligible: n, percent: pct(c, n) });
        if n > 0 { wsum += weight; acc += weight * c as f64 / n as f64; done += c; all += n; }
    };
    for p in phases { push(Some(p.id.as_str()), p.weight, &mut out); }
    if buckets.contains_key(&None) { push(None, 1.0, &mut out); }
    Progress { percent: if wsum > 0.0 { Some(acc / wsum * 100.0) } else { None }, completed: done, eligible: all, phases: out }
}

// ---------- phases ----------
pub fn list_phases(conn: &Connection, project_id: &str) -> R<Vec<Phase>> {
    let mut s = conn.prepare("SELECT id,project_id,name,position,weight FROM phases WHERE project_id=?1 ORDER BY position,created_at").map_err(e)?;
    let rows = s.query_map([project_id], |r| Ok(Phase { id: r.get(0)?, project_id: r.get(1)?, name: r.get(2)?, position: r.get(3)?, weight: r.get(4)? })).map_err(e)?;
    rows.collect::<rusqlite::Result<_>>().map_err(e)
}

pub fn add_phase(conn: &Connection, project_id: &str, name: &str, weight: Option<f64>) -> R<Phase> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 80 { return Err("Phase name is required (max 80 characters)".into()); }
    let weight = weight.unwrap_or(1.0);
    if !(weight > 0.0 && weight <= 100.0) { return Err("Phase weight must be between 0 and 100".into()); }
    let pos: i64 = conn.query_row("SELECT COALESCE(MAX(position),-1)+1 FROM phases WHERE project_id=?1", [project_id], |r| r.get(0)).map_err(e)?;
    let id = uuid::Uuid::new_v4().to_string();
    conn.execute("INSERT INTO phases(id,project_id,name,position,weight,created_at) VALUES(?1,?2,?3,?4,?5,?6)", params![id, project_id, name, pos, weight, now()])
        .map_err(|x| if x.to_string().contains("FOREIGN KEY") { "Project not found".into() } else { e(x) })?;
    Ok(Phase { id, project_id: project_id.into(), name: name.into(), position: pos, weight })
}

/// Deleting a phase keeps its tasks (they become unphased); it never deletes work items.
pub fn delete_phase(conn: &Connection, phase_id: &str) -> R<()> {
    conn.execute("DELETE FROM phases WHERE id=?1", [phase_id]).map_err(e)?;
    Ok(())
}

/// Suggestion only. The user must approve via `add_phase` (see `apply_roadmap`).
pub fn suggest_roadmap(project_type: &str) -> Vec<&'static str> {
    match project_type {
        "web" | "business" => vec!["Discovery", "Requirements", "Architecture", "Design", "Development", "Testing", "Deployment", "Maintenance"],
        "desktop" | "mobile" => vec!["Discovery", "Architecture", "Design", "Development", "Testing", "Release", "Maintenance"],
        "api" => vec!["Requirements", "API design", "Development", "Testing", "Deployment", "Maintenance"],
        "ai" | "research" => vec!["Question", "Data & sources", "Prototype", "Evaluation", "Decision"],
        "automation" => vec!["Define workflow", "Build", "Test", "Roll out"],
        "learning" => vec!["Goals", "Study", "Practice", "Review"],
        "experiment" => vec!["Hypothesis", "Prototype", "Experiment", "Evaluation", "Decision"],
        _ => vec!["Plan", "Build", "Verify", "Ship"],
    }
}

pub fn apply_roadmap(conn: &Connection, project_id: &str, names: &[String]) -> R<Vec<Phase>> {
    let tx = conn.unchecked_transaction().map_err(e)?;
    for n in names { add_phase(&tx, project_id, n, None)?; }
    event(&tx, project_id, "roadmap", &format!("Roadmap applied ({} phases)", names.len())).map_err(e)?;
    tx.commit().map_err(e)?;
    list_phases(conn, project_id)
}

// ---------- tasks ----------
const SELECT: &str = "SELECT id,project_id,phase_id,parent_id,title,description,status,priority,due_date,estimate_minutes,created_at,updated_at,completed_at FROM tasks";

fn read(r: &rusqlite::Row<'_>) -> rusqlite::Result<Task> {
    Ok(Task { id: r.get(0)?, project_id: r.get(1)?, phase_id: r.get(2)?, parent_id: r.get(3)?, title: r.get(4)?, description: r.get(5)?,
        status: r.get(6)?, priority: r.get(7)?, due_date: r.get(8)?, estimate_minutes: r.get(9)?,
        created_at: r.get(10)?, updated_at: r.get(11)?, completed_at: r.get(12)? })
}

pub fn list_tasks(conn: &Connection, project_id: &str) -> R<Vec<Task>> {
    let mut s = conn.prepare(&format!("{SELECT} WHERE project_id=?1 ORDER BY created_at,id")).map_err(e)?;
    let rows = s.query_map([project_id], read).map_err(e)?;
    rows.collect::<rusqlite::Result<_>>().map_err(e)
}

pub fn get_task(conn: &Connection, id: &str) -> R<Task> {
    conn.query_row(&format!("{SELECT} WHERE id=?1"), [id], read).optional().map_err(e)?.ok_or_else(|| "Task not found".into())
}

fn validate(conn: &Connection, i: &TaskInput, self_id: Option<&str>) -> R<String> {
    let title = i.title.trim();
    if title.is_empty() { return Err("Task title is required".into()); }
    if title.chars().count() > 200 { return Err("Task title must be 200 characters or fewer".into()); }
    if i.description.chars().count() > 4000 { return Err("Description is too long (max 4000 characters)".into()); }
    one_of("status", &i.status, TASK_STATUSES)?;
    one_of("priority", &i.priority, PRIORITIES)?;
    valid_date("Due date", &i.due_date)?;
    if i.estimate_minutes.is_some_and(|m| !(0..=100_000).contains(&m)) { return Err("Estimate must be between 0 and 100000 minutes".into()); }
    let proj_ok: i64 = conn.query_row("SELECT COUNT(*) FROM projects WHERE id=?1", [&i.project_id], |r| r.get(0)).map_err(e)?;
    if proj_ok == 0 { return Err("Project not found".into()); }
    if let Some(ph) = i.phase_id.as_deref() {
        let ok: i64 = conn.query_row("SELECT COUNT(*) FROM phases WHERE id=?1 AND project_id=?2", params![ph, i.project_id], |r| r.get(0)).map_err(e)?;
        if ok == 0 { return Err("Phase does not belong to this project".into()); }
    }
    if let Some(par) = i.parent_id.as_deref() {
        if Some(par) == self_id { return Err("A task cannot be its own parent".into()); }
        let row: Option<(String, Option<String>)> = conn.query_row("SELECT project_id,parent_id FROM tasks WHERE id=?1", [par], |r| Ok((r.get(0)?, r.get(1)?))).optional().map_err(e)?;
        match row {
            None => return Err("Parent task not found".into()),
            Some((p, _)) if p != i.project_id => return Err("Parent task belongs to another project".into()),
            Some((_, Some(_))) => return Err("Subtasks can only be one level deep".into()),
            _ => {}
        }
        if let Some(me) = self_id {
            let kids: i64 = conn.query_row("SELECT COUNT(*) FROM tasks WHERE parent_id=?1", [me], |r| r.get(0)).map_err(e)?;
            if kids > 0 { return Err("A task with subtasks cannot become a subtask".into()); }
        }
    }
    Ok(title.to_string())
}

fn completed_at(status: &str, prev: Option<i64>) -> Option<i64> {
    if status == "completed" { prev.or(Some(now())) } else { None }
}

pub fn create_task(conn: &Connection, i: &TaskInput) -> R<Task> {
    let title = validate(conn, i, None)?;
    let id = uuid::Uuid::new_v4().to_string();
    let t = now();
    let tx = conn.unchecked_transaction().map_err(e)?;
    tx.execute("INSERT INTO tasks(id,project_id,phase_id,parent_id,title,description,status,priority,due_date,estimate_minutes,created_at,updated_at,completed_at)
        VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?11,?12)",
        params![id, i.project_id, i.phase_id, i.parent_id, title, i.description, i.status, i.priority,
            i.due_date.as_deref().filter(|d| !d.is_empty()), i.estimate_minutes, t, completed_at(&i.status, None)]).map_err(e)?;
    event(&tx, &i.project_id, "task_created", &format!("Task added: {title}")).map_err(e)?;
    tx.execute("UPDATE projects SET updated_at=?1 WHERE id=?2", params![t, i.project_id]).map_err(e)?;
    tx.commit().map_err(e)?;
    get_task(conn, &id)
}

pub fn update_task(conn: &Connection, id: &str, i: &TaskInput) -> R<Task> {
    let prev = get_task(conn, id)?;
    if prev.project_id != i.project_id { return Err("A task cannot move between projects".into()); }
    let title = validate(conn, i, Some(id))?;
    let tx = conn.unchecked_transaction().map_err(e)?;
    tx.execute("UPDATE tasks SET phase_id=?1,parent_id=?2,title=?3,description=?4,status=?5,priority=?6,due_date=?7,estimate_minutes=?8,updated_at=?9,completed_at=?10 WHERE id=?11",
        params![i.phase_id, i.parent_id, title, i.description, i.status, i.priority, i.due_date.as_deref().filter(|d| !d.is_empty()),
            i.estimate_minutes, now(), completed_at(&i.status, prev.completed_at), id]).map_err(e)?;
    if prev.status != i.status {
        event(&tx, &i.project_id, "task_status", &format!("{title}: {} → {}", prev.status, i.status)).map_err(e)?;
    }
    tx.execute("UPDATE projects SET updated_at=?1 WHERE id=?2", params![now(), i.project_id]).map_err(e)?;
    tx.commit().map_err(e)?;
    get_task(conn, id)
}

pub fn set_task_status(conn: &Connection, id: &str, status: &str) -> R<Task> {
    one_of("status", status, TASK_STATUSES)?;
    let t = get_task(conn, id)?;
    let input = TaskInput { project_id: t.project_id, phase_id: t.phase_id, parent_id: t.parent_id, title: t.title, description: t.description,
        status: status.into(), priority: t.priority, due_date: t.due_date, estimate_minutes: t.estimate_minutes };
    update_task(conn, id, &input)
}

pub fn project_progress(conn: &Connection, project_id: &str) -> R<Progress> {
    Ok(compute_progress(&list_tasks(conn, project_id)?, &list_phases(conn, project_id)?))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::memory;
    use crate::projects::{create_project, tests_input};

    fn t(id: &str, parent: Option<&str>, phase: Option<&str>, status: &str) -> Task {
        Task { id: id.into(), project_id: "p".into(), phase_id: phase.map(Into::into), parent_id: parent.map(Into::into), title: id.into(), description: "".into(),
            status: status.into(), priority: "medium".into(), due_date: None, estimate_minutes: None, created_at: 0, updated_at: 0, completed_at: None }
    }
    fn ph(id: &str, w: f64) -> Phase { Phase { id: id.into(), project_id: "p".into(), name: id.into(), position: 0, weight: w } }

    #[test]
    fn no_tasks_is_unknown_not_zero() {
        let p = compute_progress(&[], &[ph("a", 1.0)]);
        assert_eq!(p.percent, None);
        assert_eq!(p.phases[0].percent, None);
    }

    #[test]
    fn cancelled_excluded_blocked_incomplete() {
        let p = compute_progress(&[t("1", None, None, "completed"), t("2", None, None, "cancelled"), t("3", None, None, "blocked")], &[]);
        assert_eq!((p.completed, p.eligible), (1, 2));
        assert_eq!(p.percent, Some(50.0));
    }

    #[test]
    fn parent_not_double_counted() {
        // parent is "completed" but its subtasks drive progress: 1 of 2 done
        let p = compute_progress(&[t("par", None, None, "completed"), t("a", Some("par"), None, "completed"), t("b", Some("par"), None, "ready")], &[]);
        assert_eq!((p.completed, p.eligible), (1, 2));
        // all subtasks cancelled → parent counts as a leaf again
        let q = compute_progress(&[t("par", None, None, "completed"), t("a", Some("par"), None, "cancelled")], &[]);
        assert_eq!((q.completed, q.eligible), (1, 1));
    }

    #[test]
    fn weighted_phases_skip_empty_phases() {
        let tasks = [t("1", None, Some("a"), "completed"), t("2", None, Some("b"), "ready")];
        let eq = compute_progress(&tasks, &[ph("a", 1.0), ph("b", 1.0), ph("empty", 5.0)]);
        assert_eq!(eq.percent, Some(50.0));
        let w = compute_progress(&tasks, &[ph("a", 3.0), ph("b", 1.0)]);
        assert_eq!(w.percent, Some(75.0));
    }

    #[test]
    fn task_lifecycle_and_rules() {
        let c = memory();
        let p = create_project(&c, &tests_input("P")).unwrap();
        let phase = add_phase(&c, &p.id, "Build", None).unwrap();
        let mut i = TaskInput::new(&p.id, "Write code"); i.phase_id = Some(phase.id.clone());
        let parent = create_task(&c, &i).unwrap();
        let mut sub = TaskInput::new(&p.id, "sub"); sub.parent_id = Some(parent.id.clone());
        let sub = create_task(&c, &sub).unwrap();
        let mut deep = TaskInput::new(&p.id, "deeper"); deep.parent_id = Some(sub.id.clone());
        assert!(create_task(&c, &deep).unwrap_err().contains("one level"));
        let done = set_task_status(&c, &sub.id, "completed").unwrap();
        assert!(done.completed_at.is_some());
        assert_eq!(project_progress(&c, &p.id).unwrap().percent, Some(100.0));
        let reopened = set_task_status(&c, &sub.id, "in_progress").unwrap();
        assert!(reopened.completed_at.is_none());
        assert!(set_task_status(&c, &sub.id, "bogus").is_err());
        assert!(create_task(&c, &TaskInput::new(&p.id, " ")).is_err());
        let mut other = TaskInput::new("nope", "x"); other.status = "ready".into();
        assert!(create_task(&c, &other).is_err());
        delete_phase(&c, &phase.id).unwrap();
        assert!(get_task(&c, &parent.id).unwrap().phase_id.is_none()); // tasks survive phase deletion
    }

    #[test]
    fn roadmap_suggestion_is_not_applied_until_approved() {
        let c = memory();
        let p = create_project(&c, &tests_input("P")).unwrap();
        assert!(list_phases(&c, &p.id).unwrap().is_empty());
        assert_eq!(suggest_roadmap("experiment")[0], "Hypothesis");
        let names: Vec<String> = suggest_roadmap("experiment").iter().map(|s| s.to_string()).collect();
        assert_eq!(apply_roadmap(&c, &p.id, &names).unwrap().len(), 5);
    }
}
