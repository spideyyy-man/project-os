# Project OS — Data model

Migrations live in `src-tauri/src/db.rs` (`PRAGMA user_version`, one transaction per migration). Before an existing database is upgraded, a snapshot is written next to it (`project-os.sqlite.pre-vN.bak`).

| Version | Stage | Tables |
|---|---|---|
| v1 | scaffold (kept verbatim) | `projects`, `project_locations` (unique normalized path), `project_links` (github/live), `project_events` (append-only activity), `ignored_candidates` |
| v2 | 1 | `workspaces` (seed "Personal"), `domains`, project cols `workspace_id, domain_id, project_type, tech_stack`, `tags`, `project_tags`, `phases` (position, weight), `tasks`, `scan_roots`, `scan_history`, `settings` |
| v3 | 2 | `milestones`, task cols `milestone_id, actual_minutes, assignee, blocker`, `task_dependencies` (same project, acyclic — enforced in code), `task_history` (status changes), `work_sessions` (planned/actual, source manual) |
| v4 | 3 | `git_events` (imported commits, unique per project+hash), `engineering_events` (build/test/deploy, passed/failed, source), `claude_sessions` (transcript metadata), `session_project_links` (confirmed/suggested/rejected, method path/manual), `task_evidence` (verified/inferred/unverified) |
| v5 | 4 | `knowledge_items` (kind, reliability, source, source_ref, confidence, superseded_by), `knowledge_revisions`, `decisions` (context/options/selected/reasoning, related task/milestone, supersede chain), `tech_debt` (debt/bug/issue/limitation, severity, open/resolved) |
| v6 | 5 | `work_sessions.start_time` (time blocks), `reminders`, `scheduled_jobs`, `job_executions`, `approval_requests` (run_job / job_result), `audit_log` |

## Key rules (enforced in Rust, tested)
- A project belongs to one workspace; extra grouping is via tags. A folder belongs to at most one project.
- Deleting a phase or milestone keeps its tasks; a workspace can only be deleted when empty.
- Task completion is refused while dependencies are open. Completion of phases, milestones and projects is always an explicit user action.
- Evidence classification is computed by the backend: imported commit or passed engineering event → verified; linked Claude session → inferred; anything else → unverified.
- Claude-sourced knowledge can't be created as verified. Every edit keeps a revision, and superseding marks the old item outdated.
- Session↔project links set by the user are never overwritten by automatic matching.
- Settings keys are whitelisted; `automation.permission` and `health.weights` are validated, and automation setting changes are audited.

## Not modelled (deliberately)
`ProjectGroup`/`ProjectRelationship` (tags cover this), `ArchitectureRecord` (a knowledge kind), `RecurrenceRule` (job schedule columns), `PermissionPolicy` table (a single setting), `AgentAssignment` table (`tasks.assignee` + `scheduled_jobs.task_id`).
