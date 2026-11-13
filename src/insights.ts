// Pure aggregation for Analytics (tested). Input is the calendar's recorded history; nothing is estimated.
import type { HistoryItem } from "./types";
import { dayOfTs, isoOf } from "./calendarDays";

export interface DaySeries { days: string[]; commits: number[]; sessions: number[]; prompts: number[]; tasks: number[] }

/** The last `n` local days ending today, oldest first. */
export function lastDays(n: number, now = new Date()): string[] {
  return Array.from({ length: n }, (_, i) => isoOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() - (n - 1 - i))));
}

export function daySeries(items: HistoryItem[], days: string[]): DaySeries {
  const idx = new Map(days.map((d, i) => [d, i]));
  const z = () => days.map(() => 0);
  const s: DaySeries = { days, commits: z(), sessions: z(), prompts: z(), tasks: z() };
  for (const it of items) {
    const i = idx.get(dayOfTs(it.at)); if (i === undefined) continue;
    if (it.kind === "commit") s.commits[i]++; else if (it.kind === "claude") s.sessions[i]++; else if (it.kind === "prompt") s.prompts[i]++; else if (it.kind === "task") s.tasks[i]++;
  }
  return s;
}

export interface RepoActivity { project: string; commits: number; last: HistoryItem; perDay: number[] }
/** Commits per project (most first), with the newest commit and a per-day sparkline. */
export function repoActivity(items: HistoryItem[], days: string[]): RepoActivity[] {
  const idx = new Map(days.map((d, i) => [d, i]));
  const m = new Map<string, RepoActivity>();
  for (const it of items) {
    if (it.kind !== "commit" || !it.projectName) continue;
    const r = m.get(it.projectName) ?? { project: it.projectName, commits: 0, last: it, perDay: days.map(() => 0) };
    r.commits++; if (it.at > r.last.at) r.last = it;
    const i = idx.get(dayOfTs(it.at)); if (i !== undefined) r.perDay[i]++;
    m.set(it.projectName, r);
  }
  return [...m.values()].sort((a, b) => b.commits - a.commits || b.last.at - a.last.at);
}

/** Sessions per project (unlinked sessions are grouped as "Not linked to a project"). */
export function sessionsByProject(items: HistoryItem[]): { project: string; sessions: number }[] {
  const m = new Map<string, number>();
  for (const it of items) if (it.kind === "claude") { const k = it.projectName ?? "Not linked to a project"; m.set(k, (m.get(k) ?? 0) + 1); }
  return [...m.entries()].map(([project, sessions]) => ({ project, sessions })).sort((a, b) => b.sessions - a.sessions);
}

/** Scheduled prompt runs by outcome, read from the run status the history records. */
export function promptOutcomes(items: HistoryItem[]): { completed: number; failed: number; other: number } {
  const o = { completed: 0, failed: 0, other: 0 };
  for (const it of items) if (it.kind === "prompt") { if (it.detail.endsWith("completed")) o.completed++; else if (it.detail.endsWith("failed")) o.failed++; else o.other++; }
  return o;
}

/** Day-by-day counts as CSV. Only dates and numbers, so nothing can be interpreted as a spreadsheet formula. */
export function seriesCsv(s: DaySeries): string {
  return ["day,commits,claude_sessions,prompt_runs,tasks_completed", ...s.days.map((d, i) => `${d},${s.commits[i]},${s.sessions[i]},${s.prompts[i]},${s.tasks[i]}`)].join("\n");
}
