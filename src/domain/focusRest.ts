import {
  awardFocusedFlowTime,
  completeFlowBreak,
  fundFlowBreak,
  refundUnusedFlowBreak,
  applyFlowRewardExpiry,
  nextFlowRewardResetAt,
  type FlowRewardState,
  type FlowRewardLimits,
  type FlowRewardExpiry,
  type FlowBreakSource,
} from "./flowRewards";
export type FocusRestConfig = FlowRewardLimits & {
  ratio: number;
  expiry: FlowRewardExpiry;
  resetTime: string;
  quickResetEndTime?: string;
};
export type FocusRestRun = {
  version: 1;
  status: "idle" | "running" | "paused" | "completed";
  phase: "focus" | "rest";
  /** Optional for compatibility: old checkpoints remain timed blocks. */
  openEnded?: boolean;
  workFinished?: boolean;
  workTotalMs: number;
  workElapsedMs: number;
  restElapsedMs: number;
  restRemainingMs: number;
  lastObservedAtMs: number;
  config: FocusRestConfig;
};
export const focusRestBusy = (run: FocusRestRun) =>
  run.status === "running" || run.status === "paused";
export const focusRemainingMs = (run: FocusRestRun) =>
  Math.max(0, run.workTotalMs - run.workElapsedMs);
export const focusCanContinue = (run: FocusRestRun) =>
  run.workFinished
    ? false
    : run.openEnded
      ? !run.workFinished && run.status !== "idle" && run.status !== "completed"
      : focusRemainingMs(run) > 0;
const integer = (value: number) =>
  Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
export function createFocusRest(nowMs = Date.now()): FocusRestRun {
  return {
    version: 1,
    status: "idle",
    phase: "focus",
    workTotalMs: 0,
    workElapsedMs: 0,
    restElapsedMs: 0,
    restRemainingMs: 0,
    lastObservedAtMs: integer(nowMs),
    config: {
      ratio: 5,
      quickReserveCapSeconds: 600,
      vaultCapSeconds: 0,
      expiry: "never",
      resetTime: "06:00",
      quickResetEndTime: "23:59",
    },
  };
}
export function normalizeFocusRest(value: unknown): FocusRestRun | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const run = value as FocusRestRun;
  if (
    run.version !== 1 ||
    !["idle", "running", "paused", "completed"].includes(run.status) ||
    !["focus", "rest"].includes(run.phase) ||
    (run.openEnded !== undefined && typeof run.openEnded !== "boolean") ||
    (run.workFinished !== undefined && typeof run.workFinished !== "boolean") ||
    (run.openEnded === true && run.workTotalMs !== 0) ||
    !run.config ||
    ![
      run.workTotalMs,
      run.workElapsedMs,
      run.restElapsedMs,
      run.restRemainingMs,
      run.lastObservedAtMs,
      run.config.ratio,
      run.config.quickReserveCapSeconds,
      run.config.vaultCapSeconds,
    ].every((v) => Number.isFinite(v) && v >= 0) ||
    run.workTotalMs > 86400000 ||
    (!run.openEnded && run.workElapsedMs > run.workTotalMs) ||
    run.config.ratio < 1 ||
    run.config.ratio > 60 ||
    !["never", "daily", "weekly", "monthly"].includes(run.config.expiry) ||
    typeof run.config.resetTime !== "string" ||
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(run.config.resetTime) ||
    (run.config.quickResetEndTime !== undefined &&
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(run.config.quickResetEndTime)) ||
    (run.status === "running" &&
      run.phase === "focus" &&
      !run.openEnded &&
      focusRemainingMs(run) <= 0) ||
    (run.workFinished === true &&
      run.phase === "focus" &&
      (run.status === "running" || run.status === "paused")) ||
    (run.openEnded === true &&
      run.status === "completed" &&
      run.workFinished !== true) ||
    (run.phase === "rest" && run.restRemainingMs <= 0)
  )
    return null;
  return { ...run, config: { ...run.config } };
}

