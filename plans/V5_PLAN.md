# V5 — Projects page for real use (started 2026-11-17)

User verdict: the UI skeleton is fine, but managing projects is hard. Problems raised:

1. Onboarding: someone with many old projects must approve folders one by one, scan, then add each.
2. No background scan: new projects should appear by themselves (every 30 min).
3. Claude runs in a raw in-app terminal; the user wants a real terminal or an editor (VS Code, Cursor, …).
4. Previews are manual; with no preview the app should run the project and screenshot it.
5. New project cannot create its folder when the path does not exist.
6. Project page collapses: 12 tabs, 9-button strip, stacked panels; nothing is workable.
7. Getting back to All projects is awkward (small link that scrolls away).
8. Remove the Enter button on the Projects page.

Decisions (2026-11-17, asked and answered):
- Dev servers for previews run automatically (global switch `preview.auto_run`, on by default), one project at a time, stopped after the screenshot.
- The in-app terminal leaves the project page; Claude opens externally (Windows Terminal) or in an editor.

## Steps
1. Backend inbox: fixed-drive deep scan (system folders excluded) + approved roots → `inbox_candidates` table (V12);
   background rescan every 30 min on its own connection; `inbox`, `inbox_status`, `inbox_scan_now`; adding from the
   inbox is allowed for paths the app's own scan found.
2. Backend auto previews: worker every 5 min picks projects with no valid preview (and no auto attempt in 24 h),
   runs the dev script hidden, reads the local URL from its output, captures, kills the process tree; otherwise
   falls back to the static capture chain.
3. Backend launchers: Claude in Windows Terminal (`wt -d <dir> cmd /K claude [--resume id]`), Cursor/Antigravity/Windsurf detection,
   `createFolder` on project create/update.
4. Frontend: inbox modal (checkboxes, add/ignore selected), remove Enter, Projects page buttons.
5. Frontend: project page rebuild — sticky header with a large ← Projects (Esc, mouse back), one action row
   (Open in Claude, Open in editor, Run, Folder, ⋯), tabs Work / Git / Preview / More.
6. Verify: cargo test, typecheck, vitest, e2e, screenshots at desktop and 860×600.

## Status
- 2026-11-17: steps 1–5 built. `cargo test` 103 passed (new: inbox scan, auto-preview due/dev command/URL parsing,
  create_folder, Windows Terminal args), `cargo check` warning-free, typecheck clean, vitest 51 passed (new `v5.test.ts`),
  `vite build` ok. The dock (bottom terminal panel) is kept as a global tool; only the project page lost its terminal.
  e2e: `PROJECT_OS_AUTOMATIC=0` disables both background threads; new step 10b covers the inbox.
- 2026-11-17: e2e 25/25 after two real fixes (the sticky header covered dialogs: z-index 9 < modal 10; the inbox
  "Scan all drives" box now flips immediately). Inbox search-box CSS fixed after the run (not re-run in e2e).
  5.0.0 installer built and installed (per-user NSIS, silent). Builds need `CARGO_BUILD_JOBS=1–2` on this PC (rustc ran out of memory).
  Not committed. Open: the first real drive scan's result count and duration are unmeasured; auto previews on real projects unobserved.
- 2026-11-17 (later): real data from the installed 5.0.0 checked read-only. Drive scan: 37 candidates, all real projects except
  one (`C:\Python313\Lib\test\...` sample) → walker now skips Python installs (folder with `python.exe`). Auto previews: 28
  projects captured 18:08–18:17, 8 via a hidden dev server + headless screenshot, no dev servers left running; 3 headless
  timeouts (hyatt-angularweb, factory-dc, RW) fell back to README/folder. factory-dc loads in 1.2 s in Playwright, so the
  hang is specific to headless Edge (`--virtual-time-budget`) and still undiagnosed. Fixed: `local_url` dropped the base path
  (`/dev/factory-dc/`). cargo test 103 passed, cargo check clean, typecheck clean, vitest 51 passed.
  e2e NOT run: since ~18:17 Chromium-based processes started from the agent shell neither write `--screenshot` files nor open
  the WebView2 DevTools port (`connectOverCDP ECONNREFUSED 9333`), with or without the agent sandbox, with the installed app
  closed too. Machine-level, not code: re-run `npm run e2e` from a normal terminal (or after a reboot). Installer not rebuilt.
- 2026-11-18: e2e 25/25 when launched through `explorer.exe` (outside the agent's process tree). Earlier runs at
  474 MB / 1.6 GB free memory timed out (16/25, 22/25). 5.0.0 installer rebuilt with both fixes and installed. Not committed.

## 5.1.0 (2026-11-19)
User asked: delete every project (nothing else) to start over from a scan, time the scan, improve the Git gates, bump the
version, commit and push without asking, and settle the two leftover files.
- Projects reset on the live database: backup `project-os.sqlite.pre-reset-20261118.bak` next to it, `DELETE FROM projects`
  (cascades: locations, links, phases, events, previews, session links; notes and terminal log only unlinked), inbox cleared,
  old preview images moved to `previews.pre-reset-20261118`. `claude.auto_projects_since` set to the reset time, otherwise
  the session watcher would have re-created projects from the now-unlinked sessions since 2026-11-14.
- Scan timing: `inbox.last_duration` (whole seconds) recorded per inbox scan, shown as "Last scan …, took 2 min 05 s".
- Git gates: left-to-right row on a shallow curve (f17222f); now framed off-centre (`scene/framing.ts`, camera view offset)
  so the focused gate centres in the area the list, header and focus bar leave free, and pulls back (zoom ≥ 0.5) when that
  band is short, so names stay readable at 860×600. Fixed: a re-render reset every gate's animated depth.
- `.overnight` run log committed (the finished Nov 10 report); `.serena/project.yml` committed, its cache/local file stay ignored.
- Measured 2026-11-19: the app's own drive scan (C:\ and D:\, opt-in test `real_drive_scan_timing`) takes 0.28–0.33 s
  with a warm file cache and finds 38 folders; the installed app recorded "0 s" (whole seconds). A cold scan after a
  reboot is unmeasured.
- Found after the reset: a Claude session in `D:\spideyy\Automation and Agents` auto-created that department folder as a
  project, because the "workspace above projects" check only looked at tracked projects (none after a reset). Fixed: a
  folder above any inbox candidate is a workspace too. That stray project is still in the live database; remove it
  once the fixed build is installed (the 5.1.0 installer rebuild was stopped for low memory).
- 2026-11-19: fixed build installed, "Automation and Agents" deleted. On restart the watcher created "server" from a
  session in `EDIT2\apps\server` (EDIT2 is an inbox candidate). Fixed: a folder inside an inbox candidate is covered
  too, so a monorepo's sub-package waits for its candidate to be approved. cargo test 103 passed. Built from a clean
  worktree (HEAD + this fix only, another session was mid-edit in the repo) and installed 13:53; "server" deleted. On
  restart the watcher registered EDIT2 itself (sessions ran in that folder), which is the intended behaviour. Not committed.
- 2026-11-19 (later): multi-agent improvement pass — see `docs/EXECUTION_REPORT.md` and `docs/IMPROVEMENT_BACKLOG.md`.
  cargo test 131 passed, cargo check clean, typecheck clean, vitest 63 passed, build ok; e2e not run (low memory). Uncommitted.
