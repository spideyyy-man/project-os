//! Project intelligence: knowledge with provenance, decisions, technical debt, composite health, portfolio insights, reports.
use crate::projects::{event, get_project, get_setting};
use crate::util::*;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

type R<T> = Result<T, String>;
fn e<T: ToString>(x: T) -> String { x.to_string() }

pub const KNOWLEDGE_KINDS: &[&str] = &["architecture", "stack", "api", "schema", "component", "environment", "deployment", "lesson", "bug", "solution", "limitation", "note"];
const RELIABILITY: &[&str] = &["verified", "inferred", "unverified", "outdated"];
const SOURCES: &[&str] = &["manual", "session", "commit", "claude", "import"];

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Knowledge {
    pub id: String, pub project_id: String, pub kind: String, pub title: String, pub body: String, pub reliability: String,
    pub source: String, pub source_ref: String, pub confidence: Option<f64>, pub superseded_by: Option<String>, pub created_at: i64, pub updated_at: i64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KnowledgeInput { pub project_id: String, pub kind: String, pub title: String, pub body: String, pub reliability: String, pub source: String, pub source_ref: String, pub confidence: Option<f64> }

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Revision { pub id: i64, pub title: String, pub body: String, pub reliability: String, pub changed_at: i64 }

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Decision {
    pub id: String, pub project_id: String, pub title: String, pub context: String, pub options: String, pub selected: String, pub reasoning: String,
    pub decided_on: String, pub related_task_id: Option<String>, pub related_milestone_id: Option<String>, pub status: String, pub superseded_by: Option<String>, pub created_at: i64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DecisionInput {
    pub project_id: String, pub title: String, pub context: String, pub options: String, pub selected: String, pub reasoning: String,
    pub decided_on: String, pub related_task_id: Option<String>, pub related_milestone_id: Option<String>, pub supersedes: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Debt { pub id: i64, pub project_id: String, pub kind: String, pub title: String, pub detail: String, pub severity: String, pub status: String, pub created_at: i64, pub resolved_at: Option<i64> }

// ---------- knowledge ----------
const KSELECT: &str = "SELECT id,project_id,kind,title,body,reliability,source,source_ref,confidence,superseded_by,created_at,updated_at FROM knowledge_items";
fn kread(r: &rusqlite::Row<'_>) -> rusqlite::Result<Knowledge> {
    Ok(Knowledge { id: r.get(0)?, project_id: r.get(1)?, kind: r.get(2)?, title: r.get(3)?, body: r.get(4)?, reliability: r.get(5)?, source: r.get(6)?,
        source_ref: r.get(7)?, confidence: r.get(8)?, superseded_by: r.get(9)?, created_at: r.get(10)?, updated_at: r.get(11)? })
}

fn check_knowledge(i: &KnowledgeInput) -> R<()> {
    one_of("knowledge kind", &i.kind, KNOWLEDGE_KINDS)?;
    one_of("reliability", &i.reliability, RELIABILITY)?;
    one_of("source", &i.source, SOURCES)?;
    if i.title.trim().is_empty() || i.title.chars().count() > 200 { return Err("Title is required (max 200 characters)".into()); }
    if i.body.chars().count() > 20_000 { return Err("Body is too long (max 20000 characters)".into()); }
    if i.confidence.is_some_and(|c| !(0.0..=1.0).contains(&c)) { return Err("Confidence must be between 0 and 1".into()); }
    // An AI-generated statement is never stored as authoritative on creation; a person must verify it afterwards.
    if i.source == "claude" && i.reliability == "verified" { return Err("Claude-generated knowledge starts unverified or inferred; verify it after checking".into()); }
    Ok(())
}

pub fn list_knowledge(conn: &Connection, project_id: Option<&str>) -> R<Vec<Knowledge>> {
    let mut s = conn.prepare(&format!("{KSELECT} WHERE ?1 IS NULL OR project_id=?1 ORDER BY superseded_by IS NOT NULL, kind, updated_at DESC")).map_err(e)?;
    let rows = s.query_map([project_id], kread).map_err(e)?;
    rows.collect::<rusqlite::Result<_>>().map_err(e)
}

pub fn add_knowledge(conn: &Connection, i: &KnowledgeInput) -> R<Knowledge> {
    check_knowledge(i)?;
    let id = uuid::Uuid::new_v4().to_string();
    let t = now();
    conn.execute("INSERT INTO knowledge_items(id,project_id,kind,title,body,reliability,source,source_ref,confidence,created_at,updated_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?10)",
        params![id, i.project_id, i.kind, i.title.trim(), i.body, i.reliability, i.source, i.source_ref.trim(), i.confidence, t])
        .map_err(|x| if x.to_string().contains("FOREIGN KEY") { "Project not found".into() } else { e(x) })?;
    event(conn, &i.project_id, "knowledge", &format!("Knowledge added ({}, {}): {}", i.kind, i.reliability, i.title.trim())).map_err(e)?;
    conn.query_row(&format!("{KSELECT} WHERE id=?1"), [id], kread).map_err(e)
}

/// Every edit keeps the previous version in `knowledge_revisions`.
pub fn update_knowledge(conn: &Connection, id: &str, title: &str, body: &str, reliability: &str) -> R<Knowledge> {
    one_of("reliability", reliability, RELIABILITY)?;
    if title.trim().is_empty() || title.chars().count() > 200 || body.chars().count() > 20_000 { return Err("Invalid title or body length".into()); }
    let prev = conn.query_row(&format!("{KSELECT} WHERE id=?1"), [id], kread).optional().map_err(e)?.ok_or("Knowledge item not found")?;
    let tx = conn.unchecked_transaction().map_err(e)?;
    tx.execute("INSERT INTO knowledge_revisions(item_id,title,body,reliability,changed_at) VALUES(?1,?2,?3,?4,?5)", params![id, prev.title, prev.body, prev.reliability, now()]).map_err(e)?;
    tx.execute("UPDATE knowledge_items SET title=?1, body=?2, reliability=?3, updated_at=?4 WHERE id=?5", params![title.trim(), body, reliability, now(), id]).map_err(e)?;
    if prev.reliability != reliability { event(&tx, &prev.project_id, "knowledge", &format!("“{}” marked {reliability}", title.trim())).map_err(e)?; }
    tx.commit().map_err(e)?;
    conn.query_row(&format!("{KSELECT} WHERE id=?1"), [id], kread).map_err(e)
}

/// Replace an item with a new one; the old one becomes "outdated" and points to its successor.
pub fn supersede_knowledge(conn: &Connection, old_id: &str, new: &KnowledgeInput) -> R<Knowledge> {
    let tx = conn.unchecked_transaction().map_err(e)?;
    let owner: String = tx.query_row("SELECT project_id FROM knowledge_items WHERE id=?1", [old_id], |r| r.get(0)).optional().map_err(e)?.ok_or("Knowledge item not found")?;
    if owner != new.project_id { return Err("The replacement must belong to the same project".into()); }
    let n = add_knowledge(&tx, new)?;
    tx.execute("UPDATE knowledge_items SET reliability='outdated', superseded_by=?1, updated_at=?2 WHERE id=?3", params![n.id, now(), old_id]).map_err(e)?;
    tx.commit().map_err(e)?;
    Ok(n)
}

pub fn knowledge_revisions(conn: &Connection, id: &str) -> R<Vec<Revision>> {
    let mut s = conn.prepare("SELECT id,title,body,reliability,changed_at FROM knowledge_revisions WHERE item_id=?1 ORDER BY id DESC").map_err(e)?;
    let rows = s.query_map([id], |r| Ok(Revision { id: r.get(0)?, title: r.get(1)?, body: r.get(2)?, reliability: r.get(3)?, changed_at: r.get(4)? })).map_err(e)?;
    rows.collect::<rusqlite::Result<_>>().map_err(e)
}

// ---------- decisions ----------
const DSELECT: &str = "SELECT id,project_id,title,context,options,selected,reasoning,decided_on,related_task_id,related_milestone_id,status,superseded_by,created_at FROM decisions";
fn dread(r: &rusqlite::Row<'_>) -> rusqlite::Result<Decision> {
    Ok(Decision { id: r.get(0)?, project_id: r.get(1)?, title: r.get(2)?, context: r.get(3)?, options: r.get(4)?, selected: r.get(5)?, reasoning: r.get(6)?,
        decided_on: r.get(7)?, related_task_id: r.get(8)?, related_milestone_id: r.get(9)?, status: r.get(10)?, superseded_by: r.get(11)?, created_at: r.get(12)? })
}

pub fn list_decisions(conn: &Connection, project_id: Option<&str>) -> R<Vec<Decision>> {
    let mut s = conn.prepare(&format!("{DSELECT} WHERE ?1 IS NULL OR project_id=?1 ORDER BY decided_on DESC, created_at DESC")).map_err(e)?;
    let rows = s.query_map([project_id], dread).map_err(e)?;
    rows.collect::<rusqlite::Result<_>>().map_err(e)
}

pub fn add_decision(conn: &Connection, i: &DecisionInput) -> R<Decision> {
    if i.title.trim().is_empty() || i.title.chars().count() > 200 { return Err("Decision title is required (max 200 characters)".into()); }
    if i.selected.trim().is_empty() { return Err("Record the selected approach".into()); }
    for f in [&i.context, &i.options, &i.selected, &i.reasoning] { if f.chars().count() > 10_000 { return Err("A decision field is too long (max 10000 characters)".into()); } }
    if i.decided_on.is_empty() { return Err("Decision date is required".into()); }
    valid_date("Decision date", &Some(i.decided_on.clone()))?;
    for (table, v, label) in [("tasks", &i.related_task_id, "Related task"), ("milestones", &i.related_milestone_id, "Related milestone")] {
        if let Some(x) = v.as_deref() {
            let ok: i64 = conn.query_row(&format!("SELECT COUNT(*) FROM {table} WHERE id=?1 AND project_id=?2"), params![x, i.project_id], |r| r.get(0)).map_err(e)?;
            if ok == 0 { return Err(format!("{label} does not belong to this project")); }
        }
    }
    let tx = conn.unchecked_transaction().map_err(e)?;
    let id = uuid::Uuid::new_v4().to_string();
    tx.execute("INSERT INTO decisions(id,project_id,title,context,options,selected,reasoning,decided_on,related_task_id,related_milestone_id,created_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)",
        params![id, i.project_id, i.title.trim(), i.context, i.options, i.selected, i.reasoning, i.decided_on, i.related_task_id, i.related_milestone_id, now()])
        .map_err(|x| if x.to_string().contains("FOREIGN KEY") { "Project not found".into() } else { e(x) })?;
    if let Some(old) = i.supersedes.as_deref() {
        let n = tx.execute("UPDATE decisions SET status='superseded', superseded_by=?1 WHERE id=?2 AND project_id=?3", params![id, old, i.project_id]).map_err(e)?;
        if n == 0 { return Err("The decision being superseded was not found in this project".into()); }
    }
    event(&tx, &i.project_id, "decision", &format!("Decision recorded: {}", i.title.trim())).map_err(e)?;
    tx.commit().map_err(e)?;
    conn.query_row(&format!("{DSELECT} WHERE id=?1"), [id], dread).map_err(e)
}

// ---------- tech debt / issues ----------
pub fn list_debt(conn: &Connection, project_id: Option<&str>) -> R<Vec<Debt>> {
    let mut s = conn.prepare("SELECT id,project_id,kind,title,detail,severity,status,created_at,resolved_at FROM tech_debt WHERE ?1 IS NULL OR project_id=?1 ORDER BY status, CASE severity WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, id DESC").map_err(e)?;
    let rows = s.query_map([project_id], |r| Ok(Debt { id: r.get(0)?, project_id: r.get(1)?, kind: r.get(2)?, title: r.get(3)?, detail: r.get(4)?, severity: r.get(5)?, status: r.get(6)?, created_at: r.get(7)?, resolved_at: r.get(8)? })).map_err(e)?;
    rows.collect::<rusqlite::Result<_>>().map_err(e)
}

pub fn add_debt(conn: &Connection, project_id: &str, kind: &str, title: &str, detail: &str, severity: &str) -> R<()> {
    one_of("kind", kind, &["debt", "bug", "issue", "limitation"])?;
    one_of("severity", severity, &["low", "medium", "high"])?;
    if title.trim().is_empty() || title.chars().count() > 200 || detail.chars().count() > 5000 { return Err("Title is required (max 200 characters)".into()); }
    conn.execute("INSERT INTO tech_debt(project_id,kind,title,detail,severity,created_at) VALUES(?1,?2,?3,?4,?5,?6)", params![project_id, kind, title.trim(), detail, severity, now()])
        .map_err(|x| if x.to_string().contains("FOREIGN KEY") { "Project not found".into() } else { e(x) })?;
    event(conn, project_id, "debt", &format!("{kind} logged ({severity}): {}", title.trim())).map_err(e)?;
    Ok(())
}

pub fn set_debt_status(conn: &Connection, id: i64, resolved: bool) -> R<()> {
    let n = conn.execute("UPDATE tech_debt SET status=?1, resolved_at=?2 WHERE id=?3", params![if resolved { "resolved" } else { "open" }, resolved.then(now), id]).map_err(e)?;
    if n == 0 { Err("Item not found".into()) } else { Ok(()) }
}

// ---------- health ----------
#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Factor { pub label: String, pub impact: i64, pub evidence: String }

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Dimension { pub name: String, pub weight: f64, pub score: Option<f64>, pub factors: Vec<Factor>, pub missing: Vec<String> }

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Health { pub project_id: String, pub status: String, pub score: Option<f64>, pub dimensions: Vec<Dimension>, pub suggestions: Vec<String> }

/// Raw facts health is computed from (gathered from the DB, or built directly in tests).
#[derive(Debug, Default, Clone)]
pub struct HealthInputs {
    pub project_status: String, pub start_date: Option<String>, pub target_date: Option<String>, pub progress: Option<f64>,
    pub open_tasks: i64, pub overdue_tasks: i64, pub blocked_tasks: i64, pub overdue_milestones: i64,
    pub last_build: Option<String>, pub last_test: Option<String>, pub last_deploy: Option<String>, pub failed_recent: i64,
    pub open_high_debt: i64, pub open_debt: i64, pub days_since_activity: Option<i64>,
}

pub fn status_for(score: Option<f64>) -> &'static str {
    match score { None => "insufficient_data", Some(s) if s >= 80.0 => "healthy", Some(s) if s >= 60.0 => "attention", Some(s) if s >= 40.0 => "at_risk", _ => "critical" }
}

fn weights(conn: &Connection) -> R<(f64, f64, f64)> {
    let raw = get_setting(conn, "health.weights")?;
    let v: Option<HashMap<String, f64>> = raw.and_then(|r| serde_json::from_str(&r).ok());
    let g = |k: &str, d: f64| v.as_ref().and_then(|m| m.get(k).copied()).filter(|x| *x >= 0.0).unwrap_or(d);
    Ok((g("delivery", 0.4), g("engineering", 0.3), g("execution", 0.3)))
}

/// Pure scoring. Each dimension starts at 100 and loses points per factor; a dimension with no data is `None`
/// (listed as missing) rather than assumed healthy. Composite needs at least two scored dimensions.
pub fn compute_health(project_id: &str, i: &HealthInputs, today: &str, w: (f64, f64, f64)) -> Health {
    let mut suggestions = Vec::new();
    // Delivery
    let mut d = Dimension { name: "Delivery".into(), weight: w.0, score: None, factors: vec![], missing: vec![] };
    let has_plan = i.open_tasks > 0 || i.target_date.is_some() || i.progress.is_some();
    if has_plan {
        let mut s = 100i64;
        if i.overdue_tasks > 0 { let p = (i.overdue_tasks * 10).min(40); s -= p; d.factors.push(Factor { label: format!("{} overdue task(s)", i.overdue_tasks), impact: -p, evidence: "task due dates".into() }); suggestions.push("Reschedule or finish overdue tasks".into()); }
        if i.overdue_milestones > 0 { let p = (i.overdue_milestones * 15).min(30); s -= p; d.factors.push(Factor { label: format!("{} overdue milestone(s)", i.overdue_milestones), impact: -p, evidence: "milestone dates".into() }); }
        match (i.start_date.as_deref(), i.target_date.as_deref(), i.progress) {
            (_, Some(t), _) if days_between(today, t).is_some_and(|x| x < 0) => { s -= 40; d.factors.push(Factor { label: format!("target date {t} has passed"), impact: -40, evidence: "project target date".into() }); suggestions.push("Move the target date or close the project".into()); }
            (Some(st), Some(t), Some(p)) => {
                if let (Some(total), Some(elapsed)) = (days_between(st, t), days_between(st, today)) {
                    if total > 0 && elapsed >= 0 {
                        let expected = elapsed as f64 / total as f64 * 100.0;
                        let gap = expected - p;
                        if gap > 15.0 { let pn = (gap / 2.0).min(30.0) as i64; s -= pn; d.factors.push(Factor { label: format!("{:.0}% done vs {:.0}% of time elapsed", p, expected), impact: -pn, evidence: "task progress and project dates".into() }); }
                        else { d.factors.push(Factor { label: format!("on pace: {:.0}% done, {:.0}% of time elapsed", p, expected), impact: 0, evidence: "task progress and project dates".into() }); }
                    }
                }
            }
            _ => d.missing.push("start + target date with task progress (pace)".into()),
        }
        d.score = Some(s.max(0) as f64);
    } else { d.missing.push("tasks, progress or a target date".into()); }

    // Engineering
    let mut g = Dimension { name: "Engineering".into(), weight: w.1, score: None, factors: vec![], missing: vec![] };
    let has_eng = i.last_build.is_some() || i.last_test.is_some() || i.last_deploy.is_some() || i.open_debt > 0;
    if has_eng {
        let mut s = 100i64;
        for (label, v) in [("build", &i.last_build), ("test run", &i.last_test), ("deploy", &i.last_deploy)] {
            match v.as_deref() {
                Some("failed") => { s -= 25; g.factors.push(Factor { label: format!("last {label} failed"), impact: -25, evidence: "recorded engineering events".into() }); suggestions.push(format!("Fix the failing {label}")); }
                Some(_) => g.factors.push(Factor { label: format!("last {label} passed"), impact: 0, evidence: "recorded engineering events".into() }),
                None => g.missing.push(format!("{label} results")),
            }
        }
        if i.open_high_debt > 0 { let p = (i.open_high_debt * 10).min(30); s -= p; g.factors.push(Factor { label: format!("{} high-severity bug/debt item(s) open", i.open_high_debt), impact: -p, evidence: "technical debt log".into() }); suggestions.push("Schedule time for high-severity debt".into()); }
        if i.failed_recent > 2 { s -= 10; g.factors.push(Factor { label: format!("{} failures in the last 30 days", i.failed_recent), impact: -10, evidence: "recorded engineering events".into() }); }
        g.score = Some(s.max(0) as f64);
    } else { g.missing.push("build/test/deploy results or a debt log".into()); suggestions.push("Record build and test results so engineering health can be assessed".into()); }

    // Execution
    let mut x = Dimension { name: "Execution".into(), weight: w.2, score: None, factors: vec![], missing: vec![] };
    if let Some(days) = i.days_since_activity {
        let mut s = 100i64;
        let (p, label) = match days { 0..=7 => (0, "active this week"), 8..=14 => (15, "no activity for over a week"), 15..=30 => (35, "no activity for over two weeks"), _ => (60, "no activity for over a month") };
        s -= p;
        x.factors.push(Factor { label: format!("{label} (last activity {days} day(s) ago)"), impact: -p, evidence: "project events, commits, sessions".into() });
        if p >= 35 { suggestions.push("Resume the project or pause it explicitly".into()); }
        if i.open_tasks > 0 && i.blocked_tasks > 0 {
            let ratio = i.blocked_tasks as f64 / i.open_tasks as f64;
            let pn = (ratio * 40.0).round() as i64;
            s -= pn;
            x.factors.push(Factor { label: format!("{} of {} open tasks blocked", i.blocked_tasks, i.open_tasks), impact: -pn, evidence: "task statuses".into() });
            suggestions.push("Unblock blocked tasks or record what they wait on".into());
        }
        x.score = Some(s.max(0) as f64);
    } else { x.missing.push("any recorded activity".into()); }

    let dims = [d, g, x];
    let scored: Vec<&Dimension> = dims.iter().filter(|d| d.score.is_some() && d.weight > 0.0).collect();
    let score = if scored.len() >= 2 {
        let wsum: f64 = scored.iter().map(|d| d.weight).sum();
        Some((scored.iter().map(|d| d.weight * d.score.unwrap()).sum::<f64>() / wsum).round())
    } else { None };
    let status = if i.project_status != "active" { "not_active".to_string() } else { status_for(score).to_string() };
    suggestions.dedup();
    Health { project_id: project_id.into(), status, score, dimensions: dims.into(), suggestions }
}

pub fn gather_inputs(conn: &Connection, project_id: &str, today: &str) -> R<HealthInputs> {
    let p = get_project(conn, project_id)?;
    let n = |sql: &str| -> R<i64> { conn.query_row(sql, [project_id], |r| r.get(0)).map_err(e) };
    let n_today = |sql: &str| -> R<i64> { conn.query_row(sql, params![project_id, today], |r| r.get(0)).map_err(e) };
    let last = |kind: &str| -> R<Option<String>> { conn.query_row("SELECT status FROM engineering_events WHERE project_id=?1 AND kind=?2 ORDER BY occurred_at DESC, id DESC LIMIT 1", params![project_id, kind], |r| r.get(0)).optional().map_err(e) };
    let last_activity: Option<i64> = conn.query_row(
        "SELECT MAX(t) FROM (SELECT MAX(created_at) t FROM project_events WHERE project_id=?1 UNION ALL SELECT MAX(committed_at) FROM git_events WHERE project_id=?1
         UNION ALL SELECT MAX(COALESCE(s.ended_at,s.started_at)) FROM claude_sessions s JOIN session_project_links l ON l.session_id=s.id WHERE l.project_id=?1 AND l.status<>'rejected'
         UNION ALL SELECT MAX(updated_at) FROM tasks WHERE project_id=?1)", [project_id], |r| r.get(0)).map_err(e)?;
    let today_n = day_number(today).unwrap_or(0);
    Ok(HealthInputs {
        project_status: p.status, start_date: p.start_date, target_date: p.target_date,
        progress: crate::tasks::project_progress(conn, project_id)?.percent,
        open_tasks: n("SELECT COUNT(*) FROM tasks WHERE project_id=?1 AND status NOT IN ('completed','cancelled')")?,
        overdue_tasks: n_today("SELECT COUNT(*) FROM tasks WHERE project_id=?1 AND status NOT IN ('completed','cancelled') AND due_date IS NOT NULL AND due_date<?2")?,
        blocked_tasks: n("SELECT COUNT(*) FROM tasks WHERE project_id=?1 AND status='blocked'")?,
        overdue_milestones: n_today("SELECT COUNT(*) FROM milestones WHERE project_id=?1 AND completed_at IS NULL AND due_date IS NOT NULL AND due_date<?2")?,
        last_build: last("build")?, last_test: last("test")?, last_deploy: last("deploy")?,
        failed_recent: conn.query_row("SELECT COUNT(*) FROM engineering_events WHERE project_id=?1 AND status='failed' AND occurred_at>=?2", params![project_id, (today_n - 30) * 86400], |r| r.get(0)).map_err(e)?,
        open_high_debt: n("SELECT COUNT(*) FROM tech_debt WHERE project_id=?1 AND status='open' AND severity='high'")?,
        open_debt: n("SELECT COUNT(*) FROM tech_debt WHERE project_id=?1 AND status='open'")?,
        days_since_activity: last_activity.and_then(|t| days_between(&unix_to_day(t), today)).map(|d| d.max(0)),
    })
}

pub fn project_health(conn: &Connection, project_id: &str, today: &str) -> R<Health> {
    Ok(compute_health(project_id, &gather_inputs(conn, project_id, today)?, today, weights(conn)?))
}

pub fn portfolio_health(conn: &Connection, today: &str) -> R<Vec<Health>> {
    let ids: Vec<String> = conn.prepare("SELECT id FROM projects WHERE status<>'archived' ORDER BY name").map_err(e)?
        .query_map([], |r| r.get(0)).map_err(e)?.collect::<rusqlite::Result<_>>().map_err(e)?;
    ids.iter().map(|id| project_health(conn, id, today)).collect()
}

// ---------- portfolio insights ----------
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Insight { pub kind: String, pub severity: String, pub project_id: Option<String>, pub title: String, pub explanation: String }

pub fn insights(conn: &Connection, today: &str) -> R<Vec<Insight>> {
    let mut out = Vec::new();
    let projects = crate::projects::list_projects(conn)?;
    let mut open_by_project: Vec<(String, String, i64)> = Vec::new();
    for p in projects.iter().filter(|p| p.status == "active") {
        let h = gather_inputs(conn, &p.id, today)?;
        match h.days_since_activity {
            Some(d) if d > 30 => out.push(Insight { kind: "stalled".into(), severity: "high".into(), project_id: Some(p.id.clone()), title: format!("{} looks stalled", p.name), explanation: format!("Active, but nothing recorded for {d} days (events, commits, sessions, task updates).") }),
            Some(d) if d > 14 => out.push(Insight { kind: "inactive".into(), severity: "medium".into(), project_id: Some(p.id.clone()), title: format!("No recent activity on {}", p.name), explanation: format!("Last recorded activity was {d} days ago.") }),
            _ => {}
        }
        if p.target_date.as_deref().is_some_and(|t| t < today) {
            out.push(Insight { kind: "outdated_roadmap".into(), severity: "medium".into(), project_id: Some(p.id.clone()), title: format!("{}'s plan may be outdated", p.name), explanation: format!("Target date {} has passed but the project is still active.", p.target_date.clone().unwrap_or_default()) });
        }
        if h.open_tasks > 0 && h.blocked_tasks * 2 >= h.open_tasks && h.blocked_tasks >= 2 {
            out.push(Insight { kind: "blocked".into(), severity: "high".into(), project_id: Some(p.id.clone()), title: format!("Half of {}'s open work is blocked", p.name), explanation: format!("{} of {} open tasks are blocked.", h.blocked_tasks, h.open_tasks) });
        }
        open_by_project.push((p.id.clone(), p.name.clone(), h.open_tasks));
    }
    // Repeated blockers: tasks that entered "blocked" two or more times and are still open, in active projects.
    let mut s = conn.prepare("SELECT t.project_id, t.title, COUNT(*) FROM task_history h JOIN tasks t ON t.id=h.task_id JOIN projects p ON p.id=t.project_id
        WHERE h.to_status='blocked' AND t.status NOT IN ('completed','cancelled') AND p.status='active' GROUP BY h.task_id HAVING COUNT(*)>=2").map_err(e)?;
    for r in s.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?))).map_err(e)? {
        let (pid, title, n) = r.map_err(e)?;
        out.push(Insight { kind: "repeated_blocker".into(), severity: "medium".into(), project_id: Some(pid), title: format!("“{title}” keeps getting blocked"), explanation: format!("It has been marked blocked {n} times.") });
    }
    // Workload imbalance: one active project holds most open tasks while others exist.
    let total: i64 = open_by_project.iter().map(|x| x.2).sum();
    if open_by_project.len() >= 3 && total >= 10 {
        if let Some((id, name, n)) = open_by_project.iter().max_by_key(|x| x.2) {
            if *n as f64 / total as f64 > 0.6 { out.push(Insight { kind: "imbalance".into(), severity: "low".into(), project_id: Some(id.clone()), title: format!("Most open work sits in {name}"), explanation: format!("{n} of {total} open tasks across {} active projects.", open_by_project.len()) }); }
        }
    }
    Ok(out)
}

