# Project OS — Architecture

## Stack
Tauri 2 · Rust (rusqlite, bundled SQLite) · React 19 + TypeScript + Vite · Tailwind 4 + hand-written tokens (`src/style.css`) · Vitest + `cargo test`.

## Layers
```
React pages/components (src/components)     presentation + inline validation (src/lib.ts mirrors backend rules)
        │ typed wrappers (src/api.ts) → Tauri invoke
main.rs                                      thin command layer; also the headless `--run-job <id>` entry point
        │
Domain modules (all take &Connection; unit-tested on in-memory SQLite)
  projects.rs   workspaces, domains, tags, projects, activity events, dashboard, search, settings
  scan.rs       approved scan roots, read-only discovery, scan history
  tasks.rs      phases, tasks, dependencies, history, roadmap suggestions, progress
  planning.rs   milestones, work sessions, time summary, explained next-task recommendations
  activity.rs   read-only Git, build/test/deploy events, evidence, timeline
  claude.rs     Claude Code transcript discovery, session↔project matching, launch/resume
  intel.rs      knowledge + revisions, decisions, debt, composite health, insights, Markdown reports
  calendar.rs   time blocks, conflicts, reminders
  automation.rs scheduled jobs, permission gate, approvals, execution, audit, Task Scheduler XML
  db.rs / util.rs  migrations, backup, validation, date math
        │
SQLite (WAL, busy timeout) at %APPDATA%\dev.spideyy.projectos\project-os.sqlite
```

## Integrations: what they do and don't do
| Integration | Mechanism | Never |
|---|---|---|
| Discovery | walks approved roots (depth ≤5, ≤250 results, configurable exclusions) | follows symlinks, scans outside approved roots, writes to repos |
| Git | `git -C <registered folder> log/status/for-each-ref` | fetch, checkout, commit, or run on a caller-supplied path |
| Claude sessions | streams `<config>/projects/*/*.jsonl`, keeps id, cwd, timestamps, prompt count, first prompt (≤200 chars) | sends data anywhere, stores transcript bodies |
| Launch/resume | `cmd /C start "Claude Code" /D "<folder>" cmd /K claude [--resume <uuid>]`; unsafe paths refused | types a prompt into the session (prompts are copied to the clipboard) |
| Jobs | `claude -p <prompt> --permission-mode plan|acceptEdits` with prompt as one argv entry, in the project folder | `bypassPermissions`, shell interpolation |
| Scheduling | Windows Task Scheduler XML → `project-os.exe --run-job <id>` (headless, same DB) with `StartWhenAvailable` | browser/JS timers |
| Build/test/deploy | recorded manually, labelled `manual` | pretend to be CI |

## Scheduling decision
Chosen: **Windows Task Scheduler + headless mode of the same binary.** It survives app restarts and reboots (missed runs start when the user logs on), needs no resident service, and runs per-user with least privilege. Trade-offs: Windows-only; jobs run with the scheduler's environment, so the `claude` path and `CLAUDE_CONFIG_DIR` are explicit settings; the job only fires while the user is logged on (InteractiveToken). Rejected: an always-on tray service (more moving parts) and in-app timers (don't survive closing the app).

## Permission model (automation.rs::gate)
`read_only`, `suggest_only` → nothing runs. A job that may edit files (`acceptEdits`) always needs approval **before** it runs. `execute_approved` (default) → read-only jobs run and every result needs review. `execute_low_risk` → read-only jobs complete unless the job requests review. All decisions and runs are in `audit_log`. Runs left "executing" by a crash are marked failed at next start.

## Health model (intel.rs::compute_health)
Three dimensions (Delivery, Engineering, Execution) start at 100 and lose points per listed factor, each with its evidence. A dimension without data is **excluded and listed as missing**, never treated as healthy. A composite needs ≥2 scored dimensions, otherwise "Insufficient data". Weights come from setting `health.weights` (default 0.4/0.3/0.3). Thresholds: ≥80 healthy, ≥60 attention, ≥40 at risk, else critical. Non-active projects show "Not active".

## Progress model (tasks.rs::compute_progress)
Cancelled tasks are excluded and blocked tasks stay incomplete. A parent with live subtasks is replaced by its subtasks. Phase % = completed/eligible. Project % = weighted mean over phases that have eligible work. No eligible work → unknown.
