# Progress

## VERSION 3.0.0 — immersive UI and preview intelligence (2026-11-13)

**Bottom line:** all 11 phases of `plans/V3_PLAN.md` are built, committed phase by phase, and pass the real-app e2e.

| Check | Result |
|---|---|
| `cargo test` | 93 passed (5 manual `--ignored`), including the v2 → v3 database upgrade |
| `cargo check`, `npm run typecheck` | clean |
| `npm test` | 34 passed |
| `npm run e2e` (real app, debug build) | 24/24 |

**Installer:** `src-tauri/target/release/bundle/nsis/Project OS_3.0.0_x64-setup.exe` (3.72 MiB).

Known limits:
- In one of three runs, e2e step 20's automatic headless-Edge capture didn't appear within 60 s. It passed on the rerun.
- The main JS chunk is still 729 KB.
- Not done: "create remote repository" in the Git Tracker, and an accent-colour setting (by decision).

## v2 — Developer Command Center (2026-11-12)

**Bottom line:** everything in the v2 action column of `plans/V2_PLAN.md` is built and passes the real-app e2e. A security review found nothing critical or high; all 7 medium and low findings are fixed. The work is not committed yet.

| Check | Result |
|---|---|
| `cargo test` | 76 passed (2 manual `--ignored`) |
| `cargo check`, `npm run typecheck` | clean |
| `npm test` | 22 passed |
| `npm run e2e` (real app, debug build) | 24/24 steps: v1 workflows plus the gateway, command palette, PTY terminal, Git stage/diff/commit, preview approval/health, personal tasks/notes, week calendar, analytics/CSV/light theme, backup restore, and restart persistence |

Security review fixes (2026-11-12):
- Restore refuses `:` in backup names. `C:x.sqlite` was drive-relative, so it could swap in a database from outside `backups/`.
- A run configuration's approval now pins its package.json scripts. A pull that rewrites them revokes approval at start.
- Exports must be `.csv`, `.json` or `.md`.
- The untracked-file diff no longer follows symlinks.
- Health-check URLs with whitespace or control characters are refused.
- `git show` and branch compare pass `--no-ext-diff --no-textconv`.
- `.cmd` launchers run with `NoDefaultCurrentDirectoryInExePath=1`. Verified: without it, cmd ran a `node.bat` planted in the working folder.

Limitations: the out-of-scope list in `plans/V2_PLAN.md` still applies (no external calendar sync, cloud sync, IDE plugins, or Codex/Gemini adapters). The JS bundle is 826 KB, one chunk. No v2 installer has been built yet.

## VERSION 1.0.0 — STABLE (2026-11-10)

**Bottom line:** v1 is a working, installable build of everything in Stages 0–5, tested end to end against the real app. Your corrections go into v2.

**Installer:** `src-tauri/target/release/bundle/nsis/Project OS_1.0.0_x64-setup.exe` (2.95 MB, per-user install, no admin).

| Check | Result |
|---|---|
| `cargo test` | 56 passed |
| `npm test`, typecheck, build | pass |
| `npm run e2e`: 15 workflow steps driving the **real app** (Rust + SQLite) over WebView2 DevTools, throwaway data dir | 15/15 on the debug build and on the release build; 0 console errors |
| Restart persistence (part of the e2e run) | data, task states and jobs survive an app restart |

What the e2e run covers: settings, project validation and creation, roadmap approval, milestones, task dependencies blocking completion, recorded time, Git import, a commit-linked verified task completion, health, knowledge (Claude-sourced items can't be verified), decisions, debt, the report, discovery (approve, scan, add, duplicates tracked), Claude session discovery and auto-linking, calendar conflicts and reminders, automation (job → run with a fake claude → result approval → audit), search, dashboard widgets, backup, and restart.

Bugs found and fixed by the e2e run:
- Task list order shuffled for tasks created in the same second.
- The evidence hint showed an arbitrary task's id. Each task now shows its own `[reference]` in the editor.
- Success notices never disappeared.

## Earlier status (afternoon, before v1 stabilization)

**Bottom line:** Stages 0–5 are implemented and committed locally (nothing pushed). Every backend rule is unit-tested. Every page and tab was rendered in a browser against a stubbed backend. The real app runs, but nobody has clicked through it yet, because the PC was locked during this session.

### Verified
| Check | Result |
|---|---|
| `cargo test` | 56 passed, 0 failed (+2 manual `--ignored` checks below) |
| `cargo check` | no warnings |
| `npx tsc --noEmit`, `npm test` (12), `npm run build` | all pass |
| Real Claude transcripts (`cargo test real_transcripts -- --ignored`) | 45 sessions parsed in ~2 s; folders and prompts correct |
| Real Task Scheduler (`cargo test schtasks_accepts_xml -- --ignored`) | generated XML accepted, next run correct; test task deleted afterwards |
| Process execution | echo / failing exit code / missing program / timeout kill / cancel mid-run / prompt on stdin, all tested with real processes |
| Browser render (Playwright, stubbed `invoke` with sample data) | all 10 pages and 9 project tabs render, no console errors except a missing favicon |
| `npm run tauri dev` | app starts; migrations v1→v7 applied to your existing DB (a `.pre-vN.bak` snapshot is written before each upgrade) |

### Security review (subagent) and what was fixed
Fixed:
- **Cancel** is a DB flag. The runner kills its own process tree, so a reused pid can never be killed.
- **Runs are bound to what was approved.** Each run snapshots its prompt and permission mode (migration v7). Editing a job cancels its pending runs. The policy is re-checked at start.
- **Untrusted repos:**
  - Jobs run `claude -p --setting-sources user --strict-mcp-config` with the prompt on stdin, so the repo's hooks and `.mcp.json` aren't loaded and the prompt can't be read as a flag.
  - Launch uses an absolute path to `claude`.
  - Git runs with `--no-optional-locks -c core.fsmonitor=false`.
- **Discovered folders** are canonicalized before the approved-root check, so `..` can't escape.
- **Smaller fixes:** the date sent by the frontend is validated, `pause_job` checks the job exists, `request_run` is atomic (IMMEDIATE transaction), and recovery skips runs that only just started.

Not changed (accepted, documented):
- Manually created projects may point at any folder you type (your own choice).
- Transcript lines have no size cap.

### Incomplete / limitations
- No automated end-to-end test through the real Tauri window (`tauri-driver` not installed).
- No React component tests.
- Build/test/deploy results are entered by hand; there's no CI integration.
- Desktop-only layout: the minimum window width is 1050 px, so there is no phone layout.
- Workspace rename/delete and confirmations use `prompt()`/`confirm()`.
- Placeholder app icon.

### Next steps
1. Unlock the PC. The dev app should still be open; if not, run `npm run tauri dev`. Then walk `docs/STAGE_1_TEST_PLAN.md`, which covers all stages.
2. In Settings, set "CLAUDE_CONFIG_DIR for jobs" to `D:\spideyy\.account\claude` if scheduled jobs should use that account. Task Scheduler doesn't inherit your `run.cmd` environment.
3. See the follow-ups in `plans/ROADMAP.md`.

## Log
- Overnight: Phase 0 + Stage 1 (commits 8b87836, 4212261).
- Day: Stage 2 (4860788), Stage 3 (259081d), Stage 4 (f8bbf27), Stage 5 (a0afb49), then review fixes and UI verification (next commit).
