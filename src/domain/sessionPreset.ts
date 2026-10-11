import {
  normalizePersistedSessionActivity,
  type PersistedSessionActivity,
} from "./sessionSnapshot";
import { normalizeSessionHierarchy } from "./sessionSubActivities";

export type SessionPreset = {
  version: 1;
  id: string;
  name: string;
  totalMinutes: number;
  activities: PersistedSessionActivity[];
};
/** Only planning fields are saved. Task links, reward funds and elapsed work are never replayed. */
export function makeSessionPreset(
  name: string,
  totalMinutes: number,
  source: PersistedSessionActivity[],
): SessionPreset {
  if (
    !name.trim() ||
    name.trim().length > 80 ||
    !Number.isInteger(totalMinutes) ||
    totalMinutes < 1 ||
    totalMinutes > 779 ||
    !source.length ||
    source.some((activity) => activity.isRewardRest)
  )
    throw new Error(
      "Use a named, editable work-only Session of 1–779 minutes.",
    );
  const activities = source.map((activity) => ({
    id: activity.id,
    name: activity.name,
    color: activity.color,
    percentage: activity.percentage,
    duration: activity.duration,
    timeRemaining: activity.countUp ? 0 : activity.duration * 60,
    originalPlannedSeconds: activity.duration * 60,
    countUp: !!activity.countUp,
    isLocked: !!activity.isLocked,
    priority: !!activity.priority,
    tags: [...(activity.tags || [])],
    parentActivityId: activity.parentActivityId,
    ownTimerCompleted: !!activity.ownTimerCompleted,
    autoSpreadSubActivities: !!activity.autoSpreadSubActivities,
    showOnBar: activity.showOnBar,
    subActivityFunding: activity.subActivityFunding,
  }));
  return {
    version: 1,
    id: crypto.randomUUID(),
    name: name.trim(),
    totalMinutes,
    activities: normalizeSessionHierarchy(activities),
  };
}
export function readSessionPreset(value: unknown): SessionPreset | null {
  if (!value || typeof value !== "object") return null;
  const record = value as SessionPreset;
  if (
    record.version !== 1 ||
    typeof record.id !== "string" ||
    typeof record.name !== "string" ||
    !record.name.trim() ||
    !Number.isInteger(record.totalMinutes) ||
    record.totalMinutes < 1 ||
    record.totalMinutes > 779 ||
    !Array.isArray(record.activities) ||
    !record.activities.length
  )
    return null;
  const activities = record.activities.map(normalizePersistedSessionActivity);
  if (
    activities.some((activity) => !activity || activity.isRewardRest) ||
    new Set(activities.map((activity) => activity?.id)).size !==
      activities.length
  )
    return null;
  return { ...record, activities: activities as PersistedSessionActivity[] };
}
export function instantiatePreset(
  preset: SessionPreset,
  allowedTagIds: string[],
): PersistedSessionActivity[] {
  const ids = new Map(
    preset.activities.map((activity) => [activity.id, crypto.randomUUID()]),
  );
  const remapDonors = (donors: Record<string, number>) =>
    Object.fromEntries(
      Object.entries(donors)
        .filter(([id]) => ids.has(id))
        .map(([id, seconds]) => [ids.get(id)!, seconds]),
    );
  return normalizeSessionHierarchy(
    preset.activities.map((activity) => {
      // Re-run the whitelist even when a preset came from a portable backup.
      const clean = makeSessionPreset(preset.name, preset.totalMinutes, [
        { ...activity, parentActivityId: undefined },
      ]).activities[0];
      return {
        ...clean,
        id: ids.get(activity.id)!,
        parentActivityId: activity.parentActivityId
          ? ids.get(activity.parentActivityId)
          : undefined,
        ownTimerCompleted: !!activity.ownTimerCompleted,
        timeRemaining: activity.countUp ? 0 : activity.duration * 60,
        isCompleted: false,
        tags: (activity.tags || []).filter((id) => allowedTagIds.includes(id)),
        subActivityFunding: activity.subActivityFunding
          ? {
              fundedSeconds: activity.subActivityFunding.fundedSeconds,
              donatedSecondsById: remapDonors(
                activity.subActivityFunding.donatedSecondsById,
              ),
              operations: activity.subActivityFunding.operations.map(
                (operation) => ({
                  ...operation,
                  id: crypto.randomUUID(),
                  donatedSecondsById: remapDonors(operation.donatedSecondsById),
                }),
              ),
            }
          : undefined,
      };
    }),
  );
}

export function fitSelectedWork(
  source: PersistedSessionActivity[],
  taskEstimates: Record<string, number>,
) {
  if (
    !source.length ||
    source.some(
      (activity) =>
        activity.isLocked ||
        activity.countUp ||
        activity.parentActivityId ||
        activity.isRewardRest,
    )
  )
    throw new Error(
      "Fit requires unlocked countdown activities without sub-activities or Reward Rest.",
    );
  if (
    !source.some(
      (activity) =>
        typeof activity.taskOccurrenceId === "string" &&
        taskEstimates[activity.taskOccurrenceId] > 0,
    )
  )
    throw new Error("Add a task with remaining estimated work first.");
  const weights = source.map((activity) =>
    typeof activity.taskOccurrenceId === "string" &&
    taskEstimates[activity.taskOccurrenceId] !== undefined
      ? Math.max(0, taskEstimates[activity.taskOccurrenceId])
      : Math.max(0, activity.duration * 60),
  );
  const seconds = weights.reduce((sum, value) => sum + value, 0);
  const totalMinutes = Math.ceil(seconds / 60);
  if (!Number.isFinite(seconds) || totalMinutes < 1 || totalMinutes > 779)
    throw new Error("Selected work must fit a Session of 1–779 minutes.");
  // These are proposed weights only. App's existing allocator remains the sole allocator.
  return {
    totalMinutes,
    percentages: weights.map((value) => (value / seconds) * 100),
  };
}
