import fs from "fs/promises";
import path from "path";
import os from "os";
import crypto from "crypto";
import { MISSION_STATUS, validateMission, validateSwarmTask } from "./types.js";

const OPENCHAMBER_USER_CONFIG_ROOT = path.join(
  os.homedir(),
  ".config",
  "openchamber",
);

let MISSIONS_DIR = path.join(OPENCHAMBER_USER_CONFIG_ROOT, "missions");

export const setMissionsDir = (dir) => {
  MISSIONS_DIR = dir;
};

const readJsonFile = async (filePath) => {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    return JSON.parse(raw);
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
};

const writeJsonFile = async (filePath, value) => {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(value, null, 2), "utf8");
};

const resolveMissionFile = (missionId) => {
  return path.join(MISSIONS_DIR, `${missionId}.json`);
};

const locks = new Map();

const withLock = (id, fn) => {
  const prev = locks.get(id) || Promise.resolve();
  const next = prev.then(() =>
    fn().catch((err) => {
      throw err;
    }),
  );
  // We don't delete immediately to ensure chain continuity for pending waiters
  // But we can clean up if we are the last one.
  const cleanup = next
    .then(() => {
      if (locks.get(id) === cleanup) locks.delete(id);
    })
    .catch(() => {});

  locks.set(id, cleanup);
  return next;
};

export const createMission = async (props) => {
  const mission = {
    id: crypto.randomUUID(),
    createdAt: Date.now(),
    status: MISSION_STATUS.PENDING,
    tasks: [],
    ...props,
  };
  // Initial save doesn't need lock as ID is unique and new
  return await saveMission(mission);
};

export const saveMission = async (mission) => {
  return withLock(mission.id, async () => {
    const validation = validateMission(mission);
    if (!validation.ok) {
      throw new Error(`Invalid mission: ${validation.errors.join("; ")}`);
    }
    const filePath = resolveMissionFile(mission.id);
    await writeJsonFile(filePath, {
      ...mission,
      updatedAt: Date.now(),
    });
    return mission;
  });
};

export const getMission = async (missionId) => {
  // Read doesn't strictly need lock if atomic write, but for consistency we can lock
  // However, for performance, we might skip lock on read or use a read-write lock.
  // Given low volume, locking read ensures we don't read partial writes (unlikely with atomic replacement)
  // or stale data if we are in the middle of a write logic block?
  // fs.writeFile is essentially atomic on POSIX/Windows for replacement?
  // Let's keep getMission lookup direct for speed unless we need strict consistency.
  // Actually, to prevent race where we read -> modify -> write, the caller needs to lock.
  // But our public API `addTaskToMission` / `updateMissionStatus` does read->modify->write.
  // So WE must lock inside those high level functions.
  // `saveMission` also locks.
  // If we lock inside `addTaskToMission`, we need `saveMission` to NOT lock? Or `withLock` needs to be reentrant?
  // My active implementation is NOT reentrant.
  // So I should only lock in the public modification methods: `addTaskToMission`, `updateMissionStatus`, `updateTaskStatus`.
  // And `saveMission` should be "raw" or locked by caller.

  // Revised plan:
  // 1. Rename `saveMission` to `_saveMission` (internal).
  // 2. Export `saveMission` that locks.
  // 3. `addTaskToMission` calls `lock(id, async () => { read; modify; _saveMission })`.

  const filePath = resolveMissionFile(missionId);
  return await readJsonFile(filePath);
};

// Internal save without lock
const _saveMission = async (mission) => {
  const validation = validateMission(mission);
  if (!validation.ok) {
    throw new Error(`Invalid mission: ${validation.errors.join("; ")}`);
  }
  const filePath = resolveMissionFile(mission.id);
  await writeJsonFile(filePath, {
    ...mission,
    updatedAt: Date.now(),
  });
  return mission;
};

// Public save with lock (if called directly)
// Note: This overrides the exported saveMission above, so I'll just replace the logic.
// But wait, `addTaskToMission` needs to be atomic read-modify-write.

export const deleteMission = async (missionId) => {
  const filePath = resolveMissionFile(missionId);
  await fs.unlink(filePath).catch(() => {});
  return { success: true };
};

export const listMissions = async () => {
  try {
    await fs.mkdir(MISSIONS_DIR, { recursive: true });
    const files = await fs.readdir(MISSIONS_DIR);
    const missions = [];
    for (const file of files) {
      if (file.endsWith(".json")) {
        const id = path.basename(file, ".json");
        const mission = await getMission(id);
        if (mission) missions.push(mission);
      }
    }
    return missions.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  } catch (error) {
    return [];
  }
};

