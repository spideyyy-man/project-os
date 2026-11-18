// End-to-end test against the REAL app (Rust backend + SQLite), driven through WebView2's DevTools port.
// Uses a throwaway data folder (PROJECT_OS_DATA_DIR), a temp Git repo, a fake transcript and a fake `claude`.
// Usage: npx tauri build --debug --no-bundle && node e2e/run.mjs
import { chromium } from "playwright-core";
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const exe = path.resolve(process.env.E2E_EXE ?? "src-tauri/target/debug/project-os.exe");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "projos-e2e-"));
const dataDir = path.join(tmp, "data"), root = path.join(tmp, "dev"), repo = path.join(root, "demo-app"), lib = path.join(root, "other-lib");
const shots = path.resolve(".playwright-mcp/e2e"); fs.mkdirSync(shots, { recursive: true }); fs.writeFileSync(path.join(shots, "app-stderr.log"), "");
const PORT = 9333;
const results = [];
let app, browser, page, consoleErrors = [];

// ---------- fixtures ----------
fs.mkdirSync(repo, { recursive: true }); fs.mkdirSync(lib, { recursive: true });
fs.writeFileSync(path.join(repo, "package.json"), "{}"); fs.writeFileSync(path.join(lib, "Cargo.toml"), "");
const git = (...a) => execFileSync("git", ["-C", repo, "-c", "user.name=e2e", "-c", "user.email=e2e@local", ...a], { stdio: "pipe" }).toString();
git("init", "-q"); git("add", "."); git("commit", "-q", "-m", "initial commit");
const fakeClaude = path.join(tmp, "fake-claude.cmd");
fs.writeFileSync(fakeClaude, "@echo off\r\necho FAKE CLAUDE args: %*\r\nmore\r\n");
const home = path.join(tmp, "home"); fs.mkdirSync(path.join(home, "Downloads"), { recursive: true }); // CSV exports land here, not in the real Downloads
const transcripts = path.join(tmp, "claude");
fs.mkdirSync(path.join(transcripts, "projects", "demo"), { recursive: true });
fs.writeFileSync(path.join(transcripts, "projects", "demo", "s.jsonl"),
  JSON.stringify({ type: "user", sessionId: "11111111-2222-3333-4444-555555555555", cwd: repo, timestamp: new Date().toISOString(), message: { content: "Refactor the auth module" } }) + "\n");

// ---------- helpers ----------
async function launch() {
  // CLAUDE_CONFIG_DIR: the session watcher starts with the app, before step 2 sets the transcript folder; without this it reads the developer's real sessions.
  app = spawn(exe, [], { env: { ...process.env, CLAUDE_CONFIG_DIR: path.join(home, ".claude"), PROJECT_OS_EXPORT_DIR: path.join(home, "Downloads"), WEBVIEW2_USER_DATA_FOLDER: path.join(tmp, "webview"), PROJECT_OS_DATA_DIR: dataDir, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}`, PROJECT_OS_AUTOMATIC: "0" }, stdio: ["ignore", "ignore", fs.openSync(path.join(shots, "app-stderr.log"), "a")] }); // keep backend diagnostics (eprintln) for failed runs
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/json/version`); if (r.ok) break; } catch {}
    await new Promise(r => setTimeout(r, 500));
  }
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
  page = browser.contexts()[0].pages()[0];
  page.on("console", m => { if (m.type() === "error") consoleErrors.push(m.text()); });
  page.on("dialog", d => d.accept());
  await page.waitForSelector(".topbar", { timeout: 20000 });
}
async function quit() { try { await browser.close(); } catch {} app.kill(); await new Promise(r => setTimeout(r, 1500)); }
// No sidebar: destinations are reached through the command palette's "Go to" entries (or the gates).
const nav = async name => {
  // The header button, not Ctrl+K: a focused terminal keeps Ctrl+K for the shell.
  await page.getByRole("button", { name: "Search and commands" }).click();
  await page.getByLabel("Command", { exact: true }).fill(name);
  const exact = new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);
  await page.locator(".palette-item").filter({ has: page.locator("span", { hasText: exact }) }).first().click();
};
// Projects open from the depth view: search brings the card into focus, then it is clicked once the camera has arrived.
const openProject = async name => {
  await nav("Projects");
  await page.getByLabel("Find a project").fill(name);
  await page.locator(".depth-results button", { hasText: name }).first().click();
  await page.waitForTimeout(1400);
  await page.locator(".depth-stage").focus(); await page.keyboard.press("Enter"); // Enter flies the camera into the focused card
  await page.locator(".project-head").waitFor();
};
const settingsSection = async name => { await nav("Settings"); await page.locator(".settings-nav").getByRole("button", { name, exact: true }).click(); };
// Project page: Work (tasks), Git, Preview, and More (a side list of the secondary views).
const MORE = ["Details", "Roadmap", "Time", "Activity", "Sessions", "Evidence", "Health", "Knowledge"];
const tab = async name => {
  if (name === "Tasks") name = "Work";
  if (!MORE.includes(name)) return page.getByRole("tab", { name, exact: true }).click();
  await page.getByRole("tab", { name: "More", exact: true }).click();
  await page.locator(".more-nav").getByRole("button", { name, exact: true }).click();
};
const noError = async () => { const b = page.locator(".error-banner"); if (await b.count()) { const t = await b.first().textContent(); await page.getByLabel("Dismiss error").click().catch(() => {}); throw new Error(`error banner: ${t}`); } };
const formWith = label => page.locator("form", { has: page.getByLabel(label, { exact: true }) });
async function step(name, fn) {
  try { await fn(); results.push({ name, ok: true }); console.log(`PASS  ${name}`); }
  catch (e) {
    results.push({ name, ok: false, error: String(e.message ?? e).split("\n")[0] });
    console.log(`FAIL  ${name}: ${String(e.message ?? e).split("\n").filter(l => l.trim()).slice(0, 3).join(" | ")}`);
    await page.screenshot({ path: path.join(shots, `fail-${results.length}.png`) }).catch(() => {});
  }
}
const expectText = async (text, timeout = 8000) => page.getByText(text, { exact: false }).first().waitFor({ timeout });

