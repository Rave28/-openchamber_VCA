import express from "express";
import path from "path";
import fs from "fs/promises";
import {
  spawnAgent,
  getAllAgents,
  getAgent,
  terminateAgent,
  escalateAgent,
  getAgentStats,
  cleanupStaleAgents,
  AGENT_STATUS,
} from "../lib/git-worktree-service.js";
import { validateDirectoryPath } from "../lib/git-service.js";
import {
  initiateConsolidation,
  analyzeResults,
  resolveConflicts,
  executeMerge,
  verifyConsolidation,
  getConsolidation,
  getAllConsolidations,
  deleteConsolidation,
  MERGE_STRATEGY,
} from "../lib/result-consolidator.js";
import {
  createConflictSession,
  detectConflicts,
  generateConflictResolutionData,
  applyResolution,
  batchApplyResolutions,
  getConflictSession,
  getAllConflictSessions,
  deleteConflictSession,
} from "../lib/conflict-resolver.js";
import {
  saveMission,
  getMission,
  listMissions,
  addTaskToMission,
  updateTaskStatus,
  deleteMission,
} from "../lib/swarm/mission-store.js";
import { selectProviderForRole } from "../lib/swarm/provider-router.js";
import { SWARM_ROLES, MISSION_STATUS } from "../lib/swarm/types.js";

const router = express.Router();
// Enforce strict JSON body size limits
router.use(express.json({ limit: "256kb" }));
// Simple in-memory rate limiter (burst 20/min per IP)
const windowMs = 60_000;
const max = 20;
const hits = new Map();
router.use((req, res, next) => {
  const key = `${req.ip}:${Math.floor(Date.now() / windowMs)}`;
  const count = (hits.get(key) || 0) + 1;
  hits.set(key, count);
  if (count > max) return res.status(429).json({ error: "Too many requests" });
  next();
});