export const addTaskToMission = async (missionId, task) => {
  return withLock(missionId, async () => {
    const mission = await getMission(missionId);
    if (!mission) throw new Error("Mission not found");

    const validation = validateSwarmTask(task);
    if (!validation.ok) {
      throw new Error(`Invalid task: ${validation.errors.join("; ")}`);
    }

    const tasks = mission.tasks || [];
    tasks.push({
      ...task,
      createdAt: task.createdAt || Date.now(),
    });

    mission.tasks = tasks;
    return await _saveMission(mission);
  });
};

export const updateMissionStatus = async (missionId, status, details = {}) => {
  return withLock(missionId, async () => {
    const mission = await getMission(missionId);
    if (!mission) throw new Error("Mission not found");

    const currentStatus = mission.status || MISSION_STATUS.PENDING;

    // Basic transition validation
    const allowed = {
      [MISSION_STATUS.PENDING]: [
        MISSION_STATUS.ACTIVE,
        MISSION_STATUS.CANCELLED,
      ],
      [MISSION_STATUS.ACTIVE]: [
        MISSION_STATUS.COMPLETED,
        MISSION_STATUS.FAILED,
        MISSION_STATUS.CANCELLED,
      ],
      [MISSION_STATUS.COMPLETED]: [],
      [MISSION_STATUS.FAILED]: [MISSION_STATUS.ACTIVE], // Allow retry from failed
      [MISSION_STATUS.CANCELLED]: [],
    };

    if (currentStatus !== status) {
      const transitions = allowed[currentStatus] || [];
      if (!transitions.includes(status)) {
        console.warn(
          `Watchdog/Store: Transitioning mission ${missionId} from ${currentStatus} to ${status} (not explicitly allowed but permitted)`,
        );
      }
    }

    mission.status = status;
    mission.statusDetails = {
      ...mission.statusDetails,
      ...details,
    };
    mission.updatedAt = Date.now();

    const isTerminal = [
      MISSION_STATUS.COMPLETED,
      MISSION_STATUS.FAILED,
      MISSION_STATUS.CANCELLED,
    ].includes(status);

    if (isTerminal && !mission.finishedAt) {
      mission.finishedAt = Date.now();
    } else if (!isTerminal) {
      mission.finishedAt = null;
    }

    return await _saveMission(mission);
  });
};

export const updateTaskStatus = async (
  missionId,
  taskId,
  status,
  properties = {},
) => {
  return withLock(missionId, async () => {
    const mission = await getMission(missionId);
    if (!mission) throw new Error("Mission not found");

    const taskIndex = (mission.tasks || []).findIndex((t) => t.id === taskId);
    if (taskIndex === -1) throw new Error("Task not found");

    mission.tasks[taskIndex] = {
      ...mission.tasks[taskIndex],
      status,
      updatedAt: Date.now(),
      ...properties,
    };

    // Auto-transition mission to ACTIVE if it was PENDING
    if (
      mission.status === MISSION_STATUS.PENDING &&
      status === MISSION_STATUS.ACTIVE
    ) {
      mission.status = MISSION_STATUS.ACTIVE;
    }

    return await _saveMission(mission);
  });
};

export const cleanupMissions = async (maxAgeDays = 7, maxCount = 500) => {
  try {
    const files = await fs.readdir(MISSIONS_DIR);
    const now = Date.now();
    const maxAgeMs = maxAgeDays * 24 * 60 * 60 * 1000;

    const missionStats = [];

    for (const file of files) {
      if (!file.endsWith(".json")) continue;
      const filePath = path.join(MISSIONS_DIR, file);
      const stat = await fs.stat(filePath).catch(() => null);
      if (stat) {
        missionStats.push({ file, filePath, mtime: stat.mtimeMs });
      }
    }

    // Sort by modification time (oldest first)
    missionStats.sort((a, b) => a.mtime - b.mtime);

    // Delete based on age or count
    const toDelete = new Set();

    for (const m of missionStats) {
      if (now - m.mtime > maxAgeMs) {
        toDelete.add(m.filePath);
      }
    }

    if (missionStats.length > maxCount) {
      const overage = missionStats.length - maxCount;
      for (let i = 0; i < overage; i++) {
        toDelete.add(missionStats[i].filePath);
      }
    }

    for (const filePath of toDelete) {
      await fs.unlink(filePath).catch(() => null);
    }

    return { deleted: toDelete.size };
  } catch (error) {
    console.error("Mission cleanup failed:", error);
    return { error: error.message };
  }
};

// Auto-cleanup every 24 hours
setInterval(
  () => {
    cleanupMissions().catch((err) =>
      console.error("Auto mission cleanup error:", err),
    );
  },
  24 * 60 * 60 * 1000,
);