// ---------- scenario ----------
await launch();
let taskShort = "";

await step("1. Opens on Projects with an honest empty state and the seven gates", async () => {
  await expectText("No projects yet");
  if (await page.locator(".sidebar").count()) throw new Error("the sidebar should be gone: the gates navigate");
  await page.screenshot({ path: path.join(shots, "01-empty.png") });
  await page.getByRole("button", { name: "Open the gates" }).click();
  await page.locator(".gw-chip").first().waitFor();
  const items = await page.locator(".gw-chip span").allTextContents();
  if (items.join("|") !== "Projects|Git Tracker|Prompt Scheduler|Notes & Tasks|Calendar|Analytics|Settings") throw new Error(`unexpected destinations: ${items.join(", ")}`);
  await page.keyboard.press("Escape"); // Esc closes the gates and stays on the current page
  await page.locator(".gateway").waitFor({ state: "detached" });
  await expectText("No projects yet");
});

await step("2. Settings: create workspace, configure integrations", async () => {
  await settingsSection("Project environment");
  await page.getByLabel("New workspace name").fill("Business");
  await formWith("New workspace name").getByRole("button").click();
  await expectText("Workspace created"); await noError();
  await page.locator(".settings-nav").getByRole("button", { name: "Integrations" }).click();
  await page.getByLabel("claude executable").fill(fakeClaude);
  await page.getByLabel(/^Transcript folder/).fill(transcripts);
  await page.locator(".panel", { hasText: "The CLI used for integrated" }).getByRole("button", { name: "Save" }).click();
  await expectText("Settings saved"); await noError();
  await page.locator(".diag-row", { hasText: "Git" }).filter({ hasText: "git version" }).first().waitFor({ timeout: 20000 }); // real tool check
  await page.locator(".settings-nav").getByRole("button", { name: "Diagnostics" }).click();
  await page.locator(".diag-row", { hasText: "Database" }).filter({ hasText: "integrity ok" }).waitFor();
  await page.screenshot({ path: path.join(shots, "02-diagnostics.png") });
});

await step("3. New project: validation then create", async () => {
  await nav("Projects");
  await page.getByRole("button", { name: "New project" }).first().click();
  await page.getByRole("button", { name: "Create project" }).last().click();
  await expectText("Project name is required");
  await page.getByLabel("Project name").fill("Demo App");
  await page.getByLabel("Type").selectOption("web");
  await page.getByLabel("Tags (comma separated)").fill("client, demo");
  await page.getByLabel("Local folder path").fill(repo);
  await page.getByLabel("GitHub URL").fill("javascript:alert(1)");
  await page.getByRole("button", { name: "Create project" }).last().click();
  await expectText("Use an http(s) URL");
  await page.getByLabel("GitHub URL").fill("https://github.com/example/demo-app");
  await page.getByRole("button", { name: "Create project" }).last().click();
  await page.locator(".project-title h1", { hasText: "Demo App" }).waitFor(); await noError();
});

