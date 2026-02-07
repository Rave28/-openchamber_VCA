import test from "node:test";
import assert from "node:assert/strict";
import { MERGE_ACTION, validateResolutions } from "../merge-plan.js";

test("reject does not require sourceAgent", () => {
  const result = validateResolutions([{ path: "src/a.ts", action: MERGE_ACTION.REJECT }]);
  assert.equal(result.ok, true);
});

test("keep-ours does not require sourceAgent", () => {
  const result = validateResolutions([{ path: "src/a.ts", action: MERGE_ACTION.KEEP_OURS }]);
  assert.equal(result.ok, true);
});

test("merge requires sourceAgent", () => {
  const result = validateResolutions([{ path: "src/a.ts", action: MERGE_ACTION.MERGE }]);
  assert.equal(result.ok, false);
  assert.match(result.error ?? "", /requires sourceAgent/i);
});

test("merge ok with sourceAgent", () => {
  const result = validateResolutions([
    { path: "src/a.ts", action: MERGE_ACTION.MERGE, sourceAgent: "agent-1" },
  ]);
  assert.equal(result.ok, true);
});

test("unknown action is rejected", () => {
  const result = validateResolutions([{ path: "src/a.ts", action: "wat" }]);
  assert.equal(result.ok, false);
  assert.match(result.error ?? "", /Unsupported resolution action/);
});

