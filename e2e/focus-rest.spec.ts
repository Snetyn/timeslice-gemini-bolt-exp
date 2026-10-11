import { expect, test, type Page } from "@playwright/test";
import type { FocusRestRun } from "../src/domain/focusRest";
import type { FlowRewardState } from "../src/domain/flowRewards";

async function readCheckpoint(page: Page) {
  return page.evaluate(
    () =>
      new Promise<{ run: FocusRestRun; flow: FlowRewardState }>(
        (resolve, reject) => {
          const request = indexedDB.open("timeslice");
          request.onerror = () => reject(request.error);
          request.onsuccess = () => {
            const db = request.result;
            const tx = db.transaction("compatibility");
            const run = tx
              .objectStore("compatibility")
              .get("timeSliceFocusRest");
            const flow = tx
              .objectStore("compatibility")
              .get("timeSliceFlowmodoro");
            tx.oncomplete = () => {
              resolve({
                run: JSON.parse(run.result?.value || "null"),
                flow: JSON.parse(flow.result?.value || "null"),
              });
              db.close();
            };
            tx.onerror = () => {
              reject(tx.error);
              db.close();
            };
          };
        },
      ),
  );
}
async function openFocus(page: Page, freely = false, emptyBank = false) {
  await page.addInitScript((emptyBank) => {
    if (localStorage.getItem("focus-rest-seed")) return;
    localStorage.setItem("focus-rest-seed", "yes");
    localStorage.setItem(
      "timeslice.state.v2",
      JSON.stringify({
        version: 2,
        values: {
          timeSliceSettings: JSON.stringify({
            flowmodoroRatio: 5,
            flowmodoroQuickReserveMinutes: 10,
            flowmodoroRelaxationVaultMaxMinutes: 30,
            flowmodoroRelaxationVaultExpiry: "never",
            flowmodoroResetStartTime: "06:00",
            flowmodoroResetEndTime: "23:59",
            flowmodoroBankGoalMinutes: 10,
            flowmodoroEnabled: false,
          }),
          timeSliceFlowmodoro: JSON.stringify({
            availableRestTime: emptyBank ? 0 : 60,
            availableRestMinutes: 1,
            relaxationVaultSeconds: emptyBank ? 0 : 120,
            totalEarnedToday: emptyBank ? 0 : 180,
            accumulatedFractionalTime: 0,
            relaxationVaultPeriodKey: "never",
            relaxationVaultExpiryPolicy: "never",
            lastResetDate: new Date().toDateString(),
            isOnBreak: false,
            breakTimeRemaining: 0,
          }),
        },
      }),
    );
  }, emptyBank);
  await page.goto("/");
  await page.getByRole("tab", { name: "Focus & Rest", exact: true }).click();
  const focus = page.getByTestId("focus-rest-workspace");
  if (!freely)
    await focus
      .getByRole("button", { name: "Set Duration", exact: true })
      .click();
  return focus;
}

