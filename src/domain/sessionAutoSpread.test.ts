import { describe, expect, it } from "vitest";
import {
  addSessionSubActivity,
  removeSessionSubActivity,
  spreadSessionSubActivities,
  type SessionHierarchyActivity,
} from "./sessionSubActivities";
import { advanceSessionRun, type SessionRunActivity } from "./sessionRun";
import { normalizePersistedSessionActivity } from "./sessionSnapshot";

const task = (
  id: string,
  remaining: number,
  extra: Partial<SessionHierarchyActivity> = {},
): SessionHierarchyActivity => ({
  id,
  name: id,
  color: "#2563eb",
  duration: remaining / 60,
  timeRemaining: remaining,
  originalPlannedSeconds: remaining,
  ...extra,
});
const add = (activities: SessionHierarchyActivity[], id: string) =>
  addSessionSubActivity({
    activities,
    parentId: "parent",
    child: { id, name: id },
    requestedSeconds: 0,
  }).activities;

describe("optional Session sub-activity auto-spread", () => {
  it("splits one through many children exactly, without touching other activities", () => {
    let activities = [
      task("parent", 601, { autoSpreadSubActivities: true }),
      task("other", 300, { isLocked: true }),
    ];
    for (let count = 1; count <= 20; count += 1) {
      activities = add(activities, `child-${count}`);
      const children = activities.filter(
        (activity) => activity.parentActivityId === "parent",
      );
      expect(
        children.reduce((sum, child) => sum + Number(child.timeRemaining), 0),
      ).toBe(601);
      expect(
        Math.max(...children.map((child) => Number(child.timeRemaining))) -
          Math.min(...children.map((child) => Number(child.timeRemaining))),
      ).toBeLessThanOrEqual(1);
      expect(
        activities.find((activity) => activity.id === "parent")?.timeRemaining,
      ).toBe(0);
      expect(activities.find((activity) => activity.id === "other")).toEqual(
        task("other", 300, { isLocked: true, percentage: (300 / 901) * 100 }),
      );
    }
  });

  it("rebalances on removal and returns the last child's unused time to its parent", () => {
    const activities = add(
      add([task("parent", 600, { autoSpreadSubActivities: true })], "a"),
      "b",
    );
    const first = removeSessionSubActivity({ activities, childId: "a" });
    expect(
      first.activities.find((activity) => activity.id === "b")?.timeRemaining,
    ).toBe(600);
    const last = removeSessionSubActivity({
      activities: first.activities,
      childId: "b",
    });
    expect(last.activities).toMatchObject([
      { id: "parent", timeRemaining: 600, ownTimerCompleted: false },
    ]);
    expect(last.vaultSeconds).toBe(0);
  });

  it("preserves elapsed work and completed children when adding a sibling", () => {
    const activities = add(
      [
        task("parent", 0, {
          autoSpreadSubActivities: true,
          ownTimerCompleted: true,
        }),
        task("done", 0, {
          parentActivityId: "parent",
          isCompleted: true,
          duration: 1,
        }),
        task("active", 120, { parentActivityId: "parent", duration: 3 }),
      ],
      "new",
    );
    expect(activities.find((activity) => activity.id === "done")).toMatchObject(
      { isCompleted: true, duration: 1 },
    );
    expect(
      activities.find((activity) => activity.id === "active"),
    ).toMatchObject({ duration: 2, timeRemaining: 60 });
    expect(
      activities.find((activity) => activity.id === "new")?.timeRemaining,
    ).toBe(60);
  });

  it("does not repartition a family without explicit opt-in", () => {
    const activities = [
      task("parent", 600),
      task("child", 60, { parentActivityId: "parent" }),
    ];
    expect(spreadSessionSubActivities(activities, "parent")).toBe(activities);
  });

  it("persists opt-in as a strict boolean without enabling old sessions", () => {
    expect(
      normalizePersistedSessionActivity(
        task("parent", 60, { autoSpreadSubActivities: true }),
      )?.autoSpreadSubActivities,
    ).toBe(true);
    expect(
      normalizePersistedSessionActivity(task("parent", 60))
        ?.autoSpreadSubActivities,
    ).toBe(false);
    expect(
      normalizePersistedSessionActivity({
        ...task("parent", 60),
        autoSpreadSubActivities: "false",
      })?.autoSpreadSubActivities,
    ).toBe(false);
  });

  const family = (): SessionRunActivity[] =>
    [
      {
        ...task("parent", 0),
        ownTimerCompleted: true,
        autoSpreadSubActivities: true,
      },
      { ...task("a", 1), parentActivityId: "parent" },
      { ...task("b", 5), parentActivityId: "parent" },
      { ...task("c", 5), parentActivityId: "parent" },
      task("other", 30),
    ] as SessionRunActivity[];

  it.each(["none", "drain", "postpone"] as const)(
    "borrows from siblings first in %s mode",
    (overtimeMode) => {
      const result = advanceSessionRun({
        activities: family(),
        currentActivityIndex: 1,
        elapsedSeconds: 5,
        overtimeMode,
      });
      expect(
        result.activities.map((activity) => activity.timeRemaining),
      ).toEqual([0, -4, 3, 3, 30]);
      expect(result.donatedSecondsById).toEqual({ b: 2, c: 2 });
      expect(result.receivedSecondsById).toEqual({ a: 4 });
      expect(result.activitySlices.map((slice) => slice.kind)).toEqual([
        "countdown",
        "overtime",
      ]);
    },
  );

  it("falls back to global drain only after siblings are exhausted", () => {
    const result = advanceSessionRun({
      activities: family(),
      currentActivityIndex: 1,
      elapsedSeconds: 14,
      overtimeMode: "drain",
    });
    expect(result.donatedSecondsById).toEqual({ b: 5, c: 5, other: 3 });
    expect(result.activities[4].timeRemaining).toBe(27);
  });

  it("respects sibling and parent priority protections", () => {
    const activities = family();
    activities[2].priority = true;
    const result = advanceSessionRun({
      activities,
      currentActivityIndex: 1,
      elapsedSeconds: 4,
      overtimeMode: "postpone",
    });
    expect(result.donatedSecondsById).toEqual({ c: 3 });
    activities[0].priority = true;
    const protectedResult = advanceSessionRun({
      activities,
      currentActivityIndex: 1,
      elapsedSeconds: 4,
      overtimeMode: "postpone",
    });
    expect(protectedResult.donatedSecondsById).toEqual({});
  });

  it("has identical timing and accounting for live ticks and catch-up batches", () => {
    const batch = advanceSessionRun({
      activities: family(),
      currentActivityIndex: 1,
      elapsedSeconds: 15,
      overtimeMode: "drain",
    });
    let activities = family();
    for (let index = 0; index < 15; index += 1) {
      activities = advanceSessionRun({
        activities,
        currentActivityIndex: 1,
        elapsedSeconds: 1,
        overtimeMode: "drain",
      }).activities;
    }
    expect(activities).toEqual(batch.activities);
  });
});
