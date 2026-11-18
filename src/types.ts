export type ProjectStatus = "planning" | "active" | "paused" | "completed" | "archived";
export type Priority = "low" | "medium" | "high" | "critical";
export type ProjectType = "web" | "desktop" | "mobile" | "api" | "ai" | "research" | "automation" | "business" | "learning" | "experiment" | "other";
export type TaskStatus = "backlog" | "ready" | "in_progress" | "blocked" | "awaiting_approval" | "completed" | "cancelled";

export interface Workspace { id: string; name: string; color: string; projectCount: number }
export interface Domain { id: string; workspaceId: string; name: string }

export interface Project {
  id: string; name: string; description: string; status: ProjectStatus; priority: Priority;
  projectType: ProjectType; techStack: string; workspaceId: string | null; domainId: string | null; tags: string[];
  startDate: string | null; targetDate: string | null; primaryPath: string | null;
  githubUrl: string | null; liveUrl: string | null; createdAt: number; updatedAt: number;
}
export interface ProjectInput {
  name: string; description: string; status: ProjectStatus; priority: Priority;
  projectType: ProjectType; techStack: string; workspaceId: string | null; domainId: string | null; tags: string[];
  startDate: string | null; targetDate: string | null; path: string | null;
  githubUrl: string | null; liveUrl: string | null;
  /** Create `path` when it does not exist yet. */
  createFolder?: boolean;
}
/** The automatic drive scan: whether it is running, when it last finished, and what it could not cover. */
export interface InboxStatus { scanning: boolean; lastScan: number | null; lastDuration: number | null; note: string; roots: string[]; drives: boolean }
export interface Candidate {
  path: string; name: string; markers: string[]; language: string; gitRemote: string | null;
  lastModified: number | null; alreadyTracked: boolean; ignored: boolean; possibleMatch: string | null;
}
/** What a scan found plus what it left out: `stoppedAt` = result limit hit, `tooDeep` = folders below `depthLimit` not opened, `missing` = approved folders that no longer exist. */
export interface ScanReport { candidates: Candidate[]; stoppedAt: number | null; depthLimit: number; tooDeep: string[]; missing: string[] }
export interface ScanRoot { id: number; path: string; createdAt: number }
export interface ScanHistory { id: number; rootPath: string; found: number; newCandidates: number; scannedAt: number }
export interface DashboardStats {
  total: number; active: number; paused: number; completed: number;
  openTasks: number; blockedTasks: number; overdueTasks: number; recentlyUpdated: Project[];
}
export interface ProjectEvent { id: number; projectId: string; eventType: string; message: string; createdAt: number }
export interface SearchHit { kind: "project" | "task" | "note" | "personal" | "job"; id: string; projectId: string; title: string; subtitle: string }

export interface Phase { id: string; projectId: string; name: string; position: number; weight: number }
export interface Task {
  id: string; projectId: string; phaseId: string | null; parentId: string | null; milestoneId: string | null; title: string; description: string;
  status: TaskStatus; priority: Priority; dueDate: string | null; estimateMinutes: number | null; actualMinutes: number | null;
  assignee: string | null; blocker: string; dependsOn: string[]; weight: number;
  createdAt: number; updatedAt: number; completedAt: number | null;
}
export interface TaskInput {
  projectId: string; phaseId: string | null; parentId: string | null; milestoneId: string | null; title: string; description: string;
  status: TaskStatus; priority: Priority; dueDate: string | null; estimateMinutes: number | null; actualMinutes: number | null;
  assignee: string | null; blocker: string;
}
export interface TaskHistory { id: number; taskId: string; fromStatus: string | null; toStatus: TaskStatus; changedAt: number }
export interface Milestone { id: string; projectId: string; phaseId: string | null; title: string; dueDate: string | null; completedAt: number | null; createdAt: number; weight: number }
export interface WorkSession { id: number; projectId: string; taskId: string | null; kind: "planned" | "actual"; source: string; day: string; minutes: number; note: string; createdAt: number }
export interface WorkSessionInput { projectId: string; taskId: string | null; kind: "planned" | "actual"; day: string; minutes: number; note: string }
export interface TimeSummary { plannedMinutes: number; actualMinutes: number }
export interface Recommendation { task: Task; projectName: string; score: number; reasons: string[] }
export interface PhaseProgress { phaseId: string | null; completed: number; eligible: number; percent: number | null }
export interface Progress {
  percent: number | null; completed: number; eligible: number; phases: PhaseProgress[];
  taskPercent: number | null; milestonePercent: number | null; milestonesDone: number; milestonesTotal: number;
  taskWeight: number; automatic: number | null; overridePercent: number | null; explanation: string[];
}

