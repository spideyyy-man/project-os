# v2 — Developer Command Center: audit and plan (2026-11-10)

## Audit of v1.0.0 (what exists)
~6k lines. Rust domain modules behind a thin Tauri command layer, 7 migrations, 56 Rust tests, real-app e2e (15 steps).

| Spec area | v1 state | v2 action |
|---|---|---|
| Design tokens / themes | hex colours hard-coded across `style.css`, dark only | CSS custom-property tokens, dark + light, theme setting |
| 3D gateway | none | CSS 3D gateway (no Three.js), reduced-motion/2D fallback, remembered nav mode |
| Shell, command palette | sidebar + search box | spec sidebar, Ctrl+K palette over real data and actions |
| Notifications | transient banners only | `notifications` table, in-app centre, Windows toasts |
| Projects | grid, text filter; status active/paused/completed/archived | grid/list/kanban, filters, sort; `planning` status ("paused" shown as On Hold) |
| Progress engine | phase-weighted task progress, unknown when no work | + milestone progress, task/milestone weights, manual override, history snapshots |
| Claude sessions | discovery, linking, resume in external console | + resume/start inside the integrated terminal, agent adapter registry (capabilities declared) |
| Terminal | none | PTY manager in Rust (portable-pty, ConPTY) + xterm.js; tabs, split, search, restart, kill tree; independent of React |
| External terminal / IDE | `cmd start` for Claude only | Windows Terminal/PowerShell/cmd; VS Code + IntelliJ detection and open |
| Git | read-only import (log/status/branches) | status, diff (unified + side-by-side), stage/unstage, commit, branch, checkout, pull, push, merge; confirmations for risky ops |
| Previews | `live_url` link only | run configs (approval before first run), start/stop/restart via PTY, health checks, port conflict check, embedded browser |
| Tasks | rich project tasks, My Tasks | + lightweight personal tasks (own table: priority, due, labels, recurrence) that never affect project progress |
| Notes / scratchpad | none (Knowledge is project-only) | `notes` table: markdown, folders, tags, pin, search, autosave; scratchpad with convert-to-task/note |
| Calendar | month view, blocks, reminders, job runs | + personal events, day/week/agenda views |
| Prompt scheduler | jobs, Task Scheduler, approvals, audit, retry | + resume-session mode, retry limit, notifications |
| Analytics | health table, insights | SVG charts (no chart lib), ranges, CSV export, provenance labels |
| Time tracking | manual work sessions | + start/pause/stop timer, idle exclusion |
| Tray / background | Task Scheduler headless runs (survive closed window) | tray icon, close-to-tray, show/hide/quit |
| Backup | backup only | + restore (validated, with pre-restore snapshot) |

## Decisions
- **3D via CSS transforms**, not Three.js: GPU-composited, zero dependencies, trivially falls back to 2D.
- **Charts hand-written in SVG**: a few chart types; a library would add weight for little.
- **New dependencies (justified):** `portable-pty` (real ConPTY terminal), `@xterm/xterm` + `@xterm/addon-fit` + `@xterm/addon-search` (terminal UI), `tauri-plugin-notification` (Windows toasts), Tauri `tray-icon` feature.
- **Git write operations** use argv (never a shell), only in the registered project folder; reset/clean/force-push are not offered.
- **Scripts never run unapproved:** a run config stores the approved command hash; any edit clears approval.

## Not in this pass (honest scope)
- Google/Outlook calendar sync: needs a registered OAuth client and secrets storage; internal calendar only.
- Cloud sync / multi-user teams: workspaces already exist; no sync layer is built.
- IDE plugins/extensions and IDE activity tracking: detection + open only.
- Codex/Gemini adapters: declared in the registry as "not installed / capabilities unknown" until verified.