await step("4. Roadmap: suggest + approve phases, add milestone", async () => {
  await tab("Roadmap");
  await page.getByRole("button", { name: /Suggest a web roadmap/ }).click();
  await page.getByRole("button", { name: /Approve 8 phases/ }).click();
  await page.locator(".phase-name", { hasText: "Discovery" }).waitFor(); await noError();
  await page.getByLabel("New milestone title").fill("Beta");
  await formWith("New milestone title").getByRole("button", { name: "Add" }).click();
  await page.locator(".phase-name", { hasText: "Beta" }).waitFor(); await noError();
});

await step("5. Tasks: add, dependency blocks completion", async () => {
  await tab("Tasks");
  for (const t of ["Implement login flow", "Write tests"]) { await page.getByLabel("New task title").fill(t); await page.getByLabel("New task title").press("Enter"); await page.getByRole("button", { name: t }).waitFor(); }
  await page.getByRole("button", { name: "Write tests" }).click();
  await page.locator("fieldset.dep-list").getByLabel(/Implement login flow/).check();
  await page.getByRole("button", { name: "Save task" }).click();
  await page.locator(".modal").waitFor({ state: "detached" }); await noError();
  await page.getByLabel('Mark "Write tests" complete').click(); // refused by the backend: the checkbox stays unchecked
  await page.locator(".error-banner", { hasText: "Finish its dependencies first" }).waitFor();
  if (await page.getByLabel('Mark "Write tests" complete').isChecked()) throw new Error("blocked task shown as complete");
  await page.getByLabel("Dismiss error").click();
  await page.getByRole("button", { name: "Board", exact: true }).click();
  await page.locator(".board-col").first().waitFor();
  await page.getByRole("button", { name: "List", exact: true }).click();
});

await step("6. Time: record actual work", async () => {
  await tab("Time");
  await page.getByLabel("Minutes").fill("45");
  await page.getByRole("button", { name: "Record" }).click();
  await page.locator(".stat-card", { hasText: "Actual this week" }).getByText("45m").waitFor(); await noError();
});

await step("7. Git import with a commit referencing the task id", async () => {
  await tab("Tasks");
  await page.getByRole("button", { name: "Implement login flow" }).click();
  taskShort = (await page.locator(".task-ref").textContent()).slice(1, 9);
  await page.getByLabel("Close").click();
  fs.writeFileSync(path.join(repo, "login.js"), "// login");
  git("add", "."); git("commit", "-q", "-m", `Add login flow [${taskShort}]`);
  await tab("Activity");
  await page.getByRole("button", { name: /Import Git activity/ }).click();
  await page.locator(".attn-row", { hasText: "New commits imported" }).getByText("2").waitFor(); await noError();
  await expectText(`Add login flow [${taskShort}]`);
});

await step("8. Evidence: verified suggestion → attach & complete", async () => {
  await tab("Evidence");
  await expectText("commit message references task id");
  await page.getByRole("button", { name: "Attach & mark complete" }).click();
  await page.locator(".attn-row", { hasText: "Implement login flow" }).locator(".cls-verified").waitFor(); await noError();
  await tab("Tasks");
  await page.getByLabel('Mark "Write tests" complete').click(); // dependency now met
  await page.waitForTimeout(500); await noError();
  await page.locator(".progress-strip", { hasText: "2 of 2 tasks" }).waitFor();
});

await step("9. Health + knowledge + decision + debt + report", async () => {
  await tab("Health"); await expectText("Delivery");
  await tab("Knowledge");
  const form = page.locator("form.panel", { hasText: "Add knowledge" });
  await form.getByLabel("Source", { exact: true }).selectOption("claude");
  const opts = await form.getByLabel("Reliability", { exact: true }).locator("option").allTextContents();
  if (opts.includes("verified")) throw new Error("verified offered for claude-sourced knowledge");
  await form.getByLabel("Title", { exact: true }).fill("Uses SQLite in WAL mode");
  await form.getByRole("button", { name: "Add" }).click();
  await page.locator(".k-item", { hasText: "Uses SQLite in WAL mode" }).waitFor(); await noError();
  await page.getByRole("button", { name: /^Decisions/ }).click();
  await page.getByLabel("Decision title").fill("Use Task Scheduler");
  await page.getByLabel("Selected approach").fill("Windows Task Scheduler");
  await page.getByRole("button", { name: "Record decision" }).click();
  await page.locator(".decision", { hasText: "Use Task Scheduler" }).waitFor(); await noError();
  await page.getByRole("button", { name: /^Debt/ }).click();
  await page.getByLabel("Title").fill("Flaky e2e test");
  await page.getByLabel("Severity").selectOption("high");
  await page.getByRole("button", { name: "Log" }).click();
  await expectText("Flaky e2e test"); await noError();
  await tab("Details");
  await page.getByRole("button", { name: "Report" }).click();
  await page.locator("pre.report", { hasText: "# Demo App" }).waitFor();
  await page.getByLabel("Close").click();
  await page.screenshot({ path: path.join(shots, "09-project.png") });
});

