# Project OS — Data model

Migrations live in `src-tauri/src/db.rs` (`PRAGMA user_version`). Each migration runs in a transaction.

## v1 — original scaffold (kept verbatim; legacy DBs upgrade in place)
`projects`, `project_locations` (unique normalized path), `project_links` (kind: github|live), `project_events` (append-only activity), `ignored_candidates`.

## v2 — Stage 1
| Table | Purpose / key constraints |
|---|---|
| `workspaces` | id, name (unique, NOCASE), color, sort_order. Seeded with one workspace "Personal"; legacy projects are assigned to it. |
| `domains` | optional group within a workspace; unique (workspace, name). |
| `projects` (+cols) | `workspace_id`, `domain_id` (SET NULL on delete), `project_type`, `tech_stack`. A project belongs to exactly one workspace; extra categorisation is via tags (no duplication). |
| `tags`, `project_tags` | many-to-many, case-insensitive unique names. |
| `phases` | per project, `position`, `weight` (default 1.0). |
| `tasks` | per project; optional `phase_id` (SET NULL), `parent_id` (CASCADE, one level only enforced in code), status ∈ backlog/ready/in_progress/blocked/awaiting_approval/completed/cancelled, priority, `due_date` (YYYY-MM-DD), `estimate_minutes`, `completed_at` (set/cleared with status). |
| `scan_roots` | user-approved scan folders (unique normalized path). |
| `scan_history` | one row per scan: root, found, new candidates, time. |
| `settings` | key/value (whitelisted keys: `scan.exclude`, `ui.theme`, `ui.workspace`). |

Indexes: projects(workspace_id), tasks(project_id,status), tasks(parent_id), phases(project_id,position), plus v1 indexes.

## Planned (later migrations, not yet created)
- Stage 2: `milestones`, `task_dependencies`, `work_sessions(source: manual|detected)`, `actual_minutes`.
- Stage 3: `git_repositories`, `git_events`, `claude_sessions`, `session_project_links(status: confirmed|suggested)`, `activity_events`, `task_evidence(class: verified|inferred|unverified)`.
- Stage 4: `project_memory`, `technical_decisions`, `knowledge_revisions` (provenance: source, timestamp, session, commit, confidence, verification), `technical_debt`, `known_issues`.
- Stage 5: `calendar_events`, `scheduled_jobs`, `job_executions`, `recurrence_rules`, `reminders`, `agent_assignments`, `approval_requests`, `permission_policies`, `audit_log`.

## Discovery lifecycle
Approve root → scan (read-only, in memory) → candidates annotated with `already_tracked` (path), `ignored`, `possible_match` (same remote or same name) → user adds / ignores / restores → scan recorded in history.
