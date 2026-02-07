import {
  getDiff,
  getFileDiff,
  commit,
  getBranches,
  checkoutBranch,
  createBranch,
  getStatus,
} from "./git-service.js";
import fs from "fs/promises";
import path from "path";
import crypto from "crypto";
import { saveResultBundle, readResultBundle } from "./swarm/bundle-store.js";
import { computeVerificationTier } from "./swarm/verification-policy.js";
import { runVerificationForTier } from "./swarm/verifier-runner.js";
import { emitSwarmEvent } from "./swarm/event-log.js";
import { SWARM_EVENT_TYPES } from "./swarm/types.js";
import os from "os";
import { validateResolutions } from "./swarm/merge-plan.js";

const MERGE_STRATEGY = {
  AUTO: "auto",
  VOTING: "voting",
  MANUAL: "manual",
  UNION: "union",
  KEEP_OURS: "keep-ours",
  KEEP_THEIRS: "keep-theirs",
};

const CONSOLIDATION_STATE_FILE = path.join(
  process.env.HOME || process.env.USERPROFILE || "~",
  ".config",
  "openchamber",
  "consolidation-state.json",
);

const CONSOLIDATION_ARTIFACTS_DIR = path.join(
  os.homedir(),
  ".config",
  "openchamber",
  "consolidations",
);

let stateCache = null;
let stateCacheTimestamp = 0;
const STATE_CACHE_TTL = 5000;

const readConsolidationState = async () => {
  const now = Date.now();
  if (stateCache && now - stateCacheTimestamp < STATE_CACHE_TTL) {
    return stateCache;
  }

  try {
    await fs.mkdir(path.dirname(CONSOLIDATION_STATE_FILE), { recursive: true });
    const data = await fs.readFile(CONSOLIDATION_STATE_FILE, "utf8");
    stateCache = JSON.parse(data);
    stateCacheTimestamp = now;
    return stateCache;
  } catch (error) {
    if (error?.code === "ENOENT") {
      const initialState = { consolidations: [] };
      stateCache = initialState;
      stateCacheTimestamp = now;
      return initialState;
    }
    throw error;
  }
};

const writeConsolidationState = async (state) => {
  try {
    await fs.mkdir(path.dirname(CONSOLIDATION_STATE_FILE), { recursive: true });
    await fs.writeFile(
      CONSOLIDATION_STATE_FILE,
      JSON.stringify(state, null, 2),
      "utf8",
    );
    stateCache = state;
    stateCacheTimestamp = Date.now();
  } catch (error) {
    console.error("[result-consolidator] Failed to write state:", error);
    throw error;
  }
};

const parseDiffHunks = (diff) => {
  const lines = diff.split("\n");
  const hunks = [];
  let currentHunk = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (line.startsWith("@@")) {
      if (currentHunk) {
        hunks.push(currentHunk);
      }
      const match = line.match(/@@ -(\d+),?(\d+)? \+(\d+),?(\d+)? @@/);
      if (match) {
        currentHunk = {
          oldStart: parseInt(match[1], 10),
          oldLines: parseInt(match[2], 10) || 1,
          newStart: parseInt(match[3], 10),
          newLines: parseInt(match[4], 10) || 1,
          content: [line],
        };
      }
    } else if (currentHunk) {
      currentHunk.content.push(line);
    }
  }

  if (currentHunk) {
    hunks.push(currentHunk);
  }

  return hunks;
};

