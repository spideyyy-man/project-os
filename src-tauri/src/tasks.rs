//! Phases, tasks, dependencies, roadmap suggestions and transparent progress calculation.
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

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: String, pub project_id: String, pub phase_id: Option<String>, pub parent_id: Option<String>,
    pub milestone_id: Option<String>, pub title: String, pub description: String, pub status: String, pub priority: String,
    pub due_date: Option<String>, pub estimate_minutes: Option<i64>, pub actual_minutes: Option<i64>,
    pub assignee: Option<String>, pub blocker: String, pub depends_on: Vec<String>, pub weight: f64,
    pub created_at: i64, pub updated_at: i64, pub completed_at: Option<i64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskInput {
    pub project_id: String, pub phase_id: Option<String>, pub parent_id: Option<String>,
    #[serde(default)] pub milestone_id: Option<String>,
    pub title: String, pub description: String, pub status: String, pub priority: String,
    pub due_date: Option<String>, pub estimate_minutes: Option<i64>,
    #[serde(default)] pub actual_minutes: Option<i64>,
    #[serde(default)] pub assignee: Option<String>,
    #[serde(default)] pub blocker: String,
}

impl TaskInput {
    #[cfg(test)]
    pub fn new(project_id: &str, title: &str) -> Self {
        Self { project_id: project_id.into(), phase_id: None, parent_id: None, milestone_id: None, title: title.into(), description: "".into(),
            status: "backlog".into(), priority: "medium".into(), due_date: None, estimate_minutes: None, actual_minutes: None,
            assignee: None, blocker: "".into() }
    }
    fn from_task(t: Task) -> Self {
        Self { project_id: t.project_id, phase_id: t.phase_id, parent_id: t.parent_id, milestone_id: t.milestone_id, title: t.title,
            description: t.description, status: t.status, priority: t.priority, due_date: t.due_date, estimate_minutes: t.estimate_minutes,
            actual_minutes: t.actual_minutes, assignee: t.assignee, blocker: t.blocker }
    }
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PhaseProgress { pub phase_id: Option<String>, pub completed: i64, pub eligible: i64, pub percent: Option<f64> }

/// `percent` is what is displayed: the manual override if set, else the automatic value.
#[derive(Debug, Serialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub percent: Option<f64>, pub completed: i64, pub eligible: i64, pub phases: Vec<PhaseProgress>,
    pub task_percent: Option<f64>, pub milestone_percent: Option<f64>, pub milestones_done: i64, pub milestones_total: i64,
    pub task_weight: f64, pub automatic: Option<f64>, pub override_percent: Option<f64>, pub explanation: Vec<String>,
}

