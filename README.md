# Project OS

A local-first project management workspace for tracking software projects, plans, milestones and Claude Code activity.

## What it does

- Portfolio: workspaces, domains, tags, projects, approved-folder discovery
- Planning: phases with weights, milestones, tasks, subtasks and dependencies; list, board and calendar views; explained next-task suggestions
- Activity: read-only Git import, Claude Code session discovery and launch/resume, evidence with verified/inferred/unverified classification
- Intelligence: knowledge with provenance and revisions, decision records, tech debt, composite health with reasons, insights, Markdown reports
- Calendar and automation: time blocks with conflict detection, reminders, Claude prompts scheduled through Windows Task Scheduler, a permission policy, approvals and an audit log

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

Stages 0–5 are implemented; follow-ups are in `plans/ROADMAP.md`.
