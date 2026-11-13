import type { Project, ProjectSummary } from "./types";

/** Orders projects by the backend's activity ranking; projects without a summary (just created) go last. */
export function orderByActivity(projects: Project[], summaries: ProjectSummary[]): Project[] {
  const rank = new Map(summaries.map((s, i) => [s.projectId, i]));
  return [...projects].sort((a, b) => (rank.get(a.id) ?? 1e9) - (rank.get(b.id) ?? 1e9));
}

/** Every query word must appear in the name, description, tags or technologies. */
export function matchesProject(p: Project, q: string) {
  const hay = `${p.name} ${p.description} ${p.tags.join(" ")} ${p.techStack}`.toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean).every(w => hay.includes(w));
}
