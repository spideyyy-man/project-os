# Project OS — agent notes

Local-first engineering command center. Tauri 2 + Rust + React 19 + TS + Vite + Tailwind 4 + SQLite.
Read `docs/ARCHITECTURE.md` and `docs/DATA_MODEL.md` first; status in `progress.md`, plan in `plans/ROADMAP.md`.

## Commands
- `cd src-tauri && cargo test` — backend tests (in-memory SQLite). `cargo check` must stay warning-free.
- `npm run typecheck && npm test && npm run build` — frontend.
- `npm run tauri dev` — run the app (browser-only `npm run dev` shows the "backend not connected" screen by design).

## Rules
- Business rules + validation live in Rust modules (`projects.rs`, `tasks.rs`, `scan.rs`), taking `&Connection`; `main.rs` stays a thin command layer. Add a test with every rule.
- Schema changes = new entry appended to `MIGRATIONS` in `db.rs` (never edit shipped migrations).
- Never show fabricated data or fake "live" indicators; unknown ≠ healthy (progress/health use `null`/"No data").
- Scanning is read-only: approved roots plus, unless `scan.drives` is "0", the fixed drives minus system folders (`scan::SYSTEM_EXCLUDES`); never follow symlinks; never modify discovered repos.
- Destructive actions need confirmation and must not cascade into user work (see delete rules in ARCHITECTURE.md).
- Do not touch sibling folders (`hab`, `limra`, `system-command-center`).