export interface GitCommit { hash: string; author: string; committedAt: number; subject: string }
export interface GitStatus { available: boolean; reason: string; branch: string | null; uncommitted: number; branches: [string, number][]; imported: number }
export interface EngEvent { id: number; projectId: string; kind: "build" | "test" | "deploy"; status: "passed" | "failed"; note: string; source: string; occurredAt: number }
export type Classification = "verified" | "inferred" | "unverified";
export interface Evidence { id: number; taskId: string; kind: string; reference: string; note: string; classification: Classification; createdAt: number }
export interface EvidenceSuggestion { taskId: string; taskTitle: string; taskStatus: string; kind: string; reference: string; detail: string; classification: Classification; reason: string }
export interface TimelineItem { kind: string; title: string; detail: string; at: number }
export interface SessionLink { projectId: string; status: "confirmed" | "suggested" | "rejected"; method: string }
export interface Session { id: string; cwd: string | null; startedAt: number | null; endedAt: number | null; userMessages: number; firstPrompt: string; summary: string; fileMtime: number; links: SessionLink[] }
export interface DiscoveryResult { available: boolean; reason: string; root: string; scanned: number; updated: number }

export type Reliability = "verified" | "inferred" | "unverified" | "outdated";
export interface Knowledge { id: string; projectId: string; kind: string; title: string; body: string; reliability: Reliability; source: string; sourceRef: string; confidence: number | null; supersededBy: string | null; createdAt: number; updatedAt: number }
export interface KnowledgeInput { projectId: string; kind: string; title: string; body: string; reliability: Reliability; source: string; sourceRef: string; confidence: number | null }
export interface Revision { id: number; title: string; body: string; reliability: string; changedAt: number }
export interface Decision { id: string; projectId: string; title: string; context: string; options: string; selected: string; reasoning: string; decidedOn: string; relatedTaskId: string | null; relatedMilestoneId: string | null; status: "accepted" | "superseded"; supersededBy: string | null; createdAt: number }
export interface DecisionInput { projectId: string; title: string; context: string; options: string; selected: string; reasoning: string; decidedOn: string; relatedTaskId: string | null; relatedMilestoneId: string | null; supersedes: string | null }
export interface Debt { id: number; projectId: string; kind: string; title: string; detail: string; severity: "low" | "medium" | "high"; status: "open" | "resolved"; createdAt: number; resolvedAt: number | null }
export interface Factor { label: string; impact: number; evidence: string }
export interface Dimension { name: string; weight: number; score: number | null; factors: Factor[]; missing: string[] }
export type HealthStatus = "healthy" | "attention" | "at_risk" | "critical" | "insufficient_data" | "not_active";
export interface Health { projectId: string; status: HealthStatus; score: number | null; dimensions: Dimension[]; suggestions: string[] }
export interface Insight { kind: string; severity: "low" | "medium" | "high"; projectId: string | null; title: string; explanation: string }

export type Policy = "read_only" | "suggest_only" | "execute_approved" | "execute_low_risk";
export interface Job { id: string; projectId: string; taskId: string | null; name: string; prompt: string; schedule: "manual" | "once" | "daily" | "weekly"; runDay: string | null; runTime: string | null; weekday: number | null; permissionMode: "plan" | "acceptEdits"; requiresApproval: boolean; status: "draft" | "scheduled" | "paused"; osTask: string | null; createdAt: number; updatedAt: number; sessionId: string | null; maxRetries: number; repoPath: string | null }
export interface JobInput { projectId: string; taskId: string | null; name: string; prompt: string; schedule: Job["schedule"]; runDay: string | null; runTime: string | null; weekday: number | null; permissionMode: Job["permissionMode"]; requiresApproval: boolean; sessionId: string | null; maxRetries: number; repoPath?: string | null }
export interface Execution { id: number; jobId: string; status: "pending_approval" | "executing" | "awaiting_approval" | "completed" | "failed" | "cancelled" | "rejected"; trigger: string; attempt: number; pid: number | null; startedAt: number | null; endedAt: number | null; exitCode: number | null; output: string; error: string; createdAt: number; sessionUsed: string | null }
export interface Approval { id: number; kind: "run_job" | "job_result"; executionId: number; projectId: string | null; summary: string; status: "pending" | "approved" | "rejected"; note: string; createdAt: number; decidedAt: number | null }
export interface AuditEntry { id: number; actor: string; action: string; target: string; detail: string; createdAt: number }
export interface Block { id: number; projectId: string; taskId: string | null; day: string; startTime: string | null; minutes: number; kind: "planned" | "actual"; note: string }
export interface Conflict { day: string; a: number; b: number; overlapMinutes: number }
export interface Reminder { id: number; projectId: string | null; title: string; day: string; time: string | null; done: boolean; createdAt: number }

