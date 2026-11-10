# Staged implementation plan

| Stage | Scope | Status (2026-11-10) | Commit |
|---|---|---|---|
| 0 | Recon, architecture, schema, plan | Done | — |
| 1 | Shell, design tokens, migrations, workspaces/domains/tags, projects, approved-root discovery, tasks/phases/progress, search, settings, activity, dashboard | Done | 8b87836, 4212261 |
| 2 | Milestones, dependencies, task history, list/board/calendar views, My Tasks, work sessions, explained recommendations, dashboard customization | Done | 4860788 |
| 3 | Read-only Git, Claude session discovery + matching, launch/resume, evidence with backend classification, timeline, manual build/test/deploy | Done | 259081d |
| 4 | Knowledge with provenance/revisions, decisions, debt, composite health, insights, Markdown reports/context | Done | f8bbf27 |
| 5 | Integrated calendar, time blocks + conflicts, reminders, scheduled Claude jobs via Task Scheduler, permission policy, approvals, audit, backups | Done | a0afb49 |

"Done" = implemented, unit-tested in Rust, type-checked and built. Automated UI tests are limited to pure helpers; see `docs/STAGE_1_TEST_PLAN.md` for the manual walkthrough.

## Follow-ups
1. End-to-end UI tests through `tauri-driver` (not installed; needs a global cargo install).
2. Component tests (`@testing-library/react` + jsdom not installed yet).
3. CI integration for build/test events (currently manual entry).
4. Project delete/archive flow with confirmation, light theme, replace `prompt()`/`confirm()` with in-app dialogs.
5. Move the discovery walk off the DB lock (spawn_blocking) for very large roots.
6. Replace the placeholder icon (`npx tauri icon <png>`).
