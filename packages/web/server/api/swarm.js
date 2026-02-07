import express from "express";
import { listSwarmEventsSince } from "../lib/swarm/event-log.js";
import {
  readSwarmSettings,
  writeSwarmSettings,
} from "../lib/swarm/settings.js";

const router = express.Router();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

router.get("/events", async (req, res) => {
  try {
    let closed = false;
    req.on("close", () => {
      closed = true;
    });

    const rawCursor = req.query.cursor;
    const cursor =
      typeof rawCursor === "string" && rawCursor.trim().length > 0
        ? parseInt(rawCursor, 10)
        : 0;

    const rawWait = req.query.wait;
    const waitMs =
      typeof rawWait === "string" && rawWait.trim().length > 0
        ? parseInt(rawWait, 10)
        : 0;

    const effectiveCursor = Number.isFinite(cursor) ? cursor : 0;
    const maxWaitMs = 25_000;
    const effectiveWaitMs =
      Number.isFinite(waitMs) && waitMs > 0 ? Math.min(maxWaitMs, waitMs) : 0;

    let result = await listSwarmEventsSince(effectiveCursor);
    if (!result.ok) {
      return res.status(500).json({ error: "Failed to read events" });
    }

    if (
      effectiveWaitMs > 0 &&
      Array.isArray(result.events) &&
      result.events.length === 0
    ) {
      const deadline = Date.now() + effectiveWaitMs;
      while (Date.now() < deadline) {
        if (closed) {
          return;
        }
        await sleep(500);
        result = await listSwarmEventsSince(effectiveCursor);
        if (!result.ok) {
          return res.status(500).json({ error: "Failed to read events" });
        }
        if (Array.isArray(result.events) && result.events.length > 0) {
          break;
        }
      }
    }

    res.setHeader("Cache-Control", "no-store, max-age=0");

    return res.json({
      success: true,
      events: result.events,
      nextCursor: result.nextCursor,
      earliestCursor: result.earliestCursor,
    });
  } catch (error) {
    console.error("[api/swarm] events error:", error);
    return res.status(500).json({
      error: "Failed to read events",
      details: error instanceof Error ? error.message : String(error),
    });
  }
});

router.get("/settings", async (_req, res) => {
  const settings = await readSwarmSettings();
  res.json({ success: true, settings });
});

router.put("/settings", express.json({ limit: "64kb" }), async (req, res) => {
  try {
    const next = await writeSwarmSettings(req.body || {});
    res.json({ success: true, settings: next });
  } catch (error) {
    console.error("[api/swarm] settings update error:", error);
    res.status(500).json({
      error: "Failed to update swarm settings",
      details: error instanceof Error ? error.message : String(error),
    });
  }
});

// ... (existing code)

router.post("/votes", express.json({ limit: "16kb" }), async (req, res) => {
  try {
    const { castVote } = await import("../lib/swarm/vote-manager.js");
    const result = await castVote(req.body);
    res.json(result);
  } catch (error) {
    console.error("[api/swarm] vote casting error:", error);
    res.status(400).json({
      error: "Failed to cast vote",
      details: error instanceof Error ? error.message : String(error),
    });
  }
});

export default router;
