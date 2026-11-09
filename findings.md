# Findings — Phase 0 reconnaissance (2026-11-10, overnight run)

## Environment
- Windows 11, Node 22.18, npm 10.9, Rust/cargo 1.99.1 (MSVC). Not a git repo at start → `git init` done locally (no remote, nothing pushed).
- Parent `CLAUDE.md` (Software Development): senior full-stack role, small diffs, test before claiming done, validate at boundaries, migrations for schema changes.
- Installed capabilities seen: Superpowers, ponytail, impeccable, taste-skill, ui-ux-pro-max, frontend-design, beads, Context7/Supabase/etc. MCP, Playwright MCP (timed out connecting tonight), Serena. Subagents available (typescript-reviewer, react-reviewer, security-reviewer, qa-engineer …).
- Model router recommended Opus 5.5 for this class; run was pinned to Sonnet 5.5 by `run.cmd` and cannot ask → continued on Sonnet.
- Sibling projects (`hab`, `limra`, `system-command-center`) untouched. SCC is Tauri 2 + Rust + React + SQLite, used only as reference (its `src-tauri` has `icons/icon.ico` only).

## Existing Project OS scaffold (user work, preserved)
| Item | State |
|---|---|
| `src-tauri/src/main.rs` (505 lines) | Single file: schema `CREATE IF NOT EXISTS`, 8 commands (projects CRUD-lite, scan, add discovered, ignore, dashboard, events). Reasonable logic; **no migrations, no tests**, `app.path()`/`app.manage()` used without `tauri::Manager` import (compile error). |
| `src-tauri/icons/` | **Missing** → `tauri-build` fails on Windows. Generated placeholder icon tonight. |
| `src/App.tsx` (98 dense lines) | All UI in one file; Overview/Projects/Discovery/ProjectDetail/Modal. Good visual direction (dark, violet accent) but no validation messages, no tasks, no workspaces, no search beyond projects, fonts loaded from Google Fonts (violates CSP + local-first). |
| `docs/DATA_MODEL.md` | Mojibake in title (encoding). Plan file `docs/superpowers/plans/…stabilization.md` references files that do not exist (`ProjectModal.tsx`, `tailwind.config.ts`). |
| Scanner | Follows symlinks via `Path::is_dir()` (escape from approved root), accepts any root string (no "approved roots" concept), skips `packages` dir (monorepo content) — risky defaults. |
| Tooling | No test runner config beyond `vitest` dep; no Rust tests; no git. |

## Decisions
1. **Keep** Tauri 2 / Rust / React 19 / Vite / Tailwind 4 / rusqlite (bundled). No new services.
2. **Keep** the scaffold schema as migration v1 (preserves any existing DB), add v2+ migrations via `PRAGMA user_version`.
3. **Split** Rust into modules (`db`, `scan`, `projects`, `tasks`) with logic as pure functions over `&Connection` so tests use in-memory SQLite.
4. **Approved scan roots** stored in DB; scan only runs on a registered root; symlinks never followed; exclusions configurable (setting `scan.exclude`).
5. **No fake data**: browser-only preview shows honest "desktop backend not connected" state (kept). Therefore Playwright E2E needs the Tauri app (WebView2 driver) → documented as follow-up.
6. Fonts: removed remote Google Fonts import (CSP + offline); system font stack.
7. Scheduling (Stage 5) recommendation: Windows Task Scheduler launching a small `project-os-runner` CLI entry (same Rust crate), state in SQLite — survives app/OS restarts without a resident service. See `docs/ARCHITECTURE.md`.

## Risks
See `plans/RISKS.md`.