// ---------- v2 ----------
export interface TermInfo { id: string; projectId: string | null; kind: "shell" | "claude" | "preview"; title: string; cwd: string; pid: number | null; running: boolean; exitCode: number | null; startedAt: number }
export interface FileChange { path: string; origPath: string | null; index: string; worktree: string; conflict: boolean }
export interface RepoStatus { branch: string | null; upstream: string | null; ahead: number; behind: number; files: FileChange[]; remotes: [string, string][]; lastCommit: [string, string, number] | null; merging: boolean }
export interface OpResult { ok: boolean; output: string }
export interface Branch { name: string; remote: boolean; upstream: string; committedAt: number; current: boolean }
export interface LogEntry { hash: string; author: string; at: number; subject: string; refs: string }
export interface HistoryEntry extends LogEntry { files: number; insertions: number; deletions: number }
export interface CommitFile { path: string; insertions: number | null; deletions: number | null }
export interface CommitDetail { hash: string; author: string; email: string; authoredAt: number; committedAt: number; parents: string[]; message: string; files: CommitFile[] }
export interface RunConfigInput { name: string; program: string; args: string[]; cwd: string; env: [string, string][]; port: number | null; healthUrl: string | null; previewUrl: string | null }
export interface RunConfig extends RunConfigInput { id: string; projectId: string; approved: boolean }
export interface Capture {
  id: string; projectId: string; capturedAt: number; projectType: string; captureType: string; sourceApplication: string;
  sourceDescription: string; filePath: string | null; thumbnailPath: string | null; isValid: boolean; error: string | null; trigger: string;
}
export interface ProjectSummary {
  projectId: string; lastActivity: number | null; lastActivityKind: string | null; folderExists: boolean; branch: string | null; progress: number | null;
  claudeLast: number | null; claudeSummary: string | null; claudeActive: boolean; lastCommit: number | null; lastCaptureOk: boolean | null;
}
export interface HistoryItem { at: number; end: number | null; kind: "claude" | "commit" | "prompt" | "terminal" | "task" | "project"; title: string; detail: string; projectId: string | null; projectName: string | null; ongoing: boolean }
export interface ToolCheck { found: boolean; path: string | null; version: string | null; error: string | null }
export interface Diagnostics {
  appVersion: string; dbPath: string; dbBytes: number; schemaVersion: number; schemaExpected: number; integrity: string;
  claude: ToolCheck; claudeCredentials: boolean; git: ToolCheck; gitUser: string | null; gitEmail: string | null; sshPublicKeys: string[];
  scheduledJobs: number; registeredTasks: number | null; runningRuns: number; waitingRuns: number; recoveredRuns: number;
  previewFiles: number; previewBytes: number; recentErrors: AuditEntry[];
}
export interface CaptureHints { url?: string; file?: string; windowTitle?: string }
export interface Tool { id: string; name: string; kind: "ide" | "terminal"; path: string }
export interface Agent { id: string; name: string; installed: boolean; path: string | null; integrated: boolean; capabilities: string[]; note: string }
export interface Note { id: string; title: string; body: string; folder: string; tags: string; pinned: boolean; projectId: string | null; createdAt: number; updatedAt: number; archived: boolean; posX: number | null; posY: number | null }
export interface NoteInput { title: string; body: string; folder: string; tags: string; pinned: boolean; projectId: string | null; archived?: boolean }
export type Recurrence = "none" | "daily" | "weekly" | "monthly";
export interface PersonalTask { id: number; title: string; priority: Priority; dueDate: string | null; labels: string; recurrence: Recurrence; done: boolean; completedAt: number | null }
export interface CalEvent { id: number; title: string; day: string; startTime: string | null; minutes: number; projectId: string | null; notes: string; recurrence: Recurrence }
export interface EventInput { title: string; day: string; startTime: string | null; minutes: number; projectId: string | null; notes: string; recurrence: Recurrence }
export interface AppNotification { id: number; category: string; title: string; body: string; target: string; priority: "low" | "normal" | "high"; read: boolean; createdAt: number }
export interface Timer { projectId: string; taskId: string | null; note: string; running: boolean; elapsedSeconds: number; startedAt: number }
export interface AnalyticsDay { day: string; tasksCompleted: number; tasksCreated: number; personalCompleted: number; commits: number; claudeSessions: number; terminalSessions: number; manualMinutes: number; measuredMinutes: number; jobsCompleted: number; jobsFailed: number }
export interface AnalyticsProject { projectId: string; name: string; commits: number; tasksCompleted: number; minutes: number; progress: number | null }
export interface Analytics { days: AnalyticsDay[]; projects: AnalyticsProject[]; approvalWaitMinutes: number | null; openTasks: number; overdueTasks: number; statusCounts: [string, number][]; provenance: [string, string][] }
