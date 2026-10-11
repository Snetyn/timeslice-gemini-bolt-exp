import { describe, expect, it } from "vitest";
import { normalizeTaskOccurrence } from "./taskPlanning";
import {
  estimateFromCompletedTasks,
  buildPlanningReview,
} from "./planningReview";
const at = new Date(2026, 9, 3, 12).getTime();
const task = (
  id: string,
  actual: number,
  status = "completed",
  completedAtMs = at,
) =>
  normalizeTaskOccurrence({
    id,
    title: "Work",
    activityDefinitionId: "definition",
    status,
    completionSnapshot: {
      title: "Work",
      plannedDurationSeconds: 900,
      actualFocusedSeconds: actual,
      completedAtMs,
    },
  })!;
describe("history-backed planning", () => {
  it("uses whole-task median, skips zero/incomplete/current tasks and exposes sample count", () => {
    const tasks = [
      task("a", 600),
      task("b", 1200),
      task("c", 1800),
      task("zero", 0),
      task("active", 900, "active"),
      task("self", 9999),
    ];
    expect(estimateFromCompletedTasks(tasks, "definition", "self")).toEqual({
      sampleCount: 3,
      minutes: 20,
      minimumMinutes: 10,
      maximumMinutes: 30,
    });
    expect(estimateFromCompletedTasks(tasks, "other")).toBeNull();
  });
  it("handles even sample sizes and no measured data", () => {
    expect(
      estimateFromCompletedTasks([task("a", 61), task("b", 180)], "definition")
        ?.minutes,
    ).toBe(3);
    expect(estimateFromCompletedTasks([task("a", 0)], "definition")).toBeNull();
  });
  it("reviews completion snapshots only within local period bounds", () => {
    const review = buildPlanningReview(
      [
        task("a", 1200),
        task("b", 0),
        task("yesterday", 1200, "completed", at - 86400000),
        task("active", 500, "active"),
      ],
      "today",
      at,
    );
    expect(review).toEqual({
      completedCount: 2,
      measuredCount: 1,
      plannedSeconds: 900,
      actualSeconds: 1200,
      deltaSeconds: 300,
    });
    expect(
      buildPlanningReview(
        [task("yesterday", 1200, "completed", at - 86400000)],
        "week",
        at,
      ).completedCount,
    ).toBe(1);
  });
});
