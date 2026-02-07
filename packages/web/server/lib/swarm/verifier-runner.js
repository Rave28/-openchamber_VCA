import { spawn } from "child_process";
import path from "path";
import crypto from "crypto";
import { emitSwarmEvent } from "./event-log.js";
import { SWARM_EVENT_TYPES } from "./types.js";

const isNonEmptyString = (value) =>
  typeof value === "string" && value.trim().length > 0;

const runCommand = async ({ cwd, command, args, timeoutMs = 300000 }) => {
  const startedAt = Date.now();
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd,
      env: process.env,
      shell: process.platform === "win32",
    });

    let stdout = "";
    let stderr = "";
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill();
      } catch (e) {
        // ignore kill errors
      }
    }, timeoutMs);

    child.stdout?.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr?.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });

    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({
        ok: false,
        code: null,
        signal: null,
        durationMs: Date.now() - startedAt,
        stdout,
        stderr: `${stderr}\n${error.message}`,
        timedOut: false,
      });
    });

    child.on("close", (code, signal) => {
      clearTimeout(timer);
      resolve({
        ok: code === 0 && !timedOut,
        code,
        signal,
        durationMs: Date.now() - startedAt,
        stdout,
        stderr: timedOut
          ? `${stderr}\nExecution timed out after ${timeoutMs}ms`
          : stderr,
        timedOut,
      });
    });
  });
};

const chooseRunner = () => {
  if (isNonEmptyString(process.env.BUN_BINARY))
    return { cmd: process.env.BUN_BINARY.trim(), argsPrefix: ["run"] };
  if (isNonEmptyString(process.env.BUN_INSTALL)) {
    return {
      cmd: path.join(process.env.BUN_INSTALL.trim(), "bin", "bun"),
      argsPrefix: ["run"],
    };
  }
  return {
    cmd: "bun",
    argsPrefix: ["run"],
    fallbackCmd: "npm",
    fallbackArgsPrefix: ["run"],
  };
};

export const runVerificationForTier = async ({ tier, cwd, bundleId }) => {
  const runId = crypto.randomUUID();
  const startedAt = Date.now();

  const runner = chooseRunner();

  const scripts = [];
  if (tier <= 0) {
    return {
      ok: true,
      skipped: true,
      runId,
      startedAt,
      finishedAt: Date.now(),
      checks: [],
    };
  }

  if (tier === 1) {
    scripts.push("type-check");
  } else if (tier === 2) {
    scripts.push("type-check", "lint", "build");
  } else {
    scripts.push("type-check", "lint", "build");
  }

  const checks = [];
  let allOk = true;

  for (const script of scripts) {
    let result = await runCommand({
      cwd,
      command: runner.cmd,
      args: [...runner.argsPrefix, script],
    });

    // If bun isn't installed in this runtime, fall back to npm.
    if (
      !result.ok &&
      runner.fallbackCmd &&
      /bun: command not found/i.test(result.stderr || "")
    ) {
      result = await runCommand({
        cwd,
        command: runner.fallbackCmd,
        args: [...runner.fallbackArgsPrefix, script],
      });
    }

    checks.push({ script, ...result });
    if (!result.ok) {
      allOk = false;
      break;
    }
  }

  const finishedAt = Date.now();

  void emitSwarmEvent({
    type: SWARM_EVENT_TYPES.VERIFICATION_FINISHED,
    timestamp: finishedAt,
    properties: {
      bundleId: bundleId ?? null,
      runId,
      tier,
      ok: allOk,
      checks: checks.map((c) => ({
        script: c.script,
        ok: c.ok,
        code: c.code,
        durationMs: c.durationMs,
      })),
      durationMs: finishedAt - startedAt,
    },
  });

  // Auto-vote if bundleId is present
  if (isNonEmptyString(bundleId)) {
    try {
      const { castVote } = await import("./vote-manager.js");
      const { VOTING_VERDICT } = await import("./types.js");
      await castVote({
        subjectId: bundleId, // Voting on the bundle (or consolidation if needed, but bundle is proxies)
        agentId: "verifier-runner", // Ideally distinct per run, but this is a system agent
        verdict: allOk ? VOTING_VERDICT.APPROVE : VOTING_VERDICT.REJECT,
        reason: allOk
          ? `Verification passed (tier ${tier})`
          : `Verification failed: ${checks
              .filter((c) => !c.ok)
              .map((c) => c.script)
              .join(", ")}`,
      });
    } catch (err) {
      console.error("[verifier-runner] Failed to auto-vote:", err);
    }
  }

  return {
    ok: allOk,
    skipped: false,
    runId,
    startedAt,
    finishedAt,
    checks,
  };
};
