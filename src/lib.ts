import type { Project, ProjectInput, Task, TaskInput, TaskStatus } from "./types";

export const PROJECT_TYPES = ["web", "desktop", "mobile", "api", "ai", "research", "automation", "business", "learning", "experiment", "other"] as const;
export const TASK_STATUSES: { value: TaskStatus; label: string }[] = [
  { value: "backlog", label: "Backlog" }, { value: "ready", label: "Ready" }, { value: "in_progress", label: "In progress" },
  { value: "blocked", label: "Blocked" }, { value: "awaiting_approval", label: "Awaiting approval" },
  { value: "completed", label: "Completed" }, { value: "cancelled", label: "Cancelled" },
];

export const formatDate = (stamp: number) => new Date(stamp * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
/** "09:15 AM · November 12, 2026" in the computer's local time zone (no zone suffix). */
export const stamp = (unix: number) => { const d = new Date(unix * 1000); return `${d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: true })} · ${d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}`; };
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
  projectId, phaseId, parentId: null, milestoneId: null, title: "", description: "", status: "backlog", priority: "medium", dueDate: null,
  estimateMinutes: null, actualMinutes: null, assignee: null, blocker: "",
});

export const toTaskInput = (t: Task): TaskInput => ({
  projectId: t.projectId, phaseId: t.phaseId, parentId: t.parentId, milestoneId: t.milestoneId, title: t.title, description: t.description,
  status: t.status, priority: t.priority, dueDate: t.dueDate, estimateMinutes: t.estimateMinutes, actualMinutes: t.actualMinutes,
  assignee: t.assignee, blocker: t.blocker,
});

export const statusLabel = (s: string) => TASK_STATUSES.find(x => x.value === s)?.label ?? s;
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Monday of the week containing `day` (YYYY-MM-DD). */
export function weekStart(day: string): string {
  const d = new Date(`${day}T00:00:00`);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return iso(d);
}

export function timeAgo(unix: number, now = Date.now() / 1000): string {
  const s = Math.max(0, Math.round(now - unix));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

export const HEALTH_LABEL: Record<string, string> = {
  healthy: "Healthy", attention: "Attention needed", at_risk: "At risk", critical: "Critical", insufficient_data: "Insufficient data", not_active: "Not active",
};

export const formatMinutes = (m: number) => (m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}`);

/** Calendar grid: 6 weeks starting on the Monday on/before the 1st of the month (month is 0-based). */
export function monthGrid(year: number, month: number): string[] {
  const first = new Date(year, month, 1);
  const start = new Date(year, month, 1 - ((first.getDay() + 6) % 7));
  return Array.from({ length: 42 }, (_, i) => iso(new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)));
}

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
  if (i.actualMinutes !== null && (!Number.isInteger(i.actualMinutes) || i.actualMinutes < 0)) errors.actual = "Use whole minutes";
  return errors;
}
