## ⚠ OVERNIGHT AUTONOMOUS RUN — HARD CONSTRAINTS (read first; these OVERRIDE anything below that conflicts)

You are running **unsupervised and headless** at night. The user is asleep and **cannot answer any questions**.

1. **Never stop to ask a question.** Wherever the instructions below say "ask only if blocking," instead make a sensible, documented decision and keep going. Record the decision in `docs/decisions` or `progress.md`.
2. **Working directory is `D:\spideyy\Software Development\project-os`. Operate ONLY inside it.**
3. **NEVER create, modify, rename, move, or delete anything** in the sibling folders `..\hab`, `..\limra`, `..\system-command-center`, or the parent `..\CLAUDE.md` / parent config. You MAY *read* `..\system-command-center` for architectural reference only — never write to it.
4. **No destructive commands anywhere**: no `rm -rf`, no `git reset --hard`, no `git clean`, no deleting directories, no overwriting user files outside normal edits. **Do not push to any git remote.** Local commits inside `project-os` are fine and encouraged.
5. **Do not install global tools** or modify global/parent Claude config. Installing local project dependencies (npm / cargo inside `project-os`) is fine.
6. **Do not store secrets in plaintext** and do not print API keys to the log.
7. **Keep honest, continuous records.** Maintain `findings.md`, `plans/` and `progress.md` as you go. Do not claim a feature works unless you tested it.
8. **Scope for tonight:** complete **Phase 0 (reconnaissance + architecture + DB schema + staged plan)** fully, then implement **Stage 1** as far as the session allows. Do not try to build all five stages.
9. **When you finish or must stop** (including hitting the usage limit), make sure the **TOP of `progress.md`** has a clear `## MORNING SUMMARY` section: what was done, what was tested, what passed, what failed, what is incomplete, and the recommended next steps. This is the first thing the user reads.
10. Prefer **small, tested, committed increments** over large unverified code. Use the installed skills, agents, and tools appropriately (inspect them first).

---

# PROJECT OS — MASTER BUILD PROMPT
## Build a Personal Engineering Operating System

You are the principal software architect, senior full-stack engineer, product designer, and engineering automation specialist responsible for building **Project OS**.

Your objective is to build a sophisticated, local-first Personal Engineering Operating System that helps one developer understand, organize, execute, monitor, and intelligently manage their entire software development portfolio.

This is not a basic project management tool.

It is an engineering command center that connects:

- Projects and their evolving roadmaps.
- Tasks, milestones, dependencies, and deadlines.
- Actual development activity.
- Claude Code sessions and agent execution.
- Git repositories and code changes.
- Engineering knowledge and project memory.
- Scheduling and automation.
- Evidence-based progress tracking.
- Supervised AI-assisted decision-making.

The product must be reliable, extensible, visually excellent, and practical for daily use.

---

# 1. FIRST: UNDERSTAND THE EXISTING ENVIRONMENT

Do not immediately start writing code.

Perform a thorough reconnaissance of the existing development environment.

## Project location

`D:/spideyy/Software Development/project-os`

## Existing developer environment

Inspect:

- `D:/spideyy/Software Development/CLAUDE.md`
- `D:/spideyy/Software Development/.claude/`
- Project-level CLAUDE.md files.
- Global and project-level rules.
- Installed skills.
- Available agents.
- Installed plugins and MCP integrations.
- Existing developer tooling and scripts.
- Existing project files and Git state.

Do not assume a skill or agent exists simply because its name appears in this prompt.

Discover the actual installed capabilities and use them appropriately.

## Existing projects that must be preserved

The parent directory contains other projects, including:

- `hab`
- `limra`
- `system-command-center`

There is an existing System Command Center application using a Tauri 2, Rust, React, TypeScript, Vite, Tailwind, and SQLite architecture.

You may inspect its architecture and reusable patterns for reference.

**STRICT RULES:**

