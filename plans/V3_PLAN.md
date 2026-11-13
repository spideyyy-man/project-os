# v3: immersive UI, preview intelligence (started 2026-11-13)

The source brief is the user's "Master implementation prompt: Project OS" in the 2026-11-13 conversation. This file is the working checklist; tick items only after they are verified.

## Phase 0 audit: implementation map

Baseline: cargo test 76 passed, npm test 22, typecheck clean, real-app e2e 24/24.

| Area | Exists | Reuse | Required change |
|---|---|---|---|
| Projects | `ProjectsPage` grid/list/kanban; `projects.rs` CRUD, workspaces, tags, discovery | project queries, `latest_previews` | depth-sequence page, activity-ordered, preview-backed cards, search-to-focus |
| Project Workspace | `ProjectDetail` (9 tabs) + Terminal/Git/Preview tabs (`Workspace.tsx`) | all tabs, PTY, run configs, capture panel | header (branch, last activity, location), type-aware actions, Claude sessions in-workspace |
| Git Tracker | `GitPage` + `gitops.rs` (status/diff/stage/commit/branch/pull/push/merge) | `gitops.rs` only (single service) | repository gates, commit rows with file counts, date filters, safe branch delete, expandable commits |
| Prompt Scheduler | `automation.rs` jobs/runs/approvals/audit, Task Scheduler headless runs, `session_id` | the whole backend | **one active job per project (DB-enforced)**, project-session resolution at run time, pinboard + workbench UI, 12-hour clock |
| Notes & Tasks | `notes`, `personal_tasks`, scratchpad | tables and commands | category, archived, x/y position columns; spatial desk UI with drag |
| Calendar | `calendar.rs` blocks/reminders/conflicts, `events`, month/week/day/agenda | aggregation sources | read-only daily history from sessions/git/runs/events, warp transition, `09:15 AM · November 12, 2026` format |
| Analytics | `analytics.rs` days/projects/approvals, SVG charts | recorded-activity queries | four-node spatial navigation; remove hours worked from the UI (the backend stays) |
| Settings | `Settings.tsx` (theme, tools, backups, agents) | settings allowlist | categories A–F, diagnostics (claude/git versions, scheduler health, DB integrity) |
| Preview capture | none | n/a | **done in Phase 1** |
| Navigation | 12 sidebar entries + gateway | palette, notifications | 7 entries; Command Center, Claude Code, Previews, Knowledge and Discovery fold into Projects/Workspace/Settings, so nothing is deleted |

Risks:
- The machine has had about 1.5 GB of free RAM. Builds use `CARGO_BUILD_JOBS=2`.
- The JS bundle is 826 KB in one chunk, so 3D scenes must be lazy-loaded.
- Removing pages from the nav must keep their functions reachable.

Decisions:
- **3D: CSS 3D transforms plus a small canvas for particles, no Three.js.** Every requested scene (depth sequence, gates, pinboard lift, calendar warp, four-node space) is achievable with GPU-composited CSS and falls back to 2D trivially. The brief allows Three.js only "where justified".
- **Capture:** headless Edge/Chrome for web and rendered text, Win32 `PrintWindow` for windows, ffmpeg for video frames, and the `png` crate for validation and thumbnails. The `png` crate is the only new dependency.

## Phases
- [x] **1. Preview capture.**
  - `capture.rs` service, v9 `preview_captures`, CLI `--capture`, skill `.claude/skills/project-preview-capture`, Preview-tab panel, auto-capture on first healthy preview.
  - Real captures verified: web page, desktop window, video frame, redacted README. In-app capture verified by e2e step 20.
- [x] **2. Design system.**
  - Graphite + copper tokens for dark and light: one accent, colour otherwise only for state. The rainbow gradient, per-project and per-portal colours, and the blue/purple shell wash are gone, and the terminal theme was retuned.
  - Type scale: the smallest sizes were lifted (8–12px became 10–13px); Segoe UI Variable for text, Cascadia for code.
  - Motion levels Immersive / Subtle / Reduced (`ui.motion`, validated in Rust; the OS setting wins). `src/motion.ts` adds `useMotionLevel`, `useFrameLoop` (pauses while the window is hidden, cancels on unmount) and `damp`/`clamp`.
  - Keyframes `depth-in`, `depth-out` and `fade`; `.surface-solid`, `.surface-glass` and `.elev-hover`; a global focus ring.
  - Verified by the e2e screenshots in dark, light and the gateway.
