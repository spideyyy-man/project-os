import { describe, expect, it } from "vitest";
import { matchesProject, orderByActivity } from "./projectOrder";
import type { Project, ProjectSummary } from "./types";

const proj = (id: string, extra: Partial<Project> = {}): Project => ({
  id, name: id, description: "", status: "active", priority: "medium", projectType: "web", techStack: "", workspaceId: null, domainId: null, tags: [],
  startDate: null, targetDate: null, primaryPath: null, githubUrl: null, liveUrl: null, createdAt: 0, updatedAt: 0, ...extra,
} as Project);
const sum = (projectId: string): ProjectSummary => ({ projectId, lastActivity: null, lastActivityKind: null, folderExists: true, branch: null, progress: null,
  claudeLast: null, claudeSummary: null, claudeActive: false, lastCommit: null, lastCaptureOk: null });

describe("projects depth helpers", () => {
  it("keeps the backend's activity ranking; unknown projects go last", () => {
    const ordered = orderByActivity([proj("a"), proj("b"), proj("new")], [sum("b"), sum("a")]);
    expect(ordered.map(p => p.id)).toEqual(["b", "a", "new"]);
  });
  it("searches name, description, tags and technologies (all words)", () => {
    const p = proj("Atlas", { description: "Video renderer", tags: ["client"], techStack: "Rust, FFmpeg" });
    expect(matchesProject(p, "rust video")).toBe(true);
    expect(matchesProject(p, "client")).toBe(true);
    expect(matchesProject(p, "python")).toBe(false);
  });
});
