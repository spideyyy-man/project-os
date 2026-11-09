# Project OS — Architecture

## Stack
Tauri 2 (shell) · Rust (backend, rusqlite bundled SQLite) · React 19 + TypeScript + Vite · Tailwind 4 (+ hand-written tokens in `src/style.css`) · Vitest + `cargo test`.

## Layers
```
React components (src/components)  -- presentation, form state, inline validation (src/lib.ts mirrors backend rules)
        │  typed wrappers (src/api.ts) → Tauri `invoke`
Tauri commands (src-tauri/src/main.rs)  -- thin: lock connection, delegate
        │
Domain modules (all take &Connection, pure + unit-tested with in-memory SQLite)
   projects.rs  workspaces, domains, tags, projects, activity events, dashboard, search, settings
   tasks.rs     phases, tasks, roadmap suggestions, progress calculation
   scan.rs      approved scan roots, read-only discovery, scan history
   util.rs      validation helpers
   db.rs        open + versioned migrations (PRAGMA user_version)
        │
SQLite (WAL) in the OS app-data dir: %APPDATA%\dev.spideyy.projectos\project-os.sqlite
```
Validation is enforced in Rust (authority); the UI repeats cheap checks for feedback.
Multi-statement writes run in transactions; failed creates roll back (tested).

## Safety properties (implemented + tested)
- Discovery only runs on **user-approved roots**; symlinks are not followed; hidden dirs and a configurable exclusion list are skipped; depth ≤ 5, ≤ 250 results.
- Discovery never writes to scanned folders. A candidate becomes a project only via explicit "Add project"; the backend re-checks the folder exists and is untracked.
- Removing a scan root, deleting a phase, or deleting a workspace never deletes projects/tasks (workspace deletion is refused unless empty).
- Settings keys are whitelisted. URLs must be http(s)/git@. Dates are validated.
- CSP is local-only (no remote fonts/scripts).

## Progress rules (tasks.rs::compute_progress)
Cancelled excluded · blocked stays incomplete · a parent with live subtasks is replaced by its subtasks (no double count) · phase % = completed/eligible · project % = weighted mean of phases that have eligible work (equal weights default; unphased tasks = one bucket, weight 1) · no eligible work ⇒ **unknown (null)**, never 0% or 100%. Completion of phases/projects is never automatic.

## Integration architecture (future stages)
Each integration is a Rust module behind a small trait returning `Unavailable(reason)` honestly:
- **Git** (Stage 3): shell out to `git` with validated cwd inside a registered project path, read-only commands only; store as `git_events`.
- **Claude Code sessions** (Stage 3): read `~/.claude/projects/**/*.jsonl` metadata read-only; match cwd→project via `project_locations`; ambiguous matches go to a confirmation queue (`session_project_links.status`).
- **Launch/resume** (Stage 3): `wt`/`cmd` spawn with `claude [--resume id]`, cwd validated against project paths; prompts passed via file/stdin, never interpolated into a shell string.
- **Scheduling** (Stage 5): recommended = Windows Task Scheduler entries that run `project-os.exe --run-job <id>` (same binary, headless mode). Pros: survives app/OS restart, no resident service, per-user. Cons: Windows-specific, needs schtasks permission. Job state/history lives in SQLite (`scheduled_jobs`, `job_executions`), so the app is only a viewer/editor. A resident tray service was rejected as more moving parts for a single-user tool.
- **Permissions/approvals** (Stage 5): `permission_policies` + `approval_requests`; every automatic write goes through one `audit_log` helper.

## Frontend structure
`App.tsx` owns data loading, workspace scope and routing; pages are components that receive data/handlers (no business rules in components). Browser-only mode shows an honest "backend not connected" screen — no mock data.
