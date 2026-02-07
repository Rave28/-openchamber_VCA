import os from "os";
import path from "path";
import fs from "fs/promises";
import {
  getAllAgents,
  AGENT_STATUS,
  failAgent,
} from "../git-worktree-service.js";
import { emitSwarmEvent } from "./event-log.js";
import { getEscalationRoute } from "./provider-router.js";
import { getMission } from "./mission-store.js";

const DEFAULT_POLL_INTERVAL_MS = 10_000;
const DEFAULT_STALL_MS = 5 * 60_000;
const DEFAULT_DISK_WARNING_BYTES = 6 * 1024 * 1024 * 1024; // 6GB (per project)

const getDirSizeBytes = async (dir) => {
  let total = 0;
  const entries = await fs
    .readdir(dir, { withFileTypes: true })
    .catch(() => []);
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      total += await getDirSizeBytes(full);
    } else if (entry.isFile()) {
      const stat = await fs.stat(full).catch(() => null);
      if (stat) total += stat.size;
    }
  }
  return total;
};

const resolveProjectWorktreesDir = (projectDirectory) =>
  path.join(projectDirectory, ".opencode", "worktrees");

export const startSwarmWatchdog = (options = {}) => {
  const configured = {
    pollIntervalMs: options.pollIntervalMs,
    stallMs: options.stallMs,
    diskWarningBytes: options.diskWarningBytes,
    autoFailStalled: options.autoFailStalled,
  };

  const pollIntervalMs =
    typeof configured.pollIntervalMs === "number" &&
    Number.isFinite(configured.pollIntervalMs)
      ? Math.max(1_000, Math.floor(options.pollIntervalMs))
      : DEFAULT_POLL_INTERVAL_MS;

  const stallMs =
    typeof configured.stallMs === "number" &&
    Number.isFinite(configured.stallMs)
      ? Math.max(30_000, Math.floor(options.stallMs))
      : DEFAULT_STALL_MS;

  const diskWarningBytes =
    typeof configured.diskWarningBytes === "number" &&
    Number.isFinite(configured.diskWarningBytes)
      ? Math.max(128 * 1024 * 1024, Math.floor(options.diskWarningBytes))
      : DEFAULT_DISK_WARNING_BYTES;

  const autoFailStalled = configured.autoFailStalled === true;

  let timer = null;
  let stopped = false;

  const lastStallEventByAgentId = new Map();
  const lastDiskProbeAt = { value: 0 };
  const lastDiskEventByProject = new Map();
  const autoFailedAgents = new Set();

  const tick = async () => {
    if (stopped) return;

    const now = Date.now();
    try {
      const agents = await getAllAgents();
      const active = agents.filter((a) => a.status === AGENT_STATUS.ACTIVE);

      for (const agent of active) {
        const updatedAt =
          typeof agent.updatedAt === "number"
            ? agent.updatedAt
            : (agent.startedAt ?? agent.createdAt);
        const ageMs = now - updatedAt;
        if (ageMs < stallMs) continue;

        const lastEmittedAt = lastStallEventByAgentId.get(agent.id) || 0;
        if (now - lastEmittedAt < stallMs) continue;
        lastStallEventByAgentId.set(agent.id, now);

        void emitSwarmEvent({
          type: "agent.stalled",
          timestamp: now,
          properties: {
            agentId: agent.id,
            name: agent.name,
            projectDirectory: agent.projectDirectory,
            worktreePath: agent.worktreePath,
            branchName: agent.branchName,
            stallMs: ageMs,
            thresholdMs: stallMs,
          },
        });

        // Trigger Escalation Probe
        try {
          const mission = agent.missionId
            ? await getMission(agent.missionId)
            : null;
          const route = getEscalationRoute(
            {
              role: agent.type, // Map agent type to role
              attemptCount: agent.retryCount || 1,
              currentProviderId: agent.providerId,
              id: agent.id,
            },
            mission,
          );

          if (route) {
            void emitSwarmEvent({
              type: "agent.escalation-suggested",
              timestamp: now,
              properties: {
                agentId: agent.id,
                suggestedProviderId: route.providerId,
                reason: route.reason,
                strategy: route.strategy,
              },
            });
          }
        } catch (escError) {
          console.error("Watchdog escalation probe failed:", escError);
        }

        if (autoFailStalled && ageMs > stallMs * 2) {
          if (autoFailedAgents.has(agent.id)) {
            continue;
          }
          autoFailedAgents.add(agent.id);

          void emitSwarmEvent({
            type: "agent.auto-fail-requested",
            timestamp: now,
            properties: {
              agentId: agent.id,
              projectDirectory: agent.projectDirectory,
              worktreePath: agent.worktreePath,
              branchName: agent.branchName,
              stallMs: ageMs,
            },
          });

          try {
            await failAgent(
              agent.id,
              new Error("Watchdog auto-failed stalled agent"),
            );
            void emitSwarmEvent({
              type: "agent.auto-failed",
              timestamp: Date.now(),
              properties: { agentId: agent.id },
            });
          } catch (autoFailError) {
            void emitSwarmEvent({
              type: "agent.auto-fail-error",
              timestamp: Date.now(),
              properties: {
                agentId: agent.id,
                message: autoFailError?.message || String(autoFailError),
              },
            });
          }
        }
      }
    } catch (error) {
      void emitSwarmEvent({
        type: "watchdog.error",
        timestamp: now,
        properties: {
          message: error instanceof Error ? error.message : String(error),
        },
      });
    }

    // Disk warning (best-effort, throttled)
    try {
      const sinceProbe = now - lastDiskProbeAt.value;
      if (sinceProbe > 90_000) {
        lastDiskProbeAt.value = now;

        const agents = await getAllAgents();
        const activeAgents = agents.filter(
          (a) => a.status === AGENT_STATUS.ACTIVE,
        );

        // Group disk usage by projectDirectory (because worktrees live under the project).
        const projects = new Map();
        for (const agent of activeAgents) {
          if (!agent.projectDirectory) continue;
          const key = agent.projectDirectory;
          if (!projects.has(key)) {
            projects.set(key, resolveProjectWorktreesDir(key));
          }
        }

        for (const [projectDirectory, worktreesDir] of projects.entries()) {
          const bytes = await getDirSizeBytes(worktreesDir);
          if (bytes < diskWarningBytes) continue;

          const lastEmittedAt =
            lastDiskEventByProject.get(projectDirectory) || 0;
          if (now - lastEmittedAt < 5 * 60_000) continue; // at most every 5 minutes per project
          lastDiskEventByProject.set(projectDirectory, now);

          void emitSwarmEvent({
            type: "worktrees.disk-warning",
            timestamp: now,
            properties: {
              projectDirectory,
              bytes,
              thresholdBytes: diskWarningBytes,
              dir: worktreesDir,
            },
          });
        }
      }
    } catch {
      // ignore disk probe failures
    }

    timer = setTimeout(tick, pollIntervalMs);
  };

  timer = setTimeout(tick, pollIntervalMs);

  return {
    stop: () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
};
