export type SubActivityFundingOperation = {
  id: string;
  fundedSeconds: number;
  donatedSecondsById: Record<string, number>;
};

export type SubActivityFunding = {
  fundedSeconds: number;
  donatedSecondsById: Record<string, number>;
  operations: SubActivityFundingOperation[];
};

export type SessionHierarchyActivity = {
  id: string;
  name: string;
  color: string;
  duration: number;
  timeRemaining?: number;
  originalPlannedSeconds?: number;
  percentage?: number;
  countUp?: boolean;
  isCompleted?: boolean;
  isLocked?: boolean;
  priority?: boolean;
  isRewardRest?: boolean;
  tags?: string[];
  parentActivityId?: string;
  ownTimerCompleted?: boolean;
  autoSpreadSubActivities?: boolean;
  completedElapsedSeconds?: number;
  subActivityFunding?: SubActivityFunding;
  [key: string]: unknown;
};

export type SubActivityFundingPreview = {
  maximumSeconds: number;
  requestedSeconds: number;
  fundedSeconds: number;
  donatedSecondsById: Record<string, number>;
  valid: boolean;
};

const seconds = (value: unknown) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.floor(number)) : 0;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

const normalizeMap = (value: unknown) => {
  if (!isRecord(value)) return {};
  return Object.fromEntries(
    Object.entries(value)
      .map(([id, amount]) => [id, seconds(amount)] as const)
      .filter(([id, amount]) => Boolean(id) && amount > 0),
  );
};

export const normalizeSubActivityFunding = (
  value: unknown,
): SubActivityFunding | undefined => {
  if (!isRecord(value)) return undefined;
  const donatedSecondsById = normalizeMap(value.donatedSecondsById);
  const operations = Array.isArray(value.operations)
    ? value.operations
        .filter(isRecord)
        .map((operation) => ({
          id:
            typeof operation.id === "string" && operation.id
              ? operation.id
              : "legacy",
          fundedSeconds: seconds(operation.fundedSeconds),
          donatedSecondsById: normalizeMap(operation.donatedSecondsById),
        }))
        .filter((operation) => operation.fundedSeconds > 0)
    : [];
  const mappedTotal = Object.values(donatedSecondsById).reduce(
    (sum, amount) => sum + amount,
    0,
  );
  const fundedSeconds = seconds(value.fundedSeconds) || mappedTotal;
  if (fundedSeconds <= 0 && mappedTotal <= 0 && operations.length === 0) {
    return undefined;
  }
  return { fundedSeconds, donatedSecondsById, operations };
};

const isOrdinaryCountdown = (activity: SessionHierarchyActivity) =>
  !activity.countUp && !activity.isRewardRest;

/**
 * Repairs hierarchy without deleting records. Orphans, nested children and
 * incompatible parent/child records are promoted to top-level activities.
 */
export function normalizeSessionHierarchy<T extends SessionHierarchyActivity>(
  source: T[],
): T[] {
  const byId = new Map(source.map((activity) => [activity.id, activity]));
  const validParentId = new Map<string, string>();
  source.forEach((activity) => {
    const parentId = activity.parentActivityId;
    if (!parentId || parentId === activity.id) return;
    const parent = byId.get(parentId);
    if (
      parent &&
      !parent.parentActivityId &&
      isOrdinaryCountdown(parent) &&
      isOrdinaryCountdown(activity)
    ) {
      validParentId.set(activity.id, parentId);
    }
  });

  const normalized = source.map((activity) => {
    const parentActivityId = validParentId.get(activity.id);
    if (parentActivityId) {
      return {
        ...activity,
        parentActivityId,
        subActivityFunding: normalizeSubActivityFunding(
          activity.subActivityFunding,
        ),
      } as T;
    }
    const next = { ...activity } as T;
    delete next.parentActivityId;
    delete next.subActivityFunding;
    if (
      !source.some((candidate) => validParentId.get(candidate.id) === next.id)
    ) {
      delete next.ownTimerCompleted;
    }
    return next;
  });

  const children = new Map<string, T[]>();
  normalized.forEach((activity) => {
    if (!activity.parentActivityId) return;
    const list = children.get(activity.parentActivityId) || [];
    list.push(activity);
    children.set(activity.parentActivityId, list);
  });
  const ordered: T[] = [];
  normalized.forEach((activity) => {
    if (activity.parentActivityId) return;
    ordered.push(activity, ...(children.get(activity.id) || []));
  });
  return ordered;
}