await step("10. Discovery (Settings → Projects): approve root, scan, add other repo", async () => {
  await settingsSection("Project environment");
  await page.getByLabel("Folder to approve for scanning").fill(root);
  await page.getByRole("button", { name: "Approve folder" }).click();
  await page.getByRole("button", { name: /^Scan$/ }).click();
  await page.locator(".candidate", { hasText: "demo-app" }).getByText("Tracked").waitFor();
  await page.locator(".candidate", { hasText: "other-lib" }).getByRole("button", { name: /Add project/ }).click();
  await page.locator(".candidate", { hasText: "other-lib" }).getByText("Tracked").waitFor(); await noError();
  await expectText("Scan history");
});

await step("10b. Projects inbox: scan approved folders, ignore a folder, restore it", async () => {
  const fresh = path.join(root, "new-tool"); fs.mkdirSync(fresh, { recursive: true }); fs.writeFileSync(path.join(fresh, "go.mod"), "");
  await nav("Projects");
  await page.getByRole("button", { name: /^Inbox/ }).click();
  const box = page.getByRole("dialog", { name: "Projects inbox" });
  await box.getByLabel("Scan all drives").uncheck(); // keep the test inside the approved temp folder
  await box.getByRole("button", { name: "Scan now" }).click();
  await box.locator(".inbox-row", { hasText: "new-tool" }).waitFor({ timeout: 30000 });
  if (await box.locator(".inbox-row", { hasText: "demo-app" }).count()) throw new Error("a tracked folder is offered again");
  await box.getByLabel("Select new-tool").check();
  await box.getByRole("button", { name: /^Ignore 1$/ }).click();
  await page.locator(".notice-banner", { hasText: "Ignored 1 folder" }).waitFor(); await noError();
  await box.getByLabel("Show ignored").check();
  await box.getByLabel("Select new-tool").check();
  await box.getByRole("button", { name: /^Restore 1$/ }).click();
  await page.locator(".notice-banner", { hasText: "Restored 1 folder" }).waitFor(); await noError();
  await page.screenshot({ path: path.join(shots, "10b-inbox.png") });
  await page.keyboard.press("Escape");
  await box.waitFor({ state: "detached" });
  fs.rmSync(fresh, { recursive: true, force: true });
});

await step("11. Claude sessions (Settings → AI & agents): discover, auto-linked by folder", async () => {
  await settingsSection("Integrations");
  await page.getByRole("button", { name: /Discover sessions/ }).click();
  await page.locator(".session-row", { hasText: "Refactor the auth module" }).locator(".link-confirmed", { hasText: "Demo App" }).waitFor(); await noError();
});

await step("12. Calendar: overlapping blocks flagged, reminder added", async () => {
  await nav("Calendar");
  await page.getByRole("radio", { name: "Planner" }).click();
  const block = page.locator("form.panel", { hasText: "Block time" });
  await block.getByLabel("Project").selectOption({ label: "Demo App" });
  await block.getByLabel("Start").fill("09:00"); await block.getByLabel("Minutes").fill("90");
  await block.getByRole("button", { name: "Add block" }).click();
  await block.getByLabel("Start").fill("10:00"); await block.getByLabel("Minutes").fill("60");
  await block.getByRole("button", { name: "Add block" }).click();
  await expectText("1 scheduling conflict"); await noError();
  await page.getByLabel("Reminder", { exact: true }).fill("Renew certificate");
  await page.getByRole("button", { name: "Add reminder" }).click();
  await expectText("Renew certificate"); await noError();
  await page.screenshot({ path: path.join(shots, "12-calendar.png") });
});

