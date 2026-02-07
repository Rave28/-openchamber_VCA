import test from "node:test";
import assert from "node:assert/strict";
import { sanitizeSwarmSettings, DEFAULT_SWARM_SETTINGS } from "../settings.js";

test("sanitizeSwarmSettings applies defaults", () => {
  const result = sanitizeSwarmSettings({});
  assert.equal(result.eventMaxEvents, DEFAULT_SWARM_SETTINGS.eventMaxEvents);
  assert.equal(result.watchdogAutoFailStalled, false);
});

test("sanitizeSwarmSettings clamps values", () => {
  const result = sanitizeSwarmSettings({
    eventMaxEvents: 1,
    watchdogPollIntervalMs: 10,
    watchdogStallMs: 100,
    watchdogDiskWarningBytes: 1,
  });
  assert.ok(result.eventMaxEvents >= 500);
  assert.ok(result.watchdogPollIntervalMs >= 1000);
  assert.ok(result.watchdogStallMs >= 30000);
  assert.ok(result.watchdogDiskWarningBytes >= 128 * 1024 * 1024);
});

