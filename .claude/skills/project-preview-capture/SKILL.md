---
name: project-preview-capture
description: Capture a real screenshot of what a project is doing right now (running web app, its desktop window, a rendered video frame, a generated image, terminal output, docs) and register it as the project's preview in Project OS. Use when asked to capture, refresh or update a project preview or thumbnail, after starting a dev server or app, after a render/generation finishes, or when a Project OS card shows no preview.
allowed-tools: Bash(netstat *), Bash(tasklist *)
---

# Project preview capture

Project OS owns capture and storage. You choose the most meaningful **real** target and hand it to the app's capture service as a hint. Never fabricate, edit or stage an image, and never screenshot the whole desktop.

## 1. Find the capture command

First match wins:
1. `"$LOCALAPPDATA/Project OS/project-os.exe"` (installed app)
2. `src-tauri/target/release/project-os.exe`, then `src-tauri/target/debug/project-os.exe` inside the Project OS repo

If none exists, stop and say Project OS is not installed. Don't save screenshots yourself.

## 2. Decide what the preview should show

Ask: *what is this project, and what does its current working state look like?* Use this order and take the first real one:

| Situation (check, don't guess) | Hint to pass |
|---|---|
| A local web server for this project is answering (`netstat -ano` shows its port listening, or you just started it) | `--url http://localhost:<port>/<route>`, with the most representative route (the app's main screen, not a 404 or login wall) |
| The project's own desktop app, emulator or editor window is open | `--window-title "<part of the title>"`. Restore it first if it is minimized. |
| A render or generation just finished (video or image, e.g. a chart exported as PNG) | `--file <path relative to project root>` |
| A script just ran and its result is a file (cleaned folder report, output image, notebook export) | `--file <that output>` |
| None of the above | no hint: the app falls back to terminal output, then README, then the folder layout |

Rules for hints:
- URLs must be `localhost` or the project's registered live URL.
- Files must be inside the project folder and be a video or an image. HTML, SVG and PDF are refused, because a browser rendering repository markup could pull in other local files.
- Windows must belong to the project: started from a Project OS terminal of this project, an executable inside the project folder, or the capture application set for the project in Settings (`preview.apps`).
- Anything else is refused. That is deliberate, so don't work around it.

## 3. Capture

```bash
"<exe>" --capture "<project folder or Project OS project id>" [--url U | --file F | --window-title T]
```

It prints JSON:
- On success: `{ "isValid": true, "filePath": ..., "thumbnailPath": ..., "captureType": ..., "sourceDescription": ... }`
- On failure: `{ "isValid": false, "error": ... }` (a recorded failed attempt) or `{ "error": ... }` (nothing recorded)

## 4. Verify and report

- Open `filePath` with the Read tool and look at it. If it shows an error page, a blank screen, a login wall or the wrong window, choose a better target and capture again. A failed or poor capture never replaces the latest valid preview, so retrying is safe.
- Report the file path and one sentence on what it shows, for example: "Running dashboard at localhost:5173, Projects view".
- If capture fails, report the `error` text as is. Typical causes: the server is not running, the window is minimized, or ffmpeg is missing for video.

## Privacy

Text captures (terminal, README) are redacted for values that look like secrets. Pixels from web pages and windows cannot be redacted, so don't point a hint at a page or window that shows tokens, passwords, `.env` contents or private messages.