test("duration, end-time, shared settings, proportional ring and mobile sizing", async ({
  page,
}) => {
  const focus = await openFocus(page);
  await expect(focus.getByLabel("Focus time remaining")).toHaveText("25:00");
  await focus.getByLabel("Minutes", { exact: true }).fill("0");
  await expect(
    focus.getByRole("button", { name: "Start focus" }),
  ).toBeDisabled();
  await focus.getByLabel("Minutes", { exact: true }).fill("60");
  await expect(
    focus.getByRole("button", { name: "Start focus" }),
  ).toBeDisabled();
  await focus
    .getByRole("button", { name: "Set End Time", exact: true })
    .click();
  await focus.getByLabel("End Time", { exact: true }).fill("11:30");
  await expect(
    focus.getByRole("button", { name: "Start focus" }),
  ).toBeEnabled();
  await focus
    .getByRole("button", { name: "Set Duration", exact: true })
    .click();
  await focus.getByLabel("Minutes", { exact: true }).fill("1");
  const arc = focus.getByTestId("focus-arc");
  await expect(arc).toHaveAttribute("stroke-dasharray", /^0 /);
  await focus.getByRole("button", { name: "Combined", exact: true }).click();
  await expect(arc).toHaveAttribute("stroke-dasharray", /^0 /);
  await expect(focus.getByTestId("rest-arc")).toBeVisible();
  await focus.locator("summary").click();
  await focus
    .getByLabel("Quick Reserve limit (min)", { exact: true })
    .fill("0");
  await focus.getByRole("button", { name: "Start focus" }).click();
  await expect(
    focus.getByLabel("Quick Reserve limit (min)", { exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole("tab", { name: "Session", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Start a Quick Action", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Choose next", exact: true }),
  ).toBeDisabled();
  await expect
    .poll(
      async () =>
        (await readCheckpoint(page)).run?.config.quickReserveCapSeconds,
    )
    .toBe(0);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  const button = await focus
    .getByRole("button", { name: "Take earned rest" })
    .boundingBox();
  expect(button!.height).toBeGreaterThanOrEqual(44);
});

test("work/rest switching freezes work, refunds original sources and pause survives reload", async ({
  page,
}) => {
  const focus = await openFocus(page);
  await focus.getByLabel("Minutes", { exact: true }).fill("1");
  await focus.getByRole("button", { name: "Combined", exact: true }).click();
  await focus.getByRole("button", { name: "Start focus" }).click();
  await page.waitForTimeout(1200);
  await focus.getByRole("button", { name: "Take earned rest" }).click();
  await expect(focus.getByLabel("Rest time remaining")).toBeVisible();
  await expect
    .poll(async () => (await readCheckpoint(page)).run?.phase)
    .toBe("rest");
  const resting = await readCheckpoint(page);
  expect(resting.flow.activeBreakOwner).toBe("focus-rest");
  expect(resting.flow.relaxationVaultSeconds).toBe(0);
  await page.waitForTimeout(1200);
  await focus.getByRole("button", { name: "Pause", exact: true }).click();
  await expect
    .poll(async () => (await readCheckpoint(page)).run?.status)
    .toBe("paused");
  const paused = await readCheckpoint(page);
  expect(paused.run.workElapsedMs).toBe(resting.run.workElapsedMs);
  await page.reload();
  const restored = page.getByTestId("focus-rest-workspace");
  await expect(
    restored.getByRole("button", { name: "Resume rest", exact: true }),
  ).toBeVisible();
  await expect(restored.getByLabel("Rest time remaining")).toHaveText(
    /2:5[0-9]|3:00/,
  );
  await restored
    .getByRole("button", { name: "Back to focus", exact: true })
    .click();
  await expect
    .poll(async () => (await readCheckpoint(page)).run?.phase)
    .toBe("focus");
  const back = await readCheckpoint(page);
  expect(back.flow.relaxationVaultSeconds).toBe(120);
  expect(back.flow.availableRestTime).toBeGreaterThanOrEqual(55);
  expect(back.flow.isOnBreak).toBe(false);
  page.once("dialog", (dialog) => dialog.accept());
  await restored
    .getByRole("button", { name: "Reset block", exact: true })
    .click();
  await expect(
    restored.getByRole("button", { name: "Start activity" }),
  ).toBeVisible();
  await expect(
    page.getByRole("tab", { name: "Session", exact: true }),
  ).toBeEnabled();
});

test("earns once at the configured ratio and waits for explicit focus after rest ends", async ({
  page,
}) => {
  const time = new Date("2026-10-04T12:00:00Z");
  await page.clock.install({ time });
  await page.clock.pauseAt(time);
  const focus = await openFocus(page);
  await focus.getByLabel("Minutes", { exact: true }).fill("1");
  await focus.getByRole("button", { name: "Start focus" }).click();
  await page.clock.fastForward(10000);
  await focus.getByRole("button", { name: "Take earned rest" }).click();
  await expect
    .poll(async () => (await readCheckpoint(page)).run?.phase)
    .toBe("rest");
  const rest = await readCheckpoint(page);
  expect(rest.run.workElapsedMs).toBe(10000);
  expect(rest.run.restRemainingMs).toBe(62000);
  expect(rest.flow.totalEarnedToday).toBe(182);
  await page.clock.fastForward(120000);
  await expect(
    focus.getByRole("button", { name: "Resume focus", exact: true }),
  ).toHaveCount(1);
  await expect
    .poll(async () => (await readCheckpoint(page)).run?.status)
    .toBe("paused");
  const waiting = await readCheckpoint(page);
  expect(waiting.run.workElapsedMs).toBe(10000);
  expect(waiting.flow.totalEarnedToday).toBe(182);
  await focus
    .getByRole("button", { name: "Resume focus", exact: true })
    .click();
  await page.clock.fastForward(5000);
  await focus.getByRole("button", { name: "Pause", exact: true }).click();
  await expect
    .poll(async () => (await readCheckpoint(page)).run?.workElapsedMs)
    .toBe(15000);
  expect((await readCheckpoint(page)).flow.totalEarnedToday).toBe(183);
});

test("one-tap unnamed activity fills the empty reward track, banks overflow and preserves it on reload", async ({
  page,
}) => {
  const time = new Date("2026-10-04T12:00:00Z");
  await page.clock.install({ time });
  await page.clock.pauseAt(time);
  const focus = await openFocus(page, true, true);
  await expect(focus.getByLabel("Hours", { exact: true })).toHaveCount(0);
  await expect(focus.getByLabel("Activity time elapsed")).toHaveText("0:00");
  await expect(focus.getByTestId("rest-arc")).toHaveAttribute(
    "stroke-dasharray",
    /^0 /,
  );
  await expect(focus.getByTestId("focus-arc")).toHaveCount(0);
  await focus.locator("summary").click();
  await focus
    .getByLabel("Quick Reserve limit (min)", { exact: true })
    .fill("1");
  await focus.getByLabel("Bank goal (min)", { exact: true }).fill("2");
  await focus
    .getByRole("button", { name: "Start activity", exact: true })
    .click();
  await page.clock.fastForward(10000);
  await expect(focus.getByLabel("Activity time elapsed")).toHaveText("0:10");
  await expect(focus.getByTestId("quick-rest-counter")).toHaveText("0:02");
  await expect(focus.getByTestId("rest-arc")).toHaveAttribute(
    "data-filled-seconds",
    "0",
  );
  await page.clock.fastForward(15000);
  await expect(focus.getByTestId("rest-arc")).not.toHaveAttribute(
    "stroke-dasharray",
    /^0 /,
  );
  await expect(focus.getByTestId("rest-arc")).toHaveAttribute(
    "data-filled-seconds",
    "5",
  );
  await page.clock.fastForward(575000);
  await expect(focus.getByTestId("banked-rest-balance")).toHaveText("1:00");
  await expect(
    focus.getByRole("progressbar", { name: "Banked rest goal" }),
  ).toHaveAttribute("aria-valuenow", "50");
  await focus
    .getByRole("button", { name: "Use banked rest", exact: true })
    .click();
  await expect
    .poll(async () => (await readCheckpoint(page)).run?.phase)
    .toBe("rest");
  const bankedBreak = await readCheckpoint(page);
  expect(bankedBreak.run).toMatchObject({
    openEnded: true,
    workElapsedMs: 600000,
  });
  expect(bankedBreak.flow).toMatchObject({
    availableRestTime: 60,
    relaxationVaultSeconds: 0,
    activeBreakFunding: { reserveSeconds: 0, vaultSeconds: 60 },
  });
  await page.clock.fastForward(15000);
  await focus
    .getByRole("button", { name: "Back to activity", exact: true })
    .click();
  await expect
    .poll(async () => (await readCheckpoint(page)).flow.relaxationVaultSeconds)
    .toBe(45);
  await focus
    .getByRole("button", { name: "Finish activity", exact: true })
    .click();
  await expect
    .poll(async () => (await readCheckpoint(page)).run?.status)
    .toBe("completed");
  await focus
    .getByRole("button", { name: "New activity", exact: true })
    .click();
  await expect(
    focus.getByRole("button", { name: "Start activity", exact: true }),
  ).toBeVisible();
  await page.reload();
  await page.getByRole("tab", { name: "Focus & Rest", exact: true }).click();
  await expect(page.getByTestId("banked-rest-balance")).toHaveText("0:45");
  expect((await readCheckpoint(page)).flow.availableRestTime).toBe(60);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("liquid fill batches visuals only and respects pause and reduced motion", async ({
  page,
}) => {
  const time = new Date("2026-10-04T12:00:00Z");
  await page.clock.install({ time });
  await page.clock.pauseAt(time);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const focus = await openFocus(page, true, true);
  await focus
    .getByRole("button", { name: "Start activity", exact: true })
    .click();
  await page.clock.fastForward(20000);
  const arc = focus.getByTestId("rest-arc");
  await expect(focus.getByTestId("quick-rest-counter")).toHaveText("0:04");
  await expect(arc).toHaveAttribute("stroke-dasharray", /^0 /);
  await expect(arc).toHaveAttribute("data-fill-step-seconds", "5");
  await expect(focus.locator(".ts-fr-water-drop")).toHaveCSS(
    "animation-name",
    "ts-fr-drop-land",
  );
  await page.clock.fastForward(5000);
  await expect(arc).toHaveAttribute("data-filled-seconds", "5");
  await expect(focus.getByTestId("quick-rest-counter")).toHaveText("0:05");
  await expect(focus.getByTestId("reward-fill-swell")).toHaveCount(1);
  await page.clock.fastForward(5000);
  await expect(focus.getByTestId("quick-rest-counter")).toHaveText("0:06");
  await expect(arc).toHaveAttribute("data-filled-seconds", "5");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(focus.locator(".ts-fr-water-drop")).toHaveCSS("display", "none");
  expect(
    await arc.evaluate((el) =>
      parseFloat(getComputedStyle(el).transitionDuration),
    ),
  ).toBeLessThanOrEqual(0.00001);
  await expect(focus.getByTestId("quick-rest-counter")).toHaveCSS(
    "animation-name",
    "none",
  );
  await focus.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(focus.getByTestId("reward-drop")).toHaveCount(0);
  await page.clock.fastForward(60000);
  await expect(focus.getByTestId("quick-rest-counter")).toHaveText("0:06");
  const paused = await readCheckpoint(page);
  expect(paused.flow.availableRestTime).toBe(6);
  expect(paused.flow.totalEarnedToday).toBe(6);
  expect(paused.run.workElapsedMs).toBe(30000);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("optional vertical liquid bar shares exact currency, drains and persists its display choice", async ({
  page,
}) => {
  const time = new Date("2026-10-04T12:00:00Z");
  await page.clock.install({ time });
  await page.clock.pauseAt(time);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const focus = await openFocus(page, true, true);
  const chooseBar = focus.getByRole("button", {
    name: "Vertical bar",
    exact: true,
  });
  expect((await chooseBar.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await chooseBar.click();
  await expect(chooseBar).toHaveAttribute("aria-pressed", "true");
  await expect(focus.getByTestId("focus-rest-ring")).toHaveCount(0);
  const fill = focus.getByTestId("rest-bar-fill");
  await expect(fill).toHaveAttribute("data-progress", "0");
  await focus.locator("summary").click();
  await focus
    .getByLabel("Quick Reserve limit (min)", { exact: true })
    .fill("1");
  await focus
    .getByRole("button", { name: "Start activity", exact: true })
    .click();
  await page.clock.fastForward(20000);
  await expect(focus.getByTestId("quick-rest-counter")).toHaveText("0:04");
  await expect(fill).toHaveAttribute("data-progress", "0");
  await expect(focus.locator(".ts-fr-water-drop")).toHaveCSS(
    "animation-name",
    "ts-fr-drop-land",
  );
  await page.clock.fastForward(10000);
  await expect(fill).toHaveAttribute("data-filled-seconds", "5");
  await expect(fill).toHaveAttribute("data-progress", String(5 / 60));
  await expect(focus.getByTestId("quick-rest-counter")).toHaveText("0:06");
  await focus.getByRole("button", { name: "Circle", exact: true }).click();
  await expect(focus.getByTestId("rest-arc")).toHaveAttribute(
    "data-filled-seconds",
    "5",
  );
  await chooseBar.click();
  await expect(focus.getByLabel("Activity time elapsed")).toHaveText("0:30");
  await focus
    .getByRole("button", { name: "Take earned rest", exact: true })
    .click();
  await expect(fill).toHaveAttribute("data-progress", "1");
  await page.clock.fastForward(1000);
  await expect(fill).toHaveAttribute("data-progress", String(5 / 6));
  await expect(focus.getByLabel("Rest time remaining")).toHaveText("0:05");
  await expect(focus.getByTestId("reward-drop")).toHaveCount(0);
  await focus.getByRole("button", { name: "Pause", exact: true }).click();
  await page.reload();
  const restored = page.getByTestId("focus-rest-workspace");
  await expect(
    restored.getByRole("button", { name: "Vertical bar", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(restored.getByTestId("focus-rest-bar")).toBeVisible();
  await expect(restored.getByLabel("Rest time remaining")).toHaveText("0:05");
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(
    await restored
      .getByTestId("rest-bar-fill")
      .evaluate((el) => parseFloat(getComputedStyle(el).transitionDuration)),
  ).toBeLessThanOrEqual(0.00001);
  const saved = await readCheckpoint(page);
  expect(saved.run.workElapsedMs).toBe(30000);
  expect(saved.flow.totalEarnedToday).toBe(6);
  expect(saved.flow.availableRestTime).toBe(0);
  await restored
    .getByRole("button", { name: "Finish activity", exact: true })
    .click();
  await restored
    .getByRole("button", { name: "New activity", exact: true })
    .click();
  await restored
    .getByRole("button", { name: "Set Duration", exact: true })
    .click();
  await restored.getByLabel("Minutes", { exact: true }).fill("1");
  await restored
    .getByRole("button", { name: "Start focus", exact: true })
    .click();
  await page.clock.fastForward(10000);
  await expect(restored.getByTestId("focus-bar-fill")).toHaveAttribute(
    "data-progress",
    String(1 / 6),
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("fluid or ticked filling is independent of shape, preserves exact earnings and reloads", async ({
  page,
}) => {
  const time = new Date("2026-10-04T12:00:00Z");
  await page.clock.install({ time });
  await page.clock.pauseAt(time);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const focus = await openFocus(page, true, true);
  const fluid = focus.getByRole("button", { name: "Fluid", exact: true });
  await expect(
    focus.getByRole("button", { name: "Ticked", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  expect((await fluid.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await fluid.click();
  await expect(focus.getByTestId("rest-arc")).toHaveAttribute(
    "data-fill-style",
    "fluid",
  );
  await expect(focus.getByTestId("rest-arc")).toHaveAttribute(
    "stroke-dasharray",
    /^0 /,
  );
  await focus
    .getByRole("button", { name: "Start activity", exact: true })
    .click();
  await page.clock.fastForward(1000);
  await expect(focus.getByTestId("rest-arc")).toHaveAttribute(
    "data-filled-seconds",
    "0.2",
  );
  await expect(focus.getByTestId("quick-rest-counter")).toHaveText("0:00");
  await expect(
    focus.getByRole("button", { name: "Take earned rest", exact: true }),
  ).toBeDisabled();
  await expect(focus.getByTestId("reward-drop")).toHaveCount(0);
  await expect(focus.getByTestId("reward-fill-swell")).toHaveCount(0);
  await expect(focus.getByTestId("rest-arc")).toHaveCSS(
    "transition-timing-function",
    "linear, ease",
  );
  await page.clock.fastForward(5000);
  await expect(focus.getByTestId("rest-arc")).toHaveAttribute(
    "data-filled-seconds",
    "1.2",
  );
  await focus
    .getByRole("button", { name: "Vertical bar", exact: true })
    .click();
  await expect(focus.getByTestId("rest-bar-fill")).toHaveAttribute(
    "data-filled-seconds",
    "1.2",
  );
  await expect(focus.getByTestId("rest-bar-fill")).toHaveCSS(
    "transition-timing-function",
    "linear",
  );
  await focus.getByRole("button", { name: "Ticked", exact: true }).click();
  await expect(focus.getByTestId("rest-bar-fill")).toHaveAttribute(
    "data-filled-seconds",
    "0",
  );
  await expect(focus.getByTestId("quick-rest-counter")).toHaveText("0:01");
  await fluid.click();
  await focus.getByRole("button", { name: "Pause", exact: true }).click();
  await page.clock.fastForward(10000);
  await expect(focus.getByTestId("rest-bar-fill")).toHaveAttribute(
    "data-filled-seconds",
    "1.2",
  );
  await page.reload();
  const restored = page.getByTestId("focus-rest-workspace");
  await expect(
    restored.getByRole("button", { name: "Fluid", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    restored.getByRole("button", { name: "Vertical bar", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(restored.getByTestId("rest-bar-fill")).toHaveAttribute(
    "data-filled-seconds",
    "1.2",
  );
  const paused = await readCheckpoint(page);
  expect(paused.run.workElapsedMs).toBe(6000);
  expect(paused.flow.availableRestTime).toBe(1);
  expect(paused.flow.totalEarnedToday).toBe(1);
  expect(paused.flow.accumulatedFractionalTime).toBe(1);
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(
    await restored
      .getByTestId("rest-bar-fill")
      .evaluate((el) => parseFloat(getComputedStyle(el).transitionDuration)),
  ).toBeLessThanOrEqual(0.00001);
  await restored
    .getByRole("button", { name: "Resume activity", exact: true })
    .click();
  await restored
    .getByRole("button", { name: "Take earned rest", exact: true })
    .click();
  await expect(restored.getByLabel("Rest time remaining")).toHaveText("0:01");
  await expect(restored.getByTestId("rest-bar-fill")).toHaveAttribute(
    "data-progress",
    "1",
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("fluid preview routes fractions to the receiving source and stops at full caps", async ({
  page,
}) => {
  const time = new Date("2026-10-04T12:00:00Z");
  await page.clock.install({ time });
  await page.clock.pauseAt(time);
  const focus = await openFocus(page, true, true);
  await focus.getByRole("button", { name: "Fluid", exact: true }).click();
  await focus
    .getByRole("button", { name: "Vertical bar", exact: true })
    .click();
  await focus.locator("summary").click();
  await focus
    .getByLabel("Quick Reserve limit (min)", { exact: true })
    .fill("1");
  await focus.getByLabel("Bank limit (min)", { exact: true }).fill("1");
  await focus.getByLabel("Bank goal (min)", { exact: true }).fill("2");
  await focus
    .getByRole("button", { name: "Start activity", exact: true })
    .click();
  await page.clock.fastForward(301000);
  const fill = focus.getByTestId("rest-bar-fill");
  await expect(fill).toHaveAttribute("data-filled-seconds", "60");
  await focus.getByRole("button", { name: "Bank", exact: true }).click();
  await expect(fill).toHaveAttribute("data-filled-seconds", "0.2");
  await expect(focus.getByTestId("banked-rest-balance")).toHaveText("0:00");
  await expect(
    focus.getByRole("button", { name: "Take earned rest", exact: true }),
  ).toBeDisabled();
  await focus.getByRole("button", { name: "Combined", exact: true }).click();
  await expect(fill).toHaveAttribute("data-filled-seconds", "60.2");
  await page.clock.fastForward(300000);
  await expect(fill).toHaveAttribute("data-filled-seconds", "120");
  await expect(focus.getByTestId("banked-rest-balance")).toHaveText("1:00");
  await focus.getByRole("button", { name: "Bank", exact: true }).click();
  await expect(fill).toHaveAttribute("data-filled-seconds", "60");
  await focus.getByRole("button", { name: "Pause", exact: true }).click();
  const capped = await readCheckpoint(page);
  expect(capped.flow.totalEarnedToday).toBe(120);
  expect(capped.flow.accumulatedFractionalTime).toBe(1);
});

test("counter visibility is independent, persists and never stops hidden timers or bank actions", async ({
  page,
}) => {
  const time = new Date("2026-10-04T12:00:00Z");
  await page.clock.install({ time });
  await page.clock.pauseAt(time);
  const focus = await openFocus(page, true, true);
  await focus.locator("summary").click();
  const main = focus.getByRole("checkbox", { name: "Main timer", exact: true });
  const activity = focus.getByRole("checkbox", {
    name: "Activity time / focus left",
    exact: true,
  });
  const quick = focus.getByRole("checkbox", {
    name: "Quick / rest time",
    exact: true,
  });
  const bank = focus.getByRole("checkbox", {
    name: "Banked rest",
    exact: true,
  });
  for (const control of [main, activity, quick, bank]) {
    await expect(control).toBeChecked();
    expect(
      (await control.locator("..").boundingBox())!.height,
    ).toBeGreaterThanOrEqual(44);
  }
  await focus
    .getByLabel("Quick Reserve limit (min)", { exact: true })
    .fill("1");
  await focus
    .getByRole("button", { name: "Start activity", exact: true })
    .click();
  await page.clock.fastForward(10000);
  await activity.uncheck();
  await expect(focus.getByTestId("activity-time-counter")).toHaveCount(0);
  await expect(focus.getByTestId("main-timer-counter")).toHaveText("0:10");
  await expect(focus.getByTestId("quick-rest-counter")).toHaveText("0:02");
  await bank.uncheck();
  await expect(focus.getByTestId("bank-rest-counter")).toHaveCount(0);
  await expect(focus.getByTestId("banked-rest-balance")).toHaveCount(0);
  await expect(
    focus.getByTestId("focus-rest-counters").locator(":scope > div"),
  ).toHaveCount(1);
  await quick.uncheck();
  await main.uncheck();
  await expect(focus.getByTestId("focus-rest-counters")).toHaveCount(0);
  await expect(focus.getByTestId("main-timer-counter")).toHaveCount(0);
  await expect(focus.getByTestId("focus-rest-ring")).toBeVisible();
  await expect(focus.getByTestId("main-phase-feedback")).toBeVisible();
  await page.clock.fastForward(590000);
  await expect(focus.getByTestId("rest-arc")).toHaveAttribute(
    "data-filled-seconds",
    "60",
  );
  await expect(
    focus.getByRole("button", { name: "Use banked rest", exact: true }),
  ).toBeEnabled();
  await focus.getByRole("button", { name: "Pause", exact: true }).click();
  const hidden = await readCheckpoint(page);
  expect(hidden.run.workElapsedMs).toBe(600000);
  expect(hidden.flow).toMatchObject({
    availableRestTime: 60,
    relaxationVaultSeconds: 60,
    totalEarnedToday: 120,
  });
  await page.reload();
  const restored = page.getByTestId("focus-rest-workspace");
  await expect(restored.getByTestId("focus-rest-counters")).toHaveCount(0);
  await expect(restored.getByTestId("main-timer-counter")).toHaveCount(0);
  await restored.locator("summary").click();
  for (const label of [
    "Main timer",
    "Activity time / focus left",
    "Quick / rest time",
    "Banked rest",
  ]) {
    await expect(
      restored.getByRole("checkbox", { name: label, exact: true }),
    ).not.toBeChecked();
    await expect(
      restored.getByRole("checkbox", { name: label, exact: true }),
    ).toBeEnabled();
  }
  await restored
    .getByRole("button", { name: "Vertical bar", exact: true })
    .click();
  await restored.getByRole("button", { name: "Fluid", exact: true }).click();
  await expect(restored.getByTestId("focus-rest-bar")).toBeVisible();
  await restored
    .getByRole("checkbox", { name: "Activity time / focus left", exact: true })
    .check();
  await expect(restored.getByTestId("activity-time-counter")).toContainText(
    "10:00",
  );
  await expect(
    restored.getByTestId("focus-rest-counters").locator(":scope > div"),
  ).toHaveCount(1);
  await restored
    .getByRole("button", { name: "Use banked rest", exact: true })
    .click();
  await page.clock.fastForward(10000);
  await expect(restored.getByLabel("Rest time remaining")).toHaveCount(0);
  await restored
    .getByRole("checkbox", { name: "Main timer", exact: true })
    .check();
  await expect(restored.getByLabel("Rest time remaining")).toHaveText("0:50");
  await expect(restored.getByTestId("activity-time-counter")).toContainText(
    "10:00",
  );
  await restored
    .getByRole("checkbox", { name: "Quick / rest time", exact: true })
    .check();
  await expect(restored.getByTestId("quick-rest-counter")).toHaveText("0:50");
  await restored
    .getByRole("button", { name: "Back to activity", exact: true })
    .click();
  await restored
    .getByRole("checkbox", { name: "Banked rest", exact: true })
    .check();
  await expect(restored.getByTestId("banked-rest-balance")).toHaveText("0:50");
  const returned = await readCheckpoint(page);
  expect(returned.run.workElapsedMs).toBe(600000);
  expect(returned.flow.totalEarnedToday).toBe(120);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("Yin Yang preset keeps activity and reward fills independent, persists and preserves all timer behavior", async ({
  page,
}) => {
  const time = new Date("2026-10-04T12:00:00Z");
  await page.clock.install({ time });
  await page.clock.pauseAt(time);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const focus = await openFocus(page, true, true);
  await focus.getByRole("button", { name: "Yin Yang", exact: true }).click();
  await expect(
    focus.getByRole("button", { name: "Yin Yang", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    focus.getByRole("button", { name: "Circle", exact: true }),
  ).toHaveAttribute("aria-pressed", "false");
  await expect(
    focus.getByRole("button", { name: "Vertical bar", exact: true }),
  ).toHaveAttribute("aria-pressed", "false");
  await expect(focus.getByTestId("focus-rest-yin-yang")).toBeVisible();
  await expect(focus.getByTestId("focus-rest-ring")).toHaveCount(0);
  await expect(focus.getByTestId("yin-activity-fill")).toHaveAttribute(
    "data-progress",
    "0",
  );
  await expect(focus.getByTestId("yin-rest-fill")).toHaveAttribute(
    "data-progress",
    "0",
  );
  const presetBox = await focus
    .getByRole("button", { name: "Yin Yang", exact: true })
    .boundingBox();
  expect(presetBox!.height).toBeGreaterThanOrEqual(44);
  await focus.locator("summary").click();
  await focus
    .getByLabel("Quick Reserve limit (min)", { exact: true })
    .fill("1");
  await focus.locator("summary").click();
  await focus.getByRole("button", { name: "Bank", exact: true }).click();
  await focus.getByRole("button", { name: "Quick", exact: true }).click();
  await focus
    .getByRole("button", { name: "Start activity", exact: true })
    .click();
  await page.clock.fastForward(31000);
  expect(
    Number(
      await focus
        .getByTestId("yin-activity-fill")
        .getAttribute("data-progress"),
    ),
  ).toBeCloseTo(31 / 60);
  expect(
    Number(
      await focus.getByTestId("yin-rest-fill").getAttribute("data-progress"),
    ),
  ).toBeCloseTo(5 / 60);
  await expect(focus.getByTestId("yin-rest-fill")).toHaveAttribute(
    "data-filled-seconds",
    "5",
  );
  await expect(focus.locator(".ts-fr-yin-outline.activity")).toHaveClass(
    /is-active/,
  );
  await focus.getByRole("button", { name: "Fluid", exact: true }).click();
  expect(
    Number(
      await focus.getByTestId("yin-rest-fill").getAttribute("data-progress"),
    ),
  ).toBeCloseTo(6.2 / 60);
  await expect(focus.getByTestId("yin-rest-fill")).toHaveCSS(
    "transition-timing-function",
    "linear",
  );
  await expect(focus.getByTestId("reward-drop")).toHaveCount(0);
  await focus.getByRole("button", { name: "Pause", exact: true }).click();
  await page.clock.fastForward(10000);
  expect(
    Number(
      await focus
        .getByTestId("yin-activity-fill")
        .getAttribute("data-progress"),
    ),
  ).toBeCloseTo(31 / 60);
  expect(
    Number(
      await focus.getByTestId("yin-rest-fill").getAttribute("data-progress"),
    ),
  ).toBeCloseTo(6.2 / 60);
  await page.reload();
  const restored = page.getByTestId("focus-rest-workspace");
  await expect(restored.getByTestId("focus-rest-yin-yang")).toBeVisible();
  await expect(
    restored.getByRole("button", { name: "Yin Yang", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(restored.getByTestId("yin-rest-fill")).toHaveAttribute(
    "data-fill-style",
    "fluid",
  );
  await restored
    .getByRole("button", { name: "Resume activity", exact: true })
    .click();
  await page.clock.fastForward(119000);
  await expect(restored.getByTestId("yin-activity-fill")).toHaveAttribute(
    "data-progress",
    "0.5",
  );
  await expect(restored.getByTestId("yin-rest-fill")).toHaveAttribute(
    "data-progress",
    "0.5",
  );
  await restored
    .getByRole("button", { name: "Take earned rest", exact: true })
    .click();
  await page.clock.fastForward(5000);
  await expect(restored.getByTestId("yin-activity-fill")).toHaveAttribute(
    "data-progress",
    "0.5",
  );
  expect(
    Number(
      await restored.getByTestId("yin-rest-fill").getAttribute("data-progress"),
    ),
  ).toBeCloseTo(25 / 30);
  await expect(restored.locator(".ts-fr-yin-outline.rest")).toHaveClass(
    /is-active/,
  );
  await expect(restored.locator(".ts-fr-yin-outline.activity")).not.toHaveClass(
    /is-active/,
  );
  await restored.getByRole("button", { name: "Pause", exact: true }).click();
  const beforeShapes = await readCheckpoint(page);
  for (const shape of ["Circle", "Vertical bar", "Yin Yang"]) {
    await restored.getByRole("button", { name: shape, exact: true }).click();
  }
  expect(await readCheckpoint(page)).toEqual(beforeShapes);
  await restored.locator("summary").click();
  for (const name of [
    "Main timer",
    "Activity time / focus left",
    "Quick / rest time",
    "Banked rest",
  ]) {
    await restored.getByRole("checkbox", { name, exact: true }).uncheck();
  }
  await expect(restored.getByTestId("main-timer-counter")).toHaveCount(0);
  await expect(restored.getByTestId("focus-rest-counters")).toHaveCount(0);
  await expect(restored.getByTestId("focus-rest-yin-yang")).toBeVisible();
  await expect(restored.getByTestId("main-phase-feedback")).toBeVisible();
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(
    await restored
      .getByTestId("yin-rest-fill")
      .evaluate((el) => parseFloat(getComputedStyle(el).transitionDuration)),
  ).toBeLessThanOrEqual(0.00001);
  await restored
    .getByRole("button", { name: "Back to activity", exact: true })
    .click();
  const returned = await readCheckpoint(page);
  expect(returned.run.workElapsedMs).toBe(150000);
  expect(returned.flow.availableRestTime).toBe(25);
  expect(returned.flow.totalEarnedToday).toBe(30);
  await restored
    .getByRole("button", { name: "Finish activity", exact: true })
    .click();
  await restored
    .getByRole("button", { name: "New activity", exact: true })
    .click();
  await restored
    .getByRole("button", { name: "Set Duration", exact: true })
    .click();
  await restored.getByLabel("Minutes", { exact: true }).fill("1");
  await restored
    .getByRole("button", { name: "Start focus", exact: true })
    .click();
  await page.clock.fastForward(30000);
  await expect(restored.getByTestId("yin-activity-fill")).toHaveAttribute(
    "data-progress",
    "0.5",
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("main feedback bar follows activity/rest clocks, repeats untimed rhythm and freezes on pause", async ({
  page,
}) => {
  const time = new Date("2026-10-04T12:00:00Z");
  await page.clock.install({ time });
  await page.clock.pauseAt(time);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const focus = await openFocus(page, true, true);
  const feedback = focus.getByTestId("main-phase-feedback");
  await expect(feedback).toHaveAttribute("data-phase", "activity");
  await expect(feedback).toHaveAttribute("data-progress", "0");
  await expect(feedback).toHaveAttribute(
    "aria-label",
    "Activity minute rhythm",
  );
  await focus
    .getByRole("button", { name: "Start activity", exact: true })
    .click();
  await page.clock.fastForward(30000);
  await expect(feedback).toHaveAttribute("data-progress", "0.5");
  await expect(feedback).toHaveAttribute("aria-valuenow", "50");
  await focus.getByRole("button", { name: "Pause", exact: true }).click();
  await page.clock.fastForward(90000);
  await expect(feedback).toHaveAttribute("data-progress", "0.5");
  await expect(feedback).toHaveAttribute("data-status", "paused");
  await page.reload();
  const restored = page.getByTestId("focus-rest-workspace");
  const bar = restored.getByTestId("main-phase-feedback");
  await expect(bar).toHaveAttribute("data-progress", "0.5");
  await restored.getByRole("button", { name: "Fluid", exact: true }).click();
  await expect(bar.locator("span")).toHaveCSS(
    "transition-timing-function",
    "linear",
  );
  await restored
    .getByRole("button", { name: "Resume activity", exact: true })
    .click();
  await page.clock.fastForward(36000);
  await expect(bar).toHaveAttribute("data-progress", "0.1");
  await expect(restored.getByLabel("Activity time elapsed")).toHaveText("1:06");
  await restored
    .getByRole("button", { name: "Take earned rest", exact: true })
    .click();
  await expect(bar).toHaveAttribute("data-phase", "rest");
  await expect(bar).toHaveAttribute("aria-label", "Rest phase progress");
  await expect(bar).toHaveAttribute("data-progress", "0");
  await expect(restored.locator(".ts-fr-feedback")).toHaveClass(/is-rest/);
  await page.clock.fastForward(6000);
  await expect(restored.getByLabel("Rest time remaining")).toHaveText("0:07");
  expect(Number(await bar.getAttribute("data-progress"))).toBeCloseTo(6 / 13);
  await restored.getByRole("button", { name: "Pause", exact: true }).click();
  await page.clock.fastForward(10000);
  expect(Number(await bar.getAttribute("data-progress"))).toBeCloseTo(6 / 13);
  await restored
    .getByRole("button", { name: "Back to activity", exact: true })
    .click();
  await expect(bar).toHaveAttribute("data-phase", "activity");
  await expect(bar).toHaveAttribute("data-progress", "0.1");
  const returned = await readCheckpoint(page);
  expect(returned.run.workElapsedMs).toBe(66000);
  expect(returned.flow.totalEarnedToday).toBe(13);
  expect(returned.flow.availableRestTime).toBe(7);
  await restored
    .getByRole("button", { name: "Finish activity", exact: true })
    .click();
  await restored
    .getByRole("button", { name: "New activity", exact: true })
    .click();
  await restored
    .getByRole("button", { name: "Set Duration", exact: true })
    .click();
  await restored.getByLabel("Minutes", { exact: true }).fill("1");
  await restored
    .getByRole("button", { name: "Start focus", exact: true })
    .click();
  await page.clock.fastForward(30000);
  await expect(bar).toHaveAttribute("aria-label", "Activity phase progress");
  await expect(bar).toHaveAttribute("data-progress", "0.5");
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(
    await bar
      .locator("span")
      .evaluate((el) => parseFloat(getComputedStyle(el).transitionDuration)),
  ).toBeLessThanOrEqual(0.00001);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("paused unnamed activity restores its count-up clock and earns once after resuming", async ({
  page,
}) => {
  const time = new Date("2026-10-04T12:00:00Z");
  await page.clock.install({ time });
  await page.clock.pauseAt(time);
  const focus = await openFocus(page, true, true);
  await focus
    .getByRole("button", { name: "Start activity", exact: true })
    .click();
  await page.clock.fastForward(300000);
  await focus.getByRole("button", { name: "Pause", exact: true }).click();
  await expect
    .poll(async () => (await readCheckpoint(page)).run?.status)
    .toBe("paused");
  await page.reload();
  const restored = page.getByTestId("focus-rest-workspace");
  await expect(restored.getByLabel("Activity time elapsed")).toHaveText("5:00");
  await expect(
    restored.getByRole("button", { name: "Resume activity", exact: true }),
  ).toHaveCount(1);
  await restored
    .getByRole("button", { name: "Resume activity", exact: true })
    .click();
  await page.clock.fastForward(5000);
  await restored.getByRole("button", { name: "Pause", exact: true }).click();
  await expect
    .poll(async () => (await readCheckpoint(page)).run?.workElapsedMs)
    .toBe(305000);
  expect((await readCheckpoint(page)).flow.availableRestTime).toBe(61);
});

test("banked rest can be used directly without starting or earning activity time", async ({
  page,
}) => {
  const time = new Date("2026-10-04T12:00:00Z");
  await page.clock.install({ time });
  await page.clock.pauseAt(time);
  const focus = await openFocus(page, true);
  await focus
    .getByRole("button", { name: "Use banked rest", exact: true })
    .click();
  await expect(
    focus.getByRole("button", { name: "Finish rest", exact: true }),
  ).toBeVisible();
  await expect
    .poll(async () => (await readCheckpoint(page)).run?.phase)
    .toBe("rest");
  expect((await readCheckpoint(page)).run).toMatchObject({
    openEnded: true,
    workFinished: true,
    workElapsedMs: 0,
  });
  await page.clock.fastForward(130000);
  await expect(
    focus.getByRole("button", { name: "New activity", exact: true }),
  ).toBeVisible();
  await expect
    .poll(async () => (await readCheckpoint(page)).run?.status)
    .toBe("completed");
  expect((await readCheckpoint(page)).flow).toMatchObject({
    totalEarnedToday: 180,
    availableRestTime: 60,
    relaxationVaultSeconds: 0,
    isOnBreak: false,
  });
  expect((await readCheckpoint(page)).run.workElapsedMs).toBe(0);
});

test("a second window is read-only and takes over the paired checkpoint once", async ({
  page,
  context,
}) => {
  const focus = await openFocus(page);
  await focus.getByRole("button", { name: "Start focus" }).click();
  await focus.getByRole("button", { name: "Pause", exact: true }).click();
  await expect
    .poll(async () => (await readCheckpoint(page)).run?.status)
    .toBe("paused");
  const before = await readCheckpoint(page);
  const follower = await context.newPage();
  await follower.goto("/");
  await expect(
    follower.getByRole("button", { name: "Take control", exact: true }),
  ).toBeVisible();
  const followerCounters = follower
    .getByTestId("focus-rest-workspace")
    .locator(".ts-fr-counter-settings");
  await expect(
    follower
      .getByTestId("focus-rest-workspace")
      .getByRole("button", { name: "Yin Yang", exact: true }),
  ).toBeDisabled();
  await expect(
    followerCounters.getByLabel("Main timer", { exact: true }),
  ).toBeDisabled();
  await expect(
    followerCounters.getByLabel("Banked rest", { exact: true }),
  ).toBeDisabled();
  await expect(
    follower
      .getByTestId("focus-rest-workspace")
      .getByRole("button", { name: "Resume focus", exact: true })
      .first(),
  ).toBeDisabled();
  await follower
    .getByRole("button", { name: "Take control", exact: true })
    .click();
  await expect(
    follower.getByRole("button", { name: "Take control", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Take control", exact: true }),
  ).toBeVisible();
  await follower
    .getByTestId("focus-rest-workspace")
    .getByRole("button", { name: "Resume focus", exact: true })
    .first()
    .click();
  await expect
    .poll(async () => (await readCheckpoint(follower)).run?.status)
    .toBe("running");
  const after = await readCheckpoint(follower);
  expect(after.run.workElapsedMs).toBe(before.run.workElapsedMs);
  expect(after.flow.totalEarnedToday).toBe(before.flow.totalEarnedToday);
  await follower.close();
});
