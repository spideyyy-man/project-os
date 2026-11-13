import type { Execution, Job } from "./types";

export type JobState = "scheduled" | "waiting" | "running" | "completed" | "failed" | "cancelled" | "paused" | "draft";
export const STATE_LABEL: Record<JobState, string> = { scheduled: "Scheduled", waiting: "Waiting", running: "Running", completed: "Completed", failed: "Failed", cancelled: "Cancelled", paused: "Paused", draft: "Draft" };
/** One visible state per job from its definition and its newest run (executions are newest first). */
export function jobState(j: Job, execs: Execution[]): JobState {
  const last = execs.find(x => x.jobId === j.id);
  if (last?.status === "executing") return "running";
  if (last && (last.status === "pending_approval" || last.status === "awaiting_approval")) return "waiting";
  if (j.status === "scheduled") return "scheduled";
  if (last?.status === "completed") return "completed";
  if (last?.status === "failed") return "failed";
  if (last && (last.status === "cancelled" || last.status === "rejected")) return "cancelled";
  return j.status === "paused" ? "paused" : "draft";
}