const validateSpawnRequest = (body) => {
  if (!body) return ["Request body is required"];
  const errors = [];

  if (!body.projectDirectory || typeof body.projectDirectory !== "string") {
    errors.push("projectDirectory is required and must be a string");
  }

  if (!body.agentName || typeof body.agentName !== "string") {
    errors.push("agentName is required and must be a string");
  }

  if (body.agentName && body.agentName.length > 100) {
    errors.push("agentName must be less than 100 characters");
  }

  if (
    body.agentType &&
    !["subagent", "specialist", "autonomous"].includes(body.agentType)
  ) {
    errors.push("agentType must be one of: subagent, specialist, autonomous");
  }

  if (body.branchName && typeof body.branchName !== "string") {
    errors.push("branchName must be a string");
  }
  if (body.branchName) {
    if (body.branchName.length > 200)
      errors.push("branchName must be less than 200 characters");
    const branchRegex = /^(?!\/|.*[.]{2}|.*@{)|^(?!.*\s)(?!.*[~^:?*\[\\]).+$/;
    if (!branchRegex.test(body.branchName))
      errors.push("branchName contains invalid characters");
  }
  if (body.agentName) {
    const nameRegex = /^[a-zA-Z0-9-_.]{1,100}$/;
    if (!nameRegex.test(body.agentName))
      errors.push("agentName must be alphanumeric with - _ . only");
  }

  if (body.task && typeof body.task !== "string") {
    errors.push("task must be a string");
  }

  return errors;
};

router.post("/spawn", async (req, res) => {
  try {
    const errors = validateSpawnRequest(req.body);
    if (errors.length > 0) {
      return res.status(400).json({
        error: "Invalid request",
        details: errors,
      });
    }

    const {
      projectDirectory,
      agentName,
      agentType,
      task,
      branchName,
      baseBranch,
      missionId,
      role = SWARM_ROLES.EXECUTOR,
    } = req.body;

    const validated = await validateDirectoryPath(projectDirectory);
    if (!validated.ok) {
      return res.status(400).json({
        error: "Invalid project directory",
        details: validated.error,
      });
    }
    console.log("[api/agents] Spawn request:", {
      agentName,
      projectDirectory,
      missionId,
    });
    const resolved = path.resolve(validated.directory);
    const serverRoot = path.resolve(process.cwd());
    const repoRoot = path.resolve(serverRoot, "..", "..");

    // Case-insensitive check for Windows
    const normalize = (p) => p.toLowerCase();
    const isInside =
      normalize(resolved).startsWith(normalize(repoRoot) + path.sep) ||
      normalize(resolved) === normalize(repoRoot);

    if (!isInside) {
      console.warn("[api/agents] Path denied:", { resolved, repoRoot });
      return res.status(400).json({
        error: "Invalid project directory",
        details: `Path outside allowed project root: ${resolved} vs ${repoRoot}`,
      });
    }

    // select provider if mission is specified
    let providerId = req.body.providerId;
    if (missionId && !providerId) {
      try {
        const mission = await getMission(missionId);
        const selection = selectProviderForRole(role, mission);
        providerId = selection.providerId;
      } catch (err) {
        console.warn(
          "[api/agents] Failed to auto-select provider:",
          err.message,
        );
      }
    }

    const agent = await spawnAgent({
      projectDirectory: resolved,
      agentName,
      agentType: agentType || "subagent",
      task: task || null,
      branchName: branchName || null,
      baseBranch: baseBranch || "main",
      missionId,
      providerId,
    });

    if (missionId) {
      try {
        await addTaskToMission(missionId, {
          id: agent.id,
          name: agent.name,
          role,
          status: "active",
          providerId: agent.providerId,
        });
      } catch (attrError) {
        console.error("[api/agents] Failed to add task to mission:", attrError);
      }
    }

    return res.status(201).json({
      success: true,
      agent: {
        id: agent.id,
        name: agent.name,
        type: agent.type,
        status: agent.status,
        projectDirectory: agent.projectDirectory,
        worktreePath: agent.worktreePath,
        branchName: agent.branchName,
        baseBranch: agent.baseBranch,
        task: agent.task,
        createdAt: agent.createdAt,
        startedAt: agent.startedAt,
      },
    });
  } catch (error) {
    console.error("[api/agents] Spawn error:", error);
    return res.status(500).json({
      error: "Failed to spawn agent",
      details: error.message,
    });
  }
});

router.get("/status", async (req, res) => {
  try {
    const { projectDirectory, status, agentId } = req.query;

    let options = {};

    if (projectDirectory) {
      const validated = await validateDirectoryPath(projectDirectory);
      if (!validated.ok) {
        return res.status(400).json({
          error: "Invalid project directory",
          details: validated.error,
        });
      }
      options.projectDirectory = validated.directory;
    }

    if (status) {
      const validStatuses = Object.values(AGENT_STATUS);
      if (!validStatuses.includes(status)) {
        return res.status(400).json({
          error: "Invalid status",
          details: `Status must be one of: ${validStatuses.join(", ")}`,
        });
      }
      options.status = status;
    }

    if (agentId) {
      const agent = await getAgent(agentId);
      if (!agent) {
        return res.status(404).json({
          error: "Agent not found",
          details: `No agent found with id: ${agentId}`,
        });
      }
      return res.json({
        success: true,
        agent,
      });
    }

    const agents = await getAllAgents(options);
    const stats = await getAgentStats(options.projectDirectory);

    return res.json({
      success: true,
      agents: agents.map((a) => ({
        id: a.id,
        name: a.name,
        type: a.type,
        status: a.status,
        projectDirectory: a.projectDirectory,
        worktreePath: a.worktreePath,
        branchName: a.branchName,
        baseBranch: a.baseBranch,
        task: a.task,
        createdAt: a.createdAt,
        startedAt: a.startedAt,
        completedAt: a.completedAt,
        error: a.error,
      })),
      stats,
    });
  } catch (error) {
    console.error("[api/agents] Status error:", error);
    return res.status(500).json({
      error: "Failed to get agent status",
      details: error.message,
    });
  }
});

router.delete("/:id", async (req, res) => {
  try {
    const { id } = req.params;

    if (!id || typeof id !== "string") {
      return res.status(400).json({
        error: "Invalid agent id",
        details: "Agent id is required and must be a string",
      });
    }

    const agent = await getAgent(id);
    if (!agent) {
      return res.status(404).json({
        error: "Agent not found",
        details: `No agent found with id: ${id}`,
      });
    }

    await terminateAgent(id);

    return res.json({
      success: true,
      message: `Agent ${id} terminated successfully`,
    });
  } catch (error) {
    console.error("[api/agents] Delete error:", error);
    return res.status(500).json({
      error: "Failed to terminate agent",
      details: error.message,
    });
  }
});

router.get("/stats", async (req, res) => {
  try {
    const { projectDirectory } = req.query;

    let validatedDir = null;
    if (projectDirectory) {
      const validated = await validateDirectoryPath(projectDirectory);
      if (!validated.ok) {
        return res.status(400).json({
          error: "Invalid project directory",
          details: validated.error,
        });
      }
      validatedDir = validated.directory;
    }

    const stats = await getAgentStats(validatedDir);

    return res.json({
      success: true,
      stats,
    });
  } catch (error) {
    console.error("[api/agents] Stats error:", error);
    return res.status(500).json({
      error: "Failed to get agent stats",
      details: error.message,
    });
  }
});

router.post("/cleanup", async (req, res) => {
  try {
    const { projectDirectory } = req.body;

    if (!projectDirectory || typeof projectDirectory !== "string") {
      return res.status(400).json({
        error: "projectDirectory is required",
        details: "projectDirectory must be a string",
      });
    }

    const validated = await validateDirectoryPath(projectDirectory);
    if (!validated.ok) {
      return res.status(400).json({
        error: "Invalid project directory",
        details: validated.error,
      });
    }

    const result = await cleanupStaleAgents(validated.directory);

    return res.json({
      success: true,
      ...result,
    });
  } catch (error) {
    console.error("[api/agents] Cleanup error:", error);
    return res.status(500).json({
      error: "Failed to cleanup stale agents",
      details: error.message,
    });
  }
});

router.post("/consolidate/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const { projectDirectory, baseBranch, agentIds, strategy } = req.body;

    if (!projectDirectory || typeof projectDirectory !== "string") {
      return res.status(400).json({
        error: "Invalid request",
        details: "projectDirectory is required and must be a string",
      });
    }

    if (!baseBranch || typeof baseBranch !== "string") {
      return res.status(400).json({
        error: "Invalid request",
        details: "baseBranch is required and must be a string",
      });
    }

    if (
      !Array.isArray(agentIds) ||
      agentIds.length === 0 ||
      agentIds.length > 50
    ) {
      return res.status(400).json({
        error: "Invalid request",
        details: "agentIds must be a non-empty array with at most 50 items",
      });
    }
    if (!agentIds.every((x) => typeof x === "string" && x.length <= 200)) {
      return res.status(400).json({
        error: "Invalid request",
        details: "All agentIds must be strings",
      });
    }

    const validated = await validateDirectoryPath(projectDirectory);
    if (!validated.ok) {
      return res.status(400).json({
        error: "Invalid project directory",
        details: validated.error,
      });
    }

    const consolidation = await initiateConsolidation({
      projectDirectory: validated.directory,
      baseBranch,
      agentIds,
      strategy: strategy || MERGE_STRATEGY.AUTO,
    });

    return res.status(201).json({
      success: true,
      consolidation,
    });
  } catch (error) {
    console.error("[api/agents] Consolidation initiation error:", error);
    return res.status(500).json({
      error: "Failed to initiate consolidation",
      details: error.message,
    });
  }
});

