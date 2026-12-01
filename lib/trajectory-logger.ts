/**
 * Structured append-only trajectory logging.
 *
 * Records every agent step: model profile, tool calls, latency, token/cost
 * estimate, verification exit code. Failed runs can be debugged and
 * benchmarked against successful ones. Stored in localStorage (client side).
 */

export interface TrajectoryStep {
  id: string
  ts: number
  modelName: string
  modelTier: "compact-8b" | "capable"
  tool: string
  toolInput: Record<string, unknown>
  toolOutput?: Record<string, unknown>
  latencyMs: number
  tokenEstimate?: { input: number; output: number }
  verificationExitCode?: number | null
  ok: boolean
  error?: string
}

export interface TrajectoryLog {
  runId: string
  workspaceRoot: string
  userPrompt: string
  startedAt: number
  endedAt?: number
  steps: TrajectoryStep[]
  finalVerdict?: "passed" | "failed" | "blocked"
}

const TRAJECTORY_KEY = "ideaai_trajectory_log"

/** Load all trajectory logs. */
export function loadTrajectoryLogs(): TrajectoryLog[] {
  if (typeof window === "undefined") return []
  try {
    const raw = localStorage.getItem(TRAJECTORY_KEY)
    if (!raw) return []
    return JSON.parse(raw) as TrajectoryLog[]
  } catch {
    return []
  }
}

/** Append a step to the active (most recent) trajectory log. */
export function appendTrajectoryStep(step: Omit<TrajectoryStep, "id" | "ts">): void {
  if (typeof window === "undefined") return
  try {
    const logs = loadTrajectoryLogs()
    const active = logs[logs.length - 1]
    if (!active) return
    const next: TrajectoryStep = {
      id: `step-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      ts: Date.now(),
      ...step,
    }
    active.steps.push(next)
    localStorage.setItem(TRAJECTORY_KEY, JSON.stringify(logs))
  } catch {
    // best-effort; never block the agent on logging errors
  }
}

/** Start a new trajectory log for a run. */
export function startTrajectoryRun(
  runId: string,
  workspaceRoot: string,
  userPrompt: string,
  modelName: string,
  modelTier: "compact-8b" | "capable",
): void {
  if (typeof window === "undefined") return
  try {
    const logs = loadTrajectoryLogs()
    const next: TrajectoryLog = {
      runId,
      workspaceRoot,
      userPrompt,
      startedAt: Date.now(),
      steps: [],
    }
    logs.push(next)
    localStorage.setItem(TRAJECTORY_KEY, JSON.stringify(logs))
  } catch {
    // ignore
  }
}

/** Finalize the active trajectory log with a verdict. */
export function finalizeTrajectoryRun(
  runId: string,
  verdict: "passed" | "failed" | "blocked",
): void {
  if (typeof window === "undefined") return
  try {
    const logs = loadTrajectoryLogs()
    const active = logs[logs.length - 1]
    if (!active || active.runId !== runId) return
    active.endedAt = Date.now()
    active.finalVerdict = verdict
    localStorage.setItem(TRAJECTORY_KEY, JSON.stringify(logs))
  } catch {
    // ignore
  }
}

/** Token estimate helpers for logging. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 2.5)
}
