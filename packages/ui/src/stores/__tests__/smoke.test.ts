import { describe, it, expect, vi } from "vitest";

// Minimal mocks for store dependencies
vi.mock("zustand", () => ({
  create: () => () => ({
    getState: () => ({}),
    setState: () => {},
    subscribe: () => {},
  }),
  devtools: (fn: unknown) => fn,
  persist: (fn: unknown) => fn,
  createJSONStorage: () => ({}),
}));

vi.mock("@/lib/opencode/client", () => ({
  opencodeClient: {
    getSessionMessages: vi.fn(),
    withDirectory: vi.fn((dir: string, op: () => unknown) => op()),
  },
}));

describe("Frontend Store Smoke Test", () => {
  it("should be able to run tests in this environment", () => {
    expect(true).toBe(true);
  });
});