// User-approved existing Quick Reserve resets: new day and configured start/end times.
// Currency remains in the existing shared flow model; no parallel balance is created.
function nextQuickResetAt(from: number, config: FocusRestConfig) {
  return Math.min(
    ...["00:00", config.resetTime, config.quickResetEndTime || "23:59"].map(
      (time) => nextFlowRewardResetAt(new Date(from), "daily", time)!.getTime(),
    ),
  );
}
function resetQuickAt<T extends FlowRewardState>(flow: T, at: number): T {
  return {
    ...flow,
    availableRestTime: 0,
    availableRestMinutes: 0,
    totalEarnedToday: 0,
    cycleCount: 0,
    accumulatedFractionalTime: 0,
    pendingCatchup: undefined,
    lastResetDate: new Date(at).toDateString(),
  };
}
export function startFocusRest(
  durationMs: number | null,
  config: FocusRestConfig,
  nowMs = Date.now(),
): FocusRestRun {
  if (
    durationMs !== null &&
    (!Number.isFinite(durationMs) || durationMs <= 0 || durationMs > 86400000)
  )
    throw new RangeError("Choose a focus duration from 1 second to 24 hours.");
  const run = {
    ...createFocusRest(nowMs),
    status: "running" as const,
    workTotalMs: durationMs === null ? 0 : integer(durationMs),
    openEnded: durationMs === null,
    workFinished: false,
    config: { ...config },
  };
  if (!normalizeFocusRest(run))
    throw new RangeError("Invalid focus or earning settings.");
  return run;
}
/** Refresh shared currency on entry without using an old block's clock. */
export function prepareFocusRestBank<T extends FlowRewardState>(
  flow: T,
  config: FocusRestConfig,
  nowMs = Date.now(),
): T {
  const now = new Date(nowMs);
  const lastReset =
    typeof flow.lastResetDate === "string"
      ? new Date(flow.lastResetDate)
      : null;
  const newDay =
    lastReset &&
    Number.isFinite(lastReset.getTime()) &&
    lastReset.getTime() <= nowMs &&
    lastReset.toDateString() !== now.toDateString();
  return applyFlowRewardExpiry(
    newDay ? resetQuickAt(flow, nowMs) : flow,
    now,
    config.expiry,
    config.resetTime,
  );
}
export function restAvailable(flow: FlowRewardState, source: FlowBreakSource) {
  return (
    (source !== "vault" ? integer(flow.availableRestTime) : 0) +
    (source !== "reserve" ? integer(flow.relaxationVaultSeconds) : 0)
  );
}
/** One anchored clock, one shared bank. Catch-up credits only actual work, never time past completion. */
export function advanceFocusRest<T extends FlowRewardState>(
  run: FocusRestRun,
  flow: T,
  nowMs = Date.now(),
): { run: FocusRestRun; flow: T } {
  const observed = Math.max(run.lastObservedAtMs, integer(nowMs));
  if (observed === run.lastObservedAtMs) return { run, flow };
  if (run.status !== "running") {
    // Other modes can earn currency after an idle/completed block. It no longer
    // owns the shared bank and must not apply its stale reset or expiry policy.
    if (run.status !== "paused")
      return { run: { ...run, lastObservedAtMs: observed }, flow };
    const reset =
      nextQuickResetAt(run.lastObservedAtMs, run.config) <= observed;
    return {
      run: { ...run, lastObservedAtMs: observed },
      flow: applyFlowRewardExpiry(
        reset ? resetQuickAt(flow, observed) : flow,
        new Date(observed),
        run.config.expiry,
        run.config.resetTime,
      ),
    };
  }
  const deltaMs = observed - run.lastObservedAtMs;
  const nextRun = { ...run, lastObservedAtMs: observed };
  let nextFlow = flow;
  if (run.phase === "focus") {
    const elapsedMs = run.openEnded
      ? deltaMs
      : Math.min(deltaMs, focusRemainingMs(run));
    // Credit at actual timestamps, then expire at now: a reload cannot revive an expired bank.
    let cursor = run.lastObservedAtMs;
    const end = cursor + elapsedMs;
    while (cursor < end) {
      nextFlow = applyFlowRewardExpiry(
        nextFlow,
        new Date(cursor),
        run.config.expiry,
        run.config.resetTime,
      );
      const resetAt =
        nextFlowRewardResetAt(
          new Date(cursor),
          run.config.expiry,
          run.config.resetTime,
        )?.getTime() ?? end;
      const quickResetAt = nextQuickResetAt(cursor, run.config);
      const until = Math.min(end, quickResetAt, Math.max(cursor + 1, resetAt));
      nextFlow = awardFocusedFlowTime(
        nextFlow,
        (until - cursor) / 1000,
        run.config.ratio,
        run.config,
      ).state;
      cursor = until;
      if (cursor === quickResetAt) nextFlow = resetQuickAt(nextFlow, cursor);
    }
    nextFlow = applyFlowRewardExpiry(
      nextFlow,
      new Date(observed),
      run.config.expiry,
      run.config.resetTime,
    );
    if (nextQuickResetAt(end, run.config) <= observed)
      nextFlow = resetQuickAt(nextFlow, observed);
    nextRun.workElapsedMs += elapsedMs;
    if (!run.openEnded && focusRemainingMs(nextRun) === 0) {
      nextRun.status = "completed";
      nextRun.workFinished = true;
    }
  } else {
    if (nextQuickResetAt(run.lastObservedAtMs, run.config) <= observed)
      nextFlow = resetQuickAt(nextFlow, observed);
    nextFlow = applyFlowRewardExpiry(
      nextFlow,
      new Date(observed),
      run.config.expiry,
      run.config.resetTime,
    );
    const spent = Math.min(deltaMs, run.restRemainingMs);
    nextRun.restRemainingMs -= spent;
    nextRun.restElapsedMs += spent;
    nextFlow = {
      ...nextFlow,
      breakTimeRemaining: Math.ceil(nextRun.restRemainingMs / 1000),
    };
    if (nextRun.restRemainingMs === 0) {
      nextFlow = {
        ...completeFlowBreak(nextFlow),
        isOnBreak: false,
        initialBreakDuration: 0,
        breakTimeRemaining: 0,
        activeBreakOwner: undefined,
      };
      nextRun.phase = "focus";
      // Rest ending waits for intentional focus resumption, including after background catch-up.
      nextRun.status = focusCanContinue(nextRun) ? "paused" : "completed";
    }
  }
  return { run: nextRun, flow: nextFlow };
}
export function switchFocusRest<T extends FlowRewardState>(
  run: FocusRestRun,
  flow: T,
  source: FlowBreakSource,
  nowMs = Date.now(),
) {
  const current = advanceFocusRest(run, flow, nowMs);
  const observed = Math.max(current.run.lastObservedAtMs, integer(nowMs));
  if (run.phase === "rest") {
    if (current.run.phase !== "rest")
      return {
        ...current,
        run: {
          ...current.run,
          status: focusCanContinue(current.run)
            ? ("running" as const)
            : ("completed" as const),
          lastObservedAtMs: observed,
        },
      };
    const refunded =
      current.flow.activeBreakOwner === "focus-rest" &&
      current.flow.activeBreakFunding
        ? refundUnusedFlowBreak(
            current.flow,
            Math.floor(current.run.restRemainingMs / 1000),
            current.flow.relaxationVaultPeriodKey,
          )
        : completeFlowBreak(current.flow); // Never synthesize currency from an orphan checkpoint.
    return {
      run: {
        ...current.run,
        phase: "focus" as const,
        restRemainingMs: 0,
        status: focusCanContinue(current.run)
          ? ("running" as const)
          : ("completed" as const),
        lastObservedAtMs: observed,
      },
      flow: {
        ...refunded,
        isOnBreak: false,
        breakTimeRemaining: 0,
        initialBreakDuration: 0,
        activeBreakOwner: undefined,
      },
    };
  }
  const funded = fundFlowBreak(
    current.flow,
    restAvailable(current.flow, source),
    source,
    "postpone",
  );
  if (
    funded.durationSeconds <= 0 ||
    current.flow.isOnBreak ||
    current.run.status === "idle"
  )
    return current;
  return {
    run: {
      ...current.run,
      phase: "rest" as const,
      status: "running" as const,
      restRemainingMs: funded.durationSeconds * 1000,
      lastObservedAtMs: observed,
    },
    flow: {
      ...funded.state,
      isOnBreak: true,
      breakTimeRemaining: funded.durationSeconds,
      initialBreakDuration: funded.durationSeconds,
      activeBreakOwner: "focus-rest",
    },
  };
}
export function pauseFocusRest<T extends FlowRewardState>(
  run: FocusRestRun,
  flow: T,
  nowMs = Date.now(),
) {
  const next = advanceFocusRest(run, flow, nowMs);
  if (!focusRestBusy(next.run)) return next;
  return {
    ...next,
    run: {
      ...next.run,
      status:
        run.status === "paused" ? ("running" as const) : ("paused" as const),
      lastObservedAtMs: Math.max(next.run.lastObservedAtMs, integer(nowMs)),
    },
  };
}
export function resetFocusRest<T extends FlowRewardState>(
  run: FocusRestRun,
  flow: T,
  nowMs = Date.now(),
) {
  const next = advanceFocusRest(run, flow, nowMs);
  const stopped =
    next.run.phase === "rest"
      ? switchFocusRest(next.run, next.flow, "combined", nowMs)
      : next;
  return { run: createFocusRest(nowMs), flow: stopped.flow };
}
/** End the activity without discarding its counters or its earned shared currency. */
export function finishFocusRest<T extends FlowRewardState>(
  run: FocusRestRun,
  flow: T,
  nowMs = Date.now(),
) {
  const current = advanceFocusRest(run, flow, nowMs);
  const stopped =
    current.run.phase === "rest"
      ? switchFocusRest(current.run, current.flow, "combined", nowMs)
      : current;
  return {
    ...stopped,
    run: {
      ...stopped.run,
      workFinished: true,
      status: "completed" as const,
      phase: "focus" as const,
      restRemainingMs: 0,
    },
  };
}
/** End-time setup becomes a work budget: breaks extend the predicted finish. */
export function focusDurationUntil(endTime: string, nowMs = Date.now()) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(endTime)) return null;
  const now = new Date(nowMs),
    end = new Date(now);
  const [hours, minutes] = endTime.split(":").map(Number);
  end.setHours(hours, minutes, 0, 0);
  if (end.getTime() <= nowMs) end.setDate(end.getDate() + 1);
  return end.getTime() - nowMs;
}
export function focusRestArcShares(workMs: number, restMs: number) {
  const work = integer(workMs),
    rest = integer(restMs),
    total = work + rest;
  return total > 0
    ? { focus: work / total, rest: rest / total }
    : { focus: 0, rest: 0 };
}
