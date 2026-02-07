import path from "path";
import { VERIFICATION_TIER } from "./types.js";

const normalizePath = (value) => {
  if (typeof value !== "string") return "";
  return value.replace(/\\/g, "/").replace(/^\.?\//, "");
};

const isDocsPath = (p) => {
  const normalized = normalizePath(p);
  return (
    normalized.startsWith("docs/") ||
    normalized.endsWith(".md") ||
    normalized.endsWith(".mdx")
  );
};

const isUiPath = (p) => {
  const normalized = normalizePath(p);
  return normalized.startsWith("packages/ui/");
};

const isWebServerPath = (p) => {
  const normalized = normalizePath(p);
  return normalized.startsWith("packages/web/server/");
};

const isBackendSensitivePath = (p) => {
  const normalized = normalizePath(p);
  return (
    isWebServerPath(normalized) ||
    normalized.startsWith("packages/web/bin/") ||
    normalized.startsWith("packages/desktop/") ||
    normalized.startsWith("packages/vscode/")
  );
};

const EXT_HIGH_RISK = new Set([".rs", ".toml", ".json"]);

export const computeVerificationTier = (input) => {
  const touchedPaths = Array.isArray(input?.touchedPaths) ? input.touchedPaths : [];
  const riskFlags = Array.isArray(input?.riskFlags) ? input.riskFlags : [];
  const missionMinTier =
    typeof input?.minTier === "number" && Number.isFinite(input.minTier)
      ? Math.max(VERIFICATION_TIER.DOCS_ONLY, Math.min(VERIFICATION_TIER.HIGH_RISK, Math.floor(input.minTier)))
      : null;

  const normalizedPaths = touchedPaths.map(normalizePath).filter(Boolean);
  const hasNonDocs = normalizedPaths.some((p) => !isDocsPath(p));
  const docsOnly = normalizedPaths.length > 0 && !hasNonDocs;

  const hasUi = normalizedPaths.some(isUiPath);
  const hasBackend = normalizedPaths.some(isBackendSensitivePath);
  const hasServer = normalizedPaths.some(isWebServerPath);

  const hasHighRiskFlag = riskFlags.some((f) =>
    ["core-orchestration", "auth", "tunnel", "fs", "pty"].includes(String(f)),
  );

  const hasHighRiskExt = normalizedPaths.some((p) => EXT_HIGH_RISK.has(path.extname(p)));

  let tier = VERIFICATION_TIER.DOCS_ONLY;

  if (docsOnly) {
    tier = VERIFICATION_TIER.DOCS_ONLY;
  } else if (hasBackend || hasServer) {
    tier = VERIFICATION_TIER.BACKEND;
  } else if (hasUi) {
    tier = VERIFICATION_TIER.UI_SMALL;
  } else {
    tier = VERIFICATION_TIER.BACKEND;
  }

  if (hasHighRiskFlag || hasHighRiskExt) {
    tier = VERIFICATION_TIER.HIGH_RISK;
  }

  if (typeof missionMinTier === "number") {
    tier = Math.max(tier, missionMinTier);
  }

  return {
    tier,
    reasons: {
      docsOnly,
      hasUi,
      hasBackend,
      hasServer,
      hasHighRiskFlag,
      hasHighRiskExt,
      missionMinTier,
    },
  };
};