- [x] **3. Shell.**
  - Exactly 7 destinations, with Projects as the start page. The rail collapses (`ui.sidebar`) and collapses automatically below 1180px; the minimum window is now 860px.
  - Folded in, not deleted:
    - Command Center: removed from the nav; its advanced recommendations and insights are V2.
    - Claude session discovery and linking: Settings → AI & agents.
    - Discovery: Settings → Projects.
    - Previews and Knowledge: per project, in the workspace tabs.
  - Older destinations (tray, notifications) are redirected through `LEGACY`.
  - Header: page and project context, palette, a scheduled-prompts chip, timer, terminals, notifications, theme, settings.
  - Palette: "Capture preview" (in project context and per project). Backend search now covers personal notes (not the scratchpad), personal tasks and scheduled prompts.
  - Page changes use a light fade (`page-wrap`); the gateway uses the depth entrance and is flat unless motion is Immersive.
- [x] **4. Projects depth page + Workspace.**
  - `activity::project_summaries` gives each project its last real activity and kind (Claude, Git, events, terminals), whether Claude is active (a transcript written in the last 10 min), the branch from `.git/HEAD` (no process), progress, whether the folder exists, and the last capture outcome. Order: active Claude first, then newest activity.
  - `ProjectsDepth`: CSS 3D sequence with the reference mechanics (8.5-unit spacing as 560px, alternating ±x with tilt, proximity pop, damped camera, wheel, keyboard and rail, particles). Cards use the real preview thumbnail; hover blurs it and reveals the details; the pointer tilts the card.
  - The scene settles when idle (no per-frame work) and holds still while the pointer is over a card.
  - Fix found by e2e: the world plane intercepted every click, so it is now `pointer-events:none`.
  - Flat staggered layout when motion is Subtle or Reduced; "List & filters" keeps the v2 grid, list and board.
  - `WorkspaceBar`: location, branch, last activity; Run (approved config) / running, Resume or Start Claude, Terminal, Capture preview, Open folder, Commit or Set up Git, Set up a run command. Actions are shown only when they apply. `LaunchBar` became "Open with" (IDEs, timer, sessions).
  - Not done: video-player and latest-render actions for video projects, which need the Phase 10 video-player setting.
- [x] **5. Git Tracker.**
  - Shared `depthScene.ts` camera (Projects and Git use the same one).
  - `GitGates`: each repository is an arch gate (pillars, portal glow, floor light, floating label with branch, local status and sync) on a forward-depth path, not a carousel, ordered by newest commit. Search-to-focus; Enter or click flies through the portal (420ms) before opening. Flat tiles when motion is not Immersive.
  - Repository workspace = shared `GitPanel` (also the workspace Git tab):
    - Header: branch selector (checkout with an uncommitted-changes confirmation), remote, sync ↑/↓ "as of the last fetch", local status, last commit.
    - History is now `CommitTimeline`: Today / 7d / 30d / This month / All time, queried through `git log --since`. Compact rows (message, short hash, `09:15 AM · November 12, 2026`, file count); one commit expands at a time to show the full message, author, timestamps, copy-hash and per-file ± counts; each file opens its own diff.
  - Backend (gitops.rs only): `history`, `commit_detail`, `commit_file_diff` and `delete_branch` (`git branch -d`, current branch refused; Git refuses unmerged branches).
  - Not done: "create remote repository" (needs a GitHub connection, so it waits for Phase 10 GitHub status).
- [x] **6. Prompt Scheduler.**
  - v10 DB rules (see DATA_MODEL): one active prompt per project; a second running prompt is refused even by raw SQL. Duplicates are paused on upgrade.
  - Run-time session resolution (explicit, then latest idle linked, then new) and optional nested repository.
  - UI:
    - Cork pinboard (40%) with paper memos: pin, varied angle, title, project, repo, 12-hour time and a derived state stamp (`jobState`, tested).
    - Expand board (button or Ctrl+B, Esc closes): the board lifts with translateZ 45px and scale 1.02 over 0.55s; the veil and workbench blur 8px, dim to .65 and scale .985; notes regrid to 3 columns (2 below 1024px) with Run / Edit / Reschedule / Schedule / Cancel / Delete.
    - Workbench (60%): date picker, project-free/busy status, live desk clock (seconds, AM/PM, pointer tilt only in Immersive), and a paper composer (title, prompt, project required, repository optional, repeat, explicit permissions, result review) → "Pin & Schedule" (create, then register; a draft that could not be scheduled is removed) or "Pin to board" (on demand).
  - Approvals, run history (shows the session used), audit and policy are kept as tabs.
