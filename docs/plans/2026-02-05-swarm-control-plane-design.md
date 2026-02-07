# Swarm Control Plane + Deterministic Convergence Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use `superpowers:executing-plans` to implement this plan task-by-task.

**Goal:** Unify Agent Swarm orchestration across Web/Desktop/VS Code by moving all swarm logic into the web server “control plane”, adding adaptive verification, multi-provider routing, watchdog stability, and deterministic convergence artifacts.

**Architecture:** Keep Desktop (Tauri) and VS Code as thin shells that start/attach to the web server and render the shared UI. Centralize orchestration in `packages/web/server/*` with a single append-only event log and a standard “result bundle” format used by the Integrator/convergence pipeline.

**Tech Stack:** Bun/Node, Express (`packages/web/server/index.js`), React+TS (`packages/ui`), Zustand stores (`packages/ui/src/stores`), SSE (local), fallback transport (tunneled), Git worktrees (`packages/web/server/lib/git-worktree-service.js`).

---

## Current State (what already exists)

**Backend**
- Agent Manager API: `packages/web/server/api/agents.js` (spawn/status/terminate + consolidation endpoints)
- Worktree orchestration: `packages/web/server/lib/git-worktree-service.js`
- Swarm coordinator primitives: `packages/web/server/lib/swarm-coordinator.js` (barriers/coordination; see `AGENT_MANAGER.md`)
- Consolidation pipeline: `packages/web/server/lib/result-consolidator.js`
- Conflict resolution: `packages/web/server/lib/conflict-resolver.js`

**UI**
- Agent store: `packages/ui/src/stores/agentStore.ts`
- Dashboard: `packages/ui/src/components/agents/AgentDashboard.tsx`
- Merge UI: `packages/ui/src/components/agents/ResultMergePanel.tsx`

**Known product constraint**
- Cloudflare Quick Tunnel does not support SSE: `packages/web/server/lib/cloudflare-tunnel.js:184`

---

## Target Outcomes (measurable)

**Speed**
- Reduce time-to-first-diff for multi-task missions (queue + concurrency)
- Reduce time-to-green by running targeted checks (adaptive verification)

**Stability**
- Lower “stalled agent” incidence via watchdog probes + restart/backoff
- Lower provider outage impact via routing + retry budgets

**Reliability**
- Deterministic merges: every convergence is reproducible from event log + bundles
- Higher “green-on-first-merge” rate by gating merges with computed check tiers

---

## Result Bundle Contract (required for convergence)

Each agent execution must produce a bundle stored server-side and referenced by ID:

`bundle.json` (example fields)
- `bundleVersion`
- `missionId`, `taskId`, `agentId`, `providerId`, `modelId`
- `worktreePath`, `branchName`, `baseBranch`
- `touchedPaths[]` (computed from diff)
- `riskFlags[]` (e.g. `core-orchestration`, `auth`, `tunnel`, `fs`, `pty`)
- `diffRef` (patch file path or stored blob id)
- `rationale` (short)
- `checksSuggested[]` (from agent; advisory only)
- `artifacts` (logs refs, screenshots refs)

Server-computed addendum:
- `verificationTier` (0–3)
- `verificationResults` (pass/fail + log refs)
- `mergeEligibility` (`auto|vote|manual|reject`)

---

## Adaptive Verification Policy (default)

Compute a `verificationTier` from `touchedPaths[]`, file types, and risk flags:
- **Tier 0 (docs-only):** markdown-only changes
- **Tier 1 (UI small):** TS/TSX changes in `packages/ui` only
- **Tier 2 (backend):** server changes, CLI changes, runtime integration
- **Tier 3 (high risk):** orchestration core, auth, tunneling, worktree ops, consolidation/conflict logic

The policy should be:
- deterministic (same diff → same tier)
- overridable at mission-level (raise-only default)

---

## Provider Router Policy (mission-selectable, “Auto” default)

