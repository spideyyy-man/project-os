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
| v7 | 5 fix | `job_executions.prompt`, `job_executions.permission_mode` (what was approved is what runs) |
| v8 | v2 | `notifications`, `notes` (scratchpad = id `scratchpad`), `personal_tasks` (recurrence), `events` (recurrence), `run_configs` (approved_hash = exact program/args/cwd/env fingerprint), `terminal_log`, `progress_history` (one row per project per day), `active_timer` (single row); cols `projects.progress_override`, `projects.task_weight`, `tasks.weight`, `milestones.weight`, `scheduled_jobs.session_id`, `scheduled_jobs.max_retries`; indexes on git/task completion times |
| v9 | v3 | `preview_captures`: one row per capture attempt (type, source app, description, file + thumbnail path under `<data dir>/previews/<project>/`, is_valid, error, trigger). A CHECK requires valid rows to have both files. Latest valid per project = newest `is_valid=1`; failures never replace it. 12 valid + 20 failed kept per project; older files are deleted only from inside the previews folder. |
| v10 | v3 | Scheduler rules in the database. Partial unique index `idx_one_active_job_per_project` allows one `scheduled` job per project. Trigger `trg_one_running_prompt_per_project` refuses a second executing or pending-approval run in the same project. Older duplicate scheduled jobs are paused (newest kept) and the pause is audited before the index is created. New columns: `scheduled_jobs.repo_path` (optional nested Git repo, the run's working folder) and `job_executions.session_used` (the session a run continued; NULL means a new Claude session). |
| v11 | v3 | Notes desk: `notes.archived` plus `notes.pos_x`/`pos_y` (desk position; NULL means auto-placed). `notes.folder` is the note's category (Ideas, Learning, Tasks, Random Thoughts or custom). Moving a note does not change `updated_at`. |
| v12 | v5 | `inbox_candidates`: what the automatic drive scan found (path, name, language, markers JSON, git remote, last modified, first/last seen). Replaced by each scan; folders no longer found are removed. Tracked and ignored state is not stored here; it is read from `project_locations` and `ignored_candidates`. |
| v13 | audit 2026-11-19 | Indexes only (`IF NOT EXISTS`, no data rewritten): date-range lookups for calendar, analytics and history, the one-running-prompt trigger, and foreign-key child lookups on delete. |

## Key rules (enforced in Rust, tested)
- A project belongs to one workspace; extra grouping is via tags. A folder belongs to at most one project.
- Deleting a phase or milestone keeps its tasks; a workspace can only be deleted when empty.
- Task completion is refused while dependencies are open. Completion of phases, milestones and projects is always an explicit user action.
- Evidence classification is computed by the backend: imported commit or passed engineering event → verified; linked Claude session → inferred; anything else → unverified.
- Claude-sourced knowledge can't be created as verified. Every edit keeps a revision, and superseding marks the old item outdated.
- Session↔project links set by the user are never overwritten by automatic matching.
- Progress: automatic = task% × task weight + milestone% × (1 − task weight); a side with no measurable work is dropped; neither → unknown. The manual override changes only the displayed value; both are stored daily in `progress_history`.
- A run configuration runs only while `approved_hash` equals its current fingerprint; any change to what runs revokes approval. `approved_hash` is `<fingerprint>\n<package.json scripts at approval>`; if the scripts in the working folder differ at start (e.g. after a pull), approval is cleared and the user must approve again. Approvals stored before this format have no scripts part, so for npm projects they are revoked on the first run.
- Completing a recurring personal task creates the next occurrence; recurring events are expanded at read time (no copies stored).
- Settings keys are whitelisted (v4 adds `claude.auto_projects` = on/off; `claude.auto_projects_since` is written by the backend only); `automation.permission` and `health.weights` are validated, and automation setting changes are audited.

- A database written by a newer build (`user_version` above this build's migrations) is refused, untouched.
- Dates are checked strictly (real calendar day) on new or changed input but read leniently, so rows older builds stored with e.g. `2026-02-30` stay visible and can still be edited when their date is left unchanged.
- New project folders must be full local paths: no relative path, UNC share or bare drive root; `.`/`..` are collapsed before the duplicate check, which also compares the canonical path. An existing project's unchanged folder is not re-checked.
- Settings that pick an executable or a scan path (`terminal.custom_shell`, `env.video_player`, `claude.dir`, `preview.apps`, `scan.exclude`) are audited like `automation.*`.
- Exports never overwrite: an existing file gets ` (n)` added; Windows device names (CON, NUL, COM1…) are refused.

## Not modelled (deliberately)
`ProjectGroup`/`ProjectRelationship` (tags cover this), `ArchitectureRecord` (a knowledge kind), `RecurrenceRule` (job schedule columns), `PermissionPolicy` table (a single setting), `AgentAssignment` table (`tasks.assignee` + `scheduled_jobs.task_id`).
