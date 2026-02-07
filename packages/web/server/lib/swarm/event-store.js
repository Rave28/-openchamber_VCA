import fs from "fs/promises";
import path from "path";
import os from "os";
import crypto from "crypto";
import { normalizeSwarmEvent, validateSwarmEvent } from "./types.js";

const DEFAULT_MAX_EVENTS = 10_000;

const OPENCHAMBER_USER_CONFIG_ROOT = path.join(
  os.homedir(),
  ".config",
  "openchamber",
);

const SWARM_EVENTS_DIR = path.join(
  OPENCHAMBER_USER_CONFIG_ROOT,
  "swarm-events",
);

const safeFilenameFromKey = (key) =>
  crypto.createHash("sha256").update(key).digest("hex").slice(0, 24);

const resolveEventsFile = (namespace) => {
  const key =
    typeof namespace === "string" && namespace.trim()
      ? namespace.trim()
      : "default";
  return path.join(SWARM_EVENTS_DIR, `${safeFilenameFromKey(key)}.json`);
};

const readJsonFile = async (filePath) => {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    return JSON.parse(raw);
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    if (error instanceof SyntaxError) {
      console.warn(`[Swarm] Corrupted event store at ${filePath}, resetting.`);
      return null;
    }
    throw error;
  }
};

const writeJsonFile = async (filePath, value) => {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(value, null, 2), "utf8");
};

export const createSwarmEventStore = (options = {}) => {
  const maxEvents =
    typeof options.maxEvents === "number" &&
    Number.isFinite(options.maxEvents) &&
    options.maxEvents > 0
      ? Math.floor(options.maxEvents)
      : DEFAULT_MAX_EVENTS;

  const namespace =
    typeof options.namespace === "string" ? options.namespace : "default";
  const filePath = resolveEventsFile(namespace);

  let cache = null;
  let cacheTimestamp = 0;
  const cacheTtlMs = 750;

  const readState = async () => {
    const now = Date.now();
    if (cache && now - cacheTimestamp < cacheTtlMs) return cache;

    const loaded = await readJsonFile(filePath);
    const state = loaded && typeof loaded === "object" ? loaded : null;
    const normalized = {
      nextCursor:
        typeof state?.nextCursor === "number" &&
        Number.isFinite(state.nextCursor)
          ? state.nextCursor
          : 1,
      events: Array.isArray(state?.events) ? state.events : [],
    };

    cache = normalized;
    cacheTimestamp = now;
    return normalized;
  };

  const writeState = async (state) => {
    await writeJsonFile(filePath, state);
    cache = state;
    cacheTimestamp = Date.now();
  };

  const append = async (rawEvent) => {
    const normalized = normalizeSwarmEvent(rawEvent);
    if (!normalized) {
      return { ok: false, error: "Invalid event shape" };
    }
    const validation = validateSwarmEvent({
      ...normalized,
      timestamp: normalized.timestamp,
    });
    if (!validation.ok) {
      return { ok: false, error: validation.errors.join("; ") };
    }

    const state = await readState();
    const cursor = state.nextCursor;
    const id = normalized.id ?? crypto.randomUUID();

    const event = {
      id,
      cursor,
      type: normalized.type,
      timestamp: normalized.timestamp,
      properties: normalized.properties ?? {},
    };

    const next = {
      nextCursor: cursor + 1,
      events: [...state.events, event].slice(-maxEvents),
    };

    await writeState(next);

    return { ok: true, event };
  };

  const listSince = async (cursor) => {
    const state = await readState();
    const normalizedCursor =
      typeof cursor === "number" && Number.isFinite(cursor) && cursor > 0
        ? Math.floor(cursor)
        : 0;
    const earliestCursor =
      state.events.length > 0 && typeof state.events[0]?.cursor === "number"
        ? state.events[0].cursor
        : state.nextCursor;
    const events =
      normalizedCursor <= 0
        ? state.events
        : state.events.filter(
            (e) => typeof e.cursor === "number" && e.cursor > normalizedCursor,
          );
    return {
      ok: true,
      events,
      nextCursor: state.nextCursor,
      earliestCursor,
    };
  };

  return { append, listSince, filePath };
};