Expose per-mission configuration:
- `providersAllowed[]`
- `routingMode: auto|manual`
- `roleOverrides` (optional per persona/role)

Default auto routing:
- Planner + Integrator → strongest reasoning model/provider
- Executors → fast/cheap first; escalate on repeated failure/stall
- Verifier → cheapest (summarization only) while checks run on server

---

## Watchdog (stability automation)

Rules to implement (server-side, event-driven):
- Stalled agent: no status/events for `N` seconds → ping; after `M` pings → restart; after `K` restarts → mark failed + escalate provider/model (if allowed)
- Budget: stop a task when time/cost budget exceeded; preserve partial artifacts
- Health probes: OpenCode responsiveness, process liveness, disk usage, worktree cleanup success
- Flake handling: rerun a failing check once; if it flips → label flaky and require manual convergence

---

## Transport (cross-platform)

Local: keep SSE as default.

Tunneled/hostile networks: add a fallback transport selected by server:
- Option 1: long-poll `/api/swarm/events?cursor=...`
- Option 2: WebSocket channel (if acceptable)

UI subscribes to “events” via one hook; transport is abstracted.

---

# Minimal Module Map (target state)

**Keep (existing responsibilities)**
- `packages/web/server/lib/git-worktree-service.js`: worktree lifecycle + process control
- `packages/web/server/lib/swarm-coordinator.js`: barrier/coordination primitives
- `packages/web/server/lib/result-consolidator.js`: conflict detection + merge preview + merge execution
- `packages/web/server/lib/conflict-resolver.js`: conflict session + resolution application

**Add (new control plane modules)**
- `packages/web/server/lib/swarm/types.js`: mission/task/bundle/provider shared types (server-side)
- `packages/web/server/lib/swarm/event-log.js`: append-only event interface (emit/subscribe)
- `packages/web/server/lib/swarm/event-store.js`: persistence + cursors (supports long-poll)
- `packages/web/server/lib/swarm/verification-policy.js`: compute verification tier from diff + risk flags
- `packages/web/server/lib/swarm/verifier-runner.js`: run tier commands + capture logs
- `packages/web/server/lib/swarm/provider-router.js`: per-mission routing + escalation decisions
- `packages/web/server/lib/swarm/watchdog.js`: stall/budget probes + automated recovery actions

**UI additions**
- `packages/ui/src/lib/swarmEvents.ts`: transport abstraction (SSE vs long-poll)

---

# Implementation Tasks (bite-sized)

### Task 1: Define mission/task/bundle types

**Files:**
- Create: `packages/web/server/lib/swarm/types.js`
- Modify: `packages/web/server/api/agents.js`
- Modify: `packages/ui/src/stores/agentStore.ts` (if UI needs new fields)

**Step 1: Add minimal schema**
- Define `Mission`, `SwarmTask`, `ResultBundle`, `VerificationTier`, `ProviderRoute`.

**Step 2: Add API responses**
- Ensure existing endpoints can return these fields without breaking current UI.

**Step 3: Smoke validation**
- Use `packages/web/server/test-agent-api.js` as a reference harness.

---

### Task 2: Add append-only swarm event log

**Files:**
- Create: `packages/web/server/lib/swarm/event-log.js`
- Create: `packages/web/server/lib/swarm/event-store.js`
- Modify: `packages/web/server/index.js`

**Step 1: Implement in-memory + persisted log**
- Append-only events: `mission.created`, `task.queued`, `agent.spawned`, `bundle.created`, `verification.finished`, `merge.finished`.

**Step 2: Expose server API**
- Create endpoint: `GET /api/swarm/events?cursor=...` (long-poll friendly).

**Step 3: Wire existing agent lifecycle**
- Emit events from `git-worktree-service.js` hooks and consolidation pipeline.

---

### Task 3: Implement verification tier computation

**Files:**
- Create: `packages/web/server/lib/swarm/verification-policy.js`
- Modify: `packages/web/server/lib/result-consolidator.js`

