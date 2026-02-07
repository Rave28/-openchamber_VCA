import test from "node:test";
import assert from "node:assert/strict";
import { computeVerificationTier } from "../verification-policy.js";
import { VERIFICATION_TIER } from "../types.js";

test("Tier 0 for docs-only changes", () => {
  const result = computeVerificationTier({ touchedPaths: ["docs/OPERATOR_MANUAL.md"] });
  assert.equal(result.tier, VERIFICATION_TIER.DOCS_ONLY);
  assert.equal(result.reasons.docsOnly, true);
});

test("Tier 1 for UI-only TS changes", () => {
  const result = computeVerificationTier({
    touchedPaths: ["packages/ui/src/App.tsx"],
  });
  assert.equal(result.tier, VERIFICATION_TIER.UI_SMALL);
});

test("Tier 2 for web server changes", () => {
  const result = computeVerificationTier({
    touchedPaths: ["packages/web/server/index.js"],
  });
  assert.equal(result.tier, VERIFICATION_TIER.BACKEND);
});

test("Tier 3 for high-risk flags", () => {
  const result = computeVerificationTier({
    touchedPaths: ["packages/ui/src/App.tsx"],
    riskFlags: ["auth"],
  });
  assert.equal(result.tier, VERIFICATION_TIER.HIGH_RISK);
});

test("Tier raise-only via minTier", () => {
  const result = computeVerificationTier({
    touchedPaths: ["docs/readme.md"],
    minTier: VERIFICATION_TIER.BACKEND,
  });
  assert.equal(result.tier, VERIFICATION_TIER.BACKEND);
});

