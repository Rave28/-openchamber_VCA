import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { startSwarmWatchdog } from "../lib/swarm/watchdog.js";
import * as gitWorktreeService from "../lib/git-worktree-service.js";
import * as eventLog from "../lib/swarm/event-log.js";
import fs from "fs/promises";

vi.mock("../lib/git-worktree-service.js", () => ({
  getAllAgents: vi.fn(),
  failAgent: vi.fn(),
  AGENT_STATUS: {
    PENDING: "pending",
    ACTIVE: "active",
    COMPLETED: "completed",
    FAILED: "failed",
  },
}));

vi.mock("../lib/swarm/event-log.js", () => ({
  emitSwarmEvent: vi.fn(),
}));

vi.mock("../lib/swarm/mission-store.js", () => ({
  getMission: vi.fn(),
}));

vi.mock("../lib/swarm/provider-router.js", () => ({
  getEscalationRoute: vi.fn(),
}));

vi.mock("fs/promises", () => ({
  readdir: vi.fn(),
  stat: vi.fn(),
  mkdir: vi.fn().mockResolvedValue(undefined),
  default: {
    readdir: vi.fn(),
    stat: vi.fn(),
    mkdir: vi.fn().mockResolvedValue(undefined),
  },
}));

describe("Watchdog Logic Verification", () => {
  let watchdog;
  // Use values that pass the Math.max constraints in watchdog.js
  const pollIntervalMs = 1000;
  const stallMs = 30000;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1000000); // 1,000,000ms
    vi.clearAllMocks();
  });

  afterEach(() => {
    if (watchdog) watchdog.stop();
    vi.useRealTimers();
  });

  describe("Auto-Fail Logic", () => {
    it("should monitor active agents and emit stall event", async () => {
      const now = Date.now();
      const mockAgent = {
        id: "agent-1",
        name: "Test Agent",
        status: "active",
        updatedAt: now - (stallMs + 1000), // stalled
        projectDirectory: "/test/project",
      };

      gitWorktreeService.getAllAgents = vi.fn().mockResolvedValue([mockAgent]);

      watchdog = startSwarmWatchdog({ pollIntervalMs, stallMs });

      // Run one tick
      vi.advanceTimersByTime(pollIntervalMs);
      await Promise.resolve();

      expect(gitWorktreeService.getAllAgents).toHaveBeenCalled();
      expect(eventLog.emitSwarmEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "agent.stalled",
          properties: expect.objectContaining({ agentId: "agent-1" }),
        }),
      );
    });

    it("should auto-fail agent if stalled beyond double threshold and autoFailStalled is true", async () => {
      const now = Date.now();
      const mockAgent = {
        id: "agent-1",
        name: "Test Agent",
        status: "active",
        updatedAt: now - (stallMs * 2 + 1000), // stalled beyond 2 * stallMs
        projectDirectory: "/test/project",
      };

      gitWorktreeService.getAllAgents = vi.fn().mockResolvedValue([mockAgent]);
      gitWorktreeService.failAgent = vi.fn().mockResolvedValue();

      watchdog = startSwarmWatchdog({
        pollIntervalMs,
        stallMs,
        autoFailStalled: true,
      });

      // Run one tick
      vi.advanceTimersByTime(pollIntervalMs);
      await Promise.resolve();

      expect(eventLog.emitSwarmEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "agent.auto-fail-requested",
          properties: expect.objectContaining({ agentId: "agent-1" }),
        }),
      );

      expect(gitWorktreeService.failAgent).toHaveBeenCalledWith(
        "agent-1",
        expect.any(Error),
      );

      expect(eventLog.emitSwarmEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "agent.auto-failed",
          properties: expect.objectContaining({ agentId: "agent-1" }),
        }),
      );
    });
  });

  describe("Disk Probe Logic", () => {
    it("should emit disk warning when worktrees directory exceeds threshold", async () => {
      const mockAgent = {
        id: "agent-1",
        status: "active",
        projectDirectory: "/test/project",
      };

      gitWorktreeService.getAllAgents = vi.fn().mockResolvedValue([mockAgent]);

      // Mock fs.readdir
      fs.readdir.mockResolvedValue([
        { name: "file1", isFile: () => true, isDirectory: () => false },
        { name: "file2", isFile: () => true, isDirectory: () => false },
      ]);
      // Mock fs.stat to return 1GB total
      fs.stat.mockResolvedValue({ size: 512 * 1024 * 1024 });

      watchdog = startSwarmWatchdog({
        pollIntervalMs,
        diskWarningBytes: 500 * 1024 * 1024, // 500MB threshold
      });

      // Move time past the initial 90s throttle
      vi.setSystemTime(Date.now() + 100000);
      vi.advanceTimersByTime(pollIntervalMs);
      await Promise.resolve();

      expect(eventLog.emitSwarmEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "worktrees.disk-warning",
          properties: expect.objectContaining({
            projectDirectory: "/test/project",
          }),
        }),
      );
    });
  });
});
