import { ROUTING_MODE, SWARM_ROLES as PROVIDER_ROLES } from "./types.js";

/**
 * 🛰️ Swarm Provider Router
 * Handles model selection, mission-level overrides, and escalation logic.
 */

const DEFAULT_MODELS = {
  reasoning: ["claude-3-5-sonnet", "gpt-4o", "o1-preview"],
  fast: ["claude-3-5-haiku", "gpt-4o-mini"],
  cheap: ["claude-3-5-haiku", "gpt-4o-mini"],
};

const DEFAULT_ROLE_MAPPING = {
  [PROVIDER_ROLES.PLANNER]: "reasoning",
  [PROVIDER_ROLES.INTEGRATOR]: "reasoning",
  [PROVIDER_ROLES.EXECUTOR]: "fast",
  [PROVIDER_ROLES.VERIFIER]: "cheap",
};

/**
 * Selects the best provider/model for a given role based on mission configuration.
 */
export const selectProviderForRole = (role, missionConfig = {}) => {
  const mode = missionConfig.routingMode || ROUTING_MODE.AUTO;
  const allowed = Array.isArray(missionConfig.providersAllowed)
    ? missionConfig.providersAllowed
    : [];
  const overrides = missionConfig.roleOverrides || {};

  // 1. Check for manual role override
  if (overrides[role]) {
    return { providerId: overrides[role], mode: "manual-override" };
  }

  // Handle Swarm/Auto specific generic Ids
  if (
    missionConfig.providerId === "swarm-collaborative" ||
    missionConfig.providerId === "auto-multiple"
  ) {
    const isReasoning =
      role === PROVIDER_ROLES.PLANNER || role === PROVIDER_ROLES.INTEGRATOR;
    const baseModel = isReasoning
      ? DEFAULT_MODELS.reasoning[0]
      : DEFAULT_MODELS.fast[0];

    return {
      providerId: baseModel,
      role,
      mode: "swarm-managed",
      originalProviderId: missionConfig.providerId,
    };
  }

  // 2. Default to Auto Routing logic
  const targetType = DEFAULT_ROLE_MAPPING[role] || "fast";
  const candidates = DEFAULT_MODELS[targetType] || DEFAULT_MODELS.fast;

  // 3. Filter by allowed if necessary
  const filtered =
    allowed.length > 0
      ? candidates.filter((c) => allowed.includes(c))
      : candidates;

  const selected = filtered[0] || candidates[0];

  // Define optimal generation parameters based on role
  const generationParams = {
    [PROVIDER_ROLES.PLANNER]: { temperature: 0.7, topP: 1.0 }, // Creative for planning
    [PROVIDER_ROLES.INTEGRATOR]: { temperature: 0.5, topP: 1.0 }, // Balanced for integration
    [PROVIDER_ROLES.EXECUTOR]: { temperature: 0.2, topP: 1.0 }, // Precise for coding
    [PROVIDER_ROLES.VERIFIER]: { temperature: 0.0, topP: 1.0 }, // Deterministic for verification
  };

  const params = generationParams[role] || { temperature: 0.5, topP: 1.0 };

  return {
    providerId: selected,
    role,
    type: targetType,
    mode: mode === ROUTING_MODE.AUTO ? "auto" : "manual-fallback",
    ...params,
  };
};

/**
 * Handles escalation decisions when a task fails or stalls.
 * Logic: After repeated failures, attempt to switch to a "heavier" reasoning model
 * if the role allows it.
 */
export const getEscalationRoute = (failedTask, missionConfig = {}) => {
  const config = missionConfig || {};
  const { role, attemptCount = 0, currentProviderId } = failedTask;
  const allowed = Array.isArray(config.providersAllowed)
    ? config.providersAllowed
    : [];

  if (attemptCount < 1) return null; // Only escalate after at least one real failure

  // If swarm managed, sticking to reasoning models might be better
  if (config.providerId === "swarm-collaborative") {
    const candidates = DEFAULT_MODELS.reasoning;
    const next = candidates.find((c) => c !== currentProviderId);
    if (next) {
      return {
        providerId: next,
        reason: "swarm_collaborative_escalation",
        strategy: "switch_model",
      };
    }
  }

  // If executor fails twice, escalate to reasoning model
  if (role === PROVIDER_ROLES.EXECUTOR && attemptCount >= 2) {
    const candidates = DEFAULT_MODELS.reasoning;
    const filtered =
      allowed.length > 0
        ? candidates.filter((c) => allowed.includes(c))
        : candidates;
    const next = filtered.find((c) => c !== currentProviderId) || filtered[0];

    if (next && next !== currentProviderId) {
      return {
        providerId: next,
        reason: "executor_stall_escalation",
        strategy: "switch_to_reasoning",
      };
    }
  }

  // Generic fallback: find any other allowed candidate if current failed
  const targetType = DEFAULT_ROLE_MAPPING[role] || "fast";
  const candidates = [
    ...(DEFAULT_MODELS[targetType] || []),
    ...DEFAULT_MODELS.reasoning,
  ];
  const filtered =
    allowed.length > 0
      ? candidates.filter((c) => allowed.includes(c))
      : candidates;
  const next = filtered.find(
    (c) => !failedTask.triedProviders?.includes(c) && c !== currentProviderId,
  );

  if (next) {
    return {
      providerId: next,
      reason: "retry_rotation",
      strategy: "rotate_provider",
    };
  }

  return null;
};
