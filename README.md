# Project OS

A local-first project management workspace for tracking software projects, plans, milestones and Claude Code activity.

## Stage 1

- SQLite-backed project portfolio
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

## Data and safety

The SQLite database is created in the operating system's application-data directory. Project discovery is read-only. Candidate folders are never registered until explicitly approved. The scanner skips dependency, VCS, build and cache directories and uses a depth limit.

No existing project folders are modified by Project OS.

## Roadmap

1. Project foundation and discovery
2. Phases, milestones, tasks and planning calendar
3. Claude Code session discovery and resume
4. Durable scheduled prompts and execution history
5. Agent workflows, approvals and analytics
