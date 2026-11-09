# Stage 1 manual acceptance checklist (run with `npm run tauri dev`)

Automated: `cd src-tauri && cargo test` (22), `npm test` (6), `npm run typecheck`, `npm run build`.

Manual (not yet executed — overnight run had no interactive desktop):
- [ ] App opens to Command Center; empty state is honest (no fake projects).
- [ ] New project: empty name shows inline error; bad GitHub URL and target<start show errors; valid project saves and opens its detail page.
- [ ] Edit project (workspace, domain, tags, dates) persists; backend error (duplicate folder) is shown inside the modal.
- [ ] Settings: create/rename workspace, create domain, delete empty workspace only; save scan exclusions.
- [ ] Discovery: approve `D:/spideyy/Software Development`; scan; duplicates/"possible duplicate" shown; Add, Ignore, Restore; history lists the scan; no files in scanned folders changed.
- [ ] Tasks: suggest roadmap → edit chips → approve; add tasks with phase/priority/due; tick complete; progress % and "No data" before any tasks.
- [ ] Global search finds a project by tag and a task by title; selecting opens the project.
- [ ] Close and reopen the app: everything persists (DB at `%APPDATA%\dev.spideyy.projectos\`).
