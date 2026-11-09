# Project OS

A local-first project management workspace for tracking software projects, plans, milestones and Claude Code activity.

## Stage 1

- SQLite-backed project portfolio with versioned migrations
- Workspaces, optional domains, tags, project types
- Basic phases, tasks and transparent progress
- Global search and persistent settings
- Manual project creation and editing
- Local directory discovery with human approval
- Project paths and external links
- Project activity history
- Dashboard summary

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

## Tests

```powershell
cd src-tauri; cargo test   # backend
npm run typecheck; npm test; npm run build
```

Manual acceptance checklist: `docs/STAGE_1_TEST_PLAN.md`. Architecture: `docs/ARCHITECTURE.md`. Status: `progress.md`.

## Data and safety

The SQLite database is created in the operating system's application-data directory. Project discovery is read-only. Candidate folders are never registered until explicitly approved. Scans run only inside folders you approve, never follow symlinks, skip configurable dependency/build/cache folders and use a depth limit.

No existing project folders are modified by Project OS.

## Roadmap

1. Project foundation and discovery
2. Phases, milestones, tasks and planning calendar
3. Claude Code session discovery and resume
4. Durable scheduled prompts and execution history
5. Agent workflows, approvals and analytics
