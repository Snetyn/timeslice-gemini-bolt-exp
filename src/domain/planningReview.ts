import type { TaskOccurrenceRecord } from "./taskPlanning";
import { periodBounds, type InsightsPeriod } from "./activityInsights";

export function estimateFromCompletedTasks(
  tasks: TaskOccurrenceRecord[],
  definitionId: string | null | undefined,
  excludeId?: string,
) {
  if (!definitionId) return null;
  const samples = tasks
    .filter(
      (task) =>
        task.id !== excludeId &&
        task.activityDefinitionId === definitionId &&
        task.status === "completed" &&
        task.completionSnapshot &&
        task.completionSnapshot.actualFocusedSeconds > 0 &&
        Number.isFinite(task.completionSnapshot.actualFocusedSeconds),
    )
    .map((task) => task.completionSnapshot!.actualFocusedSeconds)
    .sort((a, b) => a - b);
  if (!samples.length) return null;
  const middle = Math.floor(samples.length / 2);
  const median =
    samples.length % 2
      ? samples[middle]
      : (samples[middle - 1] + samples[middle]) / 2;
  return {
    sampleCount: samples.length,
    minutes: Math.max(1, Math.ceil(median / 60)),
    minimumMinutes: Math.max(1, Math.ceil(samples[0] / 60)),
    maximumMinutes: Math.max(1, Math.ceil(samples[samples.length - 1] / 60)),
  };
}
export function buildPlanningReview(
  tasks: TaskOccurrenceRecord[],
  period: InsightsPeriod,
  nowMs = Date.now(),
) {
  const bounds = periodBounds(period, nowMs);
  const completed = tasks.filter(
    (task) =>
      task.status === "completed" &&
      task.completionSnapshot &&
      task.completionSnapshot.completedAtMs >= bounds.startMs &&
      task.completionSnapshot.completedAtMs < bounds.endMs,
  );
  const measured = completed.filter(
    (task) => task.completionSnapshot!.actualFocusedSeconds > 0,
  );
  const plannedSeconds = measured.reduce(
    (sum, task) => sum + task.completionSnapshot!.plannedDurationSeconds,
    0,
  );
  const actualSeconds = measured.reduce(
    (sum, task) => sum + task.completionSnapshot!.actualFocusedSeconds,
    0,
  );
  return {
    completedCount: completed.length,
    measuredCount: measured.length,
    plannedSeconds,
    actualSeconds,
    deltaSeconds: actualSeconds - plannedSeconds,
  };
}
