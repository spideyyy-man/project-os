# Project OS — Architecture

## Stack
Tauri 2 · Rust (rusqlite, bundled SQLite) · React 19 + TypeScript + Vite · Tailwind 4 + hand-written tokens (`src/style.css`) · Vitest + `cargo test`.

## Layers
```
React pages/components (src/components)     presentation + inline validation (src/lib.ts mirrors backend rules)
src/terminals.ts                             xterm instances kept outside React (pages mount/unmount views; processes live in Rust)
        │ typed wrappers (src/api.ts) → Tauri invoke
main.rs                                      thin command layer; also the headless `--run-job <id>` entry point
        │
Domain modules (all take &Connection; unit-tested on in-memory SQLite)
  projects.rs   workspaces, domains, tags, projects, activity events, dashboard, search, settings
  scan.rs       approved scan roots, read-only discovery, scan history, projects inbox (drive scan)
  autopreview.rs  automatic previews: pick projects without one, run the dev server hidden, capture, stop
  tasks.rs      phases, tasks, dependencies, history, roadmap suggestions, progress
  planning.rs   milestones, work sessions, time summary, explained next-task recommendations
  activity.rs   read-only Git, build/test/deploy events, evidence, timeline
  claude.rs     Claude Code transcript discovery, session↔project matching, launch/resume
  intel.rs      knowledge + revisions, decisions, debt, composite health, insights, Markdown reports
  calendar.rs   time blocks, conflicts, reminders
  automation.rs scheduled jobs (new one-shot or resume-session), permission gate, approvals, retries, audit, Task Scheduler XML
  terminal.rs   TerminalManager: PTY sessions (portable-pty / ConPTY), output events + replay buffer, process-tree kill
  gitops.rs     GitManager: status, diff, stage, commit, branches, checkout, merge, pull/push (never force), compare, remotes
  devenv.rs     PreviewManager run configs (approval-gated), health/port checks, IDE + external terminal launchers, agent registry, idle time
  productivity.rs notes/scratchpad, personal tasks, calendar events, NotificationManager, manual timer
  analytics.rs  daily series with provenance; measured time = union of intervals (no double counting)
  db.rs / util.rs  migrations, backup, validation, date math
        │
SQLite (WAL, busy timeout) at %APPDATA%\dev.spideyy.projectos\project-os.sqlite
```

## Integrations: what they do and don't do
| Integration | Mechanism | Never |
|---|---|---|
| Discovery | walks approved roots (depth ≤5, ≤250 results; deep scan ≤12 levels, ≤2000), one root or all at once (a folder reached from nested roots is listed once), configurable exclusions; "Add all new" registers candidates one by one and reports each failure | follows symlinks, scans outside approved roots, writes to repos |
| Git | `git -C <registered folder> log/status/for-each-ref` | fetch, checkout, commit, or run on a caller-supplied path |
| Claude sessions | streams `<config>/projects/*/*.jsonl`, keeps id, cwd, timestamps, prompt count, first prompt (≤200 chars); a background watcher (own DB connection) repeats this every 20 s, skipping unchanged files by mtime, and emits `sessions-changed` | sends data anywhere, stores transcript bodies |
| Automatic projects | a session that started after the feature was switched on, in a folder no project covers, registers the nearest marked folder above its cwd (`.git`, `package.json`, …; else the cwd) and links the session; ≤5 per pass; setting `claude.auto_projects` (on by default; switching on resets `claude.auto_projects_since`) | registers drive roots, the home folder, the Claude config folder, Windows/Program Files/ProgramData/TEMP/LocalAppData folders, folders that contain tracked projects, ignored candidates, or sessions from history; touches the folder itself |
| Projects inbox | a background thread (own DB connection) walks every fixed drive plus the approved roots 15 s after start and then every 30 min (deep: ≤12 levels, ≤2000 per root), skipping the user's exclusions, system folders (`SYSTEM_EXCLUDES`: Windows, Program Files, ProgramData, AppData, recycle bin, …) and Python installs (a folder with `python.exe`); each scan's length is kept in `inbox.last_duration` (seconds) and shown in the inbox; findings go to `inbox_candidates`, `inbox-changed` is emitted, and a notification names how many are new. Adding is allowed for folders this scan found. `scan.drives` = "0" limits it to the approved roots | follows symlinks, opens system folders, writes to repos, adds anything without the user ticking it |
| Automatic previews | a background thread every 5 min takes projects with no valid preview and no automatic attempt in 24 h, one at a time: runs the suggested dev command hidden (npm scripts only when `node_modules` exists; nothing is installed), reads the first local URL it prints, screenshots it, then kills the process tree; otherwise runs the normal capture chain. `preview.auto_run` = "0" turns it off; `PROJECT_OS_AUTOMATIC=0` (tests) disables both background threads | installs dependencies, keeps a server running after the capture |
| Launch/resume | Windows Terminal when installed (`wt -w new -d <folder> --title "Claude Code" cmd /K claude [--resume <uuid>]`, arguments passed separately, `;` and quotes refused), otherwise `cmd /C start "Claude Code" /D "<folder>" cmd /K claude [--resume <uuid>]`; unsafe paths refused. Claude no longer runs inside the project page | types a prompt into the session (prompts are copied to the clipboard) |
| Jobs | `claude -p --permission-mode plan|acceptEdits --setting-sources user --strict-mcp-config` with the prompt written to stdin (never argv), in the project folder | `bypassPermissions`, shell interpolation |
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