1. Never modify, delete, rename, or overwrite sibling projects.
2. Never modify the parent CLAUDE.md or global developer configuration.
3. Never assume existing files are disposable.
4. Inspect the current Project OS scaffold before changing it.
5. Identify incomplete, broken, or duplicated implementations.
6. Reuse sound existing work.
7. Replace incomplete components only when justified and safely scoped.
8. Preserve existing Git history and user data.
9. Never run destructive cleanup commands without explicit approval.

The existing Project OS directory may contain an incomplete scaffold. Treat it as existing user work, not as disposable boilerplate.

Produce a concise reconnaissance report before implementation.

---

# 2. USE MY EXISTING CLAUDE CODE DEVELOPER SETUP

I have an established Claude Code environment with reusable skills, agents, rules, and integrations.

Inspect the available capabilities first.

Select the appropriate tools for each stage.

Potentially relevant skills include:

| Capability | Appropriate use |
|---|---|
| Superpowers | Structured engineering, debugging, planning, implementation, and review |
| GSD | Project planning and staged execution |
| Planning with Files | Persistent plans, findings, and progress |
| UI UX Pro Max | Interface design and UX standards |
| Taste | Visual quality and design refinement |
| Impeccable | UI critique, refinement, and polish |
| Context7 | Current framework and library documentation |
| Playwright | Browser automation and end-to-end testing |

These are examples, not guaranteed installed capabilities.

Use the actual installed equivalents when available.

## Skill usage requirements

- Inspect skill instructions before invoking a skill.
- Use design skills for design work, not indiscriminately.
- Use testing skills for verification.
- Use planning skills to maintain persistent implementation plans.
- Use code-review capabilities before completing major stages.
- Use Context7 or equivalent documentation retrieval for current technical APIs.
- Use parallel agents when tasks are genuinely independent.
- Avoid creating unnecessary agents for simple tasks.
- Do not blindly install additional tools or dependencies.

I want my existing developer setup to be leveraged rather than bypassed.

---

# 3. PRODUCT IDENTITY

**Name:** Project OS

**Product category:** Personal Engineering Operating System

**Primary user:** A developer managing multiple software projects, experiments, business applications, learning projects, and AI-assisted development workflows.

## Core product philosophy

Project OS should answer these questions immediately:

1. What am I building?
2. What is currently happening across my projects?
3. What should I work on next?
4. What is blocked or at risk?
5. What has actually been completed?
6. What is Claude Code currently doing?
7. How much time am I spending?
8. What decisions have I made?
9. What context will I need when I return to a project?
10. What can safely be automated?

The application should connect intentions with actual engineering activity.

A task marked complete is not automatically proof that its implementation works.

A Claude-generated summary is not automatically verified project knowledge.

An active project is not necessarily a healthy project.

Build around these distinctions.

---

# 4. PRODUCT ARCHITECTURE

Organize the application around these major modules.

## Module A — Engineering Command Center

This is the primary home dashboard.

It must combine four perspectives.

### Portfolio overview

Display:

- Total projects.
- Active projects.
- Paused projects.
- Completed projects.
- Projects at risk.
- Upcoming milestones.
- Overdue milestones.
- Overall portfolio health.

### Daily execution

Display:

- Today's tasks.
- Highest-priority tasks.
- Upcoming deadlines.
- Blocked tasks.
- Next recommended actions.
- Planned versus actual working time.
- Current focus project.

### Live engineering activity

Display:

- Active Claude Code sessions.
- Running agent jobs.
- Recent Git commits.
- Branch activity.
- Build and test results.
- Deployment activity.
- Recently modified projects.
- Recent automation executions.

Only show information that can actually be obtained and verified. Do not create fake live indicators.

### Engineering intelligence

Display:

- Stalled projects.
- Emerging risks.
- Workload imbalance.
- Repeated blockers.
- Projects without recent activity.
- Potentially outdated roadmaps.
- Recommended priorities.

### Dashboard customization

Allow users to:

