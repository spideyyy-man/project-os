# Improvement audit — 2026-11-19

Multi-agent audit of Project OS 5.1.0 (commit 1f74855). Lead: Opus 5.5. Agents: Rust & DB, Project Workflow,
Frontend & UX (each owning separate files), QA & Security (read-only). Performance handled by the lead.

## Starting state (verified, not from docs)
- Working tree clean on `main` at 1f74855 (pushed). ~13.8k lines: 21 Rust modules, ~45 React components.
- Another session was building the 5.1.0 NSIS installer during this run; `target/release` was left alone.
- Machine: 15.7 GB RAM with ~0.8 GB free at start → every cargo build ran with `CARGO_BUILD_JOBS=1`, one at a time.

## Performance (lead)
| Area | Finding | Action |
|---|---|---|
| Bundle | Startup chunk 736 KB (React, xterm ≈280 KB, lucide, project page). three/r3f/postprocessing (1 MB) and every 3D scene are already lazy chunks; 7 pages are `React.lazy`. Loaded from local disk by WebView2. | None — splitting xterm saves little because terminal replay listeners start at launch. |
| Polling | Intervals: notifications 30 s, previews list 15 s, preview health 10 s per config, automation 3 s only while a run is active, timer 1 s only while running. All cleared on unmount; responses don't refetch images (effects keyed on ids). | None. |
| Background threads | Session watcher 20 s (skips unchanged files by mtime), inbox scan 30 min (measured 0.3 s warm), auto-preview 5 min, one project at a time. | None. |

## Agent findings
See `IMPROVEMENT_BACKLOG.md` for the task table; per-agent findings are summarised in `EXECUTION_REPORT.md`.
