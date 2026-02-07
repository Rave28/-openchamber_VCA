export const MERGE_ACTION = {
  MERGE: "merge",
  REJECT: "reject",
  KEEP_OURS: "keep-ours",
  KEEP_THEIRS: "keep-theirs",
  VOTING: "voting",
  UNION: "union",
  MANUAL: "manual",
};

const ALLOWED_ACTIONS = new Set(Object.values(MERGE_ACTION));

const isNonEmptyString = (value) => typeof value === "string" && value.trim().length > 0;

/**
 * Validates resolution payloads coming from UI.
 *
 * Rules:
 * - `path` is required
 * - `action` must be known
 * - `sourceAgent` is required for actions that need upstream content
 *   (everything except reject/keep-ours)
 */
export const validateResolutions = (resolutions) => {
  if (!Array.isArray(resolutions)) {
    return { ok: false, error: "resolutions must be an array" };
  }

  for (const resolution of resolutions) {
    if (!resolution || typeof resolution !== "object") {
      return { ok: false, error: "Invalid resolution entry" };
    }
    if (!isNonEmptyString(resolution.path)) {
      return { ok: false, error: "Resolution path is required" };
    }

    if (!isNonEmptyString(resolution.action) || !ALLOWED_ACTIONS.has(resolution.action)) {
      return { ok: false, error: `Unsupported resolution action: ${resolution.action}` };
    }

    const needsSourceAgent =
      resolution.action !== MERGE_ACTION.REJECT &&
      resolution.action !== MERGE_ACTION.KEEP_OURS;
    if (needsSourceAgent && !isNonEmptyString(resolution.sourceAgent)) {
      return {
        ok: false,
        error: `Resolution action ${resolution.action} requires sourceAgent for path ${resolution.path}`,
      };
    }
  }

  return { ok: true };
};