- Rearrange widgets.
- Hide widgets.
- Resize supported sections.
- Filter by workspace.
- Filter by project.
- Change time ranges.
- Save dashboard preferences.

Avoid overcrowding.

The interface must communicate important information through hierarchy rather than displaying everything simultaneously.

---

## Module B — Workspace and Project Portfolio

Implement a flexible hybrid organizational model.

Hierarchy:

`Workspace → Optional Domain/Group → Projects`

Projects can also be related through tags and relationships.

A project must never be duplicated merely because it belongs to multiple categories.

### Workspace examples

- Personal
- Business
- Learning
- Experiments

These should be user-configurable.

### Project creation

Support two methods:

**1. Manual creation**

Allow users to create a project with:

- Name.
- Description.
- Project type.
- Workspace.
- Optional domain/group.
- Tags.
- Priority.
- Status.
- Start date.
- Target date.
- Repository location.
- GitHub URL.
- Deployment URL.
- Technology stack.

**2. Automatic repository discovery**

Allow the user to select directories to scan.

Detect likely repositories using markers such as:

- `.git`
- `package.json`
- `Cargo.toml`
- `pom.xml`
- `pyproject.toml`
- `requirements.txt`
- `go.mod`
- Other relevant project configuration files.

The discovery process must:

- Present discovered repositories as candidates.
- Show detected project information.
- Identify duplicate paths.
- Identify possible existing project matches.
- Allow approval, rejection, merging, and reassignment.
- Support rescanning.
- Record scan history.

Never automatically register every folder.

Never modify discovered repositories.

Never scan outside user-approved roots.

Exclude unnecessary directories such as:

- `node_modules`
- Build outputs.
- Cache directories.
- Generated dependency folders.
- Internal Git objects.

Make exclusions configurable.

---

## Module C — Adaptive Project Planning

Do not force every project into one universal lifecycle.

Use an adaptive planning engine.

When creating a project, recommend a roadmap based on:

- Project type.
- Complexity.
- Scope.
- Technology stack.
- Dependencies.
- Project objectives.

Possible project types include:

- Web application.
- Desktop application.
- Mobile application.
- API/backend.
- AI/ML project.
- Research project.
- Automation.
- Business software.
- Learning project.
- Experiment.

For example, a web application might receive:

1. Discovery.
2. Requirements.
3. Architecture.
4. Design.
5. Development.
6. Testing.
7. Deployment.
8. Maintenance.

An experiment might receive:

1. Hypothesis.
2. Prototype.
3. Experiment.
4. Evaluation.
5. Decision.

These are suggestions, not mandatory templates.

The user must be able to:

- Approve the suggested roadmap.
- Modify phases.
- Add or remove phases.
- Reorder phases.
- Add milestones.
- Create dependencies.
- Change the roadmap as the project evolves.

### Planning hierarchy

`Project → Phases → Milestones → Tasks → Subtasks`

Support:

- Task dependencies.
- Parent-child tasks.
- Priority.
- Status.
- Due dates.
- Estimated duration.
- Actual duration.
- Assignee or agent assignment.
- Blocker information.
- Evidence attachments.
- Completion history.

Avoid unnecessary complexity in small projects.

---

## Module D — Task and Execution Management

Implement a practical task management system.

Task statuses should include:

- Backlog.
- Ready.
- In progress.
- Blocked.
- Awaiting approval.
- Completed.
- Cancelled.

Support multiple views:

- List.
- Kanban.
- Calendar.
- Timeline.
- Project roadmap.

### Intelligent task recommendations

Recommend the next task using:

- Priority.
- Dependencies.
- Deadline proximity.
- Blockers.
- Project importance.
- Available time.
- Current workload.

Recommendations must include an explanation.

Never silently reorganize the user's roadmap.

Suggested changes require approval.

### Progress calculation

Use transparent progress calculations.