router.post("/consolidate/:id/analyze", async (req, res) => {
  try {
    const { id } = req.params;
    const { agentResults } = req.body;

    if (!Array.isArray(agentResults)) {
      return res.status(400).json({
        error: "Invalid request",
        details: "agentResults must be an array",
      });
    }

    const preview = await analyzeResults(id, agentResults);

    return res.json({
      success: true,
      preview,
    });
  } catch (error) {
    console.error("[api/agents] Analysis error:", error);
    return res.status(500).json({
      error: "Failed to analyze results",
      details: error.message,
    });
  }
});

router.get("/consolidate/:id/conflicts", async (req, res) => {
  try {
    const { id } = req.params;

    const consolidation = await getConsolidation(id);
    if (!consolidation) {
      return res.status(404).json({
        error: "Consolidation not found",
        details: `No consolidation found with id: ${id}`,
      });
    }

    const conflictSession = await createConflictSession({
      consolidationId: id,
      projectDirectory: consolidation.projectDirectory,
      agentResults: consolidation.agentResults,
    });

    const session = await detectConflicts(conflictSession.id, {});
    const resolutionData = await generateConflictResolutionData(
      conflictSession.id,
    );

    return res.json({
      success: true,
      sessionId: conflictSession.id,
      conflicts: resolutionData.conflicts,
      autoMergeSuggestions: resolutionData.autoMergeSuggestions,
    });
  } catch (error) {
    console.error("[api/agents] Conflicts detection error:", error);
    return res.status(500).json({
      error: "Failed to detect conflicts",
      details: error.message,
    });
  }
});

router.post("/consolidate/:id/resolve", async (req, res) => {
  try {
    const { id } = req.params;
    const { resolutions } = req.body;

    if (!Array.isArray(resolutions)) {
      return res.status(400).json({
        error: "Invalid request",
        details: "resolutions must be an array",
      });
    }

    const mergePlan = await resolveConflicts(id, resolutions);

    return res.json({
      success: true,
      mergePlan,
    });
  } catch (error) {
    console.error("[api/agents] Resolution error:", error);
    const message = error instanceof Error ? error.message : String(error);
    const isClientError =
      /resolutions must be an array/i.test(message) ||
      /invalid resolution/i.test(message) ||
      /resolution path is required/i.test(message) ||
      /unsupported resolution action/i.test(message) ||
      /requires sourceAgent/i.test(message);

    return res.status(isClientError ? 400 : 500).json({
      error: isClientError
        ? "Invalid resolutions"
        : "Failed to resolve conflicts",
      details: message,
    });
  }
});

