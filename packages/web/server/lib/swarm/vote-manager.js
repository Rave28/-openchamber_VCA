import { SWARM_EVENT_TYPES, VOTING_VERDICT, validateVote } from "./types.js";
import { appendSwarmEvent } from "./event-log.js";

/**
 * In-memory vote store (can be backed by event replay)
 * Map<SubjectId, Map<AgentId, Vote>>
 */
const voteStore = new Map();

export const castVote = async (vote) => {
  const validation = validateVote(vote);
  if (!validation.ok) {
    throw new Error(`Invalid vote: ${validation.errors.join("; ")}`);
  }

  const { subjectId, agentId, verdict, reason } = vote;

  if (!voteStore.has(subjectId)) {
    voteStore.set(subjectId, new Map());
  }

  const subjectVotes = voteStore.get(subjectId);

  // Idempotency: Overwrite previous vote from same agent
  subjectVotes.set(agentId, { verdict, reason, timestamp: Date.now() });

  // Emit event
  await appendSwarmEvent({
    type: SWARM_EVENT_TYPES.VOTE_CAST,
    properties: {
      subjectId,
      agentId,
      verdict,
      reason,
    },
  });

  return { success: true };
};

export const getVoteTally = (subjectId) => {
  if (!voteStore.has(subjectId)) {
    return { approve: 0, reject: 0, abstain: 0, total: 0, details: [] };
  }

  const votes = voteStore.get(subjectId);
  const tally = {
    approve: 0,
    reject: 0,
    abstain: 0,
    total: votes.size,
    details: [],
  };

  for (const [agentId, vote] of votes.entries()) {
    tally.details.push({ agentId, ...vote });
    if (vote.verdict === VOTING_VERDICT.APPROVE) tally.approve++;
    else if (vote.verdict === VOTING_VERDICT.REJECT) tally.reject++;
    else if (vote.verdict === VOTING_VERDICT.ABSTAIN) tally.abstain++;
  }

  return tally;
};

export const checkConsensus = (
  subjectId,
  requiredApprovals = 1,
  strictMode = false,
) => {
  const tally = getVoteTally(subjectId);

  // Strict Mode: Any rejection blocks consensus
  if (strictMode && tally.reject > 0) {
    return {
      consensus: false,
      status: "rejected",
      reason: "Strict mode: One or more agents rejected",
    };
  }

  // Standard Mode: Majority approval or meeting threshold
  if (tally.approve >= requiredApprovals) {
    return {
      consensus: true,
      status: "approved",
      reason: `Met approval threshold (${tally.approve}/${requiredApprovals})`,
    };
  }

  return {
    consensus: false,
    status: "pending",
    reason: `Insufficient approvals (${tally.approve}/${requiredApprovals})`,
  };
};
