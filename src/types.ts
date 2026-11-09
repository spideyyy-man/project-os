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
  id: string; projectId: string; phaseId: string | null; parentId: string | null; title: string; description: string;
  status: TaskStatus; priority: Priority; dueDate: string | null; estimateMinutes: number | null;
  createdAt: number; updatedAt: number; completedAt: number | null;
}
export interface TaskInput {
  projectId: string; phaseId: string | null; parentId: string | null; title: string; description: string;
  status: TaskStatus; priority: Priority; dueDate: string | null; estimateMinutes: number | null;
}
export interface PhaseProgress { phaseId: string | null; completed: number; eligible: number; percent: number | null }
export interface Progress { percent: number | null; completed: number; eligible: number; phases: PhaseProgress[] }