// ---------- report ----------
/// Markdown project brief built only from stored facts; used for reports and as context for a new Claude session.
pub fn project_report(conn: &Connection, project_id: &str, today: &str) -> R<String> {
    let p = get_project(conn, project_id)?;
    let h = project_health(conn, project_id, today)?;
    let tasks = crate::tasks::list_tasks(conn, project_id)?;
    let progress = crate::tasks::project_progress(conn, project_id)?;
    let mut md = format!("# {}\n\n{}\n\n", p.name, if p.description.is_empty() { "_No description._" } else { &p.description });
    md += &format!("- Status: {} · Priority: {} · Type: {}\n- Stack: {}\n- Folder: {}\n- Progress: {}\n- Health: {}{}\n- Report date: {today}\n\n",
        p.status, p.priority, p.project_type, if p.tech_stack.is_empty() { "—" } else { &p.tech_stack }, p.primary_path.as_deref().unwrap_or("—"),
        progress.percent.map(|x| format!("{x:.0}% ({} of {} tasks)", progress.completed, progress.eligible)).unwrap_or_else(|| "no data".into()),
        h.status.replace('_', " "), h.score.map(|s| format!(" ({s:.0}/100)")).unwrap_or_default());
    let open: Vec<_> = tasks.iter().filter(|t| !matches!(t.status.as_str(), "completed" | "cancelled")).collect();
    md += "## Open tasks\n";
    if open.is_empty() { md += "_None._\n"; }
    for t in open.iter().take(30) { md += &format!("- [{}] {}{}{}\n", t.status, t.title, t.due_date.as_deref().map(|d| format!(" (due {d})")).unwrap_or_default(), if t.blocker.is_empty() { String::new() } else { format!(" — blocked: {}", t.blocker) }); }
    let ms = crate::planning::list_milestones(conn, Some(project_id))?;
    if !ms.is_empty() { md += "\n## Milestones\n"; for m in ms { md += &format!("- {} {}{}\n", if m.completed_at.is_some() { "✔" } else { "○" }, m.title, m.due_date.map(|d| format!(" (due {d})")).unwrap_or_default()); } }
    let ds: Vec<_> = list_decisions(conn, Some(project_id))?.into_iter().filter(|d| d.status == "accepted").take(10).collect();
    if !ds.is_empty() { md += "\n## Decisions\n"; for d in ds { md += &format!("- {} ({}): {}\n", d.title, d.decided_on, d.selected); } }
    let kn: Vec<_> = list_knowledge(conn, Some(project_id))?.into_iter().filter(|k| k.reliability != "outdated").take(20).collect();
    if !kn.is_empty() { md += "\n## Knowledge\n"; for k in kn { md += &format!("- [{}·{}] {}\n", k.kind, k.reliability, k.title); } }
    let debt: Vec<_> = list_debt(conn, Some(project_id))?.into_iter().filter(|d| d.status == "open").collect();
    if !debt.is_empty() { md += "\n## Open debt & issues\n"; for d in debt { md += &format!("- [{} {}] {}\n", d.severity, d.kind, d.title); } }
    let commits = crate::activity::list_commits(conn, Some(project_id), 8)?;
    if !commits.is_empty() { md += "\n## Recent commits\n"; for (_, c) in commits { md += &format!("- {} {} ({})\n", &c.hash[..7.min(c.hash.len())], c.subject, unix_to_day(c.committed_at)); } }
    if !h.suggestions.is_empty() { md += "\n## Suggested next steps\n"; for s in &h.suggestions { md += &format!("- {s}\n"); } }
    Ok(md)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::memory;
    use crate::projects::{create_project, tests_input};

    fn k(project: &str, source: &str, rel: &str) -> KnowledgeInput {
        KnowledgeInput { project_id: project.into(), kind: "architecture".into(), title: "Uses SQLite".into(), body: "WAL mode".into(), reliability: rel.into(), source: source.into(), source_ref: "".into(), confidence: None }
    }

    #[test]
    fn claude_knowledge_cannot_start_verified_and_revisions_are_kept() {
        let c = memory();
        let p = create_project(&c, &tests_input("P")).unwrap();
        assert!(add_knowledge(&c, &k(&p.id, "claude", "verified")).is_err());
        let item = add_knowledge(&c, &k(&p.id, "claude", "unverified")).unwrap();
        update_knowledge(&c, &item.id, "Uses SQLite (WAL)", "checked db.rs", "verified").unwrap();
        assert_eq!(knowledge_revisions(&c, &item.id).unwrap()[0].reliability, "unverified");
        let newer = supersede_knowledge(&c, &item.id, &k(&p.id, "manual", "verified")).unwrap();
        let all = list_knowledge(&c, Some(&p.id)).unwrap();
        let old = all.iter().find(|x| x.id == item.id).unwrap();
        assert_eq!((old.reliability.as_str(), old.superseded_by.as_deref()), ("outdated", Some(newer.id.as_str())));
        assert!(add_knowledge(&c, &KnowledgeInput { confidence: Some(1.5), ..k(&p.id, "manual", "inferred") }).is_err());
    }

    #[test]
    fn decisions_supersede_within_project() {
        let c = memory();
        let p = create_project(&c, &tests_input("P")).unwrap();
        let mk = |title: &str, sup: Option<String>| DecisionInput { project_id: p.id.clone(), title: title.into(), context: "c".into(), options: "a, b".into(), selected: "a".into(), reasoning: "r".into(), decided_on: "2026-11-10".into(), related_task_id: None, related_milestone_id: None, supersedes: sup };
        let d1 = add_decision(&c, &mk("Use Tauri", None)).unwrap();
        let d2 = add_decision(&c, &mk("Use Tauri 2", Some(d1.id.clone()))).unwrap();
        let all = list_decisions(&c, Some(&p.id)).unwrap();
        assert_eq!(all.iter().find(|d| d.id == d1.id).unwrap().superseded_by.as_deref(), Some(d2.id.as_str()));
        assert!(add_decision(&c, &DecisionInput { selected: " ".into(), ..mk("x", None) }).is_err());
        assert!(add_decision(&c, &mk("x", Some("missing".into()))).is_err());
        assert_eq!(list_decisions(&c, Some(&p.id)).unwrap().len(), 2); // failed supersede rolled back
    }

    #[test]
    fn missing_data_is_insufficient_not_healthy() {
        let h = compute_health("p", &HealthInputs { project_status: "active".into(), days_since_activity: Some(1), ..Default::default() }, "2026-11-10", (0.4, 0.3, 0.3));
        assert_eq!(h.status, "insufficient_data");
        assert_eq!(h.score, None);
        assert!(h.dimensions[0].missing.len() + h.dimensions[1].missing.len() >= 2);
    }

    #[test]
    fn health_scores_are_explained() {
        let i = HealthInputs { project_status: "active".into(), start_date: Some("2026-01-01".into()), target_date: Some("2026-12-31".into()), progress: Some(10.0),
            open_tasks: 4, overdue_tasks: 1, blocked_tasks: 2, last_build: Some("passed".into()), last_test: Some("failed".into()), days_since_activity: Some(3), ..Default::default() };
        let h = compute_health("p", &i, "2026-11-10", (0.4, 0.3, 0.3));
        let sum: i64 = h.dimensions.iter().flat_map(|d| d.factors.iter()).map(|f| f.impact).sum();
        assert!(sum < 0);
        assert!(h.dimensions[0].factors.iter().any(|f| f.label.contains("elapsed")));
        assert_eq!(h.dimensions[1].score, Some(75.0)); // failed test −25
        assert_eq!(h.dimensions[2].score, Some(80.0)); // 2/4 blocked −20
        assert!(h.score.is_some() && h.status != "insufficient_data");
        let paused = compute_health("p", &HealthInputs { project_status: "paused".into(), ..i.clone() }, "2026-11-10", (0.4, 0.3, 0.3));
        assert_eq!(paused.status, "not_active");
    }

    #[test]
    fn report_and_insights_from_db() {
        let c = memory();
        let mut i = tests_input("Old"); i.target_date = Some("2020-01-01".into()); i.start_date = Some("2019-01-01".into());
        let p = create_project(&c, &i).unwrap();
        add_debt(&c, &p.id, "bug", "Crash on save", "", "high").unwrap();
        crate::activity::record_eng_event(&c, &p.id, "test", "passed", "").unwrap();
        let h = project_health(&c, &p.id, "2026-11-10").unwrap();
        assert!(h.dimensions[0].factors.iter().any(|f| f.label.contains("has passed")));
        let md = project_report(&c, &p.id, "2026-11-10").unwrap();
        assert!(md.starts_with("# Old") && md.contains("Crash on save"));
        let ins = insights(&c, "2026-11-10").unwrap();
        assert!(ins.iter().any(|x| x.kind == "outdated_roadmap"));
        // a task that was blocked twice is only a "repeated blocker" while it is still open
        let t = crate::tasks::create_task(&c, &crate::tasks::TaskInput::new(&p.id, "Flaky")).unwrap();
        for s in ["blocked", "ready", "blocked"] { crate::tasks::set_task_status(&c, &t.id, s).unwrap(); }
        let repeated = |c: &Connection| insights(c, "2026-11-10").unwrap().iter().filter(|x| x.kind == "repeated_blocker").count();
        assert_eq!(repeated(&c), 1);
        crate::tasks::set_task_status(&c, &t.id, "completed").unwrap();
        assert_eq!(repeated(&c), 0);
        assert!(add_debt(&c, &p.id, "bug", "x", "", "extreme").is_err());
    }
}