- Completed tasks count toward progress.
- Cancelled tasks are excluded.
- Blocked tasks remain incomplete.
- Parent tasks with subtasks must not cause double-counting.
- Phase progress should be calculated from eligible work.
- Project progress should use configurable phase weights, with equal weights as the default.

Phase and project completion require explicit user confirmation.

Do not confuse activity with completion.

---

## Module E — Claude Code Integration

This is a major differentiator.

Implement integration progressively.

### Level 1: Observe

Discover and display:

- Claude Code sessions.
- Session identifiers.
- Associated project.
- Working directory.
- Start and end times.
- Session status where available.
- Session history.
- Session summaries.
- Recent activity.

Support session-to-project matching.

A session may involve multiple projects, so do not assume a strict one-session-to-one-project relationship.

Use explicit user confirmation when matching is uncertain.

### Level 2: Assist

Support:

- Opening Claude Code in a selected project.
- Launching a new session.
- Resuming a previous session when supported.
- Passing a prepared prompt.
- Copying project context into a new session.
- Opening the relevant working directory.
- Viewing execution history.

Respect Windows process and terminal constraints.

Do not pretend to control a Claude Code session if the required integration is unavailable.

### Level 3: Orchestrate

Introduce:

- Scheduled Claude prompts.
- Recurring project workflows.
- Agent assignments.
- Background execution.
- Execution monitoring.
- Approval requests.
- Result summaries.
- Error reporting.
- Retry controls.

Each automation should record:

- Project.
- Working directory.
- Prompt.
- Scheduled time.
- Recurrence.
- Execution status.
- Start time.
- End time.
- Duration.
- Output.
- Errors.
- Approval requirements.

### Scheduling reliability

Scheduled jobs must survive:

- Application restarts.
- Windows restarts where configured.
- Browser refreshes.
- Temporary failures.

Do not implement important scheduled work using browser-only timers.

Evaluate Windows Task Scheduler or a persistent background service.

Choose the simplest reliable architecture and document its trade-offs.

### Execution lifecycle

`Draft → Scheduled → Executing → Awaiting Approval → Completed / Failed`

Support cancellation, retry, and audit history.

---

## Module F — Integrated Engineering Calendar

Create one integrated calendar with separate filters and views.

### Calendar categories

1. Project deadlines.
2. Milestones.
3. Task due dates.
4. Planned work sessions.
5. Actual work sessions.
6. Claude Code scheduled prompts.
7. Recurring automations.
8. Reminders.

### Time-blocking

Allow users to:

- Allocate time to projects.
- Allocate time to individual tasks.
- Set planned duration.
- Record actual duration.
- Compare planned versus actual work.
- Identify scheduling conflicts.

Do not fabricate actual time spent.

Distinguish manually recorded time from automatically detected activity.

---

## Module G — Living Project Intelligence

Each project should maintain an evolving engineering knowledge base.

Capture and organize:

### Technical knowledge

- Architecture.
- Technology stack.
- APIs.
- Database schemas.
- Important components.
- Environment configuration.
- Deployment configuration.

### Development knowledge

- Claude Code session summaries.
- Major code changes.
- Technical decisions.
- Lessons learned.
- Bugs.
- Solutions.
- Recurring problems.
- Technical debt.

### Operational knowledge

- Deployment history.
- Build failures.
- Test results.
- Important environment dependencies.
- Known limitations.

### Decision records

Every important decision should include:

- Decision title.
- Context.
- Options considered.
- Selected approach.
- Reasoning.
- Date.
- Related tasks or milestones.

### Knowledge reliability

Distinguish:

- Verified facts.
- Inferred information.
- Unverified claims.
- Outdated information.

Store provenance wherever possible:

- Source.
- Timestamp.
- Related session.
- Related commit.
- Confidence.
- Verification status.

Provide mechanisms to correct or supersede outdated knowledge.

Do not automatically treat an LLM-generated statement as authoritative.

---

## Module H — Evidence-Based Development Tracking

This is a core product capability.

Combine multiple sources:

