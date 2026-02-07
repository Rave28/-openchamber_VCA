import { describe, it, expect, vi, beforeEach } from "vitest";
import express from "express";
import request from "supertest";
import swarmRouter from "../api/swarm.js";

// Mock the vote-manager
vi.mock("../lib/swarm/vote-manager.js", () => ({
  castVote: vi.fn(),
}));

describe("Swarm Voting API", () => {
  let app;

  beforeEach(async () => {
    vi.clearAllMocks();
    const voteManager = await import("../lib/swarm/vote-manager.js");
    voteManager.castVote.mockResolvedValue({ success: true });

    app = express();
    app.use("/api/swarm", swarmRouter);
  });

  it("should accept valid votes", async () => {
    const vote = {
      subjectId: "cons-123",
      agentId: "agent-007",
      verdict: "approve",
      reason: "LGTM",
    };

    const res = await request(app).post("/api/swarm/votes").send(vote);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true });

    const voteManager = await import("../lib/swarm/vote-manager.js");
    expect(voteManager.castVote).toHaveBeenCalledWith(vote);
  });
});
