import fs from "fs/promises";
import path from "path";
import os from "os";

const OPENCHAMBER_USER_CONFIG_ROOT = path.join(
  os.homedir(),
  ".config",
  "openchamber",
);

const SWARM_SETTINGS_FILE = path.join(
  OPENCHAMBER_USER_CONFIG_ROOT,
  "swarm-settings.json",
);

const sanitizeNumber = (value, fallback) => {
  const num =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim().length > 0
        ? Number(value)
        : NaN;
  return Number.isFinite(num) ? num : fallback;
};

export const DEFAULT_SWARM_SETTINGS = {
  eventMaxEvents: 10_000,
  watchdogPollIntervalMs: 10_000,
  watchdogStallMs: 5 * 60_000,
  watchdogDiskWarningBytes: 6 * 1024 * 1024 * 1024,
  watchdogAutoFailStalled: false,
};

export const readSwarmSettings = async () => {
  try {
    const raw = await fs.readFile(SWARM_SETTINGS_FILE, "utf8");
    const parsed = JSON.parse(raw);
    const merged = {
      ...DEFAULT_SWARM_SETTINGS,
      ...(parsed && typeof parsed === "object" ? parsed : {}),
    };
    return sanitizeSwarmSettings(merged);
  } catch (error) {
    if (error?.code === "ENOENT") {
      return { ...DEFAULT_SWARM_SETTINGS };
    }
    console.warn("[swarm-settings] Failed to read settings:", error);
    return { ...DEFAULT_SWARM_SETTINGS };
  }
};

export const writeSwarmSettings = async (next) => {
  const sanitized = sanitizeSwarmSettings(next);
  await fs.mkdir(path.dirname(SWARM_SETTINGS_FILE), { recursive: true });
  await fs.writeFile(SWARM_SETTINGS_FILE, JSON.stringify(sanitized, null, 2), "utf8");
  return sanitized;
};

export const sanitizeSwarmSettings = (raw) => {
  const base = raw && typeof raw === "object" ? raw : {};
  const eventMaxEvents = Math.max(
    500,
    Math.floor(sanitizeNumber(base.eventMaxEvents, DEFAULT_SWARM_SETTINGS.eventMaxEvents)),
  );
  const watchdogPollIntervalMs = Math.max(
    1_000,
    Math.floor(
      sanitizeNumber(
        base.watchdogPollIntervalMs,
        DEFAULT_SWARM_SETTINGS.watchdogPollIntervalMs,
      ),
    ),
  );
  const watchdogStallMs = Math.max(
    30_000,
    Math.floor(
      sanitizeNumber(base.watchdogStallMs, DEFAULT_SWARM_SETTINGS.watchdogStallMs),
    ),
  );
  const watchdogDiskWarningBytes = Math.max(
    128 * 1024 * 1024,
    Math.floor(
      sanitizeNumber(
        base.watchdogDiskWarningBytes,
        DEFAULT_SWARM_SETTINGS.watchdogDiskWarningBytes,
      ),
    ),
  );
  const watchdogAutoFailStalled = base.watchdogAutoFailStalled === true;

  return {
    eventMaxEvents,
    watchdogPollIntervalMs,
    watchdogStallMs,
    watchdogDiskWarningBytes,
    watchdogAutoFailStalled,
  };
};