- Git activity.
- Claude Code sessions.
- Terminal activity where available.
- Build results.
- Test results.
- Deployment events.
- Manual updates.

Track actual evidence, not merely task status.

### Evidence classifications

**Verified** — Supported by observable evidence (a commit exists, a build completed, a test suite passed, a deployment was confirmed).

**Inferred** — The available evidence suggests an event occurred, but it is not conclusive.

**Unverified** — A user or agent claimed something without sufficient supporting evidence.

### Progress updates

When the system detects possible task completion:

1. Identify the related task.
2. Collect relevant evidence.
3. Estimate confidence.
4. Explain the proposed update.
5. Request approval when necessary.
6. Record the decision.

Never silently mark important work complete based only on an AI-generated statement.

Create an audit trail for all automatic and manual updates.

---

## Module I — Composite Project Health

Build a transparent project health system combining three dimensions.

### Delivery health
- Progress versus expected progress.
- Deadline risk.
- Overdue tasks.
- Milestone status.
- Dependency delays.

### Engineering health
- Build stability.
- Test results.
- Bugs.
- Technical debt.
- Deployment reliability.

### Execution health
- Recent activity.
- Blocked tasks.
- Workload.
- Inactivity.
- Execution consistency.

Calculate a composite score using documented, configurable weights.

Do not invent engineering metrics when data is unavailable. Missing information must be represented as unknown, not as healthy.

Every health score must explain: what influenced it, which evidence supports it, which metrics are missing, and what actions could improve it.

Use clear statuses: Healthy, Attention needed, At risk, Critical, Insufficient data. Avoid arbitrary red/green indicators without explanation.

---

## Module J — Supervised Automation and AI Intelligence

Project OS should behave as a supervised engineering assistant.

It may automatically: detect stalled projects, identify risks, detect blockers, recommend priorities, summarize activity, identify repeated problems, suggest task updates based on evidence, generate project reports. It may execute configured low-risk actions within explicit permissions.

It must request approval before: destructive operations, deleting or overwriting project data, changing important roadmaps, changing significant project settings, running high-impact commands, modifying production infrastructure, or other sensitive actions.

### Permission system
Design a configurable permission model: Read-only, Suggest only, Execute approved actions, Execute authorized low-risk actions, Require approval for sensitive actions.

All automation must have: audit history, execution logs, failure handling, cancellation, approval history, rollback strategy where feasible.

Never silently perform destructive operations.

---

# 5. APPLICATION ARCHITECTURE

Use the existing System Command Center architecture as a reference where appropriate.

Preferred initial stack:

| Layer | Technology |
|---|---|
| Desktop application | Tauri 2 |
| Backend | Rust |
| Frontend | React + TypeScript |
| Build tooling | Vite |
| Styling | Tailwind CSS |
| Database | SQLite |
| Database access | Rust SQLite integration |
| UI components | A consistent, accessible component system |
| Charts | A suitable React charting library |
| Testing | Rust tests, frontend tests, Playwright |

You may recommend architectural changes if reconnaissance demonstrates a strong reason. Do not introduce unnecessary services or infrastructure.

## Architecture principles
Local-first. Modular. Maintainable. Type-safe. Secure. Testable. Extensible. Resilient to restarts. Clear separation of frontend, backend, database, and integrations.

Keep business logic out of UI components. Use a service-oriented backend structure. Define clear interfaces for integrations so Claude Code, Git, schedulers, and future tools can evolve independently. Use database migrations. Design the data model before implementing complex screens. Avoid giant components, tightly coupled modules, and unnecessary abstractions.

---

# 6. DATA MODEL

Design a normalized and extensible relational data model. Consider these entities.

### Core organization
Workspace, Domain, Project, ProjectGroup, ProjectTag, Tag, ProjectRelationship, ProjectLocation, ProjectLink

### Planning
Phase, Milestone, Task, TaskDependency, TaskEvidence, WorkSession

