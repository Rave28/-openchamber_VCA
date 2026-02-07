import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createSwarmEventStore } from "../event-store.js";

test("event store reports earliestCursor and nextCursor", async () => {
  const store = createSwarmEventStore({ namespace: `test-${crypto.randomUUID()}`, maxEvents: 3 });

  const e1 = await store.append({ type: "t1", timestamp: Date.now(), properties: {} });
  const e2 = await store.append({ type: "t2", timestamp: Date.now(), properties: {} });
  const e3 = await store.append({ type: "t3", timestamp: Date.now(), properties: {} });
  const e4 = await store.append({ type: "t4", timestamp: Date.now(), properties: {} });

  assert.equal(e1.ok, true);
  assert.equal(e2.ok, true);
  assert.equal(e3.ok, true);
  assert.equal(e4.ok, true);

  const list = await store.listSince(0);
  assert.equal(list.ok, true);
  assert.equal(list.events.length, 3);
  assert.equal(list.nextCursor > 0, true);
  assert.equal(typeof list.earliestCursor, "number");
  assert.equal(list.events[0].cursor, list.earliestCursor);
});

