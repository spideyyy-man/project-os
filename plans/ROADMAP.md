# Staged implementation plan

| Stage | Scope | Status (2026-11-10) |
|---|---|---|
| 0 | Recon, architecture, schema, plan | Done (`findings.md`, `docs/`) |
| 1 | Shell, design tokens, SQLite+migrations, workspaces/domains/tags, project CRUD, approved-root discovery + approval workflow, project detail, basic tasks/phases + progress, search, settings, activity history, dashboard foundation | Implemented, backend tested; UI not visually verified (see progress.md) |
| 2 | Milestones, task dependencies, Kanban/list/calendar views, prioritisation + "next task" with explanation, work sessions (manual vs detected), project health foundation, dashboard customisation, phase reorder/weights UI | Not started |
| 3 | Git read-only integration, Claude session discovery + matching queue, session summaries, evidence-based task proposals with approval, launch/resume | Not started |
| 4 | Project memory with provenance, decisions/ADRs, tech debt, reports, composite health, recommendations | Not started |
| 5 | Calendar + time-blocking, Task Scheduler-backed jobs, agent assignments, approvals, audit log, permission policies | Not started |

## Next up (Stage 1 completion)
1. Run the app interactively and walk the checklist in `docs/STAGE_1_TEST_PLAN.md`.
2. Playwright/WebDriver E2E against the Tauri window (needs `tauri-driver` + msedgedriver; not installed).
3. Project delete/archive-with-confirmation, project-edit of domains in Settings, light theme.
4. Responsive pass: `body{min-width:1050px}` matches the window minimum; phone widths are out of scope for a desktop app.

## Testing strategy
- Rust: unit tests per module on in-memory SQLite (migrations, validation, discovery, progress, rollback).
- Frontend: Vitest for pure logic (validation, formatting); component tests to add with `@testing-library/react` + jsdom (not installed yet — dependency decision for Stage 1b).
- E2E: manual checklist now; automated via tauri-driver later.
