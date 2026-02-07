const isPlainObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const isNonEmptyString = (value) =>
  typeof value === "string" && value.trim().length > 0;

const isFiniteNumber = (value) =>
  typeof value === "number" && Number.isFinite(value);

export const SWARM_EVENT_TYPES = {
  MISSION_CREATED: "mission.created",
  TASK_QUEUED: "task.queued",
  AGENT_SPAWNED: "agent.spawned",
  AGENT_TERMINATED: "agent.terminated",
  AGENT_COMPLETED: "agent.completed",
  AGENT_FAILED: "agent.failed",
  AGENT_ESCALATED: "agent.escalated",
  CONSOLIDATION_INITIATED: "consolidation.initiated",
  CONSOLIDATION_ANALYZED: "consolidation.analyzed",
  CONSOLIDATION_RESOLVED: "consolidation.resolved",
  CONSOLIDATION_EXPORTED: "consolidation.exported",
  VERIFICATION_FINISHED: "verification.finished",
  MERGE_FINISHED: "merge.finished",
  MERGE_BLOCKED: "merge.blocked",
};

export const SWARM_ROLES = {
  PLANNER: "planner",
  EXECUTOR: "executor",
  VERIFIER: "verifier",
  INTEGRATOR: "integrator",
};

export const ROUTING_MODE = {
  AUTO: "auto",
  MANUAL: "manual",
};

export const MISSION_STATUS = {
  PENDING: "pending",
  ACTIVE: "active",
  COMPLETED: "completed",
  FAILED: "failed",
  CANCELLED: "cancelled",
};

export const VERIFICATION_TIER = {
  DOCS_ONLY: 0,
  UI_SMALL: 1,
  BACKEND: 2,
  HIGH_RISK: 3,
};

export const DEFAULT_BUNDLE_VERSION = 1;

export const validateSwarmEvent = (value) => {
  const errors = [];
  if (!isPlainObject(value)) {
    return { ok: false, errors: ["Event must be an object"] };
  }

  if (!isNonEmptyString(value.type)) {
    errors.push("type is required");
  }
  if (!isFiniteNumber(value.timestamp)) {
    errors.push("timestamp must be a finite number (ms since epoch)");
  }

  if (value.id !== undefined && !isNonEmptyString(value.id)) {
    errors.push("id must be a non-empty string when provided");
  }
  if (value.cursor !== undefined && !isFiniteNumber(value.cursor)) {
    errors.push("cursor must be a finite number when provided");
  }

  if (value.properties !== undefined && !isPlainObject(value.properties)) {
    errors.push("properties must be an object when provided");
  }

  return errors.length > 0 ? { ok: false, errors } : { ok: true, errors: [] };
};

export const validateResultBundle = (value) => {
  const errors = [];
  if (!isPlainObject(value)) {
    return { ok: false, errors: ["Bundle must be an object"] };
  }

  const bundleVersion =
    value.bundleVersion === undefined
      ? DEFAULT_BUNDLE_VERSION
      : value.bundleVersion;
  if (!isFiniteNumber(bundleVersion))
    errors.push("bundleVersion must be a number");

  if (value.bundleId !== undefined && !isNonEmptyString(value.bundleId)) {
    errors.push("bundleId must be a non-empty string when provided");
  }

  const required = ["agentId", "worktreePath", "branchName", "baseBranch"];
  for (const key of required) {
    if (!isNonEmptyString(value[key])) errors.push(`${key} is required`);
  }

  if (value.touchedPaths !== undefined && !Array.isArray(value.touchedPaths)) {
    errors.push("touchedPaths must be an array when provided");
  }
  if (
    Array.isArray(value.touchedPaths) &&
    !value.touchedPaths.every((p) => typeof p === "string")
  ) {
    errors.push("touchedPaths must contain strings only");
  }

  if (value.riskFlags !== undefined && !Array.isArray(value.riskFlags)) {
    errors.push("riskFlags must be an array when provided");
  }
  if (
    Array.isArray(value.riskFlags) &&
    !value.riskFlags.every((p) => typeof p === "string")
  ) {
    errors.push("riskFlags must contain strings only");
  }

  if (value.rationale !== undefined && typeof value.rationale !== "string") {
    errors.push("rationale must be a string when provided");
  }

  if (value.costEstimate !== undefined && !isFiniteNumber(value.costEstimate)) {
    errors.push("costEstimate must be a number when provided");
  }

  return errors.length > 0 ? { ok: false, errors } : { ok: true, errors: [] };
};

export const validateMission = (value) => {
  const errors = [];
  if (!isPlainObject(value))
    return { ok: false, errors: ["Mission must be an object"] };

  const required = ["id", "projectDirectory"];
  for (const key of required) {
    if (!isNonEmptyString(value[key])) errors.push(`${key} is required`);
  }

  if (value.status && !Object.values(MISSION_STATUS).includes(value.status)) {
    errors.push(`Invalid status: ${value.status}`);
  }

  if (
    value.routingMode &&
    !Object.values(ROUTING_MODE).includes(value.routingMode)
  ) {
    errors.push(`Invalid routingMode: ${value.routingMode}`);
  }

  if (
    value.providersAllowed !== undefined &&
    !Array.isArray(value.providersAllowed)
  ) {
    errors.push("providersAllowed must be an array");
  }

  return errors.length > 0 ? { ok: false, errors } : { ok: true, errors: [] };
};

export const validateSwarmTask = (value) => {
  const errors = [];
  if (!isPlainObject(value))
    return { ok: false, errors: ["Task must be an object"] };

  const required = ["id", "missionId", "role"];
  for (const key of required) {
    if (!isNonEmptyString(value[key])) errors.push(`${key} is required`);
  }

  if (value.role && !Object.values(SWARM_ROLES).includes(value.role)) {
    errors.push(`Invalid role: ${value.role}`);
  }

  return errors.length > 0 ? { ok: false, errors } : { ok: true, errors: [] };
};

export const normalizeSwarmEvent = (event) => {
  if (!isPlainObject(event)) return null;
  const normalized = {
    id: isNonEmptyString(event.id) ? event.id.trim() : undefined,
    type: isNonEmptyString(event.type) ? event.type.trim() : "",
    timestamp: isFiniteNumber(event.timestamp) ? event.timestamp : Date.now(),
    properties: isPlainObject(event.properties) ? event.properties : {},
  };

  return normalized;
};

export const VOTING_VERDICT = {
  APPROVE: "approve",
  REJECT: "reject",
  ABSTAIN: "abstain",
};

// Add to known event types
Object.assign(SWARM_EVENT_TYPES, {
  VOTE_CAST: "vote.cast",
  VOTE_DECIDED: "vote.decided",
});

export const validateVote = (value) => {
  const errors = [];
  if (!isPlainObject(value)) {
    return { ok: false, errors: ["Vote must be an object"] };
  }

  const required = ["subjectId", "agentId", "verdict"];
  for (const key of required) {
    if (!isNonEmptyString(value[key])) errors.push(`${key} is required`);
  }

  if (value.verdict && !Object.values(VOTING_VERDICT).includes(value.verdict)) {
    errors.push(`Invalid verdict: ${value.verdict}`);
  }

  if (value.reason !== undefined && typeof value.reason !== "string") {
    errors.push("reason must be a string when provided");
  }

  return errors.length > 0 ? { ok: false, errors } : { ok: true, errors: [] };
};
