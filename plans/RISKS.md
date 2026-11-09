# Risk register

| # | Risk | Impact | Mitigation / status |
|---|---|---|---|
| 1 | UI never visually verified (headless session, Playwright MCP timed out, no desktop) | Layout/regression bugs unseen | Type-check + build pass; app launched and created DB. Run `npm run tauri dev` and walk `docs/STAGE_1_TEST_PLAN.md`. |
| 2 | Single `Mutex<Connection>` serialises all DB calls | Slow commands block UI calls | Acceptable for single-user; scan holds the lock while it queries only (filesystem walk happens inside `scan_root` with the lock held — move walk outside lock if scans of huge roots feel slow). |
| 3 | Scan runs on UI-invoked command with the DB lock held | Large roots freeze other commands briefly | Depth/result caps in place; refactor to async/spawn_blocking in Stage 2. |
| 4 | Path normalisation is lowercase-backslash (Windows-only assumption) | Wrong on case-sensitive FS | Project targets Windows; revisit if cross-platform. |
| 5 | Scaffold's leftover plan doc references nonexistent files | Confusion | Left untouched (user file); superseded by `plans/ROADMAP.md`. |
| 6 | `prompt()`/`confirm()` used for rename/delete workspace | Blocked in some WebViews | Works in WebView2; replace with modal in polish pass. |
| 7 | No automated E2E | Regressions between stages | Add tauri-driver E2E before Stage 2 ends. |
| 8 | Future scheduler depends on Task Scheduler | Windows-only, permissions | Documented trade-offs in ARCHITECTURE.md. |
| 9 | Placeholder app icon | Cosmetic | Replace `src-tauri/icons/*` (and generate full icon set with `tauri icon`) before bundling. |
