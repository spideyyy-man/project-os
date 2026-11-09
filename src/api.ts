import { invoke, isTauri } from "@tauri-apps/api/core";
import type { Candidate, DashboardStats, Project, ProjectEvent, ProjectInput } from "./types";

export const desktopAvailable = isTauri();
export const api = {
  listProjects: () => invoke<Project[]>("list_projects"),
  createProject: (input: ProjectInput) => invoke<Project>("create_project", { input }),
  updateProject: (projectId: string, input: ProjectInput) => invoke<Project>("update_project", { projectId, input }),
  scanProjects: (root: string) => invoke<Candidate[]>("scan_projects", { root }),
  addDiscoveredProject: (candidate: Candidate) => invoke<Project>("add_discovered_project", { candidate }),
  ignoreCandidate: (path: string) => invoke<void>("ignore_candidate", { path }),
  dashboardStats: () => invoke<DashboardStats>("dashboard_stats"),
  projectEvents: (projectId: string) => invoke<ProjectEvent[]>("project_events", { projectId }),
};