await step("13. Automations: job → run → result approval → completed", async () => {
  await nav("Prompt Scheduler");
  // The desk clock shows real local time, 12-hour with seconds.
  const clock = await page.locator(".desk-clock-face").textContent();
  if (!/\d{2}:\d{2}:\d{2}\s*(AM|PM)/.test(clock ?? "")) throw new Error(`clock format: ${clock}`);
  await page.getByLabel("Prompt title").fill("Risk review");
  await page.screenshot({ path: path.join(shots, "13-workbench.png") });
  await page.getByLabel("Prompt", { exact: true }).fill("Summarise risks. Do not modify files.");
  await page.getByLabel("Repeat").selectOption("manual"); // on demand: no Windows scheduled task is created by the test
  await page.getByRole("button", { name: "Pin to board" }).click();
  await expectText("Pinned."); await noError();
  await page.locator(".memo", { hasText: "Risk review" }).waitFor();
  await page.getByRole("button", { name: "Expand board" }).click();
  await page.locator(".sched-stage.board-open").waitFor();
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(shots, "13-board.png") });
  await page.locator(".memo", { hasText: "Risk review" }).getByRole("button", { name: "Run now" }).click();
  await page.keyboard.press("Escape");
  await page.locator(".sched-stage.board-open").waitFor({ state: "detached" });
  await page.getByRole("tab", { name: /Approvals/ }).click();
  await page.locator(".session-row", { hasText: "Review the result" }).waitFor({ timeout: 30000 });
  if (!(await page.locator("pre.report", { hasText: "FAKE CLAUDE" }).count())) {
    await page.waitForTimeout(3000);
    await page.getByRole("tab", { name: /Approvals/ }).click();
  }
  await page.locator("pre.report", { hasText: "Summarise risks" }).first().waitFor({ timeout: 15000 }); // prompt arrived on stdin
  await page.getByRole("button", { name: "Approve" }).click();
  await page.getByRole("tab", { name: "Run history" }).click();
  await page.locator(".exec-row .xs-completed").first().waitFor(); await noError();
  await page.getByRole("tab", { name: "Audit log" }).click();
  await expectText("approval.approve");
});

await step("14. Scheduler chip + backup", async () => {
  await page.locator(".status-chip").click();
  await page.locator(".page-heading h1").first().waitFor();
  await settingsSection("Data & storage");
  await page.getByRole("button", { name: "Create backup now" }).click();
  await expectText("Backup written to"); await noError();
});


await step("16. Gateway: 3D entrance, keyboard travel, through a gate", async () => {
  await nav("Projects");
  await page.keyboard.press("Control+g");
  await expectText("Where are we going?");
  await page.locator(".gateway canvas").waitFor({ state: "visible" }); await page.waitForTimeout(1800); // WebGL rotunda: let the arrival settle
  await page.locator(".gw-chip.active", { hasText: "Projects" }).waitFor();
  await page.screenshot({ path: path.join(shots, "16-gateway.png") });
  await page.keyboard.press("ArrowRight"); await page.keyboard.press("Enter");
  await page.locator(".gateway").waitFor({ state: "detached" });
  await page.locator("h1", { hasText: "Repositories" }).waitFor(); await noError(); // Projects → right → Git Tracker
});

await step("17. Command palette searches real data and runs actions", async () => {
  await page.keyboard.press("Control+k");
  await page.getByLabel("Command", { exact: true }).fill("login");
  await page.locator(".palette-item", { hasText: "Implement login flow" }).waitFor();
  await page.getByLabel("Command", { exact: true }).fill("create note");
  await page.keyboard.press("Enter");
  await page.getByLabel("Note title").waitFor(); await noError();
  await page.keyboard.press("Escape"); // the editor is modal; an empty draft closes without saving
  await page.locator(".desk-sheet").waitFor({ state: "detached" });
});

await step("18. Terminal panel: PTY output, survives page change, stop", async () => {
  await openProject("Demo App");
  if (await page.getByRole("tab", { name: "Terminal" }).count()) throw new Error("the project page should not embed a terminal");
  await page.getByRole("button", { name: "Terminals", exact: true }).click();
  await page.locator(".dock").getByLabel("New terminal", { exact: true }).selectOption("powershell");
  await page.locator(".dock .term-host .xterm").first().waitFor();
  await page.locator(".dock .term-host .xterm-rows", { hasText: /PS [A-Z]:/ }).first().waitFor({ timeout: 45000 }); // the prompt appears once the user's PowerShell profile has loaded (can take 10 s+)
  await page.locator(".dock .term-host .xterm").first().click();
  await page.keyboard.type('Write-Output ("e2e-" + (6*7))'); await page.keyboard.press("Enter");
  await page.locator(".xterm-rows", { hasText: "e2e-42" }).first().waitFor({ timeout: 15000 });
  await nav("Calendar"); // leave the page: the process must keep running
  await page.locator(".dock-tab", { hasText: "powershell" }).first().click();
  await page.locator(".dock .xterm-rows", { hasText: "e2e-42" }).first().waitFor();
  await page.screenshot({ path: path.join(shots, "18-terminal.png") });
  await page.locator(".dock").getByLabel("Stop process").first().click();
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await page.locator(".dock .term-exit").first().waitFor({ timeout: 10000 }); await noError();
});

