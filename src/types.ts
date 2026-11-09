export type ProjectStatus = "active" | "paused" | "completed" | "archived";
export type Priority = "low" | "medium" | "high" | "critical";

export interface Project {
  id: string; name: string; description: string; status: ProjectStatus; priority: Priority;
  startDate: string | null; targetDate: string | null; primaryPath: string | null;
  githubUrl: string | null; liveUrl: string | null; createdAt: number; updatedAt: number;
}
export interface ProjectInput {
  name: string; description: string; status: ProjectStatus; priority: Priority;
  startDate: string | null; targetDate: string | null; path: string | null;
  githubUrl: string | null; liveUrl: string | null;
}
export interface Candidate {
  path: string; name: string; markers: string[]; language: string; gitRemote: string | null;
  lastModified: number | null; alreadyTracked: boolean; ignored: boolean;
}
export interface DashboardStats {
  total: number; active: number; paused: number; completed: number; recentlyUpdated: Project[];
}
export interface ProjectEvent {
  id: number; projectId: string; eventType: string; message: string; createdAt: number;
}