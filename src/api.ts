import { invoke, isTauri } from "@tauri-apps/api/core";
import type {
  Candidate, DashboardStats, Domain, Phase, Progress, Project, ProjectEvent, ProjectInput, ScanHistory, ScanRoot,
  SearchHit, Task, TaskInput, TaskStatus, Workspace, Milestone, WorkSession, WorkSessionInput, TimeSummary, Recommendation, TaskHistory, GitCommit, GitStatus, EngEvent, Evidence, EvidenceSuggestion, TimelineItem, Session, DiscoveryResult, Knowledge, KnowledgeInput, Revision, Decision, DecisionInput, Debt, Health, Insight,
} from "./types";

export const desktopAvailable = isTauri();

/** Backend errors arrive as plain strings; surface them without a "Error:" wrapper. */
export function errorMessage(e: unknown): string {
  return typeof e === "string" ? e : e instanceof Error ? e.message : "Unexpected error";
}

const call = <T,>(cmd: string, args?: Record<string, unknown>) => invoke<T>(cmd, args);

export const api = {
  listWorkspaces: () => call<Workspace[]>("list_workspaces"),
  createWorkspace: (name: string) => call<Workspace>("create_workspace", { name }),
  renameWorkspace: (id: string, name: string) => call<void>("rename_workspace", { id, name }),
  deleteWorkspace: (id: string) => call<void>("delete_workspace", { id }),
  listDomains: () => call<Domain[]>("list_domains"),
  createDomain: (workspaceId: string, name: string) => call<Domain>("create_domain", { workspaceId, name }),

  listProjects: () => call<Project[]>("list_projects"),
  createProject: (input: ProjectInput) => call<Project>("create_project", { input }),
  updateProject: (projectId: string, input: ProjectInput) => call<Project>("update_project", { projectId, input }),
  projectEvents: (projectId: string) => call<ProjectEvent[]>("project_events", { projectId }),
  dashboardStats: (today: string) => call<DashboardStats>("dashboard_stats", { today }),
  search: (query: string) => call<SearchHit[]>("search", { query }),
  getSetting: (key: string) => call<string | null>("get_setting", { key }),
  setSetting: (key: string, value: string) => call<void>("set_setting", { key, value }),

  addScanRoot: (path: string) => call<ScanRoot>("add_scan_root", { path }),
  listScanRoots: () => call<ScanRoot[]>("list_scan_roots"),
  removeScanRoot: (id: number) => call<void>("remove_scan_root", { id }),
  scanHistory: () => call<ScanHistory[]>("scan_history"),
  scanProjects: (rootId: number) => call<Candidate[]>("scan_projects", { rootId }),
  addDiscoveredProject: (candidate: Candidate, workspaceId: string | null) => call<Project>("add_discovered_project", { candidate, workspaceId }),
  ignoreCandidate: (path: string) => call<void>("ignore_candidate", { path }),
  unignoreCandidate: (path: string) => call<void>("unignore_candidate", { path }),

  listPhases: (projectId: string) => call<Phase[]>("list_phases", { projectId }),
  addPhase: (projectId: string, name: string, weight?: number) => call<Phase>("add_phase", { projectId, name, weight }),
  deletePhase: (phaseId: string) => call<void>("delete_phase", { phaseId }),
  suggestRoadmap: (projectType: string) => call<string[]>("suggest_roadmap", { projectType }),
  applyRoadmap: (projectId: string, names: string[]) => call<Phase[]>("apply_roadmap", { projectId, names }),
  listTasks: (projectId: string) => call<Task[]>("list_tasks", { projectId }),
  createTask: (input: TaskInput) => call<Task>("create_task", { input }),
  updateTask: (taskId: string, input: TaskInput) => call<Task>("update_task", { taskId, input }),
  setTaskStatus: (taskId: string, status: TaskStatus) => call<Task>("set_task_status", { taskId, status }),
  projectProgress: (projectId: string) => call<Progress>("project_progress", { projectId }),
  listAllTasks: () => call<Task[]>("list_all_tasks"),
  taskHistory: (taskId: string) => call<TaskHistory[]>("task_history", { taskId }),
  setDependencies: (taskId: string, dependsOn: string[]) => call<Task>("set_dependencies", { taskId, dependsOn }),
  updatePhase: (phaseId: string, name: string, weight: number) => call<void>("update_phase", { phaseId, name, weight }),
  movePhase: (phaseId: string, delta: number) => call<Phase[]>("move_phase", { phaseId, delta }),

  listMilestones: (projectId: string | null) => call<Milestone[]>("list_milestones", { projectId }),
  addMilestone: (projectId: string, title: string, dueDate: string | null, phaseId: string | null) => call<Milestone>("add_milestone", { projectId, title, dueDate, phaseId }),
  setMilestoneDone: (id: string, done: boolean) => call<void>("set_milestone_done", { id, done }),
  deleteMilestone: (id: string) => call<void>("delete_milestone", { id }),
  addWorkSession: (input: WorkSessionInput) => call<WorkSession>("add_work_session", { input }),
  listWorkSessions: (projectId: string | null) => call<WorkSession[]>("list_work_sessions", { projectId }),
  deleteWorkSession: (id: number) => call<void>("delete_work_session", { id }),
  timeSummary: (projectId: string | null, since: string) => call<TimeSummary>("time_summary", { projectId, since }),
  recommend: (today: string, availableMinutes: number | null) => call<Recommendation[]>("recommend", { today, availableMinutes }),

  syncGit: (projectId: string) => call<GitStatus>("sync_git", { projectId }),
  listCommits: (projectId: string | null, limit: number) => call<[string, GitCommit][]>("list_commits", { projectId, limit }),
  recordEngEvent: (projectId: string, kind: string, status: string, note: string) => call<EngEvent>("record_eng_event", { projectId, kind, status, note }),
  listEngEvents: (projectId: string | null) => call<EngEvent[]>("list_eng_events", { projectId }),
  attachEvidence: (taskId: string, kind: string, reference: string, note: string) => call<Evidence>("attach_evidence", { taskId, kind, reference, note }),
  listEvidence: (projectId: string) => call<Evidence[]>("list_evidence", { projectId }),
  removeEvidence: (id: number) => call<void>("remove_evidence", { id }),
  suggestEvidence: (projectId: string) => call<EvidenceSuggestion[]>("suggest_evidence", { projectId }),
  projectTimeline: (projectId: string) => call<TimelineItem[]>("project_timeline", { projectId }),
  discoverSessions: () => call<DiscoveryResult>("discover_sessions"),
  listSessions: (projectId: string | null) => call<Session[]>("list_sessions", { projectId }),
  setSessionLink: (sessionId: string, projectId: string, status: string) => call<void>("set_session_link", { sessionId, projectId, status }),
  setSessionSummary: (sessionId: string, summary: string) => call<void>("set_session_summary", { sessionId, summary }),
  launchClaude: (projectId: string, resume: string | null) => call<void>("launch_claude", { projectId, resume }),
  openProjectFolder: (projectId: string) => call<void>("open_project_folder", { projectId }),

  listKnowledge: (projectId: string | null) => call<Knowledge[]>("list_knowledge", { projectId }),
  addKnowledge: (input: KnowledgeInput) => call<Knowledge>("add_knowledge", { input }),
  updateKnowledge: (id: string, title: string, body: string, reliability: string) => call<Knowledge>("update_knowledge", { id, title, body, reliability }),
  supersedeKnowledge: (oldId: string, input: KnowledgeInput) => call<Knowledge>("supersede_knowledge", { oldId, input }),
  knowledgeRevisions: (id: string) => call<Revision[]>("knowledge_revisions", { id }),
  listDecisions: (projectId: string | null) => call<Decision[]>("list_decisions", { projectId }),
  addDecision: (input: DecisionInput) => call<Decision>("add_decision", { input }),
  listDebt: (projectId: string | null) => call<Debt[]>("list_debt", { projectId }),
  addDebt: (projectId: string, kind: string, title: string, detail: string, severity: string) => call<void>("add_debt", { projectId, kind, title, detail, severity }),
  setDebtStatus: (id: number, resolved: boolean) => call<void>("set_debt_status", { id, resolved }),
  projectHealth: (projectId: string, today: string) => call<Health>("project_health", { projectId, today }),
  portfolioHealth: (today: string) => call<Health[]>("portfolio_health", { today }),
  insights: (today: string) => call<Insight[]>("insights", { today }),
  projectReport: (projectId: string, today: string) => call<string>("project_report", { projectId, today }),
};