## v2 shell and design system
- `src/design.css` holds every design token (colour, radius, spacing, elevation, motion) for dark and light themes; `style.css` references tokens only. Theme and motion are set on `<html data-theme data-motion>` from settings.
- Navigation: grouped sidebar, Ctrl+K command palette (real data + actions), Ctrl+` terminal dock, Ctrl+G 3D gateway. The gateway is CSS 3D (no WebGL): portals on a ring, travel-through transition, reverse transition on open, 2D grid under reduced motion. `ui.nav_mode` remembers gateway vs sidebar.
- Window close hides to the system tray (setting `ui.close_to_tray`); terminals and dev servers keep running. Quitting (tray → Quit) kills every terminal's process tree. Scheduled prompts still run through Task Scheduler with the app closed.
- Notifications: rows in `notifications`, polled every 30 s (which also turns due reminders/deadlines/overdue items into notifications once per day); new ones become Windows toasts unless disabled or in quiet hours.

## v2 integrations
| Integration | Mechanism | Never |
|---|---|---|
| Integrated terminal | ConPTY via portable-pty; programs resolved to absolute paths; `.cmd` launchers via `cmd /D /C` with metacharacters refused and `NoDefaultCurrentDirectoryInExePath=1` (a `node.exe` planted in the repo is not picked up) | shell-string interpolation |
| Claude in terminal | `claude [--resume <uuid>]` in the project folder; session must exist on disk; CLAUDE_CONFIG_DIR from settings | resume an unknown id |
| Git writes | argv `git` in the registered folder; audit-logged | force-push, reset, clean, discard |
| Previews | approved run config → PTY (the automatic-preview thread is the one exception: it runs the project's own suggested dev command hidden, without approval, see "Automatic previews" above); port-conflict check before start; health = HTTP GET to localhost only | run an unapproved or edited command, or one whose package.json scripts changed since approval |
| IDE / external terminal | detected install paths; folder passed as one argument | build a command line from user text |
| Idle detection | `GetLastInputInfo` (time of last input only) | record keystrokes or screens |

## v3 preview capture (capture.rs)
Planning runs under the DB lock and capturing runs without it. The service takes the first real target in this order:
1. A responding local run config (headless Edge or Chrome screenshot with a throwaway profile).
2. A visible window owned by the project: a process started from one of its terminals, an exe inside its folder, or the capture app the user set in `preview.apps`. Captured with `PrintWindow` full-content, so overlapping windows are excluded; minimized windows are reported, never captured.
3. A video or image under 7 days old (20 KB or larger) generated in the project. Videos become an ffmpeg frame. The search skips excluded folders and never follows symlinks.
4. The deployed `live_url`.
5. Terminal output, then README, then the folder layout, rendered by Edge after secrets are redacted.

Images must be 64 px or larger in both dimensions and not a single flat colour. Hints (URL, file or window title from the UI, the CLI or the skill) are honoured only when they point at the project.

Triggers:
- Manual: the Capture now button.
- `project-os.exe --capture <id|folder> [--url|--file|--window-title]`, used by the `.claude/skills/project-preview-capture` skill.
- Automatic: on a preview's first healthy response, at most every `preview.auto_minutes` (default 30; 0 turns it off).

Images reach the webview as data URLs read only from inside the previews folder.

## v3 scheduler rules (automation.rs)
- **One active prompt per project**, enforced in SQLite (v10 index and trigger), not only in the UI. `schedule_job` checks before registering with Task Scheduler and unregisters if the index still refuses (race). `request_run` explains which prompt is busy.
- **Session at run time** (`resolve_session`), in order:
  1. The job's explicitly chosen session, if its transcript exists.
  2. The most recently active confirmed-linked session whose transcript exists and has not been written in the last 10 min, so it is not in use.
  3. Otherwise a new `claude -p` in the project folder.

  The session used is recorded on the execution. A session is never invented.
- **Repository**: optional `repo_path`, re-validated at run time (inside the project, has `.git`, no `..`).
