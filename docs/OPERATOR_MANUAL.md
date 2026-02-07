# 📟 The OpenChamber Operator's Manual

> **The definitive guide for building with OpenChamber — the Maximum Vibe Architecture.**

OpenChamber is a local-first, high-velocity development engine designed to orchestrate agent swarms across isolated Git worktrees. This manual provides the operational directives necessary to master the platform.

---

## 📋 Table of Contents

1. [Phase 1: Initiation (Getting Started)](#phase-1-initiation-getting-started)
2. [Phase 2: The Agent Swarm (Core Tutorial)](#phase-2-the-agent-swarm-core-tutorial)
3. [Phase 3: Convergence (Consolidation & Merging)](#phase-3-convergence-consolidation--merging)
4. [Phase 4: Advanced Maneuvers](#phase-4-advanced-maneuvers)
5. [Glossary](#-glossary--terminology)
6. [Quick Start Checklist](#-quick-start-one-page-reference)

---

## Phase 1: Initiation (Getting Started)

### 1.1 — Philosophy: Parallel Agent Workflows

The core idea: parallelizing tasks with a swarm of agents accelerates software creation by orders of magnitude. Instead of waiting on one engineer to complete a feature, you run multiple intelligent agents simultaneously, each in isolation, then converge results.

- **Speed**: Multiple agents working concurrently reduce total cycle time.
- **Robustness**: Isolation reduces cross-task interference and rollbacks.
- **Flexibility**: Experiment with different personas (Backend-Dev, UI-Expert, Planner) in parallel.
- **Safety**: A mutex-backed backend ensures proper sequencing and prevents race conditions.

### 1.2 — The Cockpit: UI Tour

- **Chat Panel**: The conversational brain. Issue high-level goals, request decompositions, and define missions.
- **Activity Stream**: Real-time telemetry feed of swarm activity (spawns, status changes, diffs).
- **Status Bar**: Health indicators for active agents, completed tasks, and blockers. Surfaces modes like "Storm Mode."
- **Design**: Glassmorphism aesthetics to minimize cognitive load and maximize focus.

### 1.3 — The Antigravity Vibe

- **Theme Tokens**: All UI colors are guided by persistent tokens (surface, interactive, primary) for high-contrast consistency.
- **Aesthetics**: Glassy surfaces, frosted panels, and soft shadows reduce cognitive overhead.
- **Local-First Ethos**: Zero external cloud dependencies; orchestration happens entirely within your machine.

### 1.4 — Reliability Foundation

- **Swarm Orchestrator**: Central conduit with barrier synchronization.
- **Zero-Trust Isolation**: Each agent runs in its own OS process with a dedicated git worktree.
- **Concurrency**: Mutex-guarded critical sections (spawn, cleanup) to prevent race conditions.

---

## Phase 2: The Agent Swarm (Core Tutorial)

### 2.1 — Spawning: Launching Parallel Agents

Use the **Spawn Dialog** (`Ctrl/Cmd + Alt + A`) to deploy your swarm.

1. **Persona Selection**: Choose from _Backend-Dev_, _UI-Expert_, _Planner_, or _Autonomous_.
2. **Mission Definition**: Provide task descriptions and success criteria.
3. **Parallelism**: Set agent count (Limit: 10 active agents).
4. **Branch Scheme**: Automatic unique identifiers (e.g., `agent/auth-flow-8d56`).

### 2.2 — Visualization: The Worktree Graph

Interactive SVG timeline showing branching structure and agent states.

- **Nodes**: Active (LIVE), Completed (FINISHED), Merged (INTEGRATED).
- **Edges**: Trace branch relationships and lineage from the base.
- **Best Practice**: Use the graph to spot forks converging back into mainline work.

### 2.3 — Monitoring: Watching the Swarm

- **Dashboard**: Monitor status (pending, active, completed, failed, terminated).
- **Telemetry**: The Activity Stream shows real-time events across all worktrees.
- **Overload Handling**: The Swarm Orchestrator uses **Barrier Synchronization** to coordinate expensive integration steps.

### 2.4 — Practical Tips

- **TTL Management**: Monitor the 24-hour Time-To-Live. Stale worktrees are automatically garbage-collected.
- **Concurrency**: Respect the 10-agent cap to maintain local performance.

---

## Phase 3: Convergence (Consolidation & Merging)

### 3.1 — The Result Consolidator

reconciles results in a controlled, auditable way:

1. Collects diffs from all active worktrees.
2. Detects conflicts (Same-Line, Delete-Modify, Import/Export, Structural).
3. Scores results (Consistency, Test Coverage, Code Quality).
4. Recommends a Merge strategy.

### 3.2 — The 6 Merge Strategies

- **Auto**: Immediate merge for non-conflicting changes.
- **Keep Ours**: Use the earliest proposal.
- **Keep Theirs**: Use the latest proposal.
- **Voting**: Swarm majority decides the best implementation.
- **Union**: Combine all unique changes (use with caution).
- **Manual**: User-led resolution via side-by-side diff.

### 3.3 — Conflict Scenario: Same-Line Collision

If Agent A and Agent B modify the same line, the system flags a collision. You select a resolution strategy, apply it, and export to the target branch.

---

## Phase 4: Advanced Maneuvers

### 4.1 — The "Battle Royale" Workflow

Spawn 5+ agents on the same difficult problem. The Mutex stabilizes concurrency while the Conflict Resolver maps the winning logic.

### 4.2 — Chain-of-Swarm

1. **Planner Spawn**: Define the architectural blueprint.
2. **Worker Spawn**: Deploy parallel agents to implement different pieces of the plan.

### 4.3 — Troubleshooting

- **Stalls**: Use manual cleanup utilities or wait for 24h TTL.
- **Crashes**: Isolation ensures a crash in one agent does not corrupt the project registry.
- **Misordering**: Use Barrier Sync to re-issue tasks in the correct sequence.

### 4.4 — The Intelligence Layer (v1.7.0)

OpenChamber is powered by a specialized **Intelligence Layer** (synced from the VCA repository). These skills ensure your swarm operates with "Maximum Vibe" and structural integrity:

- **Vibe Check** (`vibe-consistency-checker`): Ensures all UI changes match the glassmorphism design system.
- **Theme Enforcement** (`theme-system`): Automates token-based styling across the project.
- **Zero-Trust Sanitizer** (`zero-trust-sanitizer`): Audits agent inputs and outputs for security.
- **UX Psychologist** (`ux-psychologist`): Refines agent-generated copy for clarity and human-centric design.

**Autonomous Commands:**
You can trigger high-level orchestration workflows directly:

- `/self-heal`: Detect and fix build/test failures automatically.
- `/security-audit`: Perform deep security analysis of the workspace.
- `/sync-docs`: Keep README and documentation in perfect sync with the code.

---

## 🪪 Glossary & Terminology

- **Swarm Orchestrator**: The central coordination logic.
- **Barrier Synchronization**: Checkpoint primitive ensuring all agents are ready.
- **Zero-Trust Isolation**: Process + Worktree separation.
- **Maximum Vibe**: The architectural blend of speed, aesthetics, and reliability.

---

## 🧭 Troubleshooting & Debugging

- **Race Conditions**: Verify Mutex usage in `git-worktree-service.js`.
- **Conflict Detection**: Verify diff normalization and line-ending consistency.
- **UI Stale**: Reinitialize Event Stream (SSE) subscriptions.
- **Swarm Telemetry**: The Agent Manager Activity Stream is powered by `/api/swarm/events` (polling with adaptive backoff).
- **Swarm Settings**: Configure event retention + watchdog thresholds via `GET/PUT /api/swarm/settings` (persisted under `~/.config/openchamber/swarm-settings.json`).
- **Verification Gates**: Consolidation export can be blocked if tiered checks fail; open the consolidation details (`GET /api/agents/consolidate/:id`) and download the merge report (`GET /api/agents/consolidate/:id/report`) to see exact failures.
- **Export Safety**: Export refuses to switch/create the target branch if the project has uncommitted changes (dirty working tree). Commit/stash local changes, then retry export.

---

## 🧰 Quick Start: One-Page Reference

1. **Spawn**: Open Dialog -> Select Personas -> Define Mission. Max 10.
2. **Visualize**: Check Worktree Graph for progress and lineage.
3. **Consolidate**: Run Consolidator -> Preview Preview -> Resolve.
4. **Merge**: Export to branch -> Verify Merge Commit.

---

_Version: v1.7.0 | Powered by Rave28/-openchamber_VCA_
