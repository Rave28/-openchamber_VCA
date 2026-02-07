import { create } from "zustand";
import { devtools } from "zustand/middleware";
import type {
  LogEntry,
  LogLevelFilter,
  MissionData,
  SwarmTaskData,
} from "@/types/agent";

type SwarmEvent = {
  id: string;
  cursor: number;
  type: string;
  timestamp: number;
  properties?: Record<string, unknown>;
};

const formatBytes = (value: unknown) => {
  const bytes =
    typeof value === "number" && Number.isFinite(value) ? value : null;
  if (bytes === null) return "";
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${Math.round(gb * 10) / 10}GB`;
  const mb = bytes / (1024 * 1024);
  return `${Math.round(mb)}MB`;
};

const toLogEntry = (event: SwarmEvent): LogEntry => {
  const type = event.type || "swarm.event";
  const level: LogEntry["level"] =
    type === "watchdog.error"
      ? "error"
      : type === "agent.stalled" || type === "worktrees.disk-warning"
        ? "warn"
        : "info";

  const agentId = String(event.properties?.agentId ?? "");
  const consolidationId = String(event.properties?.consolidationId ?? "");
  const projectDirectory = String(event.properties?.projectDirectory ?? "");
  const phase = String(event.properties?.phase ?? "");
  const okFlag =
    typeof event.properties?.ok === "boolean" ? event.properties.ok : null;
  const reason = String(event.properties?.reason ?? "");
  const tier =
    typeof event.properties?.tier === "number" ? event.properties.tier : null;
  const targetBranch = String(event.properties?.targetBranch ?? "");

  const message =
    type === "agent.stalled"
      ? `Agent stalled: ${agentId || event.id}`
      : type === "worktrees.disk-warning"
        ? `Disk warning: ${formatBytes(event.properties?.bytes)} / ${formatBytes(event.properties?.thresholdBytes)}${projectDirectory ? ` (${projectDirectory})` : ""}`
        : type === "consolidation.initiated"
          ? `Consolidation started: ${consolidationId || ""}`.trim()
          : type === "consolidation.analyzed"
            ? `Consolidation analyzed: ${consolidationId || ""}`.trim()
            : type === "consolidation.resolved"
              ? `Consolidation ready: ${consolidationId || ""}`.trim()
              : type === "consolidation.exported"
                ? `Consolidation export ${phase || "update"}: ${consolidationId || ""}${okFlag === null ? "" : okFlag ? " (ok)" : " (fail)"}`.trim()
                : type === "verification.finished"
                  ? `Verification finished`
                  : type === "merge.finished"
                    ? `Merge finished`
                    : type === "merge.blocked"
                      ? reason === "dirty_working_tree"
                        ? `Export blocked (dirty working tree): ${consolidationId || ""}`.trim()
                        : reason === "verification_failed"
                          ? `Export blocked (verification tier ${tier ?? "?"})${consolidationId ? `: ${consolidationId}` : ""}`.trim()
                          : `Export blocked${targetBranch ? ` (${targetBranch})` : ""}${consolidationId ? `: ${consolidationId}` : ""}`.trim()
                      : type === "vote.cast"
                        ? `Vote cast on ${consolidationId || agentId || "subject"}: ${event.properties?.verdict || ""}`.trim()
                        : type === "vote.decided"
                          ? `Consensus reached on ${consolidationId || "subject"}: ${event.properties?.verdict || ""}`.trim()
                          : type;

  return {
    timestamp:
      typeof event.timestamp === "number" ? event.timestamp : Date.now(),
    level,
    message,
    data: {
      type,
      ...(event.properties && typeof event.properties === "object"
        ? event.properties
        : {}),
    },
  };
};

interface SwarmEventsStore {
  logs: LogEntry[];
  cursor: number;
  isRunning: boolean;
  error: string | null;
  logLevelFilter: LogLevelFilter;
  missions: Record<string, MissionData>;

  setLogLevelFilter: (level: LogLevelFilter) => void;
  clearLogs: () => void;
  start: () => void;
  stop: () => void;
}

export const useSwarmEventsStore = create<SwarmEventsStore>()(
  devtools((set, get) => {
    let abortController: AbortController | null = null;
    let pollTimer: number | null = null;
    const seenEventIds = new Set<string>();
    let consecutiveErrors = 0;
    let lastEventAt = 0;

    const computeNextDelayMs = () => {
      const visible =
        typeof document !== "undefined"
          ? document.visibilityState !== "hidden"
          : true;
      const now = Date.now();
      const recentlyActive = now - lastEventAt < 15_000;

      // Fast when visible and events are flowing; slow when hidden/idle.
      const base = visible && recentlyActive ? 1_250 : visible ? 3_000 : 8_000;

      if (consecutiveErrors <= 0) return base;
      const backoff = Math.min(
        20_000,
        1_500 * Math.pow(2, Math.min(4, consecutiveErrors)),
      );
      return Math.max(base, backoff);
    };

    const schedule = () => {
      if (pollTimer) window.clearTimeout(pollTimer);
      pollTimer = window.setTimeout(() => void poll(), computeNextDelayMs());
    };

    const poll = async () => {
      if (!get().isRunning) return;
      abortController?.abort();
      abortController = new AbortController();

      try {
        const cursor = get().cursor;
        const params = new URLSearchParams();
        if (cursor > 0) params.set("cursor", String(cursor));
        params.set("wait", "20000");

        const response = await fetch(`/api/swarm/events?${params.toString()}`, {
          signal: abortController.signal,
          headers: { Accept: "application/json" },
        });

        if (!response.ok) {
          throw new Error(`swarm events http ${response.status}`);
        }

        const payload = (await response.json()) as {
          events?: SwarmEvent[];
          nextCursor?: number;
          earliestCursor?: number;
        };

        const events = Array.isArray(payload.events) ? payload.events : [];
        const nextCursor =
          typeof payload.nextCursor === "number" ? payload.nextCursor : cursor;
        const earliestCursor =
          typeof payload.earliestCursor === "number"
            ? payload.earliestCursor
            : null;

        if (
          earliestCursor !== null &&
          cursor > 0 &&
          cursor < earliestCursor &&
          events.length === 0
        ) {
          // Client cursor fell behind retention window; resync to earliest.
          set((state) => ({
            cursor: Math.max(0, earliestCursor - 1),
            logs: [
              ...state.logs,
              {
                timestamp: Date.now(),
                level: "warn",
                message: `Swarm telemetry resynced (cursor behind retention)`,
                data: { cursor, earliestCursor },
              } as LogEntry,
            ].slice(-500),
          }));
          schedule();
          return;
        }

        const newLogs: LogEntry[] = [];
        for (const event of events) {
          if (!event || typeof event !== "object") continue;
          if (typeof event.id !== "string" || event.id.length === 0) continue;
          if (seenEventIds.has(event.id)) continue;
          seenEventIds.add(event.id);
          newLogs.push(toLogEntry(event));
        }

        // Process missions/tasks from events
        const state = get();
        const nextMissions = { ...state.missions };

        for (const event of events) {
          const props = event.properties || {};
          const missionId = props.missionId as string;

          if (event.type === "mission.created") {
            nextMissions[missionId] = {
              id: missionId,
              name: (props.name as string) || "New Mission",
              task: (props.task as string) || "",
              projectDirectory: props.projectDirectory as string,
              status: "pending",
              tasks: [],
              createdAt: event.timestamp,
              updatedAt: event.timestamp,
              routingMode:
                (props.routingMode as MissionData["routingMode"]) || "auto",
            };
          } else if (event.type === "agent.spawned" && missionId) {
            if (!nextMissions[missionId]) {
              // Auto-create mission if it doesn't exist but has an ID
              nextMissions[missionId] = {
                id: missionId,
                name: "Auto-detected Mission",
                task: "",
                projectDirectory: props.projectDirectory as string,
                status: "active",
                tasks: [],
                createdAt: event.timestamp,
                updatedAt: event.timestamp,
                routingMode: "auto",
              };
            }
            const task: SwarmTaskData = {
              id: props.agentId as string,
              missionId,
              role: (props.role as SwarmTaskData["role"]) || "executor",
              status: "active",
              providerId: props.providerId as string,
              createdAt: event.timestamp,
              updatedAt: event.timestamp,
            };
            nextMissions[missionId].tasks = [
              ...nextMissions[missionId].tasks.filter((t) => t.id !== task.id),
              task,
            ];
            nextMissions[missionId].status = "active";
          } else if (
            (event.type === "agent.completed" ||
              event.type === "agent.failed") &&
            missionId &&
            nextMissions[missionId]
          ) {
            const agentId = props.agentId as string;
            nextMissions[missionId].tasks = nextMissions[missionId].tasks.map(
              (t) => {
                if (t.id === agentId) {
                  return {
                    ...t,
                    status:
                      event.type === "agent.completed" ? "completed" : "failed",
                    updatedAt: event.timestamp,
                  };
                }
                return t;
              },
            );

            // Check if all tasks are completed
            const allDone = nextMissions[missionId].tasks.every(
              (t) => t.status === "completed",
            );
            const anyFailed = nextMissions[missionId].tasks.some(
              (t) => t.status === "failed",
            );
            if (allDone) nextMissions[missionId].status = "completed";
            else if (anyFailed) nextMissions[missionId].status = "failed";
          } else if (
            event.type === "agent.escalation-suggested" &&
            missionId &&
            nextMissions[missionId]
          ) {
            const agentId = props.agentId as string;
            nextMissions[missionId].tasks = nextMissions[missionId].tasks.map(
              (t) => {
                if (t.id === agentId) {
                  return {
                    ...t,
                    escalation: {
                      suggestedProviderId: props.suggestedProviderId as string,
                      reason: props.reason as string,
                      strategy: props.strategy as string,
                    },
                    updatedAt: event.timestamp,
                  };
                }
                return t;
              },
            );
          }
        }

        if (events.length > 0) {
          lastEventAt = Date.now();
        }
        consecutiveErrors = 0;

        set((state) => ({
          cursor: nextCursor,
          error: null,
          logs:
            newLogs.length > 0
              ? [...state.logs, ...newLogs].slice(-500)
              : state.logs,
          missions: nextMissions,
        }));

        schedule();
      } catch (error) {
        if (abortController?.signal.aborted) return;
        consecutiveErrors += 1;
        set({ error: error instanceof Error ? error.message : String(error) });
        schedule();
      }
    };

    const start = () => {
      if (get().isRunning) return;
      set({ isRunning: true });
      void poll();
    };

    const stop = () => {
      set({ isRunning: false });
      abortController?.abort();
      abortController = null;
      if (pollTimer) window.clearTimeout(pollTimer);
      pollTimer = null;
    };

    return {
      logs: [],
      cursor: 0,
      isRunning: false,
      error: null,
      logLevelFilter: "all",
      setLogLevelFilter: (level) => set({ logLevelFilter: level }),
      clearLogs: () => set({ logs: [], cursor: 0, error: null, missions: {} }),
      missions: {},
      start,
      stop,
    };
  }),
);
