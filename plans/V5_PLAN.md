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