const calculateCodeQualityMetrics = (content) => {
  const lines = content.split("\n");
  const metrics = {
    lineCount: lines.length,
    avgLineLength: 0,
    maxLineLength: 0,
    complexity: 0,
    hasComments: false,
    blankLines: 0,
  };

  if (lines.length === 0) return metrics;

  let totalLength = 0;
  let maxLineLen = 0;
  let commentLines = 0;
  let blankLineCount = 0;
  let complexityCount = 0;

  for (const line of lines) {
    const trimmed = line.trim();
    totalLength += line.length;
    maxLineLen = Math.max(maxLineLen, line.length);

    if (trimmed === "" || trimmed === "\n") {
      blankLineCount++;
    }

    const commentPatterns = [/^\s*\/\//, /^\s*#/, /^\s*\/\*/, /^\s*\*/];
    if (commentPatterns.some((pattern) => pattern.test(line))) {
      commentLines++;
      metrics.hasComments = true;
    }

    if (
      /\b(if|else|for|while|switch|case|catch|try|throw|return)\b/.test(line)
    ) {
      complexityCount++;
    }
  }

  metrics.avgLineLength = Math.round(totalLength / lines.length);
  metrics.maxLineLength = maxLineLen;
  metrics.complexity = complexityCount;
  metrics.blankLines = blankLineCount;

  return metrics;
};

const calculateTestCoverage = async (worktreePath, filePath) => {
  const fullPath = path.join(worktreePath, filePath);

  try {
    const content = await fs.readFile(fullPath, "utf8");
    const testNamePatterns = [
      /describe\s*\(/gi,
      /test\s*\(/gi,
      /it\s*\(/gi,
      /expect\s*\(/gi,
      /assert\s*\(/gi,
    ];

    let matches = 0;
    for (const pattern of testNamePatterns) {
      const found = content.match(pattern);
      if (found) matches += found.length;
    }

    const isTestFile = /\.(test|spec)\.(js|ts|jsx|tsx|py|rs|go|java)$/.test(
      filePath,
    );
    const lines = content.split("\n");
    const testLineRatio = isTestFile ? 1 : matches / Math.max(lines.length, 1);

    return {
      isTestFile,
      testCount: matches,
      testLineRatio,
    };
  } catch (error) {
    return {
      isTestFile: false,
      testCount: 0,
      testLineRatio: 0,
    };
  }
};

const scoreAgentResult = async (
  worktreePath,
  filePath,
  diff,
  otherAgentResults = [],
) => {
  const hunks = parseDiffHunks(diff);

  let addedLines = 0;
  let removedLines = 0;
  for (const hunk of hunks) {
    for (const line of hunk.content) {
      if (line.startsWith("+") && !line.startsWith("++")) addedLines++;
      if (line.startsWith("-") && !line.startsWith("--")) removedLines++;
    }
  }

  const { original, modified } = await getFileDiff(worktreePath, {
    path: filePath,
  });
  const qualityMetrics = calculateCodeQualityMetrics(modified || "");

  const testCoverage = await calculateTestCoverage(worktreePath, filePath);

  let consistencyScore = 0;
  if (otherAgentResults.length > 0) {
    const sameFileResults = otherAgentResults.filter(
      (r) => r.path === filePath,
    );
    if (sameFileResults.length > 0) {
      const similarHunks = sameFileResults.filter((r) => {
        const rHunks = parseDiffHunks(r.diff);
        const hunkIntersection = hunks.filter((h) =>
          rHunks.some(
            (rh) =>
              Math.abs(h.oldStart - rh.oldStart) <= 3 &&
              Math.abs(h.newStart - rh.newStart) <= 3,
          ),
        );
        return hunkIntersection.length > 0;
      });
      consistencyScore = similarHunks.length / sameFileResults.length;
    }
  }

  const scores = {
    consistency: consistencyScore,
    testCoverage: testCoverage.testLineRatio,
    codeQuality: 0,
    efficiency: 0,
    total: 0,
  };

  scores.codeQuality = calculateCodeQualityScore(qualityMetrics);
  scores.efficiency = calculateEfficiencyScore(
    addedLines,
    removedLines,
    qualityMetrics,
  );

  const weights = {
    consistency: 0.3,
    testCoverage: 0.25,
    codeQuality: 0.3,
    efficiency: 0.15,
  };

  scores.total =
    scores.consistency * weights.consistency +
    scores.testCoverage * weights.testCoverage +
    scores.codeQuality * weights.codeQuality +
    scores.efficiency * weights.efficiency;

  return {
    path: filePath,
    diff,
    hunks,
    metrics: qualityMetrics,
    testCoverage,
    scores,
  };
};

const calculateCodeQualityScore = (metrics) => {
  let score = 1.0;

  if (metrics.maxLineLength > 120) score -= 0.1;
  if (metrics.avgLineLength > 80) score -= 0.05;
  if (metrics.complexity > 20) score -= 0.1;
  if (!metrics.hasComments && metrics.lineCount > 10) score -= 0.05;

  return Math.max(0, Math.min(1, score));
};

const calculateEfficiencyScore = (addedLines, removedLines, metrics) => {
  const netChange = addedLines - removedLines;
  const changeRatio =
    metrics.lineCount > 0 ? Math.abs(netChange) / metrics.lineCount : 0;

  let score = 1.0;

  if (changeRatio > 0.5) score -= 0.1;
  if (changeRatio > 1.0) score -= 0.2;
  if (removedLines > addedLines && changeRatio < 0.2) score += 0.1;

  return Math.max(0, Math.min(1, score));
};

const detectConflicts = (results) => {
  const conflicts = [];
  const fileMap = new Map();

  for (const result of results) {
    const { path: filePath, hunks } = result;

    if (!fileMap.has(filePath)) {
      fileMap.set(filePath, []);
    }
    fileMap.get(filePath).push({ agent: result.agentId, hunks });
  }

  for (const [filePath, fileResults] of fileMap.entries()) {
    if (fileResults.length < 2) continue;

    const fileConflicts = [];
    const allHunks = fileResults.flatMap((fr) =>
      fr.hunks.map((h) => ({ ...h, agent: fr.agent })),
    );

    for (let i = 0; i < allHunks.length; i++) {
      for (let j = i + 1; j < allHunks.length; j++) {
        const h1 = allHunks[i];
        const h2 = allHunks[j];

        if (h1.agent === h2.agent) continue;

        const overlap = checkHunkOverlap(h1, h2);
        if (overlap.type !== "none") {
          fileConflicts.push({
            type: overlap.type,
            agentA: h1.agent,
            agentB: h2.agent,
            hunkA: h1,
            hunkB: h2,
            overlap: overlap.details,
          });
        }
      }
    }

    if (fileConflicts.length > 0) {
      conflicts.push({
        path: filePath,
        conflicts: fileConflicts,
      });
    }
  }

  return conflicts;
};

const checkHunkOverlap = (h1, h2) => {
  const h1End = h1.oldStart + (h1.oldLines || 1) - 1;
  const h2End = h2.oldStart + (h2.oldLines || 1) - 1;

  if (h1.oldStart === h2.oldStart && h1.oldLines === h2.oldLines) {
    return { type: "exact", details: { start: h1.oldStart, end: h1End } };
  }

  if (h1.oldStart <= h2End && h2.oldStart <= h1End) {
    return {
      type: "partial",
      details: {
        start: Math.max(h1.oldStart, h2.oldStart),
        end: Math.min(h1End, h2End),
      },
    };
  }

  return { type: "none" };
};

const generateMergePreview = async (consolidationId) => {
  const state = await readConsolidationState();
  const consolidation = state.consolidations.find(
    (c) => c.id === consolidationId,
  );

  if (!consolidation) {
    throw new Error(`Consolidation not found: ${consolidationId}`);
  }

  const { agentResults, projectDirectory, baseBranch } = consolidation;
  const scoredResults = [];

  for (const result of agentResults) {
    const files = await collectAgentResultFiles(
      result.worktreePath,
      baseBranch,
    );

    for (const fileResult of files) {
      const scored = await scoreAgentResult(
        result.worktreePath,
        fileResult.path,
        fileResult.diff,
        agentResults.filter((ar) => ar.id !== result.id),
      );
      scoredResults.push({
        ...scored,
        agentId: result.id,
        agentName: result.name,
      });
    }
  }

  const conflicts = detectConflicts(scoredResults);
  const autoMergeable = scoredResults.filter(
    (sr) => !conflicts.some((c) => c.path === sr.path),
  );

  return {
    consolidationId,
    totalFiles: scoredResults.length,
    autoMergeable: autoMergeable.length,
    conflictingFiles: conflicts.length,
    files: scoredResults,
    conflicts,
    recommendedStrategy:
      conflicts.length === 0 ? MERGE_STRATEGY.AUTO : MERGE_STRATEGY.VOTING,
  };
};

const collectAgentResultFiles = async (worktreePath, baseBranch) => {
  const { getDiff: gitGetDiff } = await import("./git-service.js");
  const files = [];

  try {
    const diff = await gitGetDiff(worktreePath, {});
    if (!diff) return files;

    const fileBlocks = diff.split(/^diff --git a\/(.+?) b\/(.+?)$/gm).slice(1);

    for (let i = 0; i < fileBlocks.length; i += 2) {
      const filePath = fileBlocks[i];
      const fileDiff = fileBlocks[i + 1] || "";

      if (filePath && !filePath.startsWith(".opencode")) {
        files.push({
          path: filePath,
          diff: `diff --git a/${filePath} b/${filePath}\n${fileDiff}`,
        });
      }
    }
  } catch (error) {
    console.error(
      `[result-consolidator] Failed to collect files from ${worktreePath}:`,
      error,
    );
  }

  return files;
};

const createBundleForAgentResult = async ({
  consolidationId,
  baseBranch,
  result,
  touchedPaths,
}) => {
  const bundleId = `bundle-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
  const bundle = await saveResultBundle({
    bundleId,
    bundleVersion: 1,
    consolidationId,
    agentId: result.id,
    worktreePath: result.worktreePath,
    branchName: result.branchName,
    baseBranch,
    touchedPaths,
    riskFlags: [],
    rationale: "",
    createdAt: Date.now(),
  });
  return bundle;
};

export const initiateConsolidation = async (params) => {
  const {
    projectDirectory,
    baseBranch,
    agentIds,
    strategy = MERGE_STRATEGY.AUTO,
  } = params;

  if (!projectDirectory || !baseBranch || !agentIds || agentIds.length === 0) {
    throw new Error("projectDirectory, baseBranch, and agentIds are required");
  }

  const consolidationId = `consolidation-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

  const state = await readConsolidationState();

  const consolidation = {
    id: consolidationId,
    projectDirectory,
    baseBranch,
    agentIds,
    strategy,
    status: "pending",
    createdAt: Date.now(),
    startedAt: null,
    completedAt: null,
    mergeResult: null,
    conflicts: [],
  };

  state.consolidations.push(consolidation);
  await writeConsolidationState(state);

  console.log(
    `[result-consolidator] Consolidation initiated: ${consolidationId}`,
  );

  void emitSwarmEvent({
    type: SWARM_EVENT_TYPES.CONSOLIDATION_INITIATED,
    timestamp: Date.now(),
    properties: {
      consolidationId,
      projectDirectory,
      baseBranch,
      agentIds,
      strategy,
    },
  });

  return consolidation;
};

export const analyzeResults = async (consolidationId, agentResults) => {
  const state = await readConsolidationState();
  const consolidationIndex = state.consolidations.findIndex(
    (c) => c.id === consolidationId,
  );

  if (consolidationIndex === -1) {
    throw new Error(`Consolidation not found: ${consolidationId}`);
  }

  state.consolidations[consolidationIndex].status = "analyzing";
  state.consolidations[consolidationIndex].startedAt = Date.now();
  state.consolidations[consolidationIndex].agentResults = agentResults;
  await writeConsolidationState(state);

  // Create/refresh bundles per agent with touched paths.
  const bundlesByAgentId = {};
  for (const result of agentResults) {
    const files = await collectAgentResultFiles(
      result.worktreePath,
      state.consolidations[consolidationIndex].baseBranch,
    );
    const touchedPaths = files.map((f) => f.path);
    const bundle = await createBundleForAgentResult({
      consolidationId,
      baseBranch: state.consolidations[consolidationIndex].baseBranch,
      result,
      touchedPaths,
    });
    bundlesByAgentId[result.id] = bundle.bundleId;
  }
  state.consolidations[consolidationIndex].bundlesByAgentId = bundlesByAgentId;
  await writeConsolidationState(state);

  const preview = await generateMergePreview(consolidationId);

  state.consolidations[consolidationIndex].status = "analyzed";
  state.consolidations[consolidationIndex].conflicts = preview.conflicts;
  state.consolidations[consolidationIndex].preview = preview;
  await writeConsolidationState(state);

  void emitSwarmEvent({
    type: SWARM_EVENT_TYPES.CONSOLIDATION_ANALYZED,
    timestamp: Date.now(),
    properties: {
      consolidationId,
      totalFiles: preview.totalFiles,
      conflictingFiles: preview.conflictingFiles,
    },
  });

  return preview;
};

export const resolveConflicts = async (
  consolidationId,
  resolutions,
  strategyOverride,
) => {
  const { checkConsensus } = await import("./swarm/vote-manager.js");
  const state = await readConsolidationState();
  // ...
  const consolidationIndex = state.consolidations.findIndex(
    (c) => c.id === consolidationId,
  );

  if (consolidationIndex === -1) {
    throw new Error(`Consolidation not found: ${consolidationId}`);
  }

  const consolidation = state.consolidations[consolidationIndex];
  const strategy = strategyOverride || consolidation.strategy;

  const validation = validateResolutions(resolutions);
  if (!validation.ok) {
    throw new Error(validation.error || "Invalid resolutions");
  }

  // Consensus Check for Voting/Union strategies
  if (strategy === "voting" || strategy === "strict") {
    const consensus = checkConsensus(consolidationId, 1, strategy === "strict");
    if (!consensus.consensus) {
      throw new Error(`Consensus failed: ${consensus.reason}`);
    }
  }

  const mergePlan = {
    filesToMerge: resolutions
      .filter((r) => r.action && r.action !== "reject")
      .map((r) => ({
        path: r.path,
        action: r.action,
        sourceAgent: r.sourceAgent ?? null,
        sourceBranch: r.sourceBranch ?? null,
      })),
    filesToReject: resolutions
      .filter((r) => r.action === "reject")
      .map((r) => ({ path: r.path })),
    strategy,
  };

  state.consolidations[consolidationIndex].status = "ready";
  state.consolidations[consolidationIndex].mergePlan = mergePlan;
  state.consolidations[consolidationIndex].strategy = strategy;
  await writeConsolidationState(state);

  void emitSwarmEvent({
    type: SWARM_EVENT_TYPES.CONSOLIDATION_RESOLVED,
    timestamp: Date.now(),
    properties: {
      consolidationId,
      status: "ready",
      mergeCount: mergePlan.filesToMerge.length,
      rejectCount: mergePlan.filesToReject.length,
      strategy,
    },
  });

  return mergePlan;
};

export const executeMerge = async (consolidationId, targetBranch) => {
  const state = await readConsolidationState();
  const consolidationIndex = state.consolidations.findIndex(
    (c) => c.id === consolidationId,
  );

  if (consolidationIndex === -1) {
    throw new Error(`Consolidation not found: ${consolidationId}`);
  }

  const consolidation = state.consolidations[consolidationIndex];

  if (consolidation.status !== "ready") {
    state.consolidations[consolidationIndex].status = "blocked";
    state.consolidations[consolidationIndex].blockedReason = "not_ready";
    state.consolidations[consolidationIndex].blockedAt = Date.now();
    await writeConsolidationState(state);

    void emitSwarmEvent({
      type: SWARM_EVENT_TYPES.CONSOLIDATION_EXPORTED,
      timestamp: Date.now(),
      properties: {
        consolidationId,
        phase: "blocked",
        targetBranch,
        ok: false,
        reason: "not_ready",
        status: consolidation.status,
      },
    });

    throw new Error(
      `Consolidation not ready for merge. Current status: ${consolidation.status}`,
    );
  }

  const { mergePlan, projectDirectory } = consolidation;
  const results = {
    merged: [],
    failed: [],
    errors: [],
  };

  void emitSwarmEvent({
    type: SWARM_EVENT_TYPES.CONSOLIDATION_EXPORTED,
    timestamp: Date.now(),
    properties: {
      consolidationId,
      phase: "starting",
      targetBranch,
    },
  });

  if (!targetBranch || typeof targetBranch !== "string") {
    throw new Error("targetBranch is required");
  }

  const status = await getStatus(projectDirectory);
  const hasLocalChanges = Array.isArray(status?.files)
    ? status.files.length > 0
    : false;
  if (hasLocalChanges) {
    state.consolidations[consolidationIndex].status = "blocked";
    state.consolidations[consolidationIndex].blockedReason =
      "dirty_working_tree";
    state.consolidations[consolidationIndex].blockedAt = Date.now();
    await writeConsolidationState(state);

    void emitSwarmEvent({
      type: SWARM_EVENT_TYPES.MERGE_BLOCKED,
      timestamp: Date.now(),
      properties: {
        consolidationId,
        reason: "dirty_working_tree",
        targetBranch,
      },
    });

    void emitSwarmEvent({
      type: SWARM_EVENT_TYPES.CONSOLIDATION_EXPORTED,
      timestamp: Date.now(),
      properties: {
        consolidationId,
        phase: "blocked",
        targetBranch,
        ok: false,
        reason: "dirty_working_tree",
      },
    });
    throw new Error(
      "Export blocked: project directory has uncommitted changes. Commit/stash changes and retry.",
    );
  }

  const branches = await getBranches(projectDirectory);
  const preExportBranch =
    typeof branches.current === "string" && branches.current.trim().length > 0
      ? branches.current
      : null;
  const localBranches = new Set(
    branches.all
      .filter((b) => typeof b === "string" && !b.startsWith("remotes/"))
      .map((b) => (b === "*" ? branches.current : b))
      .filter(Boolean),
  );

  if (branches.current !== targetBranch) {
    if (localBranches.has(targetBranch)) {
      await checkoutBranch(projectDirectory, targetBranch);
    } else {
      await createBranch(projectDirectory, targetBranch, {
        startPoint: consolidation.baseBranch || "HEAD",
      });
    }
  }

  state.consolidations[consolidationIndex].preExportBranch = preExportBranch;
  await writeConsolidationState(state);

  // Gate merge/export on verification (best-effort; records results even when runner isn't available).
  const bundlesByAgentId = consolidation.bundlesByAgentId || {};
  const verificationResults = {};
  const uniqueAgentIds = new Set(
    mergePlan.filesToMerge.map((f) => f.sourceAgent).filter(Boolean),
  );

  for (const agentId of uniqueAgentIds) {
    const bundleId = bundlesByAgentId[agentId];
    if (!bundleId) continue;

    const bundle = await readResultBundle(bundleId);
    if (!bundle) continue;

    const computed = computeVerificationTier({
      touchedPaths: bundle.touchedPaths,
      riskFlags: bundle.riskFlags,
    });
    const verification = await runVerificationForTier({
      tier: computed.tier,
      cwd: projectDirectory,
      bundleId,
    });
    verificationResults[agentId] = {
      bundleId,
      tier: computed.tier,
      ok: verification.ok,
      skipped: verification.skipped,
      checks:
        verification.checks?.map((c) => ({
          script: c.script,
          ok: c.ok,
          code: c.code,
        })) ?? [],
    };
  }

  // If any verification failed (and was not skipped), stop merge to preserve reliability.
  const failed = Object.values(verificationResults).find(
    (v) => v && v.ok === false && v.skipped !== true,
  );
  if (failed) {
    const error = `Verification failed (bundle=${failed.bundleId}, tier=${failed.tier}). Merge blocked.`;
    state.consolidations[consolidationIndex].status = "blocked";
    state.consolidations[consolidationIndex].verification = verificationResults;
    state.consolidations[consolidationIndex].blockedReason =
      "verification_failed";
    state.consolidations[consolidationIndex].blockedAt = Date.now();
    await writeConsolidationState(state);

    void emitSwarmEvent({
      type: SWARM_EVENT_TYPES.MERGE_BLOCKED,
      timestamp: Date.now(),
      properties: {
        consolidationId,
        bundleId: failed.bundleId,
        tier: failed.tier,
        reason: "verification_failed",
      },
    });

    void emitSwarmEvent({
      type: SWARM_EVENT_TYPES.CONSOLIDATION_EXPORTED,
      timestamp: Date.now(),
      properties: {
        consolidationId,
        phase: "blocked",
        targetBranch,
        ok: false,
        reason: "verification_failed",
        tier: failed.tier,
        bundleId: failed.bundleId,
      },
    });
    throw new Error(error);
  }

  for (const fileToMerge of mergePlan.filesToMerge) {
    try {
      if (fileToMerge.action === "keep-ours") {
        // Intentionally keep the current file content in the target project directory.
        results.merged.push(fileToMerge.path);
        continue;
      }

      const sourceWorktreePath = consolidation.agentResults.find(
        (ar) => ar.id === fileToMerge.sourceAgent,
      )?.worktreePath;

      if (!sourceWorktreePath) {
        throw new Error(
          `Agent worktree not found for ${fileToMerge.sourceAgent}`,
        );
      }

      const sourceFilePath = path.join(sourceWorktreePath, fileToMerge.path);
      const targetFilePath = path.join(projectDirectory, fileToMerge.path);

      const content = await fs.readFile(sourceFilePath, "utf8");
      await fs.mkdir(path.dirname(targetFilePath), { recursive: true });
      await fs.writeFile(targetFilePath, content, "utf8");

      results.merged.push(fileToMerge.path);
    } catch (error) {
      results.failed.push(fileToMerge.path);
      results.errors.push({
        path: fileToMerge.path,
        error: error.message,
      });
    }
  }

  const commitMessage = `Merge agent results from consolidation ${consolidationId}\n\nAgents involved: ${consolidation.agentIds.join(", ")}\nStrategy: ${consolidation.strategy}`;

  try {
    await commit(projectDirectory, commitMessage, { addAll: true });
  } catch (error) {
    console.error("[result-consolidator] Failed to commit merge:", error);
    results.errors.push({ error: error.message });
  }

  const mergeFinishedAt = Date.now();
  const artifactsDir = path.join(CONSOLIDATION_ARTIFACTS_DIR, consolidationId);
  const mergeReportPath = path.join(artifactsDir, "merge-report.md");

  try {
    await fs.mkdir(artifactsDir, { recursive: true });
    const verificationLines = Object.entries(verificationResults).map(
      ([agentId, v]) =>
        `- Agent \`${agentId}\`: bundle=\`${v.bundleId}\` tier=${v.tier} ok=${v.ok} skipped=${v.skipped}`,
    );

    const report = [
      `# Merge Report (${consolidationId})`,
      ``,
      `- Project: \`${projectDirectory}\``,
      `- Base branch: \`${consolidation.baseBranch}\``,
      `- Target branch: \`${targetBranch}\``,
      `- Strategy: \`${consolidation.strategy}\``,
      `- Time: ${new Date(mergeFinishedAt).toISOString()}`,
      ``,
      `## Verification`,
      ...(verificationLines.length > 0 ? verificationLines : ["- (none)"]),
      ``,
      `## Merge Result`,
      `- Merged files: ${results.merged.length}`,
      `- Failed files: ${results.failed.length}`,
      `- Errors: ${results.errors.length}`,
      ``,
    ].join("\n");

    await fs.writeFile(mergeReportPath, report, "utf8");
  } catch (reportError) {
    console.warn(
      "[result-consolidator] Failed to write merge report:",
      reportError,
    );
  }

  state.consolidations[consolidationIndex].status = "completed";
  state.consolidations[consolidationIndex].completedAt = mergeFinishedAt;
  state.consolidations[consolidationIndex].mergeResult = results;
  state.consolidations[consolidationIndex].verification = verificationResults;
  state.consolidations[consolidationIndex].mergeReportPath = mergeReportPath;
  await writeConsolidationState(state);

  // Best-effort: restore original branch to avoid surprising operator context.
  if (preExportBranch && preExportBranch !== targetBranch) {
    try {
      await checkoutBranch(projectDirectory, preExportBranch);
    } catch (restoreError) {
      console.warn(
        `[result-consolidator] Failed to restore branch ${preExportBranch}:`,
        restoreError?.message || restoreError,
      );
      void emitSwarmEvent({
        type: "export.restore-branch-failed",
        timestamp: Date.now(),
        properties: {
          consolidationId,
          preExportBranch,
          targetBranch,
          message: restoreError?.message || String(restoreError),
        },
      });
    }
  }

  console.log(
    `[result-consolidator] Merge completed for consolidation: ${consolidationId}`,
  );

  void emitSwarmEvent({
    type: SWARM_EVENT_TYPES.MERGE_FINISHED,
    timestamp: mergeFinishedAt,
    properties: {
      consolidationId,
      ok: results.errors.length === 0,
      mergedCount: results.merged.length,
      reportPath: mergeReportPath,
    },
  });

  void emitSwarmEvent({
    type: SWARM_EVENT_TYPES.CONSOLIDATION_EXPORTED,
    timestamp: mergeFinishedAt,
    properties: {
      consolidationId,
      phase: "finished",
      targetBranch,
      ok: results.errors.length === 0,
      reportPath: mergeReportPath,
    },
  });

  return {
    ...results,
    verification: verificationResults,
    reportPath: mergeReportPath,
  };
};

export const verifyConsolidation = async (consolidationId) => {
  const state = await readConsolidationState();
  const consolidationIndex = state.consolidations.findIndex(
    (c) => c.id === consolidationId,
  );

  if (consolidationIndex === -1) {
    throw new Error(`Consolidation not found: ${consolidationId}`);
  }

  const consolidation = state.consolidations[consolidationIndex];
  const { projectDirectory } = consolidation;

  const bundlesByAgentId = consolidation.bundlesByAgentId || {};
  const verificationResults = {};

  for (const [agentId, bundleId] of Object.entries(bundlesByAgentId)) {
    const bundle = await readResultBundle(bundleId);
    if (!bundle) continue;

    const computed = computeVerificationTier({
      touchedPaths: bundle.touchedPaths,
      riskFlags: bundle.riskFlags,
    });

    const verification = await runVerificationForTier({
      tier: computed.tier,
      cwd: projectDirectory,
      bundleId,
    });

    verificationResults[agentId] = {
      bundleId,
      tier: computed.tier,
      ok: verification.ok,
      skipped: verification.skipped,
      checks:
        verification.checks?.map((c) => ({
          script: c.script,
          ok: c.ok,
          code: c.code,
        })) ?? [],
    };
  }

  const failed = Object.values(verificationResults).find(
    (v) => v && v.ok === false && v.skipped !== true,
  );

  state.consolidations[consolidationIndex].verification = verificationResults;
  if (failed) {
    state.consolidations[consolidationIndex].status = "blocked";
    state.consolidations[consolidationIndex].blockedReason =
      "verification_failed";
    state.consolidations[consolidationIndex].blockedAt = Date.now();
  }
  await writeConsolidationState(state);

  return {
    ok: !failed,
    verification: verificationResults,
    blockedReason: failed ? "verification_failed" : null,
  };
};

const applyMergeStrategy = async (
  projectDirectory,
  baseBranch,
  strategy,
  mergePlan,
  conflicts,
) => {
  const mergedFiles = [];

  try {
    const repoDir = path.normalize(projectDirectory);
    const { spawn: gitSpawn } = await import("child_process");

    for (const fileToMerge of mergePlan.filesToMerge) {
      let mergedContent = "";

      switch (strategy) {
        case MERGE_STRATEGY.KEEP_OURS:
          mergedContent = fileToMerge.sourceAgent || "";
          break;

        case MERGE_STRATEGY.KEEP_THEIRS:
          const theirsAgent = mergePlan.filesToMerge.find(
            (f) =>
              f.path === fileToMerge.path &&
              f.sourceAgent !== fileToMerge.sourceAgent,
          );
          mergedContent = theirsAgent?.sourceAgent || "";
          break;

        case MERGE_STRATEGY.VOTING:
          const samePathFiles = mergePlan.filesToMerge.filter(
            (f) => f.path === fileToMerge.path,
          );
          const votes = samePathFiles.map((f) => f.sourceAgent || "");
          mergedContent =
            votes.reduce((mostVoted, vote) => {
              const count = votes.filter((v) => v === vote).length;
              return count > (mostVoted.count || 0) ? vote : mostVoted.agent;
            }, "").agent || "";
          break;

        case MERGE_STRATEGY.UNION:
          const unionAgents = mergePlan.filesToMerge.filter(
            (f) => f.path === fileToMerge.path,
          );
          const allChanges = unionAgents
            .map((f) => f.sourceAgent || "")
            .join("\n");
          const uniqueChanges = [...new Set(allChanges.split("\n"))].join("\n");
          mergedContent = uniqueChanges;
          break;

        case MERGE_STRATEGY.MANUAL:
          mergedContent = fileToMerge.sourceAgent || "";
          break;

        default:
          console.warn(`[result-consolidator] Unknown strategy: ${strategy}`);
          mergedContent = fileToMerge.sourceAgent || "";
          break;
      }

      if (mergedContent) {
        const filePath = path.join(repoDir, fileToMerge.path);
        await fs.mkdir(path.dirname(filePath), { recursive: true });
        await fs.writeFile(filePath, mergedContent, "utf8");

        try {
          await new Promise((resolve, reject) => {
            const gitAdd = gitSpawn("git", ["add", fileToMerge.path], {
              cwd: repoDir,
            });
            gitAdd.on("close", resolve);
            gitAdd.on("error", reject);
          });
        } catch (addError) {
          console.warn(
            `[result-consolidator] Git add failed for ${fileToMerge.path}:`,
            addError.message,
          );
        }

        mergedFiles.push({
          path: fileToMerge.path,
          strategy: strategy,
          content: mergedContent,
          mergedAt: Date.now(),
        });
      }
    }

    const rejectedPaths = mergePlan.filesToReject.map((f) => f.path);

    console.log(
      `[result-consolidator] Applied strategy ${strategy}: ${mergedFiles.length} files merged, ${rejectedPaths.length} rejected`,
    );

    return {
      success: true,
      mergedFiles,
      rejectedFiles: rejectedPaths,
      strategy,
    };
  } catch (error) {
    console.error(
      "[result-consolidator] Failed to apply merge strategy:",
      error,
    );
    return {
      success: false,
      mergedFiles: [],
      rejectedFiles: mergePlan.filesToReject.map((f) => f.path),
      strategy,
      error: error.message,
    };
  }
};

export const getConsolidation = async (consolidationId) => {
  const state = await readConsolidationState();
  return state.consolidations.find((c) => c.id === consolidationId) || null;
};

export const getAllConsolidations = async (options = {}) => {
  const { projectDirectory, status } = options;
  const state = await readConsolidationState();

  let consolidations = [...state.consolidations];

  if (status) {
    consolidations = consolidations.filter((c) => c.status === status);
  }

  if (projectDirectory) {
    consolidations = consolidations.filter(
      (c) => c.projectDirectory === projectDirectory,
    );
  }

  return consolidations;
};

export const deleteConsolidation = async (consolidationId) => {
  const state = await readConsolidationState();
  state.consolidations = state.consolidations.filter(
    (c) => c.id !== consolidationId,
  );
  await writeConsolidationState(state);
  return { success: true };
};

export { MERGE_STRATEGY };