export const sessionFamilyIds = (
  activities: SessionHierarchyActivity[],
  parentId: string,
) =>
  new Set([
    parentId,
    ...activities
      .filter((activity) => activity.parentActivityId === parentId)
      .map((activity) => activity.id),
  ]);

const activityRemaining = (activity: SessionHierarchyActivity) =>
  seconds(
    Number.isFinite(activity.timeRemaining)
      ? activity.timeRemaining
      : Number(activity.duration || 0) * 60,
  );

export function previewSubActivityFunding(options: {
  activities: SessionHierarchyActivity[];
  parentId: string;
  requestedSeconds: number;
  minimumDonorSeconds?: number;
}): SubActivityFundingPreview {
  const activities = normalizeSessionHierarchy(options.activities);
  const parent = activities.find(
    (activity) => activity.id === options.parentId,
  );
  const minimum = seconds(options.minimumDonorSeconds);
  const maximumSeconds =
    parent &&
    !parent.parentActivityId &&
    isOrdinaryCountdown(parent) &&
    !parent.isCompleted
      ? Math.max(0, activityRemaining(parent) - minimum)
      : 0;
  const requestedSeconds = seconds(options.requestedSeconds);
  const fundedSeconds = Math.min(requestedSeconds, maximumSeconds);
  return {
    maximumSeconds,
    requestedSeconds,
    fundedSeconds,
    donatedSecondsById:
      parent && fundedSeconds > 0 ? { [parent.id]: fundedSeconds } : {},
    valid: requestedSeconds > 0 && requestedSeconds <= maximumSeconds,
  };
}

const colorHash = (value: string) =>
  [...value].reduce(
    (hash, character) => (hash * 31 + character.charCodeAt(0)) | 0,
    0,
  );