await step("19. Git: stage, diff, commit from the app", async () => {
  fs.writeFileSync(path.join(repo, "notes.txt"), "hello from e2e\n");
  await nav("Git Tracker");
  await page.locator(".scene3d canvas").waitFor(); // WebGL gates; the HUD names the focused repository
  await page.locator(".scene-focus", { hasText: "Demo App" }).waitFor();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(shots, "19-gates.png") });
  await page.getByLabel("Find a repository").fill("Demo");
  await page.locator(".depth-results button", { hasText: "Demo App" }).first().click();
  await page.waitForTimeout(1200);
  await page.getByRole("button", { name: "Open repository Demo App" }).click(); // short portal fly-through, then the repository opens
  await page.getByLabel("Current branch").waitFor();
  await page.locator(".file-row", { hasText: "notes.txt" }).click();
  await page.locator(".diff", { hasText: "hello from e2e" }).waitFor();
  await page.getByRole("button", { name: "Stage all" }).click();
  await page.getByLabel("Commit message").fill("Add notes from e2e");
  await page.getByRole("button", { name: /^Commit 1 file/ }).click();
  await page.locator(".notice-banner", { hasText: "Committed" }).or(page.locator(".op-output.bad")).first().waitFor();
  if (await page.locator(".op-output.bad").count()) throw new Error(`commit failed: ${(await page.locator(".op-output.bad").textContent()).slice(0, 300)}`);
  await noError();
  const head = git("log", "-1", "--pretty=%s");
  if (!head.includes("Add notes from e2e")) throw new Error(`commit not in repo; HEAD is "${head.trim()}"`);
  await page.getByRole("tab", { name: "history" }).click();
  await page.getByRole("radio", { name: "Today" }).click();
  const row = page.locator(".commit-summary", { hasText: "Add notes from e2e" });
  await row.waitFor();
  if (!(await row.textContent()).includes("1 file")) throw new Error(`file count missing: ${await row.textContent()}`);
  await row.click();
  await page.getByRole("button", { name: "Copy full commit hash" }).waitFor();
  await page.locator(".commit-file", { hasText: "notes.txt" }).click();
  await page.locator(".commit-diff .diff", { hasText: "hello from e2e" }).waitFor(); await noError();
  await page.screenshot({ path: path.join(shots, "19-git.png") });
});

const freePort = await new Promise(r => { const srv = net.createServer().listen(0, "127.0.0.1", () => { const p = srv.address().port; srv.close(() => r(p)); }); });
await step("20. Preview: approval required, start server, health check, stop", async () => {
  await openProject("Demo App");
  await tab("Preview");
  await page.getByRole("button", { name: "Run configuration" }).click();
  const m = page.locator("form.modal");
  await m.getByLabel("Name", { exact: true }).fill("Test server");
  await m.getByLabel("Program", { exact: true }).fill("node");
  await m.getByLabel("Arguments").fill(`-e "require('http').createServer((q,s)=>s.end('ok')).listen(${freePort})"`);
  await m.getByLabel("Port").fill(String(freePort));
  await m.getByLabel("Health-check URL").fill(`http://localhost:${freePort}/`);
  await m.getByLabel("Preview URL").fill(`http://localhost:${freePort}/`);
  await m.getByRole("button", { name: "Save" }).click();
  await expectText("needs approval");
  if (await page.getByRole("button", { name: "Start", exact: true }).count()) throw new Error("unapproved command offered to start");
  await page.getByRole("button", { name: "Review & approve" }).click();
  await page.getByRole("button", { name: "Approve command" }).click();
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await page.locator(".chip", { hasText: "HTTP 200" }).waitFor({ timeout: 25000 }); await noError();
  // The first healthy response triggers one automatic capture of the running app (real headless-browser screenshot).
  await page.locator(".capture-figure figcaption", { hasText: "Saved capture" }).waitFor({ timeout: 60000 })
    .catch(async e => { const f = page.locator(".capture-fail"); throw new Error(await f.count() ? `automatic capture failed: ${await f.textContent()}` : `no automatic capture recorded (see app-stderr.log): ${e.message.split("\n")[0]}`); });
  await page.locator(".capture-frame img").waitFor({ timeout: 10000 });
  await expectText("automatic");
  await page.getByRole("button", { name: "Capture now" }).click();
  await page.locator(".notice-banner", { hasText: "Captured: Running app at" }).waitFor({ timeout: 60000 }); await noError();
  if (await page.locator(".capture-thumb").count() < 2) throw new Error("capture history not shown");
  await page.screenshot({ path: path.join(shots, "20-preview.png") });
  await page.getByRole("button", { name: "Stop", exact: true }).first().click();
  await page.locator(".chip", { hasText: "stopped" }).waitFor({ timeout: 10000 });
});

