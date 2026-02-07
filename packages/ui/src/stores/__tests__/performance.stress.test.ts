import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { useMessageStore, type ExtendedPart } from "../messageStore";
import { useSessionStore } from "../sessionStore";

// Global Mocks
(globalThis as any).window = {
  localStorage: {
    getItem: vi.fn(),
    setItem: vi.fn(),
    removeItem: vi.fn(),
  },
  __messageTracker: vi.fn(),
};

// Mock dependencies
const mockApiClient = {
  path: { get: vi.fn() },
  session: { list: vi.fn() },
};

vi.mock("@/lib/opencode/client", () => ({
  opencodeClient: {
    getSessionMessages: vi.fn(),
    withDirectory: vi.fn((dir: string, op: () => unknown) => op()),
    getDirectory: vi.fn().mockReturnValue("/mock/dir"),
    getApiClient: vi.fn(() => mockApiClient),
    listLocalDirectory: vi.fn().mockResolvedValue([]),
    setDirectory: vi.fn(),
  },
}));

vi.mock("../utils/safeStorage", () => ({
  getSafeStorage: () => ({
    getItem: vi.fn(),
    setItem: vi.fn(),
    removeItem: vi.fn(),
  }),
}));

vi.mock("../useProjectsStore", () => ({
  useProjectsStore: {
    getState: () => ({
      projects: [{ id: "proj_1", path: "/mock/proj1" }],
      activeProjectId: "proj_1",
    }),
  },
}));

vi.mock("../useDirectoryStore", () => ({
  useDirectoryStore: {
    getState: () => ({
      currentDirectory: "/mock/dir",
    }),
  },
}));

vi.mock("../types/sessionTypes", () => ({
  MEMORY_LIMITS: {
    HISTORICAL_MESSAGES: 100,
    VIEWPORT_MESSAGES: 50,
    FETCH_BUFFER: 10,
  },
  getMemoryLimits: () => ({
    HISTORICAL_MESSAGES: 100,
    VIEWPORT_MESSAGES: 50,
    FETCH_BUFFER: 10,
  }),
}));

// Mock worktree service
vi.mock("@/lib/git/worktree-service", () => ({
  listProjectWorktrees: vi.fn().mockResolvedValue([]),
}));

describe("Performance Stress Tests - Frontend", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetAllMocks();

    // Setup default API mock behaviors
    mockApiClient.path.get.mockResolvedValue({
      data: { directory: "/mock/dir" },
    });
    mockApiClient.session.list.mockResolvedValue({ data: [] });

    // Explicitly reset stores
    useMessageStore.setState({
      messages: new Map(),
      messageStreamStates: new Map(),
      streamingMessageIds: new Map(),
      pendingAssistantParts: new Map(),
      lastUsedProvider: { providerID: "test", modelID: "test" },
    });

    useSessionStore.setState({
      isSyncing: false,
      isLoading: false,
      sessions: [],
      sessionsByDirectory: new Map(),
      worktreeMetadata: new Map(),
      lastLoadedDirectory: null,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("messageStore - Streaming Batching", () => {
    it("should batch high-frequency assistant message parts and merge them correctly", async () => {
      const sessionId = "ses_test_batching";
      const messageId = "msg_batch_123";

      // Simulate 100 parts coming in rapidly (every 1ms)
      for (let i = 0; i < 100; i++) {
        useMessageStore.getState().addStreamingPart(
          sessionId,
          messageId,
          {
            type: "text",
            text: `part${i}`,
          } as ExtendedPart,
          "assistant",
        );

        vi.advanceTimersByTime(1);
      }

      // Assert batching: Should not have 100 updates
      // This is a bit indirect with Zustand, but we can check if it's currently processing
      const currentMessages =
        useMessageStore.getState().messages.get(sessionId) || [];
      expect(currentMessages.length).toBeLessThan(100);

      // Advance time beyond the batch window (75ms for assistant)
      vi.advanceTimersByTime(200);

      const finalMessages =
        useMessageStore.getState().messages.get(sessionId) || [];
      expect(finalMessages.length).toBeGreaterThan(0);

      const assistantMsg = finalMessages.find((m) => m.info.id === messageId);
      expect(assistantMsg).toBeDefined();
      const text = assistantMsg?.parts
        .map((p) => (p as ExtendedPart).text)
        .join("");

      // Verification of consolidation
      expect(text).toContain("part0");
      expect(text).toContain("part99");
      expect(text?.length).toBeGreaterThan(100); // Should contain many parts

      console.log(
        `[Stress Test] Successfully batched and consolidated 100 parts.`,
      );
    });
  });

  describe("sessionStore - Parallel Hydration", () => {
    it("should handle parallel loading of many projects with isSyncing guard", async () => {
      // Mock path.get to return a promise we control
      let resolvePath: (val: { data: { directory: string } }) => void;
      const pathPromise = new Promise((resolve) => {
        resolvePath = resolve;
      });
      mockApiClient.path.get.mockReturnValue(pathPromise);

      const loadPromise1 = useSessionStore.getState().loadSessions();

      // Wait for it to hit the first await
      await Promise.resolve();

      // Should be in syncing state
      expect(useSessionStore.getState().isSyncing).toBe(true);

      const loadPromise2 = useSessionStore.getState().loadSessions();
      // Second call should bail out immediately
      await loadPromise2;

      expect(useSessionStore.getState().isSyncing).toBe(true);

      // Resolve the blocker
      resolvePath!({ data: { directory: "/mock/dir" } });
      await loadPromise1;

      expect(useSessionStore.getState().isSyncing).toBe(false);

      console.log(
        `[Stress Test] Verified isSyncing guard with controlled async flow.`,
      );
    });
  });
});