export function subActivityColor(parentColor: string, childId: string) {
  const hsl = parentColor.match(
    /hsl\(\s*([\d.]+)[,\s]+([\d.]+)%[,\s]+([\d.]+)%\s*\)/i,
  );
  if (hsl) {
    const lightness = Math.max(
      20,
      Math.min(82, Number(hsl[3]) + 10 + (Math.abs(colorHash(childId)) % 9)),
    );
    return `hsl(${Number(hsl[1])}, ${Number(hsl[2])}%, ${lightness}%)`;
  }
  const hex = parentColor.trim().match(/^#([\da-f]{3}|[\da-f]{6})$/i);
  if (hex) {
    const expanded =
      hex[1].length === 3
        ? [...hex[1]].map((part) => part + part).join("")
        : hex[1];
    const mix = 0.16 + (Math.abs(colorHash(childId)) % 9) / 100;
    const channels = [0, 2, 4].map((offset) => {
      const channel = Number.parseInt(expanded.slice(offset, offset + 2), 16);
      return Math.round(channel + (255 - channel) * mix)
        .toString(16)
        .padStart(2, "0");
    });
    return `#${channels.join("")}`;
  }
  return parentColor || "#64748b";
}

const recalculatePercentages = <T extends SessionHierarchyActivity>(
  activities: T[],
) => {
  const total = activities.reduce(
    (sum, activity) =>
      sum + (activity.countUp ? 0 : Math.max(0, activityRemaining(activity))),
    0,
  );
  return activities.map((activity) => ({
    ...activity,
    percentage:
      activity.countUp || total <= 0
        ? 0
        : (activityRemaining(activity) / total) * 100,
  })) as T[];
};

/** Repartition only unspent family seconds; elapsed work is never recreated. */
export function spreadSessionSubActivities<T extends SessionHierarchyActivity>(
  source: T[],
  parentId: string,
): T[] {
  const parent = source.find((activity) => activity.id === parentId);
  if (!parent?.autoSpreadSubActivities || !isOrdinaryCountdown(parent))
    return source;
  const children = source.filter(
    (activity) =>
      activity.parentActivityId === parentId &&
      !activity.isCompleted &&
      isOrdinaryCountdown(activity),
  );
  if (!children.length) return source;
  const total =
    activityRemaining(parent) +
    children.reduce((sum, child) => sum + activityRemaining(child), 0);
  const share = Math.floor(total / children.length);
  const remainder = total % children.length;
  const updated = source.map((activity) => {
    const index = children.findIndex((child) => child.id === activity.id);
    if (activity.id !== parentId && index < 0) return activity;
    const remaining = index < 0 ? 0 : share + (index < remainder ? 1 : 0);
    const elapsed = Math.max(
      0,
      Number(activity.duration || 0) * 60 -
        Number(activity.timeRemaining ?? Number(activity.duration || 0) * 60),
    );
    return {
      ...activity,
      duration: (elapsed + remaining) / 60,
      originalPlannedSeconds: elapsed + remaining,
      timeRemaining: remaining,
      ...(index < 0
        ? { ownTimerCompleted: true, isCompleted: false }
        : {
            subActivityFunding: {
              fundedSeconds: remaining,
              donatedSecondsById: { [parentId]: remaining },
              operations: [],
            },
          }),
    } as T;
  });
  return recalculatePercentages(updated);
}

export function addSessionSubActivity<
  T extends SessionHierarchyActivity,
>(options: {
  activities: T[];
  parentId: string;
  child: Pick<T, "id" | "name"> & Partial<T>;
  requestedSeconds: number;
  minimumDonorSeconds?: number;
  operationId?: string;
}): { activities: T[]; preview: SubActivityFundingPreview } {
  const activities = normalizeSessionHierarchy(options.activities);
  const parent = activities.find(
    (activity) => activity.id === options.parentId,
  );
  const name = String(options.child.name || "").trim();
  if (parent?.autoSpreadSubActivities) {
    const siblings = activities.filter(
      (activity) => activity.parentActivityId === parent.id,
    );
    const budget =
      activityRemaining(parent) +
      siblings
        .filter((activity) => !activity.isCompleted)
        .reduce((sum, child) => sum + activityRemaining(child), 0);
    if (
      parent.isCompleted ||
      !isOrdinaryCountdown(parent) ||
      parent.parentActivityId ||
      !name ||
      budget <= 0 ||
      activities.some((activity) => activity.id === options.child.id) ||
      siblings.some(
        (child) =>
          child.name.trim().toLocaleLowerCase() === name.toLocaleLowerCase(),
      )
    ) {
      throw new Error("Invalid sub-activity request");
    }
    const child = {
      ...options.child,
      id: options.child.id,
      name,
      color:
        options.child.color || subActivityColor(parent.color, options.child.id),
      duration: 0,
      timeRemaining: 0,
      originalPlannedSeconds: 0,
      percentage: 0,
      countUp: false,
      isCompleted: false,
      parentActivityId: parent.id,
      tags: [...(parent.tags || [])],
    } as T;
    const next = spreadSessionSubActivities(
      normalizeSessionHierarchy([...activities, child]),
      parent.id,
    );
    const funded = activityRemaining(
      next.find((activity) => activity.id === child.id)!,
    );
    return {
      activities: next,
      preview: {
        maximumSeconds: budget,
        requestedSeconds: funded,
        fundedSeconds: funded,
        donatedSecondsById: {},
        valid: true,
      },
    };
  }
  const duplicate = activities.some(
    (activity) =>
      activity.parentActivityId === options.parentId &&
      activity.name.trim().toLocaleLowerCase() === name.toLocaleLowerCase(),
  );
  const preview = previewSubActivityFunding({
    activities,
    parentId: options.parentId,
    requestedSeconds: options.requestedSeconds,
    minimumDonorSeconds: options.minimumDonorSeconds,
  });
  if (
    !parent ||
    parent.parentActivityId ||
    !isOrdinaryCountdown(parent) ||
    !name ||
    duplicate ||
    activities.some((activity) => activity.id === options.child.id) ||
    !preview.valid
  ) {
    throw new Error("Invalid sub-activity request");
  }
  const fundedSeconds = preview.fundedSeconds;
  const operation: SubActivityFundingOperation = {
    id: options.operationId || `sub-${options.child.id}`,
    fundedSeconds,
    donatedSecondsById: preview.donatedSecondsById,
  };
  const updated = activities.map((activity) => {
    const donated = preview.donatedSecondsById[activity.id] || 0;
    if (!donated) return activity;
    const nextRemaining = activityRemaining(activity) - donated;
    return {
      ...activity,
      timeRemaining: nextRemaining,
      duration: nextRemaining / 60,
      originalPlannedSeconds: Math.max(
        nextRemaining,
        seconds(activity.originalPlannedSeconds) - donated,
      ),
    } as T;
  });
  const child = {
    ...options.child,
    id: options.child.id,
    name,
    color:
      options.child.color || subActivityColor(parent.color, options.child.id),
    duration: fundedSeconds / 60,
    timeRemaining: fundedSeconds,
    originalPlannedSeconds: fundedSeconds,
    percentage: 0,
    countUp: false,
    isCompleted: false,
    parentActivityId: parent.id,
    tags: Array.isArray(parent.tags) ? [...parent.tags] : [],
    subActivityFunding: {
      fundedSeconds,
      donatedSecondsById: { ...preview.donatedSecondsById },
      operations: [operation],
    },
  } as T;
  const lastFamilyIndex = updated.reduce(
    (last, activity, index) =>
      activity.id === parent.id || activity.parentActivityId === parent.id
        ? index
        : last,
    updated.findIndex((activity) => activity.id === parent.id),
  );
  updated.splice(lastFamilyIndex + 1, 0, child);
  return { activities: recalculatePercentages(updated), preview };
}

export function increaseSessionSubActivity<
  T extends SessionHierarchyActivity,
>(options: {
  activities: T[];
  childId: string;
  requestedSeconds: number;
  minimumDonorSeconds?: number;
  operationId?: string;
}): { activities: T[]; preview: SubActivityFundingPreview } {
  const activities = normalizeSessionHierarchy(options.activities);
  const child = activities.find((activity) => activity.id === options.childId);
  if (!child?.parentActivityId) throw new Error("Sub-activity not found");
  const preview = previewSubActivityFunding({
    activities,
    parentId: child.parentActivityId,
    requestedSeconds: options.requestedSeconds,
    minimumDonorSeconds: options.minimumDonorSeconds,
  });
  if (!preview.valid) throw new Error("Invalid sub-activity increase");
  const existing = normalizeSubActivityFunding(child.subActivityFunding) || {
    fundedSeconds: 0,
    donatedSecondsById: {},
    operations: [],
  };
  const operation: SubActivityFundingOperation = {
    id:
      options.operationId ||
      `increase-${child.id}-${existing.operations.length + 1}`,
    fundedSeconds: preview.fundedSeconds,
    donatedSecondsById: preview.donatedSecondsById,
  };
  const updated = activities.map((activity) => {
    const donated = preview.donatedSecondsById[activity.id] || 0;
    if (activity.id === child.id) {
      const nextRemaining = activityRemaining(activity) + preview.fundedSeconds;
      return {
        ...activity,
        duration: Number(activity.duration || 0) + preview.fundedSeconds / 60,
        timeRemaining: nextRemaining,
        originalPlannedSeconds:
          seconds(activity.originalPlannedSeconds) + preview.fundedSeconds,
        isCompleted: false,
        completedElapsedSeconds: undefined,
        subActivityFunding: {
          fundedSeconds: existing.fundedSeconds + preview.fundedSeconds,
          donatedSecondsById: Object.fromEntries(
            Array.from(
              new Set([
                ...Object.keys(existing.donatedSecondsById),
                ...Object.keys(preview.donatedSecondsById),
              ]),
            ).map((id) => [
              id,
              (existing.donatedSecondsById[id] || 0) +
                (preview.donatedSecondsById[id] || 0),
            ]),
          ),
          operations: [...existing.operations, operation],
        },
      } as T;
    }
    if (!donated) return activity;
    const nextRemaining = activityRemaining(activity) - donated;
    return {
      ...activity,
      timeRemaining: nextRemaining,
      duration: Math.max(0, Number(activity.duration || 0) - donated / 60),
      originalPlannedSeconds: Math.max(
        0,
        seconds(activity.originalPlannedSeconds) - donated,
      ),
    } as T;
  });
  return { activities: recalculatePercentages(updated), preview };
}

export function removeSessionSubActivity<
  T extends SessionHierarchyActivity,
>(options: {
  activities: T[];
  childId: string;
  vaultSeconds?: number;
}): {
  activities: T[];
  vaultSeconds: number;
  restoredSecondsById: Record<string, number>;
} {
  const activities = normalizeSessionHierarchy(options.activities);
  const child = activities.find((activity) => activity.id === options.childId);
  if (!child?.parentActivityId) {
    return {
      activities,
      vaultSeconds: seconds(options.vaultSeconds),
      restoredSecondsById: {},
    };
  }
  let remaining = activityRemaining(child);
  const restoredSecondsById: Record<string, number> = {};
  const funding = normalizeSubActivityFunding(child.subActivityFunding);
  const originalShares = funding?.donatedSecondsById || {};
  const next = activities
    .filter((activity) => activity.id !== child.id)
    .map((activity) => ({ ...activity })) as T[];

  Object.entries(originalShares).forEach(([donorId, funded]) => {
    if (remaining <= 0) return;
    const donor = next.find((activity) => activity.id === donorId);
    const isParent = donorId === child.parentActivityId;
    if (
      !donor ||
      (!isParent && donor.isCompleted) ||
      donor.countUp ||
      donor.isRewardRest
    )
      return;
    const restore = Math.min(remaining, funded);
    donor.timeRemaining = activityRemaining(donor) + restore;
    donor.duration = Number(donor.duration || 0) + restore / 60;
    donor.originalPlannedSeconds =
      seconds(donor.originalPlannedSeconds) + restore;
    if (isParent && restore > 0) {
      donor.isCompleted = false;
      donor.ownTimerCompleted = false;
      donor.completedElapsedSeconds = undefined;
    }
    restoredSecondsById[donor.id] = restore;
    remaining -= restore;
  });

  const parent = next.find(
    (activity) => activity.id === child.parentActivityId,
  );
  if (remaining > 0 && parent && isOrdinaryCountdown(parent)) {
    parent.timeRemaining = activityRemaining(parent) + remaining;
    parent.duration = Number(parent.duration || 0) + remaining / 60;
    parent.originalPlannedSeconds =
      seconds(parent.originalPlannedSeconds) + remaining;
    parent.isCompleted = false;
    parent.ownTimerCompleted = false;
    parent.completedElapsedSeconds = undefined;
    restoredSecondsById[parent.id] =
      (restoredSecondsById[parent.id] || 0) + remaining;
    remaining = 0;
  }
  return {
    activities: spreadSessionSubActivities(
      recalculatePercentages(next),
      child.parentActivityId,
    ),
    vaultSeconds: seconds(options.vaultSeconds) + Math.max(0, remaining),
    restoredSecondsById,
  };
}

export function reorderSessionHierarchy<T extends SessionHierarchyActivity>(
  source: T[],
  dragId: string,
  targetId: string,
) {
  const activities = normalizeSessionHierarchy(source);
  const drag = activities.find((activity) => activity.id === dragId);
  const target = activities.find((activity) => activity.id === targetId);
  if (!drag || !target || drag.id === target.id) return activities;
  if (drag.parentActivityId || target.parentActivityId) {
    if (
      !drag.parentActivityId ||
      drag.parentActivityId !== target.parentActivityId
    ) {
      return activities;
    }
    const siblings = activities.filter(
      (activity) => activity.parentActivityId === drag.parentActivityId,
    );
    const from = siblings.findIndex((activity) => activity.id === dragId);
    const to = siblings.findIndex((activity) => activity.id === targetId);
    const [moved] = siblings.splice(from, 1);
    siblings.splice(to, 0, moved);
    let siblingIndex = 0;
    return activities.map((activity) =>
      activity.parentActivityId === drag.parentActivityId
        ? siblings[siblingIndex++]
        : activity,
    );
  }
  const family = activities.filter(
    (activity) =>
      activity.id === drag.id || activity.parentActivityId === drag.id,
  );
  const without = activities.filter(
    (activity) =>
      activity.id !== drag.id && activity.parentActivityId !== drag.id,
  );
  const targetRootId = target.parentActivityId || target.id;
  const targetIndex = without.findIndex(
    (activity) => activity.id === targetRootId,
  );
  without.splice(targetIndex, 0, ...family);
  return without;
}
