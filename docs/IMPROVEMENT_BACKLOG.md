# Improvement backlog — 2026-11-19

Owners: **DB** = Rust & DB agent, **WF** = Project Workflow agent, **FE** = Frontend & UX agent, **QA** = QA & Security
agent (read-only), **Lead** = lead. IDs match the agents' reports (`EXECUTION_REPORT.md`). Verification "unit" = a new
or extended test in the named module; final suite results are in `EXECUTION_REPORT.md`.

## Done

| ID | Task | Owner | Priority | Status | Verification |
|---|---|---|---|---|---|
| A1, A5 | Runs stuck "executing" (recycled pid, app quit) blocked a project's prompts forever; headless runs now recover first | WF | P1 | Verified | unit `automation` |
| A2 | Session "in use" judged from a stale stored mtime → read the transcript's real mtime | WF | P1 | Verified | unit `automation` |
| A3 | Headless runs ignored `claude.dir`, so `--resume` looked in the wrong folder | WF | P1 | Verified | unit `automation` |
| A4 | Two simultaneous approvals could start two runs in one project | WF | P1 | Verified | sequential path unit-tested; concurrent path by code review |
| A6–A8, S10 | Lossy output, setup errors leaving runs executing, control chars in Task Scheduler XML, English-only "not found" check | WF | P2–P3 | Verified | unit `automation` |
| G1, R3 | Git had no timeout (credential prompt hung the app) → 60 s reads / 10 min writes, process tree killed | WF | P1 | Verified | unit `gitops` |
| G2–G4 | Unstage with no commits, `a[1].txt` treated as a pattern, unstaged renames | WF | P1–P2 | Verified | unit `gitops` |
| S3 | Git commands and capture planning held the shared DB lock → own connection on a worker thread | WF | P2 | Verified | compiles + suite; not exercised by a test |
| D1, S11 | Preview health tried only the first `localhost` address; port check ignored `::1` | WF | P1 | Verified | unit `devenv` |
| T1 | A terminal whose setup failed after spawn left an unmanaged process | WF | P1 | Verified | `kill_tree` unit (Windows) |
| C1 | Leaked `projos-capture-*` temp profiles | WF | P2 | Verified | unit `capture` |
| S2 | Secret redaction missed `X_KEY=sk-…`, quoted tokens, `sk_live_`, `npm_`, AWS ids, PEM blocks, `user:pw@` URLs | WF | P2 | Verified | unit `capture` |
| S1 (hardening) | Hidden dev server could pick up a `node.exe` planted in the repo | WF | P1 | Verified | unit `autopreview` |
| CL1–CL3, R4, WS | Session discovery: one bad folder/line stopped everything, long names blocked auto-projects, id slicing panic, error spam, hardcoded `ws-personal` | WF | P1–P3 | Verified | unit `claude` (CL1 and the memo untested) |
| S1i, R1 | Inbox entries on offline drives vanished and returned as "new"; stale excluded entries kept under a capped scan | WF | P2–P3 | Verified | unit `scan` |
| F1, R2 | Impossible dates accepted (2026-02-31) — strict on new input, lenient on read so old rows stay editable | DB | P1 | Verified | unit `util`, `tasks`, `projects` |
| F2 | Older build opened a newer database → refused, untouched | DB | P1 | Verified | unit `db` |
| F3–F5 | Monthly events drifted; double-completing a recurring task duplicated it; empty due date counted overdue | DB | P1 | Verified | unit `productivity` |
| F6–F8 | "Unblocks N" counted done work; blocker insight on finished tasks; archived projects in open/overdue counts | DB | P1 | Verified | unit `planning`, `intel`, `analytics` |
| F9, F10, F17 | Discovered projects failed after deleting "Personal"; raw FK errors | DB | P1–P3 | Verified | unit `projects` |
| F11 | Planned block written non-atomically | DB | P2 | Verified | unit `calendar` |
| F12 | Full-table scans on date ranges and FK lookups → migration V13 (10 indexes, no data change) | DB | P2 | Verified | unit `db` (EXPLAIN QUERY PLAN) |
| F13 | Diagnostics hung on output over 64 KB | DB | P2 | Verified | unit `diagnostics` |
| F14–F16 | Timer task from another project; empty event day; backslash in note search | DB | P2–P3 | Verified | unit `productivity` |
| S13, S14, S9 | Relative/UNC/drive-root project folders and `..` duplicates; exports overwrote files and accepted device names; executable/scan settings not audited | DB | P3 | Verified | unit `projects`, `analytics` |
| F1–F19 (FE) | Endless retry loop in Settings diagnostics; forms cleared on failed saves; dead Sidebar control; stale Git diffs; task rows remounting; timer tick carry-over; nested buttons firing parents; page shortcuts swallowing typing; autosave lost on fast navigation; wrong project kept after workspace switch; unconfirmed event delete; stale month/range data; endless "Loading…" on errors; `projects.view` key clash | FE | P1 | Verified | typecheck + vitest; not clicked through in the real app |
| F20–F23 | Focus trap, Escape and focus return for every modal (`useDialog`); stacked confirms; `window.confirm` replaced | FE | P2 | Verified | typecheck; reviewed by lead |
| F24–F26 | Out-of-order responses in palette, timeline, notes, projects, automation; 3D card textures redrawn on every refresh | FE | P2 | Verified | unit `stable.test.ts` |
| F27–F32 | Keyboard-reachable rows, terminal startup with a bad scrollback, Gateway close race, MyTasks flash, dock tab close by key, stale labels | FE | P2–P3 | Verified | typecheck |
| S12 | Terminal output lost/duplicated between spawn and replay | FE | P3 | Verified | unit `termStream.test.ts` |
| S17 (links) | GitHub/Live links now open via `api.openUrl` | FE | P2 | Verified | typecheck |
| S20 | ARCHITECTURE said job prompts go in argv (they go on stdin) and hid the auto-preview exception | Lead | P3 | Verified | doc diff |
| Perf | Bundle splitting, polling and background threads audited | Lead | P1 | Verified | no change needed (`IMPROVEMENT_AUDIT.md`) |

