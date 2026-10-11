import { describe, expect, it } from "vitest";
import {
  makeSessionPreset,
  instantiatePreset,
  fitSelectedWork,
  readSessionPreset,
} from "./sessionPreset";
import type { PersistedSessionActivity } from "./sessionSnapshot";
const activity = (
  patch: Partial<PersistedSessionActivity> = {},
): PersistedSessionActivity => ({
  id: "parent",
  name: "Cleaning",
  color: "#123456",
  duration: 10,
  timeRemaining: 500,
  percentage: 100,
  ...patch,
});
describe("Session presets and fit", () => {
  it("saves only planning fields, not runtime work or task links", () => {
    const preset = makeSessionPreset(" Morning ", 10, [
      activity({
        taskOccurrenceId: "task1",
        sharedId: "daily1",
        isCompleted: true,
        completedElapsedSeconds: 100,
      }),
    ]);
    expect(preset.name).toBe("Morning");
    expect(preset.activities[0].taskOccurrenceId).toBeUndefined();
    expect(preset.activities[0].sharedId).toBeUndefined();
    const loaded = instantiatePreset(preset, []);
    expect(loaded[0].id).not.toBe("parent");
    expect(loaded[0].timeRemaining).toBe(600);
    expect(loaded[0].isCompleted).toBe(false);
  });
  it("remaps hierarchy and all funding donors; keeps locks, count-up and known tags", () => {
    const preset = makeSessionPreset("Family", 10, [
      activity({
        duration: 5,
        percentage: 50,
        isLocked: true,
        tags: ["keep", "removed"],
      }),
      activity({
        id: "child",
        parentActivityId: "parent",
        name: "Kitchen",
        duration: 5,
        percentage: 50,
        subActivityFunding: {
          fundedSeconds: 300,
          donatedSecondsById: { parent: 300 },
          operations: [
            {
              id: "old",
              fundedSeconds: 300,
              donatedSecondsById: { parent: 300 },
            },
          ],
        },
      }),
      activity({ id: "up", countUp: true, percentage: 0, duration: 0 }),
    ]);
    const loaded = instantiatePreset(preset, ["keep"]);
    expect(loaded[1].parentActivityId).toBe(loaded[0].id);
    expect(loaded[1].subActivityFunding?.donatedSecondsById).toEqual({
      [loaded[0].id]: 300,
    });
    expect(loaded[1].subActivityFunding?.operations[0].id).not.toBe("old");
    expect(loaded[0].isLocked).toBe(true);
    expect(loaded[0].tags).toEqual(["keep"]);
    expect(loaded[2].countUp).toBe(true);
    expect(loaded[2].timeRemaining).toBe(0);
    expect(preset.activities[0].tags).toEqual(["keep", "removed"]);
  });
  it("rejects invalid presets and reward-funded plans", () => {
    expect(() => makeSessionPreset("", 10, [activity()])).toThrow();
    expect(() =>
      makeSessionPreset("Rest", 10, [activity({ isRewardRest: true })]),
    ).toThrow();
    expect(readSessionPreset({ version: 99 })).toBeNull();
  });
  it("fits task remaining estimates and manual weights without mutating allocation state", () => {
    const source = [
      activity({ taskOccurrenceId: "task", duration: 5 }),
      activity({ id: "manual", duration: 10 }),
    ];
    const before = structuredClone(source);
    const fit = fitSelectedWork(source, { task: 1200 });
    expect(fit.totalMinutes).toBe(30);
    expect(fit.percentages[0]).toBeCloseTo(200 / 3);
    expect(fit.percentages.reduce((a, b) => a + b, 0)).toBeCloseTo(100);
    expect(source).toEqual(before);
  });
  it("refuses lock, count-up, child, reward and missing-task cases instead of changing semantics", () => {
    for (const patch of [
      { isLocked: true },
      { countUp: true },
      { parentActivityId: "other" },
      { isRewardRest: true },
    ])
      expect(() =>
        fitSelectedWork([activity({ taskOccurrenceId: "task", ...patch })], {
          task: 60,
        }),
      ).toThrow();
    expect(() => fitSelectedWork([activity()], {})).toThrow("Add a task");
    expect(() =>
      fitSelectedWork([activity({ taskOccurrenceId: "task" })], {
        task: 100000,
      }),
    ).toThrow("779");
  });
});
