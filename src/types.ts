export type ProjectStatus = "active" | "paused" | "completed" | "archived";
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
}
export interface Candidate {
  path: string; name: string; markers: string[]; language: string; gitRemote: string | null;
  lastModified: number | null; alreadyTracked: boolean; ignored: boolean; possibleMatch: string | null;
}
export interface ScanRoot { id: number; path: string; createdAt: number }
export interface ScanHistory { id: number; rootPath: string; found: number; newCandidates: number; scannedAt: number }
export interface DashboardStats {
  total: number; active: number; paused: number; completed: number;
  openTasks: number; blockedTasks: number; overdueTasks: number; recentlyUpdated: Project[];
}
export interface ProjectEvent { id: number; projectId: string; eventType: string; message: string; createdAt: number }
export interface SearchHit { kind: "project" | "task"; id: string; projectId: string; title: string; subtitle: string }

export interface Phase { id: string; projectId: string; name: string; position: number; weight: number }
export interface Task {
  id: string; projectId: string; phaseId: string | null; parentId: string | null; milestoneId: string | null; title: string; description: string;
  status: TaskStatus; priority: Priority; dueDate: string | null; estimateMinutes: number | null; actualMinutes: number | null;
  assignee: string | null; blocker: string; dependsOn: string[];
  createdAt: number; updatedAt: number; completedAt: number | null;
}
export interface TaskInput {
  projectId: string; phaseId: string | null; parentId: string | null; milestoneId: string | null; title: string; description: string;
  status: TaskStatus; priority: Priority; dueDate: string | null; estimateMinutes: number | null; actualMinutes: number | null;
  assignee: string | null; blocker: string;
}
export interface TaskHistory { id: number; taskId: string; fromStatus: string | null; toStatus: TaskStatus; changedAt: number }
export interface Milestone { id: string; projectId: string; phaseId: string | null; title: string; dueDate: string | null; completedAt: number | null; createdAt: number }
export interface WorkSession { id: number; projectId: string; taskId: string | null; kind: "planned" | "actual"; source: string; day: string; minutes: number; note: string; createdAt: number }
export interface WorkSessionInput { projectId: string; taskId: string | null; kind: "planned" | "actual"; day: string; minutes: number; note: string }
export interface TimeSummary { plannedMinutes: number; actualMinutes: number }
export interface Recommendation { task: Task; projectName: string; score: number; reasons: string[] }
export interface PhaseProgress { phaseId: string | null; completed: number; eligible: number; percent: number | null }
export interface Progress { percent: number | null; completed: number; eligible: number; phases: PhaseProgress[] }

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
export interface Job { id: string; projectId: string; taskId: string | null; name: string; prompt: string; schedule: "manual" | "once" | "daily" | "weekly"; runDay: string | null; runTime: string | null; weekday: number | null; permissionMode: "plan" | "acceptEdits"; requiresApproval: boolean; status: "draft" | "scheduled" | "paused"; osTask: string | null; createdAt: number; updatedAt: number }
export interface JobInput { projectId: string; taskId: string | null; name: string; prompt: string; schedule: Job["schedule"]; runDay: string | null; runTime: string | null; weekday: number | null; permissionMode: Job["permissionMode"]; requiresApproval: boolean }
export interface Execution { id: number; jobId: string; status: "pending_approval" | "executing" | "awaiting_approval" | "completed" | "failed" | "cancelled" | "rejected"; trigger: string; attempt: number; pid: number | null; startedAt: number | null; endedAt: number | null; exitCode: number | null; output: string; error: string; createdAt: number }
export interface Approval { id: number; kind: "run_job" | "job_result"; executionId: number; projectId: string | null; summary: string; status: "pending" | "approved" | "rejected"; note: string; createdAt: number; decidedAt: number | null }
export interface AuditEntry { id: number; actor: string; action: string; target: string; detail: string; createdAt: number }
export interface Block { id: number; projectId: string; taskId: string | null; day: string; startTime: string | null; minutes: number; kind: "planned" | "actual"; note: string }
export interface Conflict { day: string; a: number; b: number; overlapMinutes: number }
export interface Reminder { id: number; projectId: string | null; title: string; day: string; time: string | null; done: boolean; createdAt: number }