**Step 1: Implement tier rules**
- Based on file paths + extensions + risk flags.

**Step 2: Add “raise-only” overrides**
- Mission-level config can increase tier but not lower.

**Step 3: Unit test (node)**
- Add simple tests under `packages/web/server/lib/swarm/__tests__/verification-policy.test.js` (no new deps; use existing test patterns if present).

---

### Task 4: Add server-side verifier runner (command orchestration)

**Files:**
- Create: `packages/web/server/lib/swarm/verifier-runner.js`
- Modify: `packages/web/server/lib/git-worktree-service.js`

**Step 1: Execute tier check commands in integration worktree**
- Tier 0: none (or markdown lints if already present)
- Tier 1–3: run the repo’s scripts (`type-check`, `lint`, `build`) with scoped filters where possible

**Step 2: Capture logs + duration**
- Store refs in the bundle.

**Step 3: Emit `verification.finished`**

---

### Task 5: Provider router (config + escalation)

**Files:**
- Create: `packages/web/server/lib/swarm/provider-router.js`
- Modify: `packages/web/server/api/agents.js`
- Modify: `packages/ui/src/components/agents/AgentConfigForm.tsx` (provider selection UI)

**Step 1: Add mission config fields**
- `providersAllowed`, `routingMode`, `roleOverrides`.

**Step 2: Implement escalation rules**
- After repeated failure/stall, select next provider/model if available.

**Step 3: UI exposes “Auto” + manual overrides**

---

### Task 6: Watchdog daemon

**Files:**
- Create: `packages/web/server/lib/swarm/watchdog.js`
- Modify: `packages/web/server/index.js`

**Step 1: Start watchdog on server boot**
- Poll or subscribe to agent status, emit events.

**Step 2: Implement stall/budget rules**
- Restart/terminate via `git-worktree-service.js` and track attempts in event store.

---

### Task 7: Deterministic convergence gate

**Files:**
- Modify: `packages/web/server/lib/result-consolidator.js`
- Modify: `packages/web/server/lib/conflict-resolver.js`
- Modify: `packages/ui/src/components/agents/ResultMergePanel.tsx`

**Step 1: Require a bundle to be merge-eligible**
- Don’t merge “raw diffs”; merge “bundle ids” with tier + results.

**Step 2: Integrator applies bundles in clean worktree**
- Always run computed tier checks; produce merge report artifact.

**Step 3: UI displays tier + check results**
- Show why a merge is blocked (with log link/download).

---

### Task 8: Transport abstraction in UI (SSE + fallback)

**Files:**
- Create: `packages/ui/src/lib/swarmEvents.ts`
- Modify: `packages/ui/src/hooks/useEventStream.ts` (or create a new hook)

**Step 1: Single subscribe API**
- `subscribeSwarmEvents({ transport: auto })`.

**Step 2: Fallback to long-poll when SSE is unsupported**
- Especially when server reports `tunnelMode=true`.


Task 5: Create packages/web/server/lib/swarm/provider-router.js to handle model selection logic.
Task 1 (Part 2): Formalize Mission and SwarmTask schemas in 
types.js
 to support the routing policies.
---

## Verification Checklist (end-to-end)

Run (local dev machine with Bun installed):
- `bun run type-check`
- `bun run lint`
- `bun run build`

Manual smoke:
- Spawn 3 agents with parallel tasks
- Confirm worktrees created/cleaned
- Create a consolidation, analyze, resolve, export
- Verify a merge is blocked if tier checks fail
- Confirm tunneled mode uses fallback transport and UI remains usable

---

## Rollout Plan

1. Ship event log + bundle schema behind a feature flag (server env)
2. Wire adaptive verification for Tier 2+ only (conservative)
3. Add provider routing UI with default Auto
4. Enable watchdog with safe actions first (alerts/pings before restarts)
5. Expand to tier-based gating and deterministic convergence enforcement
