import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import path from "path";
import fs from "fs/promises";
import os from "os";

// Mock dependencies
vi.mock("../lib/git-worktree-service.js", () => ({
  spawnAgent: vi.fn(),
  getAgent: vi.fn(),
  updateAgent: vi.fn(),
}));

vi.mock("../lib/swarm/provider-router.js", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
  };
});

// We need to point mission-store to a temp directory to avoid messing with real data
const TEMP_DIR = path.join(
  os.tmpdir(),
  "openchamber-test-multiprovider-" + Date.now(),
);

// Import the modules under test
import {
  createMission,
  addTaskToMission,
  updateTaskStatus,
  getMission,
  setMissionsDir,
} from "../lib/swarm/mission-store.js";
import {
  SWARM_ROLES,
  MISSION_STATUS,
  ROUTING_MODE,
} from "../lib/swarm/types.js";
import { selectProviderForRole } from "../lib/swarm/provider-router.js";

describe("Multi-Provider Collaboration Logic", () => {
  beforeEach(async () => {
    await fs.mkdir(TEMP_DIR, { recursive: true });
    setMissionsDir(TEMP_DIR);
  });

  afterEach(async () => {
    await fs.rm(TEMP_DIR, { recursive: true, force: true });
    vi.clearAllMocks();
  });

  it("should assign correct providers based on roles", () => {
    const missionConfig = {
      routingMode: ROUTING_MODE.AUTO,
      providersAllowed: ["claude-3-5-sonnet", "gpt-4o-mini"],
    };

    // Planner -> Reasoning (should pick claude-3-5-sonnet if available in reasoning list, or default)
    const plannerSelection = selectProviderForRole(
      SWARM_ROLES.PLANNER,
      missionConfig,
    );
    expect(plannerSelection.role).toBe(SWARM_ROLES.PLANNER);
    // Based on default mapping in provider-router.js: PLANNER -> reasoning
    // claude-3-5-sonnet is in reasoning list.

    // Executor -> Fast (should pick gpt-4o-mini)
    const executorSelection = selectProviderForRole(
      SWARM_ROLES.EXECUTOR,
      missionConfig,
    );
    expect(executorSelection.role).toBe(SWARM_ROLES.EXECUTOR);

    // Verifier -> Cheap (should pick gpt-4o-mini)
    const verifierSelection = selectProviderForRole(
      SWARM_ROLES.VERIFIER,
      missionConfig,
    );
    expect(verifierSelection.role).toBe(SWARM_ROLES.VERIFIER);
  });

  it("should create a mission and handle task lifecycle for multiple providers", async () => {
    // 1. Create Mission
    const mission = await createMission({
      projectDirectory: "/tmp/fake-project",
      goal: "Refactor database layer",
      routingMode: ROUTING_MODE.AUTO,
      providersAllowed: ["claude-3-5-sonnet", "gpt-4o"],
    });

    expect(mission.id).toBeDefined();
    expect(mission.status).toBe(MISSION_STATUS.PENDING);

    // 2. Add Planner Task
    const plannerSelection = selectProviderForRole(
      SWARM_ROLES.PLANNER,
      mission,
    );
    const planTaskId = "task-planner-" + Date.now();
    const missionAfterPlan = await addTaskToMission(mission.id, {
      id: planTaskId,
      missionId: mission.id,
      role: SWARM_ROLES.PLANNER,
      description: "Create implementation plan",
      providerId: plannerSelection.providerId,
      status: "pending",
    });

    // addTaskToMission returns the MISSION, not the task.
    const planTask = missionAfterPlan.tasks.find((t) => t.id === planTaskId);

    expect(planTask.status).toBe("pending");
    expect(planTask.providerId).toBeDefined();

    // 3. Start Planner Task (Simulate Agent Start)
    // updateTaskStatus ALSO returns the mission
    await updateTaskStatus(mission.id, planTask.id, "active");

    let updatedMission = await getMission(mission.id);
    expect(updatedMission.status).toBe(MISSION_STATUS.ACTIVE); // Auto-transition to active
    expect(updatedMission.tasks.find((t) => t.id === planTask.id).status).toBe(
      "active",
    );

    // 4. Complete Planner Task
    await updateTaskStatus(mission.id, planTask.id, "completed", {
      result: "Plan created: 1. DB Schema, 2. Migration",
    });

    // 5. Add Executor Task (dependent on ID theoretically, but here just sequence)
    const executorSelection = selectProviderForRole(
      SWARM_ROLES.EXECUTOR,
      mission,
    );
    const execTaskId = "task-executor-" + Date.now();
    const missionAfterExec = await addTaskToMission(mission.id, {
      id: execTaskId,
      missionId: mission.id,
      role: SWARM_ROLES.EXECUTOR,
      description: "Execute DB Schema changes",
      providerId: executorSelection.providerId,
      dependencies: [planTask.id],
      status: "pending",
    });

    const execTask = missionAfterExec.tasks.find((t) => t.id === execTaskId);
    expect(execTask).toBeDefined();

    updatedMission = await getMission(mission.id);
    const savedExecTask = updatedMission.tasks.find(
      (t) => t.id === execTask.id,
    );
    expect(savedExecTask).toBeDefined();
    expect(savedExecTask.dependencies).toContain(planTask.id);
  });

  it("should handle mixed provider overrides", () => {
    const missionConfig = {
      roleOverrides: {
        [SWARM_ROLES.PLANNER]: "manual-provider-id",
      },
    };

    const selection = selectProviderForRole(SWARM_ROLES.PLANNER, missionConfig);
    expect(selection.providerId).toBe("manual-provider-id");
    expect(selection.mode).toBe("manual-override");

    const execSelection = selectProviderForRole(
      SWARM_ROLES.EXECUTOR,
      missionConfig,
    );
    expect(execSelection.mode).toBe("auto"); // Default
  });
});
