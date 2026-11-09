import type { Project, ProjectInput, TaskInput, TaskStatus } from "./types";

export const PROJECT_TYPES = ["web", "desktop", "mobile", "api", "ai", "research", "automation", "business", "learning", "experiment", "other"] as const;
export const TASK_STATUSES: { value: TaskStatus; label: string }[] = [
  { value: "backlog", label: "Backlog" }, { value: "ready", label: "Ready" }, { value: "in_progress", label: "In progress" },
  { value: "blocked", label: "Blocked" }, { value: "awaiting_approval", label: "Awaiting approval" },
  { value: "completed", label: "Completed" }, { value: "cancelled", label: "Cancelled" },
];

export const formatDate = (stamp: number) => new Date(stamp * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
export const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map(s => s[0]).join("").toUpperCase();
export const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
export const formatPercent = (p: number | null) => (p === null ? "No data" : `${Math.round(p)}%`);

export const emptyProjectInput = (workspaceId: string | null): ProjectInput => ({
  name: "", description: "", status: "active", priority: "medium", projectType: "other", techStack: "", workspaceId, domainId: null,
  tags: [], startDate: null, targetDate: null, path: null, githubUrl: null, liveUrl: null,
});

export const toInput = (p: Project): ProjectInput => ({
  name: p.name, description: p.description, status: p.status, priority: p.priority, projectType: p.projectType, techStack: p.techStack,
  workspaceId: p.workspaceId, domainId: p.domainId, tags: p.tags, startDate: p.startDate, targetDate: p.targetDate,
  path: p.primaryPath, githubUrl: p.githubUrl, liveUrl: p.liveUrl,
});

export const emptyTaskInput = (projectId: string, phaseId: string | null = null): TaskInput => ({
  projectId, phaseId, parentId: null, title: "", description: "", status: "backlog", priority: "medium", dueDate: null, estimateMinutes: null,
});

export const parseTags = (raw: string) =>
  [...new Set(raw.split(",").map(t => t.trim()).filter(Boolean))];

const isHttp = (v: string | null) => !v || /^(https?:\/\/\S+|git@\S+:\S+)$/.test(v.trim());

/** Mirrors backend validation so users get inline feedback; the backend remains the authority. */
export function validateProject(i: ProjectInput): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!i.name.trim()) errors.name = "Project name is required";
  else if (i.name.trim().length > 80) errors.name = "Keep the name under 80 characters";
  if (i.startDate && i.targetDate && i.targetDate < i.startDate) errors.targetDate = "Target date cannot be before the start date";
  if (!isHttp(i.githubUrl)) errors.githubUrl = "Use an http(s) URL";
  if (!isHttp(i.liveUrl)) errors.liveUrl = "Use an http(s) URL";
  if (i.tags.length > 20) errors.tags = "At most 20 tags";
  return errors;
}

export function validateTask(i: TaskInput): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!i.title.trim()) errors.title = "Task title is required";
  if (i.estimateMinutes !== null && (!Number.isInteger(i.estimateMinutes) || i.estimateMinutes < 0)) errors.estimate = "Use whole minutes";
  return errors;
}