router.get("/consolidate/:id/preview", async (req, res) => {
  try {
    const { id } = req.params;

    const consolidation = await getConsolidation(id);
    if (!consolidation) {
      return res.status(404).json({
        error: "Consolidation not found",
        details: `No consolidation found with id: ${id}`,
      });
    }

    const { generateMergePreview } =
      await import("../lib/result-consolidator.js");
    const preview = await generateMergePreview(id);

    return res.json({
      success: true,
      preview,
    });
  } catch (error) {
    console.error("[api/agents] Preview error:", error);
    return res.status(500).json({
      error: "Failed to generate merge preview",
      details: error.message,
    });
  }
});

router.get("/consolidate/:id", async (req, res) => {
  try {
    const { id } = req.params;

    const consolidation = await getConsolidation(id);
    if (!consolidation) {
      return res.status(404).json({
        error: "Consolidation not found",
        details: `No consolidation found with id: ${id}`,
      });
    }

    return res.json({
      success: true,
      consolidation,
    });
  } catch (error) {
    console.error("[api/agents] Get consolidation error:", error);
    return res.status(500).json({
      error: "Failed to get consolidation",
      details: error.message,
    });
  }
});

router.get("/consolidate/:id/verification", async (req, res) => {
  try {
    const { id } = req.params;

    const consolidation = await getConsolidation(id);
    if (!consolidation) {
      return res.status(404).json({
        error: "Consolidation not found",
        details: `No consolidation found with id: ${id}`,
      });
    }

    return res.json({
      success: true,
      verification: consolidation.verification || null,
      blockedReason: consolidation.blockedReason || null,
      blockedAt: consolidation.blockedAt || null,
      mergeReportPath: consolidation.mergeReportPath || null,
    });
  } catch (error) {
    console.error("[api/agents] Get verification error:", error);
    return res.status(500).json({
      error: "Failed to get verification",
      details: error.message,
    });
  }
});

router.post("/consolidate/:id/verify", async (req, res) => {
  try {
    const { id } = req.params;
    const result = await verifyConsolidation(id);
    return res.json({ success: true, result });
  } catch (error) {
    console.error("[api/agents] Verify error:", error);
    return res.status(500).json({
      error: "Failed to verify consolidation",
      details: error.message,
    });
  }
});

