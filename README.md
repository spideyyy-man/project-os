# Project OS

A local-first developer workspace for software projects, Claude Code sessions, Git, scheduled prompts, personal notes and recorded activity.

## What it does (v3)

Seven destinations:
- **Projects**: a 3D depth sequence of your projects. They are ordered by real recorded activity, and each card shows a real preview screenshot. A list/board view with filters is one click away.
- **Project workspace**: location, branch and last activity, plus the actions that apply to the project: run its approved dev server, resume or start Claude, terminal, capture preview, open folder, open latest render, Git. Tabs cover the roadmap, tasks, time, Git activity, sessions, evidence, health, knowledge, terminals, Git and previews.
- **Git Tracker**: repository gates in depth. Inside, a branch selector, sync status, a commit timeline (today, 7 days, 30 days, this month, all time) with per-file diffs, stage/commit, branches (deleting only merged ones), fetch/pull/push and merge.
- **Prompt Scheduler**: a pinboard of scheduled Claude prompts and a workbench with a live desk clock. Prompts run through Windows Task Scheduler even when the app is closed. Only one prompt per project can be active (enforced by the database), with approvals and an audit log.
- **Notes & Tasks**: a desk of freely arranged notes by category, an archive, personal tasks and a scratchpad.
- **Calendar**: travel into any day. Past days are a read-only record of what was actually recorded, and future days show what is planned. The planner keeps events, time blocks and reminders.
- **Analytics**: four destinations around you (projects, repositories, Claude sessions, insights), built from recorded data only.
- **Settings**: integrations, project environment, scheduler, data and storage, appearance, and read-only diagnostics.

Preview capture takes a real screenshot of what a project is doing: its running local app, its own window, a recent render, or its output. It is also available to Claude Code through `.claude/skills/project-preview-capture` and `project-os.exe --capture`.

See `docs/ARCHITECTURE.md`, `docs/DATA_MODEL.md` and `progress.md`.

## Stack

Tauri 2, Rust, React, TypeScript, Tailwind CSS 4 and SQLite.

## Development

Requirements: Node.js 22+, Rust stable MSVC, and Windows C++ Build Tools.

```powershell
npm install
npm run tauri dev
```

Frontend-only preview (uses a clear offline notice when Tauri APIs are unavailable):

```powershell
npm run dev
```

## Install

`npm run tauri build` produces `src-tauri/target/release/bundle/nsis/Project OS_<version>_x64-setup.exe` (per-user install, no admin).

## Tests

```powershell
cd src-tauri; cargo test   # backend
npm run typecheck; npm test; npm run build
npm run e2e                 # drives the real app (Rust + SQLite) via WebView2 DevTools, throwaway data dir
# against the release build: npx tauri build; $env:E2E_EXE="src-tauri/target/release/project-os.exe"; node e2e/run.mjs
```

Manual acceptance checklist: `docs/STAGE_1_TEST_PLAN.md`. Architecture: `docs/ARCHITECTURE.md`. Status: `progress.md`.

## Data and safety

The SQLite database is created in the operating system's application-data directory. Project discovery is read-only. Candidate folders are never registered until explicitly approved. Scans run only inside folders you approve, never follow symlinks, skip configurable dependency/build/cache folders and use a depth limit.

No existing project folders are modified by Project OS.

## Roadmap

v1 (stages 0–5), v2 and v3 are implemented. The v3 checklist and deferred V2 items are in `plans/V3_PLAN.md`; older follow-ups are in `plans/ROADMAP.md`.
