# Execution report — 2026-11-19 multi-agent improvement pass

Base: 5.1.0 at 1f74855 (clean tree). Result: uncommitted changes in ~50 files, no version bump, nothing committed or pushed.

## Team and ownership
| Agent | Model | Owned files | Outcome |
|---|---|---|---|
| Rust & DB | Sonnet 5.5 / high | `db, projects, tasks, planning, intel, calendar, productivity, analytics, activity, util, diagnostics.rs` | 17 findings + S9/S13/S14/R2 fixed, migration V13 (indexes only) |
| Project Workflow | Sonnet 5.5 / high | `scan, claude, automation, gitops, autopreview, capture, devenv, terminal, main.rs` | 26 findings fixed, 5 left open |
| Frontend & UX | Sonnet 5.5 / high | `src/**`, `e2e/**` | 32 findings + S12/S17 fixed; 4 new files (`stable.ts`, `termStream.ts` + tests) |
| QA & Security | Sonnet 5.5 / high | read-only | 20 findings + 4 regressions in the others' diffs; no IPC contract mismatch across 182 commands |
| Lead | Opus 5.5 / high | docs | performance audit (no change needed), reviews, routing QA findings, doc fixes, final checks |

All four agents were cut off once by the account's usage limit and resumed from where they stopped.
Another Claude session edited the tree during the run (watcher fix: a folder inside an inbox candidate counts as covered,
note in `plans/V5_PLAN.md`); it was kept.

## Lead review of agent output
- Migrations: `db.rs` only appends V13 to `MIGRATIONS`; no shipped migration changed.
- Security flag on the Workflow agent ("Security Weaken", raised by the harness): reviewed its commands and diff — no
  sandbox bypass, no config/capability/CSP change, no removed validation. Its process changes tighten security
  (`NoDefaultCurrentDirectoryInExePath`, absolute program path, kill on failed terminal setup). Git commands moved off
  the shared lock still resolve the folder only from the project id. Treated as a false positive.
- `useDialog` focus trap reviewed; confirm dialogs render outside other modals, so key handlers don't collide.
- Frontend assumption about terminal replay checked in `terminal.rs`: bytes and seq are read under one lock.
- Reported "notes un-archive on edit" checked: an opened note's draft carries `archived`; not a bug.

## Verification (run by the lead after all agents finished)
| Check | Result |
|---|---|
| `cargo test` (`CARGO_BUILD_JOBS=1`) | 131 passed, 0 failed, 6 ignored (opt-in real-machine tests) |
| `cargo check` | clean, no warnings |
| `npm run typecheck` | clean |
| `npm test` (vitest) | 14 files, 63 tests passed |
| `npm run build` | passed (existing >500 kB chunk warning) |
| `npm run e2e` | **not run** — the debug app build was stopped by Claude Code for critically low system memory |

Not verified: no page was clicked through in the real app (browser-only dev mode shows the "backend not connected"
screen by design), so the frontend fixes are verified by typecheck, unit tests and review only.

## Bugs fixed (summary)
Scheduler: stuck runs blocking a project forever, resuming a session in use, wrong Claude config folder, double approvals.
Git: hangs without timeout (and the whole UI with them, via the DB lock), unstage in a new repo, bracket file names, renames.
Sessions/inbox: one bad file stopping discovery, auto-projects blocked by long names or a deleted workspace, inbox
entries flickering as "new". Previews: IPv6 `localhost`, leaked temp profiles, weak secret redaction, planted executables.
Data: impossible dates, monthly event drift, duplicate recurring tasks, archived projects in counts, newer-database
downgrade, non-atomic block writes, missing indexes, export overwrites. UI: forms cleared on failed saves, endless
loading on errors, stale/out-of-order data, lost autosaves, modal keyboard handling, terminal output gaps.
Full list with IDs: `IMPROVEMENT_BACKLOG.md`.

## Behaviour changes users will notice
- Projects page grid/board choice moved to setting `projects.layout` (resets once).
- The non-functional "Sidebar" setting is gone.
- Phase/milestone delete and calendar event delete ask for confirmation in-app.
- Git commands can overlap on one repo; Git's own `index.lock` error is shown if they collide.
- Project folders must be full local paths (no UNC/relative/drive root) for new or changed folders.

## Open (see backlog)
P1 decision for the user: automatic previews run repository code without approval (S1). P2: live-URL error pages stored
as previews (S6), approval pinning (S4), terminal lock during writes (S5), ffmpeg on untrusted media (S7), UTC day
buckets (N2), resume cwd (X2). Plus P3 items.

## Next steps
1. Run `npm run e2e` from a normal terminal (or via `explorer.exe` with a script) when ≥3 GB is free.
2. Decide S1; then review and commit this pass.
