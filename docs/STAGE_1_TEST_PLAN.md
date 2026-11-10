# Manual acceptance checklist (all stages)

Automated: `cd src-tauri && cargo test` (54 + 2 manual/ignored), `npm test` (12), `npm run typecheck`, `npm run build`.
Manual checks against this machine (read-only or self-cleaning): `cargo test real_transcripts -- --ignored --nocapture` and `cargo test schtasks_accepts_xml -- --ignored --nocapture`.

Run the app with `npm run tauri dev`.

## Stage 1: portfolio
- [ ] Command Center opens. Empty states are honest, with no fake projects.
- [ ] New project: an empty name, a bad URL, or a target date before the start date each show an inline error. A valid project saves and opens.
- [ ] Settings: create/rename a workspace, create a domain; only an empty workspace can be deleted.
- [ ] Discovery: approve `D:/spideyy/Software Development` and scan. Possible duplicates are flagged. Add, Ignore, Restore work. History shows the scan.
- [ ] Global search finds a project by tag and a task by title.

## Stage 2: planning
- [ ] Roadmap tab: suggest → edit chips → approve; reorder phases; change a weight; add a milestone and confirm it complete.
- [ ] Tasks tab: add tasks and open the editor. A dependency blocks completion with a clear message. Board and calendar views render.
- [ ] My Tasks: filters (overdue, blocked); move status on the board.
- [ ] Time tab: record planned and actual time; the week totals update.
- [ ] Command Center → Customize: hide and reorder widgets, restart, the layout persists. "Next up" shows its reasons.

## Stage 3: activity and Claude
- [ ] Project → Activity → Import Git activity, on a project with a Git folder. Commits appear in the timeline. A non-repo shows "Unavailable: …".
- [ ] Claude Code → Discover sessions: sessions list with folder and first prompt. Project links show confirmed or suggested, and confirm/reject works.
- [ ] Sessions tab: New session opens a terminal in the project folder. Resume opens `claude --resume`.
- [ ] Evidence tab: a commit mentioning the task's 8-char id is proposed as verified. Attach & mark complete works only on click.

## Stage 4: intelligence
- [ ] Health tab: factors, evidence and missing data are listed. A new project shows "Insufficient data".
- [ ] Knowledge tab: add knowledge with source claude (verified is not offered), edit (history shows the revision), supersede. Record a decision and supersede it. Log and resolve debt.
- [ ] Report button: Markdown is copied. Analytics page shows the health table and insights.

## Stage 5: calendar and automation
- [ ] Calendar: category filters work. Add two overlapping blocks and the conflict is reported. Add a reminder.
- [ ] Automations: policy switch is audited. A plan-mode job with Run now executes, and its result waits for approval. An acceptEdits job asks for approval before running. Cancel and retry work.
- [ ] Schedule a daily job, then check Task Scheduler (`ProjectOS\job-…`). Pause removes the task.
- [ ] Settings → Create backup now writes a file under `%APPDATA%\dev.spideyy.projectos\backups`.
- [ ] Close and reopen the app: all data persists.