router.get("/consolidate/:id/report", async (req, res) => {
  try {
    const { id } = req.params;

    const consolidation = await getConsolidation(id);
    if (!consolidation) {
      return res.status(404).json({
        error: "Consolidation not found",
        details: `No consolidation found with id: ${id}`,
      });
    }

    const reportPath = consolidation.mergeReportPath;
    if (typeof reportPath !== "string" || reportPath.trim().length === 0) {
      return res.status(404).json({
        error: "Merge report not found",
        details: "No merge report is available for this consolidation",
      });
    }

    const content = await fs.readFile(reportPath, "utf8");
    res.setHeader("Content-Type", "text/markdown; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${id}-merge-report.md"`,
    );
    return res.send(content);
  } catch (error) {
    console.error("[api/agents] Get merge report error:", error);
    return res.status(500).json({
      error: "Failed to read merge report",
      details: error.message,
    });
  }
});

router.get("/consolidate/:id/report.json", async (req, res) => {
  try {
    const { id } = req.params;

    const consolidation = await getConsolidation(id);
    if (!consolidation) {
      return res.status(404).json({
        error: "Consolidation not found",
        details: `No consolidation found with id: ${id}`,
      });
    }

    const reportPath = consolidation.mergeReportPath;
    if (typeof reportPath !== "string" || reportPath.trim().length === 0) {
      return res.status(404).json({
        error: "Merge report not found",
        details: "No merge report is available for this consolidation",
      });
    }

    const content = await fs.readFile(reportPath, "utf8");
    return res.json({
      success: true,
      reportPath,
      content,
    });
  } catch (error) {
    console.error("[api/agents] Get merge report json error:", error);
    return res.status(500).json({
      error: "Failed to read merge report",
      details: error.message,
    });
  }
});

router.post("/consolidate/:id/export", async (req, res) => {
  try {
    const { id } = req.params;
    const { targetBranch } = req.body;

    if (!targetBranch || typeof targetBranch !== "string") {
      return res.status(400).json({
        error: "Invalid request",
        details: "targetBranch is required and must be a string",
      });
    }

    const result = await executeMerge(id, targetBranch);

    return res.json({
      success: true,
      result,
    });
  } catch (error) {
    console.error("[api/agents] Export error:", error);
    const message = error instanceof Error ? error.message : String(error);

    const isExpectedBlock =
      /not ready for merge/i.test(message) ||
      /merge blocked/i.test(message) ||
      /export blocked/i.test(message) ||
      /dirty working tree/i.test(message);

    return res.status(isExpectedBlock ? 409 : 500).json({
      error: isExpectedBlock ? "Export blocked" : "Failed to export merge",
      details: message,
    });
  }
});

router.get("/consolidations", async (req, res) => {
  try {
    const { projectDirectory, status } = req.query;

    let options = {};

    if (projectDirectory) {
      const validated = await validateDirectoryPath(projectDirectory);
      if (!validated.ok) {
        return res.status(400).json({
          error: "Invalid project directory",
          details: validated.error,
        });
      }
      options.projectDirectory = validated.directory;
    }

    if (status) {
      options.status = status;
    }

    const consolidations = await getAllConsolidations(options);

    return res.json({
      success: true,
      consolidations,
    });
  } catch (error) {
    console.error("[api/agents] Get consolidations error:", error);
    return res.status(500).json({
      error: "Failed to get consolidations",
      details: error.message,
    });
  }
});

router.delete("/consolidate/:id", async (req, res) => {
  try {
    const { id } = req.params;

    await deleteConsolidation(id);

    return res.json({
      success: true,
      message: `Consolidation ${id} deleted successfully`,
    });
  } catch (error) {
    console.error("[api/agents] Delete consolidation error:", error);
    return res.status(500).json({
      error: "Failed to delete consolidation",
      details: error.message,
    });
  }
});

// --- Mission Management ---

router.get("/missions", async (req, res) => {
  try {
    const missions = await listMissions();
    return res.json({ success: true, missions });
  } catch (error) {
    return res
      .status(500)
      .json({ error: "Failed to list missions", details: error.message });
  }
});

router.get("/missions/:id", async (req, res) => {
  try {
    const mission = await getMission(req.params.id);
    if (!mission) {
      return res.status(404).json({ error: "Mission not found" });
    }
    return res.json({ success: true, mission });
  } catch (error) {
    return res
      .status(500)
      .json({ error: "Failed to get mission", details: error.message });
  }
});

router.post("/:id/escalate", async (req, res) => {
  try {
    const { id } = req.params;
    const { providerId } = req.body;

    if (!providerId) {
      return res.status(400).json({ error: "providerId is required" });
    }

    const agent = await escalateAgent(id, providerId);

    // Update mission if agent is part of one
    if (agent.missionId) {
      try {
        await updateTaskStatus(agent.missionId, id, "active", { providerId });
      } catch (missionError) {
        console.warn(
          `[EscalateAgent] Failed to update mission task: ${missionError.message}`,
        );
      }
    }

    res.json(agent);
  } catch (error) {
    return res
      .status(500)
      .json({ error: "Failed to escalate agent", details: error.message });
  }
});

router.post("/missions", async (req, res) => {
  try {
    const {
      name,
      task,
      projectDirectory,
      providersAllowed,
      routingMode,
      roleOverrides,
    } = req.body;

    if (!projectDirectory) {
      return res.status(400).json({ error: "projectDirectory is required" });
    }

    const id = req.body.id || `mission-${Date.now()}`;
    const mission = await saveMission({
      id,
      name: name || "New Mission",
      status: MISSION_STATUS.PENDING,
      projectDirectory,
      task: task || "",
      providersAllowed: providersAllowed || [],
      routingMode: routingMode || "auto",
      roleOverrides: roleOverrides || {},
      tasks: [],
    });

    const { emitSwarmEvent } = await import("../lib/swarm/event-log.js");
    void emitSwarmEvent({
      type: "mission.created",
      timestamp: Date.now(),
      properties: {
        missionId: mission.id,
        name: mission.name,
        projectDirectory: mission.projectDirectory,
      },
    });

    return res.status(201).json({ success: true, mission });
  } catch (error) {
    return res
      .status(500)
      .json({ error: "Failed to create mission", details: error.message });
  }
});

router.delete("/missions/:id", async (req, res) => {
  try {
    const { id } = req.params;
    await deleteMission(id);
    return res.json({ success: true, message: `Mission ${id} deleted` });
  } catch (error) {
    return res
      .status(500)
      .json({ error: "Failed to delete mission", details: error.message });
  }
});

export default router;