- [x] **7. Notes & Tasks desk.**
  - v11: `archived` and `pos_x`/`pos_y`; `folder` is reused as the category. `move_note` doesn't touch `updated_at`; positions are validated.
  - `NotesDesk`: a felt desk mat (distinct from the scheduler's cork) with tinted paper sheets by category, folded corners and hand-placed angles. Drag with the pointer, or arrow keys (Shift for bigger steps), with positions clamped to the desk and persisted. Search, category filters, an archive view, and an editor sheet (autosave, Markdown preview, category with custom values, pin, archive/restore, delete with confirmation).
  - No project link: personal notes are separate. Tabs: Desk / Personal tasks / Scratchpad / Project tasks.
  - Bugs found by e2e and fixed:
    - Closing the editor inside the 700ms autosave window lost the text; closing now flushes, and a failed flush keeps the sheet open.
    - A palette "create note" request reopened a blank editor every time the desk was shown.
    - The filter and editor shared the accessible name "Category".
- [x] **8. Calendar time travel.**
  - `calendar::history(from, to)`: a read-only union of Claude sessions (overlapping the range, including ones crossing midnight), commits, prompt runs, non-Claude terminals, completed tasks and project events. Mirrored records are skipped (claude/git project events and claude terminals) to avoid double counting. Capped at 2 months.
  - `calendarDays.ts` (tested): local-midnight ranges (DST-safe), bucketing by local day, a Monday-first grid, 12-hour format.
  - `TimeTravel`: a month grid with recorded-activity dots (Claude, commits, prompts, other) and a planned marker. Date → warp (950ms: scale 1→1.4→2.8→3.4, blur 0→12px, brightness →2.5, fade) behind a tunnel showing the date; the day view swaps in at 850ms. Back plays a 300ms fade, then an 850ms reverse zoom. Subtle and Reduced motion switch instantly; interrupted transitions never stack.
  - Day view: recorded and planned items in time order, "in progress" for live sessions, an overview, repositories with commit subjects, "still to come today", and a read-only notice for past days (no launch, resume or Git actions). Future days offer Add event.
  - The v2 planner (month/week/day/agenda, blocks, reminders) is kept as the "Planner" mode.
  - CSS collisions found in screenshots and fixed: the phase class `tt-month` doubled a border, and the planner's `.k-*` kind classes tinted timeline rows (now `tk-*`).
- [x] **9. Analytics space.**
  - `AnalyticsSpace`: you are at the centre (beacon and platform), with four bounded destinations: Projects left, Repositories right, Development insights top, Claude sessions bottom. Arrow keys look around, scroll steps through the four (no wrap), Enter or click opens with a short zoom. Each node shows a live summary.
  - Detail views:
    - Projects: activity-ordered table (last activity and kind, branch, Claude, progress) that opens the workspace.
    - Repositories: commits per repo with a per-day sparkline and the latest commit.
    - Sessions: recent list plus counts per project.
    - Insights: commits, sessions, prompt runs (completed/failed), tasks, a per-day bar chart, and a numbers-only CSV.
  - No new backend: built from `calendar_history` (local days, no double counting) and `project_summaries`. Pure aggregation is in `insights.ts` (tested).
  - Hours worked, tokens and scores are left out by design; the time-tracking backend and the v2 `AnalyticsV2` component remain (cleanup is Phase 11).
  - Bugs found and fixed:
    - The world plane swallowed node clicks (keyboard worked, mouse didn't), so it is now `pointer-events:none`.
    - Hover turned the space and moved the node out from under the cursor; hover now only highlights.
    - A nested `.page-wrap` shrank to its content; page wrappers are now full width.
- [x] **10. Settings.**
  - Categories: A Integrations, B Project environment, C Scheduler & execution, D Data & storage, E Appearance, F Diagnostics, plus Notifications, Time tracking and Security. Old section names redirect.
  - `diagnostics.rs`, read-only and on its own WAL connection so the shared lock is never held:
    - app version; DB path, size, schema vX/Y and `quick_check`;
    - Claude CLI path and version, plus whether a credentials file exists (never read);
    - Git version, global user/email and SSH public-key names;
    - registered `\ProjectOS\` tasks vs scheduled jobs, running/waiting/recovered runs;
    - preview storage size, and recent failures from the audit log.
  - `github_status` runs only on request and returns logged-in lines only (token lines are dropped).
  - Settings that now act:
    - `env.video_player` drives "Open latest render" in the workspace (or the Windows default app).
    - `preview.auto_minutes` and the per-project capture app editor feed preview capture.
    - "Keep only the 3 newest" prunes the preview storage.
    - The policy, sidebar and appearance settings take effect directly.
  - Not done: accent colour (a single-accent design by decision), default project directories (the approved discovery roots serve this).
- [x] **11. Hardening, cleanup, packaging.**
  - Migration test: a schema-8 (v2) database holding user data upgrades to the current schema, keeps the notes, jobs and runs, and writes a `.pre-vN.bak` snapshot first.
  - Removed the v2 components that no longer had a page: `Overview`, `CommandCenter`, `Analytics`, the `PreviewsPage` gallery, `KnowledgePage` and the dashboard widgets.
  - Pages are lazy-loaded, so the 3D scenes are not in the startup bundle (main chunk 826 KB → 729 KB).
  - Capture hardening from review:
    - Hint files are limited to video and images (rendered HTML/SVG/PDF could embed other local files).
    - The README fallback refuses symlinks and is capped at 64 KB.
    - ffmpeg runs with `-protocol_whitelist file`.
    - PNGs over 64 MP are refused before allocating.
  - The e2e now closes the modal note editor that the palette opens, instead of leaving it over the rail.
  - Version 3.0.0, with the NSIS installer at `src-tauri/target/release/bundle/nsis/Project OS_3.0.0_x64-setup.exe`.

## Design references (`design-refs/`, mechanics only: no colours, placeholder data, telemetry, "IST" or Orbitron)
| File | Page | Reuse |
|---|---|---|
| `Pasted text(20261113-045838).txt` | Projects depth | Cards every 8.5 Z units, x ±4.5, ±0.35 rad tilt toward the centre. Wheel `deltaY*0.025`, clamped, eased 0.08/frame (≈ `damp` λ5); W/S and arrows step ±3.5. Camera parallax ±1.5 x / ±1.2 y. Cards slide 0.8 toward the centre as the camera nears (`sin(prox·π)` over 14 units) and float ±0.12. Fog plus drifting particles. **No visible rings.** |
| `Pasted text (2)(8).txt` | Project card | Full-bleed preview; on hover the preview fades and details fade in (stack, last worked, Claude session, branch, server, progress). Pointer tilt ±12°/±14°, `perspective(1000px)`, scale 1.02. No action buttons by default. |
| `Pasted text (3)(2).txt` | Git gates | Pillars, torus ring, floating commit node, label, floor glow. Drag/wheel inertia `v*=0.92`, depth scale 0.85→1.10. Its layout is a carousel, so it must be re-laid out as forward depth. |
| `Pasted text (4)(1).txt` | Analytics | Camera at the origin; drag yaw 0.004/px, pitch 0.003/px clamped ±0.45; centre beacon and platform; billboards face inward. **Clamp to 4 nodes** (L Projects, R Repos, B Sessions, T Insights). |
| `Pasted text (5)(1).txt` | Scheduler | Pinboard lift: `translateZ(45px) scale(1.02)` over 0.55s `cubic-bezier(.16,1,.3,1)`; veil; the workbench blurs 8px, dims to brightness .65 and scales .985; cards regrid to 3 (2 below 1024px); Ctrl+B lock toggle. Desk clock on a shelf with pointer tilt ±14°, seconds and AM/PM; memo cards with tape and pins. |
| `Pasted text (6).txt` | Calendar | Warp 950ms `(.16,1,.3,1)`: scale 1→1.4→2.8→3.4, blur 0→12px, brightness 1→2.5, fade out; the day view swaps in at 850ms. Reverse 850ms. Day view: timeline plus overview, repos and a read-only notice. |
| (none) | Notes & Tasks desk | No reference: design from the brief. |