await step("21. Tasks & notes: personal task, note autosave, scratchpad", async () => {
  await nav("Notes & Tasks");
  await page.getByRole("tab", { name: "Personal tasks" }).click();
  await page.getByLabel("New personal task").fill("Buy coffee beans");
  await page.getByLabel("New personal task").press("Enter");
  await expectText("Buy coffee beans"); await noError();
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: "New note" }).click();
  await page.getByLabel("Note title").fill("Release checklist");
  await page.getByLabel("Category", { exact: true }).fill("Learning");
  await page.getByLabel("Note body").fill("- bump version\n- **build** installer");
  await page.locator(".save-state", { hasText: /^Saved$/ }).waitFor({ timeout: 8000 });
  await page.getByRole("button", { name: "Close note" }).click();
  const note = page.locator(".desk-note", { hasText: "Release checklist" });
  await note.waitFor(); await noError();
  if (!(await note.getAttribute("class")).includes("cat-learning")) throw new Error("category tint missing");
  // Drag it across the desk; the position is saved and survives leaving the page.
  const box = await note.boundingBox();
  await page.mouse.move(box.x + 40, box.y + 30); await page.mouse.down();
  await page.mouse.move(box.x + 140, box.y + 90, { steps: 8 }); await page.mouse.move(box.x + 240, box.y + 150, { steps: 8 }); await page.mouse.up();
  await page.waitForTimeout(400);
  const placedAt = await note.evaluate(el => [el.style.left, el.style.top].join(","));
  await page.getByRole("tab", { name: "Personal tasks" }).click(); await page.getByRole("tab", { name: "Desk" }).click();
  const afterReturn = await page.locator(".desk-note", { hasText: "Release checklist" }).evaluate(el => [el.style.left, el.style.top].join(","));
  if (placedAt !== afterReturn || afterReturn === `${Math.round(box.x)}px`) throw new Error(`position not kept: ${placedAt} vs ${afterReturn}`);
  await page.keyboard.press("Control+Backquote"); await page.waitForTimeout(300); // hide the terminal dock for a clear view
  await page.locator(".desk-note", { hasText: "Release checklist" }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(shots, "21-desk.png") });
  await page.keyboard.press("Control+Backquote");
  // Archive, find it in the archive, restore it.
  await page.locator(".desk-note", { hasText: "Release checklist" }).click();
  await page.getByRole("button", { name: "Archive note" }).click();
  await page.locator(".save-state", { hasText: /^Saved$/ }).waitFor({ timeout: 8000 });
  await page.getByRole("button", { name: "Close note" }).click();
  await page.locator(".desk-note", { hasText: "Release checklist" }).waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Archive", exact: true }).click();
  await page.locator(".desk-note", { hasText: "Release checklist" }).click();
  await page.getByRole("button", { name: "Restore from archive" }).click();
  await page.locator(".save-state", { hasText: /^Saved$/ }).waitFor({ timeout: 8000 });
  await page.getByRole("button", { name: "Close note" }).click();
  await page.getByRole("button", { name: "Showing archive" }).click();
  await page.locator(".desk-note", { hasText: "Release checklist" }).waitFor(); await noError();
  await page.getByRole("tab", { name: "Scratchpad" }).click();
  await page.getByLabel("Scratchpad").fill("remember to call the bank");
  await page.locator(".save-state", { hasText: /^Saved$/ }).waitFor({ timeout: 8000 });
  // The palette searches personal notes and tasks too (the scratchpad is not a note).
  await page.keyboard.press("Control+k");
  await page.getByLabel("Command", { exact: true }).fill("checklist");
  await page.locator(".palette-item", { hasText: "Release checklist" }).waitFor();
  await page.getByLabel("Command", { exact: true }).fill("coffee");
  await page.locator(".palette-item", { hasText: "Buy coffee beans" }).waitFor();
  await page.keyboard.press("Escape");
});

await step("22. Calendar: time travel into today, then a personal event in week view", async () => {
  await nav("Calendar");
  await page.getByRole("radio", { name: "Time travel" }).click();
  const todayCell = page.locator(".tt-cell.today");
  await todayCell.locator(".tt-marks").waitFor(); // recorded activity is marked
  await page.screenshot({ path: path.join(shots, "22-month.png") });
  await todayCell.click();
  await page.waitForTimeout(500); await page.screenshot({ path: path.join(shots, "22-warp.png") }); // mid-transition
  await page.locator(".tt-day .chip", { hasText: "Today so far" }).waitFor({ timeout: 5000 });
  await page.locator(".tt-row.tk-commit").first().waitFor(); await noError(); // commits imported earlier, from stored records only
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(shots, "22-day.png") });
  await page.getByRole("button", { name: /^\S+ \d{4}$/ }).first().click(); // back to the month (button shows "Month Year")
  await page.locator(".tt-month").waitFor();
  await page.getByRole("radio", { name: "Planner" }).click();
  await page.getByRole("button", { name: "Event", exact: true }).click();
  await page.locator("form.modal").getByLabel("Title").fill("Team standup");
  await page.locator("form.modal").getByRole("button", { name: "Save" }).click();
  await page.locator("form.modal").waitFor({ state: "detached" }); await noError();
  await page.getByRole("radio", { name: "Week" }).click();
  await page.locator(".ev", { hasText: "Team standup" }).first().waitFor();
});

