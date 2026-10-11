import { expect, test } from "@playwright/test";

test("auto-spreads Session sub-activities, persists opt-in, and rebalances deletion", async ({
  page,
}, testInfo) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem("auto-spread-seeded")) return;
    sessionStorage.setItem("auto-spread-seeded", "true");
    localStorage.setItem(
      "timeslice.state.v2",
      JSON.stringify({
        version: 2,
        values: {
          timeSliceActivities: JSON.stringify([
            {
              id: "parent",
              name: "Cleaning",
              color: "#2563eb",
              duration: 10,
              timeRemaining: 600,
              percentage: 50,
            },
            {
              id: "other",
              name: "Other work",
              color: "#f59e0b",
              duration: 10,
              timeRemaining: 600,
              percentage: 50,
            },
          ]),
          timeSliceTotalHours: "0",
          timeSliceTotalMinutes: "20",
          timeSliceSettings: JSON.stringify({
            overtimeType: "none",
            vaultPredictionMode: "independent",
          }),
          timeSliceSessionState: JSON.stringify({
            isTimerActive: true,
            isPaused: true,
            currentActivityIndex: 0,
            sessionPlanFrozen: true,
            initialAllocatedSeconds: 1200,
          }),
        },
      }),
    );
  });
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "Resume", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Add sub-activity to Cleaning" })
    .click();
  let dialog = page.getByRole("dialog", {
    name: "Add sub-activity",
    exact: true,
  });
  await dialog.getByLabel("Name", { exact: true }).fill("Kitchen");
  await dialog.getByLabel("Auto-spread parent time").check();
  await expect(dialog.getByLabel("Sub-activity minutes")).toHaveCount(0);
  await expect(dialog.getByRole("status")).toContainText("10:00 across 1");
  await dialog.getByRole("button", { name: "Add & spread time" }).click();
  await expect(
    page.locator('[data-parent-activity-id="parent"]'),
  ).toContainText("10:00");

  await page
    .getByRole("button", { name: "Add sub-activity to Cleaning" })
    .click();
  dialog = page.getByRole("dialog", { name: "Add sub-activity", exact: true });
  await expect(dialog.getByLabel("Auto-spread parent time")).toBeChecked();
  await dialog.getByLabel("Name", { exact: true }).fill("Bathroom");
  await expect(dialog.getByRole("status")).toContainText(
    "approximately 5:00 each",
  );
  await page.screenshot({
    path: testInfo.outputPath("auto-spread-dialog.png"),
    fullPage: false,
  });
  await dialog.getByRole("button", { name: "Add & spread time" }).click();
  const children = page.locator('[data-parent-activity-id="parent"]');
  await expect(children).toHaveCount(2);
  await expect(children.nth(0)).toContainText(/05:00|5:00/);
  await expect(children.nth(1)).toContainText(/05:00|5:00/);
  await expect(
    page.locator('[data-testid="session-activity-other"]'),
  ).toContainText("10:00");
  await page.reload();
  await expect(children).toHaveCount(2);
  await page
    .getByRole("button", { name: "Add sub-activity to Cleaning" })
    .click();
  dialog = page.getByRole("dialog", { name: "Add sub-activity", exact: true });
  await expect(dialog.getByLabel("Auto-spread parent time")).toBeChecked();
  await dialog
    .getByRole("button", { name: "Close sub-activity sheet" })
    .click();
  await page.screenshot({
    path: testInfo.outputPath("auto-spread-activities.png"),
    fullPage: true,
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await children.nth(0).getByTitle("Add time to sub-activity").click();
  const timeDialog = page.getByRole("dialog", { name: "Add time to sub-activity", exact: true });
  await timeDialog.getByLabel("Auto-spread parent time").uncheck();
  await timeDialog.getByRole("button", { name: "Use manual allocation" }).click();
  await children.nth(0).getByTitle("Add time to sub-activity").click();
  await expect(timeDialog.getByLabel("Auto-spread parent time")).not.toBeChecked();
  await timeDialog.getByLabel("Auto-spread parent time").check();
  await timeDialog.getByRole("button", { name: "Apply auto-spread" }).click();
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await page.getByRole("button", { name: "Delete Kitchen", exact: true }).click();
  await expect(page.getByLabel("Bathroom minutes", { exact: true })).toHaveValue("10");
  await page.getByRole("button", { name: "Delete Bathroom", exact: true }).click();
  await expect(page.getByLabel("Cleaning minutes", { exact: true })).toHaveValue("10");
});