### Development activity
GitRepository, GitEvent, ClaudeSession, SessionProjectLink, SessionSummary, BuildEvent, TestEvent, DeploymentEvent, ActivityEvent

### Engineering knowledge
ProjectMemory, TechnicalDecision, ArchitectureRecord, KnowledgeSource, KnowledgeRevision, TechnicalDebt, KnownIssue

### Scheduling
CalendarEvent, ScheduledJob, JobExecution, RecurrenceRule, Reminder

### Automation
AgentAssignment, ApprovalRequest, PermissionPolicy, AutomationExecution, AuditLog

This is a candidate domain model, not a command to create every table immediately. Validate relationships, cardinality, data ownership, and future extensibility. Avoid premature implementation of future modules. Create migrations and document the schema.

---

# 7. USER EXPERIENCE AND VISUAL DESIGN

The product must look and feel like a premium engineering workstation. Do not create a generic admin dashboard.

Avoid: generic SaaS templates, excessive rounded cards, random gradients, unnecessary glassmorphism, oversized headings, excessive empty space, tiny unreadable labels, low-contrast text, inconsistent spacing, decorative charts without meaning, repeated dashboard widgets, placeholder content disguised as real functionality.

## Design direction
Refined engineering-focused interface: strong information hierarchy, dense but readable layouts, consistent spacing, clear typography, restrained color usage, excellent dark mode, optional light mode, subtle motion, purposeful visual feedback, responsive layouts. The design should feel like a serious developer tool rather than a consumer productivity application.

## Navigation
Evaluate a persistent sidebar with: Command Center, Projects, My Tasks, Calendar, Claude Code, Automations, Knowledge, Analytics, Settings. The sidebar should support workspace switching and project context.

## Project detail interface
Meaningful sections: Overview, Roadmap, Tasks, Calendar, Sessions, Activity, Memory, Files and links, Settings. Use contextual navigation rather than placing every detail on one screen.

## Design implementation requirements
Before implementing the interface: establish design tokens, define typography, spacing, component patterns, interaction states, empty states, loading states, error states, responsive behavior. Use installed design skills where available. Critique the finished interface before calling a stage complete.

---

# 8. RELIABILITY, SECURITY, AND DATA INTEGRITY

Treat data integrity as a first-class feature. Implement: database transactions, schema migrations, input validation, error boundaries, structured logging, safe filesystem access, permission checks, secure process execution, backup and restore, recovery after unexpected shutdown, audit logging, application health checks.

Never store secrets in plaintext. Do not expose API keys in frontend code or logs. Do not execute arbitrary shell commands from untrusted AI-generated text. Validate working directories before launching processes. Restrict filesystem scanning to approved directories. Provide clear feedback when an integration is unavailable. Do not simulate successful integrations.

---

# 9. IMPLEMENTATION STRATEGY

Do not attempt to build the entire vision in one enormous implementation pass. Build a coherent product incrementally.

First, produce: environment reconnaissance, existing scaffold assessment, product architecture, database design, integration architecture, UI design system, implementation roadmap, testing strategy, risk register.

Maintain persistent project documentation. Use a structure similar to:

`project-os/` → `CLAUDE.md`, `README.md`, `docs/`, `plans/`, `findings.md`, `progress.md`, `src/`, `src-tauri/`, `tests/`

Adapt this structure to the existing scaffold rather than blindly duplicating it.

## Stage 1 — Foundation and Portfolio
Build a genuinely usable application. Scope: application shell, navigation, design system, SQLite database, migrations, workspace management, manual project creation, project portfolio, directory discovery, candidate approval workflow, project details, basic tasks, adaptive roadmap foundation, search, persistent settings, activity history, dashboard foundation.

Acceptance criteria: application launches reliably; user can create and edit projects; user can organize projects; user can scan approved directories; user can approve discovered repositories; data persists after restarts; existing repositories remain untouched; no fake project information is shown; core workflows have tests.