## Open

| ID | Task | Owner | Priority | Status | Verification |
|---|---|---|---|---|---|
| S1 | Automatic previews run a repo's own `npm run dev` / `manage.py runserver` hidden **without approval**; an untrusted cloned repo with `node_modules` runs its code within minutes. Options: default `preview.auto_run` off, or only auto-run approved run configs. | User decision | P1 | Blocked (product decision) | — |
| S6 | Deployed `live_url` captured without a reachability check — Edge's "can't reach this page" is stored as a valid preview | WF | P2 | Identified | — |
| S4 | Run-config approval pins only `package.json` scripts, not `.npmrc`, `vite.config.*`, lockfiles | WF | P2 | Identified | — |
| S5 | Terminal write/kill happens under the global terminals lock; a stuck stdin blocks every terminal and Quit | WF | P2 | Identified | — |
| S7 | ffmpeg decodes any recent video in a repo every 5 min (no format whitelist) | WF | P2 | Identified | — |
| N2 | Timer sessions, progress history and analytics buckets use UTC days; late-evening work lands on the wrong day outside UTC | DB + main.rs | P2 | Identified | — |
| X2 | `claude --resume` may need the session's own cwd; jobs with `repo_path` or subfolder sessions may fail to resume | WF | P2 | Identified (needs a real Claude run) | — |
| X4, S18 | Hidden dev server survives if the app exits mid-capture | WF | P3 | Identified | — |
| S8 | Git network ops honour repo-local `core.sshCommand` / `credential.helper` | WF | P3 | Identified | — |
| S15, S16, S19 | `file:///` URL not percent-encoded; browsers launched by `npm start` get captured; `.cmd` quoting with >2 quotes | WF | P3 | Identified | — |
| X1, X3, X5 | `stopped_at` cosmetic; `MERGE_HEAD` check wrong for worktrees; `INBOX_SCANNING` stuck after a panic | WF | P3 | Identified | — |
| — | `sync_git` (activity.rs) still runs under the DB lock | DB | P3 | Identified | — |
| — | Monthly recurring personal tasks drift after month-end clamping (original day not stored) | DB | P3 | Identified | — |
| — | FE leftovers: dock resize not keyboard-operable; notification poll repeats errors every 30 s; failed timeline shows "no commits"; Settings number fields save per keystroke; Settings can save blanks before load | FE | P3 | Identified | — |
| S17 (CSP) | Verify iframe can't reach IPC; add `base-uri`/`form-action`/`object-src`, `freezePrototype` | QA | P3 | Identified | — |