/// Combines task and milestone progress. A side with no measurable work is left out (the other gets the full weight);
/// with neither, progress is unknown. The override, when set, replaces only the displayed value.
pub fn combine(mut p: Progress, milestones: &[(f64, bool)], task_weight: f64, override_percent: Option<f64>) -> Progress {
    let (mw, mdone) = milestones.iter().fold((0.0, 0.0), |(a, b), (w, d)| (a + w, b + if *d { *w } else { 0.0 }));
    p.milestones_total = milestones.len() as i64;
    p.milestones_done = milestones.iter().filter(|m| m.1).count() as i64;
    p.milestone_percent = (mw > 0.0).then(|| mdone / mw * 100.0);
    p.task_weight = task_weight;
    p.automatic = match (p.task_percent, p.milestone_percent) {
        (Some(t), Some(m)) => Some(t * task_weight + m * (1.0 - task_weight)),
        (Some(t), None) => Some(t), (None, Some(m)) => Some(m), (None, None) => None,
    };
    let f = |x: Option<f64>| x.map(|v| format!("{v:.0}%")).unwrap_or_else(|| "no data".into());
    p.explanation = vec![
        format!("Tasks: {} of {} eligible done (weighted by task and phase weights) = {}", p.completed, p.eligible, f(p.task_percent)),
        format!("Milestones: {} of {} confirmed (weighted) = {}", p.milestones_done, p.milestones_total, f(p.milestone_percent)),
        match (p.task_percent, p.milestone_percent) {
            (Some(_), Some(_)) => format!("Automatic = tasks × {:.0}% + milestones × {:.0}% = {}", task_weight * 100.0, (1.0 - task_weight) * 100.0, f(p.automatic)),
            (None, None) => "Automatic: unknown, there is no measurable work yet".into(),
            _ => format!("Automatic = {} (only one side has measurable work, so it carries the full weight)", f(p.automatic)),
        },
    ];
    p.override_percent = override_percent;
    if let Some(o) = override_percent { p.explanation.push(format!("Manual override: {o:.0}% is displayed instead of the automatic value")); }
    p.percent = override_percent.or(p.automatic);
    p
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskHistory { pub id: i64, pub task_id: String, pub from_status: Option<String>, pub to_status: String, pub changed_at: i64 }

/// Transparent progress rules:
/// * cancelled tasks are excluded; blocked tasks stay incomplete;
/// * a parent with at least one non-cancelled subtask is represented by its subtasks (no double counting);
/// * phase % = completed/eligible within the phase; project % = weighted mean of phases that have eligible work
///   (tasks without a phase form one unphased bucket with weight 1); no eligible work → unknown (None), never 0%/100%.
pub fn compute_progress(tasks: &[Task], phases: &[Phase]) -> Progress {
    let live_parents: HashSet<&str> = tasks.iter().filter(|t| t.status != "cancelled").filter_map(|t| t.parent_id.as_deref()).collect();
    // Per phase bucket: (completed count, eligible count, completed weight, eligible weight).
    let mut buckets: HashMap<Option<&str>, (i64, i64, f64, f64)> = HashMap::new();
    for t in tasks.iter().filter(|t| t.status != "cancelled" && !live_parents.contains(t.id.as_str())) {
        let b = buckets.entry(t.phase_id.as_deref()).or_insert((0, 0, 0.0, 0.0));
        b.1 += 1; b.3 += t.weight;
        if t.status == "completed" { b.0 += 1; b.2 += t.weight; }
    }
    let mut out = Vec::new();
    let (mut wsum, mut acc, mut done, mut all) = (0.0, 0.0, 0, 0);
    let mut push = |id: Option<&str>, weight: f64, out: &mut Vec<PhaseProgress>| {
        let (c, n, cw, nw) = buckets.get(&id).copied().unwrap_or((0, 0, 0.0, 0.0));
        let share = (nw > 0.0).then(|| cw / nw);
        out.push(PhaseProgress { phase_id: id.map(String::from), completed: c, eligible: n, percent: share.map(|x| x * 100.0) });
        if let Some(x) = share { wsum += weight; acc += weight * x; done += c; all += n; }
    };
    for p in phases { push(Some(p.id.as_str()), p.weight, &mut out); }
    if buckets.contains_key(&None) { push(None, 1.0, &mut out); }
    let percent = (wsum > 0.0).then(|| acc / wsum * 100.0);
    Progress { percent, completed: done, eligible: all, phases: out, task_percent: percent, task_weight: 1.0, ..Default::default() }
}

// ---------- phases ----------
pub fn list_phases(conn: &Connection, project_id: &str) -> R<Vec<Phase>> {
    let mut s = conn.prepare("SELECT id,project_id,name,position,weight FROM phases WHERE project_id=?1 ORDER BY position,created_at").map_err(e)?;
    let rows = s.query_map([project_id], |r| Ok(Phase { id: r.get(0)?, project_id: r.get(1)?, name: r.get(2)?, position: r.get(3)?, weight: r.get(4)? })).map_err(e)?;
    rows.collect::<rusqlite::Result<_>>().map_err(e)
}

fn check_phase(name: &str, weight: f64) -> R<()> {
    if name.trim().is_empty() || name.trim().chars().count() > 80 { return Err("Phase name is required (max 80 characters)".into()); }
    if !(weight > 0.0 && weight <= 100.0) { return Err("Phase weight must be between 0 and 100".into()); }
    Ok(())
}

pub fn add_phase(conn: &Connection, project_id: &str, name: &str, weight: Option<f64>) -> R<Phase> {
    let weight = weight.unwrap_or(1.0);
    check_phase(name, weight)?;
    let name = name.trim();
    let pos: i64 = conn.query_row("SELECT COALESCE(MAX(position),-1)+1 FROM phases WHERE project_id=?1", [project_id], |r| r.get(0)).map_err(e)?;
    let id = uuid::Uuid::new_v4().to_string();
    conn.execute("INSERT INTO phases(id,project_id,name,position,weight,created_at) VALUES(?1,?2,?3,?4,?5,?6)", params![id, project_id, name, pos, weight, now()])
        .map_err(|x| if x.to_string().contains("FOREIGN KEY") { "Project not found".into() } else { e(x) })?;
    Ok(Phase { id, project_id: project_id.into(), name: name.into(), position: pos, weight })
}

pub fn update_phase(conn: &Connection, phase_id: &str, name: &str, weight: f64) -> R<()> {
    check_phase(name, weight)?;
    let n = conn.execute("UPDATE phases SET name=?1, weight=?2 WHERE id=?3", params![name.trim(), weight, phase_id]).map_err(e)?;
    if n == 0 { Err("Phase not found".into()) } else { Ok(()) }
}

/// Swap a phase with its neighbour (`delta` = -1 up, +1 down). Positions are renumbered to stay dense.
pub fn move_phase(conn: &Connection, phase_id: &str, delta: i64) -> R<Vec<Phase>> {
    let project_id: String = conn.query_row("SELECT project_id FROM phases WHERE id=?1", [phase_id], |r| r.get(0)).optional().map_err(e)?.ok_or("Phase not found")?;
    let mut ids: Vec<String> = list_phases(conn, &project_id)?.into_iter().map(|p| p.id).collect();
    let i = ids.iter().position(|x| x == phase_id).unwrap_or(0) as i64;
    let j = i + delta;
    if j >= 0 && (j as usize) < ids.len() { ids.swap(i as usize, j as usize); }
    let tx = conn.unchecked_transaction().map_err(e)?;
    for (pos, id) in ids.iter().enumerate() { tx.execute("UPDATE phases SET position=?1 WHERE id=?2", params![pos as i64, id]).map_err(e)?; }
    tx.commit().map_err(e)?;
    list_phases(conn, &project_id)
}

/// Deleting a phase keeps its tasks (they become unphased); it never deletes work items.
pub fn delete_phase(conn: &Connection, phase_id: &str) -> R<()> {
    conn.execute("DELETE FROM phases WHERE id=?1", [phase_id]).map_err(e)?;
    Ok(())
}

/// Suggestion only. The user must approve via `apply_roadmap`.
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
const SELECT: &str = "SELECT id,project_id,phase_id,parent_id,milestone_id,title,description,status,priority,due_date,estimate_minutes,actual_minutes,assignee,blocker,created_at,updated_at,completed_at,weight FROM tasks";

fn read(conn: &Connection, r: &rusqlite::Row<'_>) -> rusqlite::Result<Task> {
    let id: String = r.get(0)?;
    let mut s = conn.prepare_cached("SELECT depends_on FROM task_dependencies WHERE task_id=?1 ORDER BY depends_on")?;
    let depends_on = s.query_map([&id], |x| x.get::<_, String>(0))?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(Task { id, project_id: r.get(1)?, phase_id: r.get(2)?, parent_id: r.get(3)?, milestone_id: r.get(4)?, title: r.get(5)?, description: r.get(6)?,
        status: r.get(7)?, priority: r.get(8)?, due_date: r.get(9)?, estimate_minutes: r.get(10)?, actual_minutes: r.get(11)?,
        assignee: r.get(12)?, blocker: r.get(13)?, depends_on, created_at: r.get(14)?, updated_at: r.get(15)?, completed_at: r.get(16)?, weight: r.get(17)? })
}

fn query(conn: &Connection, sql: &str, p: &[&dyn rusqlite::ToSql]) -> R<Vec<Task>> {
    let mut s = conn.prepare(sql).map_err(e)?;
    let rows = s.query_map(p, |r| read(conn, r)).map_err(e)?;
    rows.collect::<rusqlite::Result<_>>().map_err(e)
}

pub fn list_tasks(conn: &Connection, project_id: &str) -> R<Vec<Task>> {
    query(conn, &format!("{SELECT} WHERE project_id=?1 ORDER BY created_at, rowid"), &[&project_id])
}

/// All tasks in projects that are not archived (My Tasks, calendar, recommendations).
pub fn list_all_tasks(conn: &Connection) -> R<Vec<Task>> {
    query(conn, &format!("{SELECT} WHERE project_id IN (SELECT id FROM projects WHERE status<>'archived') ORDER BY due_date IS NULL, due_date, created_at, rowid"), &[])
}

pub fn get_task(conn: &Connection, id: &str) -> R<Task> {
    conn.query_row(&format!("{SELECT} WHERE id=?1"), [id], |r| read(conn, r)).optional().map_err(e)?.ok_or_else(|| "Task not found".into())
}

/// `stored_due` is the task's current due date when editing: an unchanged date is not re-validated, so a task saved by an
/// older build with a day like 2026-02-30 can still be renamed or moved.
fn validate(conn: &Connection, i: &TaskInput, self_id: Option<&str>, stored_due: Option<&str>) -> R<String> {
    let title = i.title.trim();
    if title.is_empty() { return Err("Task title is required".into()); }
    if title.chars().count() > 200 { return Err("Task title must be 200 characters or fewer".into()); }
    if i.description.chars().count() > 4000 { return Err("Description is too long (max 4000 characters)".into()); }
    if i.blocker.chars().count() > 500 { return Err("Blocker note is too long (max 500 characters)".into()); }
    if i.assignee.as_deref().is_some_and(|a| a.chars().count() > 80) { return Err("Assignee must be 80 characters or fewer".into()); }
    one_of("status", &i.status, TASK_STATUSES)?;
    one_of("priority", &i.priority, PRIORITIES)?;
    if i.due_date.as_deref().filter(|d| !d.is_empty()) != stored_due { valid_date("Due date", &i.due_date)?; }
    for (label, v) in [("Estimate", i.estimate_minutes), ("Actual time", i.actual_minutes)] {
        if v.is_some_and(|m| !(0..=100_000).contains(&m)) { return Err(format!("{label} must be between 0 and 100000 minutes")); }
    }
    let proj_ok: i64 = conn.query_row("SELECT COUNT(*) FROM projects WHERE id=?1", [&i.project_id], |r| r.get(0)).map_err(e)?;
    if proj_ok == 0 { return Err("Project not found".into()); }
    for (table, id, label) in [("phases", &i.phase_id, "Phase"), ("milestones", &i.milestone_id, "Milestone")] {
        if let Some(x) = id.as_deref() {
            let ok: i64 = conn.query_row(&format!("SELECT COUNT(*) FROM {table} WHERE id=?1 AND project_id=?2"), params![x, i.project_id], |r| r.get(0)).map_err(e)?;
            if ok == 0 { return Err(format!("{label} does not belong to this project")); }
        }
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

/// Titles of dependencies that are neither completed nor cancelled.
pub fn unmet_dependencies(conn: &Connection, task_id: &str) -> R<Vec<String>> {
    let mut s = conn.prepare("SELECT t.title FROM task_dependencies d JOIN tasks t ON t.id=d.depends_on WHERE d.task_id=?1 AND t.status NOT IN ('completed','cancelled') ORDER BY t.title").map_err(e)?;
    let rows = s.query_map([task_id], |r| r.get::<_, String>(0)).map_err(e)?;
    rows.collect::<rusqlite::Result<_>>().map_err(e)
}

fn completed_at(status: &str, prev: Option<i64>) -> Option<i64> {
    if status == "completed" { prev.or(Some(now())) } else { None }
}

fn record_status(conn: &Connection, task_id: &str, from: Option<&str>, to: &str) -> R<()> {
    conn.execute("INSERT INTO task_history(task_id,from_status,to_status,changed_at) VALUES(?1,?2,?3,?4)", params![task_id, from, to, now()]).map_err(e)?;
    Ok(())
}

pub fn create_task(conn: &Connection, i: &TaskInput) -> R<Task> {
    let tx = conn.unchecked_transaction().map_err(e)?;
    let task = create_in_transaction(&tx, i)?;
    tx.commit().map_err(e)?;
    Ok(task)
}

pub(crate) fn create_in_transaction(tx: &rusqlite::Transaction<'_>, i: &TaskInput) -> R<Task> {
    let conn: &Connection = tx;
    let title = validate(conn, i, None, None)?;
    let id = uuid::Uuid::new_v4().to_string();
    let t = now();
    tx.execute("INSERT INTO tasks(id,project_id,phase_id,parent_id,milestone_id,title,description,status,priority,due_date,estimate_minutes,actual_minutes,assignee,blocker,created_at,updated_at,completed_at)
        VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?15,?16)",
        params![id, i.project_id, i.phase_id, i.parent_id, i.milestone_id, title, i.description, i.status, i.priority,
            i.due_date.as_deref().filter(|d| !d.is_empty()), i.estimate_minutes, i.actual_minutes,
            i.assignee.as_deref().map(str::trim).filter(|a| !a.is_empty()), i.blocker.trim(), t, completed_at(&i.status, None)]).map_err(e)?;
    record_status(&tx, &id, None, &i.status)?;
    event(&tx, &i.project_id, "task_created", &format!("Task added: {title}")).map_err(e)?;
    tx.execute("UPDATE projects SET updated_at=?1 WHERE id=?2", params![t, i.project_id]).map_err(e)?;
    get_task(conn, &id)
}

pub fn update_task(conn: &Connection, id: &str, i: &TaskInput) -> R<Task> {
    let tx = conn.unchecked_transaction().map_err(e)?;
    let task = update_in_transaction(&tx, id, i)?;
    tx.commit().map_err(e)?;
    Ok(task)
}

fn update_in_transaction(tx: &rusqlite::Transaction<'_>, id: &str, i: &TaskInput) -> R<Task> {
    let conn: &Connection = tx;
    let prev = get_task(conn, id)?;
    if prev.project_id != i.project_id { return Err("A task cannot move between projects".into()); }
    let title = validate(conn, i, Some(id), prev.due_date.as_deref())?;
    if i.status == "completed" && prev.status != "completed" {
        let open = unmet_dependencies(conn, id)?;
        if !open.is_empty() { return Err(format!("Finish its dependencies first: {}", open.join(", "))); }
    }
    tx.execute("UPDATE tasks SET phase_id=?1,parent_id=?2,milestone_id=?3,title=?4,description=?5,status=?6,priority=?7,due_date=?8,estimate_minutes=?9,actual_minutes=?10,assignee=?11,blocker=?12,updated_at=?13,completed_at=?14 WHERE id=?15",
        params![i.phase_id, i.parent_id, i.milestone_id, title, i.description, i.status, i.priority, i.due_date.as_deref().filter(|d| !d.is_empty()),
            i.estimate_minutes, i.actual_minutes, i.assignee.as_deref().map(str::trim).filter(|a| !a.is_empty()), i.blocker.trim(), now(),
            completed_at(&i.status, prev.completed_at), id]).map_err(e)?;
    if prev.status != i.status {
        record_status(&tx, id, Some(&prev.status), &i.status)?;
        event(&tx, &i.project_id, "task_status", &format!("{title}: {} → {}", prev.status, i.status)).map_err(e)?;
    }
    tx.execute("UPDATE projects SET updated_at=?1 WHERE id=?2", params![now(), i.project_id]).map_err(e)?;
    get_task(conn, id)
}

pub(crate) fn status_in_transaction(tx: &rusqlite::Transaction<'_>, id: &str, status: &str) -> R<Task> {
    let mut input = TaskInput::from_task(get_task(tx, id)?);
    input.status = status.into();
    update_in_transaction(tx, id, &input)
}

pub fn set_task_status(conn: &Connection, id: &str, status: &str) -> R<Task> {
    one_of("status", status, TASK_STATUSES)?;
    let mut input = TaskInput::from_task(get_task(conn, id)?);
    input.status = status.into();
    update_task(conn, id, &input)
}

pub fn task_history(conn: &Connection, task_id: &str) -> R<Vec<TaskHistory>> {
    let mut s = conn.prepare("SELECT id,task_id,from_status,to_status,changed_at FROM task_history WHERE task_id=?1 ORDER BY id").map_err(e)?;
    let rows = s.query_map([task_id], |r| Ok(TaskHistory { id: r.get(0)?, task_id: r.get(1)?, from_status: r.get(2)?, to_status: r.get(3)?, changed_at: r.get(4)? })).map_err(e)?;
    rows.collect::<rusqlite::Result<_>>().map_err(e)
}

/// Replace a task's dependency list. Same project only; cycles are rejected.
pub fn set_dependencies(conn: &Connection, task_id: &str, depends_on: &[String]) -> R<Task> {
    let task = get_task(conn, task_id)?;
    let tasks = list_tasks(conn, &task.project_id)?;
    let in_project: HashSet<&str> = tasks.iter().map(|t| t.id.as_str()).collect();
    let mut graph: HashMap<&str, Vec<&str>> = tasks.iter().filter(|t| t.id != task_id)
        .map(|t| (t.id.as_str(), t.depends_on.iter().map(String::as_str).collect())).collect();
    for d in depends_on {
        if d == task_id { return Err("A task cannot depend on itself".into()); }
        if !in_project.contains(d.as_str()) { return Err("Dependencies must be tasks in the same project".into()); }
    }
    graph.insert(task_id, depends_on.iter().map(String::as_str).collect());
    // Cycle check: walk from each new dependency; reaching task_id again means a cycle.
    let mut stack: Vec<&str> = depends_on.iter().map(String::as_str).collect();
    let mut seen = HashSet::new();
    while let Some(n) = stack.pop() {
        if n == task_id { return Err("That dependency would create a cycle".into()); }
        if seen.insert(n) { stack.extend(graph.get(n).cloned().unwrap_or_default()); }
    }
    let tx = conn.unchecked_transaction().map_err(e)?;
    tx.execute("DELETE FROM task_dependencies WHERE task_id=?1", [task_id]).map_err(e)?;
    for d in depends_on { tx.execute("INSERT OR IGNORE INTO task_dependencies(task_id,depends_on) VALUES(?1,?2)", params![task_id, d]).map_err(e)?; }
    tx.commit().map_err(e)?;
    get_task(conn, task_id)
}

/// Task share of automatic progress: project setting, else global setting `progress.task_weight`, else 0.7.
fn task_weight(conn: &Connection, project_id: &str) -> R<f64> {
    let own: Option<f64> = conn.query_row("SELECT task_weight FROM projects WHERE id=?1", [project_id], |r| r.get(0)).optional().map_err(e)?.flatten();
    let global = crate::projects::get_setting(conn, "progress.task_weight")?.and_then(|v| v.parse::<f64>().ok());
    Ok(own.or(global).unwrap_or(0.7).clamp(0.0, 1.0))
}

pub fn project_progress(conn: &Connection, project_id: &str) -> R<Progress> {
    let base = compute_progress(&list_tasks(conn, project_id)?, &list_phases(conn, project_id)?);
    let mut s = conn.prepare("SELECT weight, completed_at IS NOT NULL FROM milestones WHERE project_id=?1").map_err(e)?;
    let ms = s.query_map([project_id], |r| Ok((r.get::<_, f64>(0)?, r.get::<_, bool>(1)?))).map_err(e)?.collect::<rusqlite::Result<Vec<_>>>().map_err(e)?;
    let ov: Option<f64> = conn.query_row("SELECT progress_override FROM projects WHERE id=?1", [project_id], |r| r.get(0)).optional().map_err(e)?.flatten();
    let p = combine(base, &ms, task_weight(conn, project_id)?, ov);
    // One history point per project per day (latest value wins), so the trend can be charted.
    conn.execute("INSERT INTO progress_history(project_id,day,automatic,displayed) VALUES(?1,?2,?3,?4) ON CONFLICT(project_id,day) DO UPDATE SET automatic=?3,displayed=?4",
        params![project_id, unix_to_day(now()), p.automatic, p.percent]).map_err(e)?;
    Ok(p)
}

pub fn progress_history(conn: &Connection, project_id: &str) -> R<Vec<(String, Option<f64>, Option<f64>)>> {
    let mut s = conn.prepare("SELECT day,automatic,displayed FROM progress_history WHERE project_id=?1 ORDER BY day DESC LIMIT 365").map_err(e)?;
    let rows = s.query_map([project_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).map_err(e)?;
    rows.collect::<rusqlite::Result<_>>().map_err(e)
}

/// Task share (0–1; None = global default) and manual override (0–100; None = automatic).
pub fn set_progress_config(conn: &Connection, project_id: &str, task_weight: Option<f64>, override_percent: Option<f64>) -> R<Progress> {
    if task_weight.is_some_and(|w| !(0.0..=1.0).contains(&w)) { return Err("Task weight must be between 0 and 1".into()); }
    if override_percent.is_some_and(|o| !(0.0..=100.0).contains(&o)) { return Err("Override must be between 0 and 100".into()); }
    if conn.execute("UPDATE projects SET task_weight=?1, progress_override=?2 WHERE id=?3", params![task_weight, override_percent, project_id]).map_err(e)? == 0 { return Err("Project not found".into()); }
    event(conn, project_id, "progress", &match override_percent { Some(o) => format!("Progress override set to {o:.0}%"), None => "Progress set to automatic".into() }).map_err(e)?;
    project_progress(conn, project_id)
}

/// Weight of one task or milestone in progress calculations.
pub fn set_weight(conn: &Connection, kind: &str, id: &str, weight: f64) -> R<()> {
    if !(weight > 0.0 && weight <= 100.0) { return Err("Weight must be between 0 and 100".into()); }
    let table = match kind { "task" => "tasks", "milestone" => "milestones", _ => return Err("Unknown item".into()) };
    if conn.execute(&format!("UPDATE {table} SET weight=?1 WHERE id=?2"), params![weight, id]).map_err(e)? == 0 { return Err("Not found".into()); }
    Ok(())
}

#[cfg(test)]
pub fn test_task(id: &str, parent: Option<&str>, phase: Option<&str>, status: &str) -> Task {
    Task { id: id.into(), project_id: "p".into(), phase_id: phase.map(Into::into), parent_id: parent.map(Into::into), milestone_id: None,
        title: id.into(), description: "".into(), status: status.into(), priority: "medium".into(), due_date: None, estimate_minutes: None,
        actual_minutes: None, assignee: None, blocker: "".into(), depends_on: vec![], weight: 1.0, created_at: 0, updated_at: 0, completed_at: None }
}

#[cfg(test)]
mod tests {
    use super::*;
    use super::test_task as t;
    use crate::db::memory;
    use crate::projects::{create_project, tests_input};

    fn ph(id: &str, w: f64) -> Phase { Phase { id: id.into(), project_id: "p".into(), name: id.into(), position: 0, weight: w } }

    #[test]
    fn hybrid_progress_weights_override_and_unknown() {
        let mut heavy = t("1", None, None, "completed"); heavy.weight = 3.0;
        let base = compute_progress(&[heavy, t("2", None, None, "backlog")], &[]);
        assert_eq!(base.task_percent, Some(75.0)); // weighted 3/(3+1), not 1/2
        let p = combine(compute_progress(&[heavy_done()], &[]), &[(1.0, true), (1.0, false)], 0.6, None);
        assert_eq!(p.automatic.map(|x| x.round()), Some(80.0)); // 100×0.6 + 50×0.4
        let only_ms = combine(compute_progress(&[], &[]), &[(2.0, true), (2.0, false)], 0.7, None);
        assert_eq!(only_ms.percent, Some(50.0));
        let none = combine(compute_progress(&[], &[]), &[], 0.7, None);
        assert_eq!(none.percent, None); // no measurable work is never reported as 0 or 100
        let ov = combine(compute_progress(&[], &[]), &[], 0.7, Some(40.0));
        assert_eq!((ov.percent, ov.automatic), (Some(40.0), None));
        let c = memory();
        let pr = create_project(&c, &tests_input("P")).unwrap();
        assert!(set_progress_config(&c, &pr.id, Some(1.5), None).is_err());
        assert_eq!(set_progress_config(&c, &pr.id, None, Some(25.0)).unwrap().percent, Some(25.0));
        assert_eq!(progress_history(&c, &pr.id).unwrap().len(), 1);
    }
    fn heavy_done() -> Task { t("x", None, None, "completed") }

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
        let p = compute_progress(&[t("par", None, None, "completed"), t("a", Some("par"), None, "completed"), t("b", Some("par"), None, "ready")], &[]);
        assert_eq!((p.completed, p.eligible), (1, 2));
        let q = compute_progress(&[t("par", None, None, "completed"), t("a", Some("par"), None, "cancelled")], &[]);
        assert_eq!((q.completed, q.eligible), (1, 1));
    }

    #[test]
    fn weighted_phases_skip_empty_phases() {
        let tasks = [t("1", None, Some("a"), "completed"), t("2", None, Some("b"), "ready")];
        assert_eq!(compute_progress(&tasks, &[ph("a", 1.0), ph("b", 1.0), ph("empty", 5.0)]).percent, Some(50.0));
        assert_eq!(compute_progress(&tasks, &[ph("a", 3.0), ph("b", 1.0)]).percent, Some(75.0));
    }

    #[test]
    fn a_task_with_an_old_impossible_due_date_can_still_be_edited() {
        let c = memory();
        let p = create_project(&c, &tests_input("P")).unwrap();
        let mut bad = TaskInput::new(&p.id, "New"); bad.due_date = Some("2026-02-30".into());
        assert!(create_task(&c, &bad).is_err());
        let t = create_task(&c, &TaskInput::new(&p.id, "Old")).unwrap();
        c.execute("UPDATE tasks SET due_date='2026-02-30' WHERE id=?1", [&t.id]).unwrap(); // as stored by an older build
        let moved = set_task_status(&c, &t.id, "in_progress").unwrap(); // the status change keeps the stored date
        assert_eq!(moved.due_date.as_deref(), Some("2026-02-30"));
        let mut i = TaskInput::from_task(moved); i.title = "Renamed".into();
        assert_eq!(update_task(&c, &t.id, &i).unwrap().title, "Renamed");
        i.due_date = Some("2026-02-31".into());
        assert!(update_task(&c, &t.id, &i).is_err()); // a changed date is checked again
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
        assert_eq!(task_history(&c, &sub.id).unwrap().len(), 3); // created, completed, reopened
        assert!(set_task_status(&c, &sub.id, "bogus").is_err());
        assert!(create_task(&c, &TaskInput::new(&p.id, " ")).is_err());
        assert!(create_task(&c, &TaskInput::new("nope", "x")).is_err());
        delete_phase(&c, &phase.id).unwrap();
        assert!(get_task(&c, &parent.id).unwrap().phase_id.is_none());
    }

    #[test]
    fn dependencies_block_completion_and_reject_cycles() {
        let c = memory();
        let p = create_project(&c, &tests_input("P")).unwrap();
        let a = create_task(&c, &TaskInput::new(&p.id, "A")).unwrap();
        let b = create_task(&c, &TaskInput::new(&p.id, "B")).unwrap();
        let x = create_task(&c, &TaskInput::new(&p.id, "C")).unwrap();
        set_dependencies(&c, &b.id, &[a.id.clone()]).unwrap();
        set_dependencies(&c, &x.id, &[b.id.clone()]).unwrap();
        assert!(set_dependencies(&c, &a.id, &[x.id.clone()]).unwrap_err().contains("cycle"));
        assert!(set_dependencies(&c, &a.id, &[a.id.clone()]).is_err());
        assert!(set_task_status(&c, &b.id, "completed").unwrap_err().contains("A"));
        set_task_status(&c, &a.id, "completed").unwrap();
        set_task_status(&c, &b.id, "completed").unwrap();
        let other = create_project(&c, &tests_input("Q")).unwrap();
        let o = create_task(&c, &TaskInput::new(&other.id, "O")).unwrap();
        assert!(set_dependencies(&c, &o.id, &[a.id.clone()]).is_err());
    }

    #[test]
    fn phases_reorder_and_update() {
        let c = memory();
        let p = create_project(&c, &tests_input("P")).unwrap();
        let a = add_phase(&c, &p.id, "A", None).unwrap();
        add_phase(&c, &p.id, "B", None).unwrap();
        let order = move_phase(&c, &a.id, 1).unwrap();
        assert_eq!(order.iter().map(|p| p.name.as_str()).collect::<Vec<_>>(), vec!["B", "A"]);
        update_phase(&c, &a.id, "Alpha", 3.0).unwrap();
        assert!(update_phase(&c, &a.id, "Alpha", 0.0).is_err());
        assert_eq!(move_phase(&c, &a.id, 1).unwrap()[1].weight, 3.0); // moving past the end is a no-op
    }

    #[test]
    fn roadmap_suggestion_is_not_applied_until_approved() {
        let c = memory();
        let p = create_project(&c, &tests_input("P")).unwrap();
        assert!(list_phases(&c, &p.id).unwrap().is_empty());
        let names: Vec<String> = suggest_roadmap("experiment").iter().map(|s| s.to_string()).collect();
        assert_eq!(names[0], "Hypothesis");
        assert_eq!(apply_roadmap(&c, &p.id, &names).unwrap().len(), 5);
    }
}