## Stage 2 — Planning and Execution
Adaptive roadmaps, phases and milestones, task dependencies, Kanban, list and calendar views, task prioritization, work sessions, progress calculations, project health foundation, dashboard customization.

## Stage 3 — Engineering Activity and Claude Integration
Git integration, Claude Code session discovery, session-to-project matching, session summaries, development activity timeline, evidence-based task tracking, build and test activity where integration is available, launch and resume workflows.

## Stage 4 — Project Intelligence
Living project memory, technical decisions, architecture records, knowledge provenance, technical debt, project reports, composite health, intelligent recommendations.

## Stage 5 — Calendar and Automation
Integrated calendar, time-blocking, scheduled Claude prompts, persistent job execution, agent assignments, approval workflows, automation audit history, configurable permission policies.

These stages may be refined after architectural reconnaissance. Do not sacrifice architectural quality just to follow the original sequence.

---

# 10. TESTING AND ACCEPTANCE

Every stage must be tested before moving forward.

**Frontend:** component tests, interaction tests, form validation, state management, error states, responsive layouts.
**Backend:** unit tests, database tests, migration tests, filesystem scanning tests, permission tests, process execution tests.
**Integration:** frontend/backend communication, database persistence, Git discovery, Claude integration where available, scheduler persistence, recovery after restart.
**End-to-end:** use Playwright where appropriate. Test realistic workflows: create a workspace, create a project, scan a directory, approve a discovered repository, create a roadmap, add tasks, complete a task, review project progress, restart the application, verify that all data persists.

Never claim that a feature works without testing it. Report: what was implemented, what was tested, what passed, what failed, what remains incomplete, known limitations.

---

# 11. ENGINEERING WORKFLOW RULES

Follow this process: **Reconnaissance → Planning → Architecture → Implementation → Testing → Review → Refinement**

For every major stage: update the implementation plan, identify dependencies, identify risks, implement a coherent vertical slice, run tests, review the code, review the UI, fix critical issues, update documentation, record progress.

Use small, understandable implementation steps. Do not produce large amounts of unverified code. Do not skip tests because the UI looks complete. Do not leave broken placeholder buttons. Do not use mock data in production screens unless clearly identified as demo data. Do not build a feature that only looks functional.

When a capability depends on an external integration, implement a clear interface and honest unavailable state until the integration is connected.

When encountering ambiguity, make a sensible architectural decision and document it. (Overnight: NEVER block on a question — decide and document.)

Implementation-first development with clear checkpoints is preferred.

---

# 12. DEFINITION OF DONE

Project OS is successful when it becomes a daily engineering command center: open it and immediately understand the complete project portfolio, what needs attention, what to work on next, what is currently happening, what Claude Code has been doing, what has actually been completed, what remains blocked, what decisions have been made, what knowledge is available, and what can be automated safely.

The application should preserve context between development sessions and help manage multiple projects without manually reconstructing their status. It should gradually become more intelligent as it gathers verified engineering evidence.

**The ultimate principle: Project OS should connect what I plan to build, what I actually build, what my tools execute, and what I learn along the way.**

---

# YOUR FIRST ACTION

**PHASE 0 — RECONNAISSANCE AND ARCHITECTURE**

1. Inspect the entire existing Project OS directory.
2. Inspect the existing developer environment and instructions.
3. Discover available skills, agents, plugins, and integrations.
4. Inspect System Command Center strictly as an architectural reference (READ ONLY).
5. Identify existing code worth preserving.
6. Identify incomplete or broken components.
7. Recommend the architecture.
8. Design the initial database schema.
9. Produce a staged implementation plan.
10. Write the findings, architectural decisions, risks, and proposed Stage 1 scope into `findings.md` / `plans/` / `docs/`.

Then proceed with **Stage 1** (do not block on questions — this is an unsupervised overnight run). Keep `progress.md` continuously updated, and finish with a `## MORNING SUMMARY` at the top of `progress.md`.

**Build a reliable engineering product, not a visually impressive collection of unfinished features.**
