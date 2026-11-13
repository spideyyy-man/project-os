import { describe, expect, it } from "vitest";
import { jobState } from "./jobState";
import type { Execution, Job } from "./types";

const job = (status: Job["status"]): Job => ({ id: "j", projectId: "p", taskId: null, name: "n", prompt: "x", schedule: "once", runDay: null, runTime: null, weekday: null,
  permissionMode: "plan", requiresApproval: true, status, osTask: null, createdAt: 0, updatedAt: 0, sessionId: null, maxRetries: 0, repoPath: null } as Job);
const run = (status: Execution["status"]): Execution => ({ id: 1, jobId: "j", status, trigger: "manual", attempt: 1, pid: null, startedAt: null, endedAt: null, exitCode: null,
  output: "", error: "", createdAt: 0, sessionUsed: null });

describe("scheduled prompt state", () => {
  it("shows live work first, then the schedule, then the last outcome", () => {
    expect(jobState(job("scheduled"), [run("executing")])).toBe("running");
    expect(jobState(job("scheduled"), [run("pending_approval")])).toBe("waiting");
    expect(jobState(job("scheduled"), [run("completed")])).toBe("scheduled");
    expect(jobState(job("paused"), [run("completed")])).toBe("completed");
    expect(jobState(job("paused"), [run("rejected")])).toBe("cancelled");
    expect(jobState(job("draft"), [])).toBe("draft");
    expect(jobState(job("paused"), [])).toBe("paused");
  });
});
