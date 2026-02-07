import { describe, it, expect, vi } from "vitest";
import { mapWithConcurrency } from "../utils/concurrency";

describe("mapWithConcurrency", () => {
  it("limits concurrency and preserves order", async () => {
    vi.useFakeTimers();
    const items = [1, 2, 3, 4, 5];
    let active = 0;
    let maxActive = 0;

    const task = mapWithConcurrency(items, 2, async (item) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 10));
      active -= 1;
      return item * 2;
    });

    vi.advanceTimersByTime(50);
    const result = await task;

    expect(maxActive).toBeLessThanOrEqual(2);
    expect(result).toEqual([2, 4, 6, 8, 10]);
    vi.useRealTimers();
  });

  it("handles empty input", async () => {
    const result = await mapWithConcurrency([], 3, async () => 1);
    expect(result).toEqual([]);
  });

  it("uses minimum concurrency when limit exceeds length", async () => {
    const items = ["a", "b"];
    const result = await mapWithConcurrency(items, 10, async (item, index) => ({
      item,
      index,
    }));
    expect(result).toEqual([
      { item: "a", index: 0 },
      { item: "b", index: 1 },
    ]);
  });
});
