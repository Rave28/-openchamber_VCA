import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "fs";
import { isGitRepository } from "../lib/git-service.js";

// Mock fs.existsSync to control the test environment
vi.mock("fs", () => ({
  default: {
    existsSync: vi.fn(),
    promises: {
      stat: vi.fn(),
    },
  },
  existsSync: vi.fn(),
}));

describe("Performance Stress Tests - Backend", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  describe("isGitRepository Cache Performance", () => {
    it("should serve results from cache within TTL", async () => {
      const mockDir = "/mock/repo";
      fs.existsSync.mockReturnValue(true);

      const startTime = Date.now();

      // First call (cache miss)
      const res1 = await isGitRepository(mockDir);
      expect(res1).toBe(true);
      expect(fs.existsSync).toHaveBeenCalledTimes(2); // folder check + .git check

      // Sequential high-frequency calls (cache hits)
      const iterations = 1000;
      for (let i = 0; i < iterations; i++) {
        const res = await isGitRepository(mockDir);
        expect(res).toBe(true);
      }

      // Should still only have called existsSync twice
      expect(fs.existsSync).toHaveBeenCalledTimes(2);

      const duration = Date.now() - startTime;
      console.log(
        `[Stress Test] 1001 isGitRepository calls completed in ${duration}ms`,
      );
      expect(duration).toBeLessThan(100); // Should be very fast due to cache
    });

    it("should handle mixed directory requests efficiently", async () => {
      const dirs = Array.from({ length: 100 }, (_, i) => `/mock/dir-${i}`);
      fs.existsSync.mockReturnValue(true);

      const startTime = Date.now();

      // Parallel requests for multiple directories
      await Promise.all(dirs.map((dir) => isGitRepository(dir)));

      // Recalling same directories should hit cache
      await Promise.all(dirs.map((dir) => isGitRepository(dir)));

      expect(fs.existsSync).toHaveBeenCalledTimes(200); // 100 dirs * 2 checks (folder + .git)

      const duration = Date.now() - startTime;
      console.log(
        `[Stress Test] 200 parallel isGitRepository calls (100 unique) completed in ${duration}ms`,
      );
    });
  });
});