await step("23. Analytics space: four destinations, insights from recorded data, CSV export, light theme", async () => {
  await nav("Analytics");
  for (const n of ["Projects", "Repositories", "Claude sessions", "Development insights"]) await page.locator(".an-node", { hasText: n }).waitFor();
  await page.locator(".an-stage").focus(); await page.keyboard.press("ArrowRight");
  await page.locator(".an-node.focus", { hasText: "Repositories" }).waitFor();
  await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(shots, "23-space.png") });
  await page.keyboard.press("Enter");
  await page.locator(".an-detail h2", { hasText: "Repositories" }).waitFor();
  await page.locator(".an-repo", { hasText: "Demo App" }).waitFor(); await noError(); // commits recorded earlier in this run
  await page.getByRole("button", { name: "Analytics space" }).click();
  await page.locator(".an-node", { hasText: "Development insights" }).click();
  await page.locator(".an-detail h2", { hasText: "Development insights" }).waitFor();
  if (await page.getByText(/hours worked|token/i).filter({ hasNot: page.locator(".hint") }).count() > 1) throw new Error("V2 metrics leaked into Analytics");
  await page.getByRole("button", { name: "CSV" }).click();
  await expectText("Exported to"); await noError();
  await page.getByLabel("Switch to light theme").click();
  await page.waitForFunction(() => document.documentElement.dataset.theme === "light");
  await page.screenshot({ path: path.join(shots, "23-analytics-light.png") });
  await page.getByLabel("Switch to dark theme").click();
});

await step("24. Restore a backup (safety copy first)", async () => {
  await nav("Settings");
  await page.locator(".settings-nav").getByRole("button", { name: "Data & storage" }).click();
  await page.getByRole("button", { name: "Create backup now" }).click(); // newest backup = current data, so later steps still see it
  await expectText("Backup written to");
  await page.getByRole("button", { name: "Restore" }).first().click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Restore" }).click();
  await expectText("Restored. Previous data saved as"); await noError();
});

await step("25. Restart: everything persists", async () => {
  await quit();
  await launch();
  await nav("Projects");
  // Depth view (WebGL): ordered by recorded activity (Demo App has commits, sessions, terminals), keyboard travel, honest counter.
  await page.locator(".scene3d canvas").waitFor();
  const order = await page.locator(".depth-rail button").evaluateAll(els => els.map(e => e.getAttribute("aria-label")));
  if (order.join("|") !== "Go to Demo App|Go to other-lib") throw new Error(`unexpected order: ${order.join(", ")}`);
  await page.locator(".scene-focus", { hasText: "01 / 02" }).waitFor();
  const box = await page.locator(".scene3d canvas").boundingBox();
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.5); await page.waitForTimeout(900); // hover reveals details on the card
  await page.screenshot({ path: path.join(shots, "25-depth-hover.png") });
  await page.locator(".depth-stage").focus(); await page.keyboard.press("ArrowUp");
  await page.locator(".scene-focus", { hasText: "02 / 02" }).waitFor();
  await page.waitForTimeout(1200);
  await page.screenshot({ path: path.join(shots, "25-depth.png") });
  await openProject("Demo App");
  if (!(await page.getByRole("button", { name: /^(Resume|Open) Claude$/ }).count())) throw new Error("project actions missing");
  await page.screenshot({ path: path.join(shots, "25-workspace.png") });
  await page.locator(".progress-strip", { hasText: "2 of 2 tasks" }).waitFor();
  await nav("Prompt Scheduler");
  await expectText("Risk review");
  await nav("Notes & Tasks");
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.locator(".desk-note", { hasText: "Release checklist" }).waitFor();
  await page.getByRole("button", { name: /Notifications, \d+ unread/ }).waitFor({ timeout: 40000 }); // the reminder due today
});

await quit();
const failed = results.filter(r => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} steps passed`);
if (consoleErrors.length) console.log("console errors:", [...new Set(consoleErrors)].slice(0, 10));
fs.writeFileSync(path.join(shots, "results.json"), JSON.stringify({ results, consoleErrors }, null, 2));
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(failed.length ? 1 : 0);
