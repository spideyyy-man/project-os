// End-to-end test against the REAL app (Rust backend + SQLite), driven through WebView2's DevTools port.
// Uses a throwaway data folder (PROJECT_OS_DATA_DIR), a temp Git repo, a fake transcript and a fake `claude`.
// Usage: npx tauri build --debug --no-bundle && node e2e/run.mjs
import { chromium } from "playwright-core";
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const exe = path.resolve(process.env.E2E_EXE ?? "src-tauri/target/debug/project-os.exe");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "projos-e2e-"));
const dataDir = path.join(tmp, "data"), root = path.join(tmp, "dev"), repo = path.join(root, "demo-app"), lib = path.join(root, "other-lib");
const shots = path.resolve(".playwright-mcp/e2e"); fs.mkdirSync(shots, { recursive: true });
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
const transcripts = path.join(tmp, "claude");
fs.mkdirSync(path.join(transcripts, "projects", "demo"), { recursive: true });
fs.writeFileSync(path.join(transcripts, "projects", "demo", "s.jsonl"),
  JSON.stringify({ type: "user", sessionId: "11111111-2222-3333-4444-555555555555", cwd: repo, timestamp: new Date().toISOString(), message: { content: "Refactor the auth module" } }) + "\n");

// ---------- helpers ----------
async function launch() {
  app = spawn(exe, [], { env: { ...process.env, PROJECT_OS_DATA_DIR: dataDir, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}` }, stdio: "ignore" });
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/json/version`); if (r.ok) break; } catch {}
    await new Promise(r => setTimeout(r, 500));
  }
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
  page = browser.contexts()[0].pages()[0];
  page.on("console", m => { if (m.type() === "error") consoleErrors.push(m.text()); });
  page.on("dialog", d => d.accept());
  await page.waitForSelector(".sidebar", { timeout: 20000 });
}
async function quit() { try { await browser.close(); } catch {} app.kill(); await new Promise(r => setTimeout(r, 1500)); }
const nav = name => page.locator("nav").getByRole("button", { name }).click();
const tab = name => page.getByRole("tab", { name, exact: true }).click();
const noError = async () => { const b = page.locator(".error-banner"); if (await b.count()) { const t = await b.first().textContent(); await page.getByLabel("Dismiss error").click().catch(() => {}); throw new Error(`error banner: ${t}`); } };
const formWith = label => page.locator("form", { has: page.getByLabel(label, { exact: true }) });
async function step(name, fn) {
  try { await fn(); results.push({ name, ok: true }); console.log(`PASS  ${name}`); }
  catch (e) {
    results.push({ name, ok: false, error: String(e.message ?? e).split("\n")[0] });
    console.log(`FAIL  ${name}: ${String(e.message ?? e).split("\n")[0]}`);
    await page.screenshot({ path: path.join(shots, `fail-${results.length}.png`) }).catch(() => {});
  }
}
const expectText = async (text, timeout = 8000) => page.getByText(text, { exact: false }).first().waitFor({ timeout });

// ---------- scenario ----------
await launch();
let taskShort = "";

await step("1. Command Center loads with honest empty state", async () => {
  await expectText("Your next project starts here");
  await page.screenshot({ path: path.join(shots, "01-empty.png") });
});

await step("2. Settings: create workspace, configure integrations", async () => {
  await nav("Settings");
  await page.getByLabel("New workspace name").fill("Business");
  await formWith("New workspace name").getByRole("button").click();
  await expectText("Workspace created"); await noError();
  await page.getByLabel("claude executable for jobs").fill(fakeClaude);
  await page.getByLabel("Transcript folder (session discovery)").fill(transcripts);
  await page.locator(".panel", { hasText: "Claude Code & automation" }).getByRole("button", { name: "Save" }).click();
  await expectText("Settings saved"); await noError();
});

await step("3. New project: validation then create", async () => {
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
  await page.locator(".detail-heading h1", { hasText: "Demo App" }).waitFor(); await noError();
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
  await page.locator(".progress-strip", { hasText: "2 of 2 tasks complete" }).waitFor();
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
  await page.getByRole("button", { name: "Report" }).click();
  await page.locator("pre.report", { hasText: "# Demo App" }).waitFor();
  await page.getByLabel("Close").click();
  await page.screenshot({ path: path.join(shots, "09-project.png") });
});

await step("10. Discovery: approve root, scan, add other repo", async () => {
  await nav("Discovery");
  await page.getByLabel("Folder to approve for scanning").fill(root);
  await page.getByRole("button", { name: "Approve folder" }).click();
  await page.getByRole("button", { name: /^Scan$/ }).click();
  await page.locator(".candidate", { hasText: "demo-app" }).getByText("Tracked").waitFor();
  await page.locator(".candidate", { hasText: "other-lib" }).getByRole("button", { name: /Add project/ }).click();
  await page.locator(".candidate", { hasText: "other-lib" }).getByText("Tracked").waitFor(); await noError();
  await expectText("Scan history");
});

await step("11. Claude Code: discover sessions, auto-linked by folder", async () => {
  await nav("Claude Code");
  await page.getByRole("button", { name: /Discover sessions/ }).click();
  await page.locator(".session-row", { hasText: "Refactor the auth module" }).locator(".link-confirmed", { hasText: "Demo App" }).waitFor(); await noError();
});

await step("12. Calendar: overlapping blocks flagged, reminder added", async () => {
  await nav("Calendar");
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
  await nav("Automations");
  await page.getByRole("button", { name: "New job" }).click();
  await page.getByLabel("Name").fill("Risk review");
  await page.getByLabel("Prompt").fill("Summarise risks. Do not modify files.");
  await page.getByRole("button", { name: "Save as draft" }).click();
  await expectText("Job created as draft"); await noError();
  await page.getByRole("button", { name: "Run now" }).click();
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

await step("14. Search + dashboard widgets + backup", async () => {
  await page.getByLabel("Search projects and tasks").fill("login");
  await page.locator(".search-pop").getByText("Implement login flow").waitFor();
  await page.getByLabel("Search projects and tasks").fill("");
  await nav("Command Center");
  await expectText("Next up"); await expectText("Engineering activity"); await expectText("Engineering intelligence");
  await page.screenshot({ path: path.join(shots, "14-dashboard.png"), fullPage: true });
  await nav("Settings");
  await page.getByRole("button", { name: "Create backup now" }).click();
  await expectText("Backup written to"); await noError();
});

await step("15. Restart: everything persists", async () => {
  await quit();
  await launch();
  await nav("Projects");
  await page.locator(".project-card", { hasText: "Demo App" }).waitFor();
  await page.locator(".project-card", { hasText: "other-lib" }).waitFor();
  await page.locator(".project-card", { hasText: "Demo App" }).click();
  await page.locator(".progress-strip", { hasText: "2 of 2 tasks complete" }).waitFor();
  await nav("Automations");
  await expectText("Risk review");
});

await quit();
const failed = results.filter(r => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} steps passed`);
if (consoleErrors.length) console.log("console errors:", [...new Set(consoleErrors)].slice(0, 10));
fs.writeFileSync(path.join(shots, "results.json"), JSON.stringify({ results, consoleErrors }, null, 2));
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(failed.length ? 1 : 0);
