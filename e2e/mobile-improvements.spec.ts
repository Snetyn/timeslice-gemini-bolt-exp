import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (localStorage.getItem("mobile-improvements-seed")) return;
    localStorage.setItem("mobile-improvements-seed", "yes");
    localStorage.setItem(
      "timeslice.state.v2",
      JSON.stringify({
        version: 2,
        values: {
          timeSliceActivities: JSON.stringify([
            {
              id: "focus",
              name: "Focused work with a deliberately long descriptive name",
              color: "#2563eb",
              duration: 20,
              timeRemaining: 1200,
              percentage: 50,
              countUp: false,
            },
            {
              id: "writing",
              name: "Writing",
              color: "#7c3aed",
              duration: 20,
              timeRemaining: 1200,
              percentage: 50,
              countUp: false,
            },
          ]),
          timeSliceTotalHours: "0",
          timeSliceTotalMinutes: "40",
          timeSliceSettings: JSON.stringify({ flowmodoroEnabled: false }),
        },
      }),
    );
  });
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "Start Session", exact: true }),
  ).toBeVisible();
});

test("mobile planning comes before rewards and analysis with no overflow", async ({
  page,
}, testInfo) => {
  const first = await page.getByTestId("session-activity-focus").boundingBox();
  const start = await page
    .getByRole("button", { name: "Start Session", exact: true })
    .boundingBox();
  const rest = await page.getByTestId("banked-rest-activity").boundingBox();
  if (testInfo.project.name !== "desktop") {
    expect(first!.y).toBeLessThan(800);
    expect(first!.y).toBeLessThan(start!.y);
    expect(start!.y).toBeLessThan(rest!.y);
  }
  await expect(page.getByTestId("allocation-slider")).toHaveCount(1);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: `UI_REFRESH_SCREENSHOTS/mobile-first-after/${testInfo.project.name}-planning-viewport.png`,
    fullPage: false,
  });
});

test("preset replaces only a reviewed draft and survives reload", async ({
  page,
}) => {
  await page
    .getByRole("button", { name: "Session presets", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Session presets",
    exact: true,
  });
  await dialog.getByLabel("Preset name").fill("Morning layout");
  await dialog
    .getByRole("button", { name: "Save current plan", exact: true })
    .click();
  await expect(dialog.getByRole("status")).toHaveText("Preset saved.");
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await page
    .getByTestId("session-activity-focus")
    .getByPlaceholder("Activity name")
    .fill("Changed draft");
  await page
    .getByRole("button", { name: "Session presets", exact: true })
    .click();
  await dialog.getByRole("button", { name: "Review & load" }).click();
  await expect(
    page
      .getByTestId("session-activity-focus")
      .getByPlaceholder("Activity name"),
  ).toHaveValue("Changed draft");
  await dialog
    .getByRole("button", { name: "Replace draft", exact: true })
    .click();
  await expect(
    page.locator(
      'input[value="Focused work with a deliberately long descriptive name"]',
    ),
  ).toBeVisible();
  await expect(page.getByTestId("session-activity-focus")).toHaveCount(0);
  await page.reload();
  await expect(
    page.locator(
      'input[value="Focused work with a deliberately long descriptive name"]',
    ),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Session presets", exact: true })
    .click();
  await expect(
    dialog.getByText("Morning layout", { exact: true }),
  ).toBeVisible();
});

test("backup verifies and restores settings with a retained safety copy", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const downloadEvent = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Export backup", exact: true })
    .click();
  const download = await downloadEvent;
  const bytes = await readFile((await download.path())!);
  const backup = JSON.parse(bytes.toString());
  expect(backup.format).toBe("timeslice-workspace");
  expect(Object.keys(backup.tables)).toHaveLength(20);
  await page.locator("#color-intensity").selectOption("vivid");
  await page.getByLabel("Choose backup").setInputFiles({
    name: "backup.json",
    mimeType: "application/json",
    buffer: bytes,
  });
  const dialog = page.getByRole("dialog", { name: "Review backup restore" });
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Restore & reload" }),
  ).toBeDisabled();
  await dialog.getByLabel("Type RESTORE to confirm").fill("RESTORE");
  await dialog.getByRole("button", { name: "Restore & reload" }).click();
  await expect(
    page.getByRole("button", { name: "Session presets" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(page.locator("#color-intensity")).toHaveValue("standard");
  const safetyDownload = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Export restore safety copy" })
    .click();
  const safety = JSON.parse(
    (await readFile((await (await safetyDownload).path())!)).toString(),
  );
  expect(
    safety.tables.compatibility.find(
      (row: { id: string }) => row.id === "timeSliceSettings",
    ).value,
  ).toContain("vivid");
});

test("Settings jump links retain values and sub-activity Escape returns focus", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.locator("#color-intensity").selectOption("vivid");
  await page
    .getByRole("navigation", { name: "Settings sections" })
    .getByRole("button", { name: "Daily", exact: true })
    .click();
  await expect(page.locator("#daily-show-activity-progress")).toBeFocused();
  await page
    .getByRole("navigation", { name: "Settings sections" })
    .getByRole("button", { name: "Timer", exact: true })
    .click();
  await expect(page.locator("#color-intensity")).toHaveValue("vivid");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const opener = page
    .getByTestId("session-activity-writing")
    .getByRole("button", { name: "Add sub-activity", exact: true });
  await opener.click();
  const sheet = page.getByRole("dialog", {
    name: "Add sub-activity",
    exact: true,
  });
  await expect(sheet.getByLabel("Name", { exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(opener).toBeFocused();
});

test("Fit selected task estimates uses existing allocation and does not start a timer", async ({
  page,
}) => {
  await page
    .getByRole("button", { name: "Manage Activities and Tasks" })
    .click();
  await page.getByRole("button", { name: "+ Task", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Add task", exact: true });
  await editor.getByLabel("Name", { exact: true }).fill("Thirty minute task");
  await editor.getByLabel("Estimate (minutes)").fill("60");
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByText("Thirty minute task", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Back to Timer" }).click();
  await page.getByRole("button", { name: "Add from Tasks" }).click();
  const picker = page.getByRole("dialog", { name: "Add shared task" });
  await picker.getByRole("button", { name: "inbox", exact: true }).click();
  await picker.getByRole("button", { name: /Thirty minute task/ }).click();
  page.once("dialog", (dialog) => {
    expect(dialog.message()).toContain("Fit Session to");
    void dialog.accept();
  });
  await page
    .getByRole("button", { name: "Fit selected task estimates" })
    .click();
  await expect(
    page.getByRole("button", { name: "Start Session", exact: true }),
  ).toBeEnabled();
  await expect(
    page.getByRole("button", { name: "Pause", exact: true }),
  ).toHaveCount(0);
  await expect(page.locator(".ts-duration-fields")).toContainText("(60 min)");
  const taskRow = page
    .locator(".ts-session-activity-row")
    .filter({ has: page.locator('input[value="Thirty minute task"]') });
  await expect(
    taskRow.locator(".ts-activity-allocation input").last(),
  ).toHaveValue("60");
  await page.reload();
  await expect(page.locator(".ts-duration-fields")).toContainText("(60 min)");
  await expect(
    taskRow.locator(".ts-activity-allocation input").last(),
  ).toHaveValue("60");
});

test("focus view keeps controls mounted and interruption capture uses the existing Inbox", async ({
  page,
}, testInfo) => {
  await page
    .getByRole("button", { name: "Start Session", exact: true })
    .click();
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  const checkbox = page.getByRole("checkbox", {
    name: "Complete Writing",
    exact: true,
  });
  await expect(checkbox).toBeVisible();
  await page
    .getByRole("button", { name: "Focused timer view", exact: true })
    .click();
  await expect(checkbox).toBeHidden();
  await expect(
    page.locator('input[aria-label="Complete Writing"]'),
  ).toHaveCount(1);
  await expect(
    page.getByRole("button", { name: "Resume", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Capture for later", exact: true })
    .click();
  const capture = page.getByRole("dialog", { name: "Capture interruption" });
  await capture
    .getByLabel("Task name", { exact: true })
    .fill("Call the plumber later");
  await capture.getByLabel("Estimate (minutes)").fill("7");
  await capture
    .getByRole("button", { name: "Save to Inbox", exact: true })
    .click();
  await expect(capture.getByRole("status")).toContainText("Saved to Tasks");
  await capture
    .getByRole("button", { name: "Return to Session", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Resume", exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: `UI_REFRESH_SCREENSHOTS/mobile-first-after/${testInfo.project.name}-focus-view.png`,
    fullPage: false,
  });
  await page
    .getByRole("button", { name: "Show all activities", exact: true })
    .click();
  await expect(checkbox).toBeVisible();
  await page.getByRole("button", { name: "Exit", exact: true }).click();
  await page
    .getByRole("button", { name: "Manage Activities and Tasks" })
    .click();
  await expect(
    page.getByText("Call the plumber later", { exact: true }),
  ).toBeVisible();
});

test("planning reviews follow the current Insights period", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Insights", exact: true }).click();
  const review = page.getByRole("region", { name: "Planning review" });
  await expect(
    review.getByRole("heading", { name: "Daily planning review" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "week", exact: true }).click();
  await expect(
    review.getByRole("heading", { name: "Weekly planning review" }),
  ).toBeVisible();
  await expect(review).toContainText("Monday–Sunday");
  await expect(review).toContainText("Complete a Shared Task");
});

test("historical estimate is opt-in and stays in the editor draft until Save", async ({
  page,
}) => {
  await page
    .getByRole("button", { name: "Manage Activities and Tasks" })
    .click();
  await page.getByRole("button", { name: "+ Task", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Add task", exact: true });
  await editor.getByLabel("Name", { exact: true }).fill("Estimate example");
  await editor.getByLabel("Estimate (minutes)").fill("45");
  await editor.getByLabel("Also save as reusable Activity").check();
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page
      .getByRole("region", { name: "Tasks", exact: true })
      .getByRole("button", { name: /Estimate example/ }),
  ).toBeVisible();
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open("timeslice");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const transaction = db.transaction("taskOccurrences", "readwrite");
          const store = transaction.objectStore("taskOccurrences");
          const reading = store.getAll();
          reading.onsuccess = () => {
            const original = reading.result.find(
              (task) => task.title === "Estimate example",
            );
            [600, 1200, 1800].forEach((seconds, index) =>
              store.put({
                ...original,
                id: `estimate-sample-${index}`,
                title: `Completed example ${index}`,
                status: "completed",
                actualFocusedSeconds: seconds,
                completedAtMs: Date.now(),
                completionSnapshot: {
                  title: original.title,
                  plannedDurationSeconds: 2700,
                  actualFocusedSeconds: seconds,
                  completedAtMs: Date.now(),
                },
              }),
            );
          };
          transaction.oncomplete = () => {
            db.close();
            resolve();
          };
          transaction.onerror = () => {
            db.close();
            reject(transaction.error);
          };
        };
      }),
  );
  await page.getByRole("button", { name: "Back to Timer" }).click();
  await page
    .getByRole("button", { name: "Manage Activities and Tasks" })
    .click();
  const task = page
    .getByRole("region", { name: "Tasks", exact: true })
    .getByRole("button", { name: /Estimate example/ });
  await task.click();
  const edit = page.getByRole("dialog", { name: "Edit task", exact: true });
  await expect(edit).toContainText(
    "History suggests 20 min · 3 measured completions",
  );
  await expect(edit.getByLabel("Estimate (minutes)")).toHaveValue("45");
  await edit.getByRole("button", { name: "Use suggested estimate" }).click();
  await expect(edit.getByLabel("Estimate (minutes)")).toHaveValue("20");
  await edit.getByRole("button", { name: "Close editor" }).click();
  await task.click();
  await expect(edit.getByLabel("Estimate (minutes)")).toHaveValue("45");
  await edit.getByRole("button", { name: "Use suggested estimate" }).click();
  await edit.getByRole("button", { name: "Save", exact: true }).click();
  await expect(task).toContainText("20m");
});

test("restore reloads other windows so stale cached drafts cannot overwrite it", async ({
  page,
  context,
}) => {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const downloading = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Export backup", exact: true })
    .click();
  const bytes = await readFile((await (await downloading).path())!);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page
    .getByTestId("session-activity-focus")
    .getByPlaceholder("Activity name")
    .fill("Changed before restore");
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise<string>((resolve, reject) => {
            const request = indexedDB.open("timeslice");
            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
              const db = request.result;
              const read = db
                .transaction("compatibility")
                .objectStore("compatibility")
                .get("timeSliceActivities");
              read.onsuccess = () => {
                resolve(read.result?.value || "");
                db.close();
              };
              read.onerror = () => {
                reject(read.error);
                db.close();
              };
            };
          }),
      ),
    )
    .toContain("Changed before restore");
  const viewer = await context.newPage();
  await viewer.goto("/");
  await expect(
    viewer.getByRole("button", { name: "Take control", exact: true }),
  ).toBeVisible();
  await expect(
    viewer
      .getByTestId("session-activity-focus")
      .getByPlaceholder("Activity name"),
  ).toHaveValue("Changed before restore");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByLabel("Choose backup").setInputFiles({
    name: "backup.json",
    mimeType: "application/json",
    buffer: bytes,
  });
  const dialog = page.getByRole("dialog", { name: "Review backup restore" });
  await dialog.getByLabel("Type RESTORE to confirm").fill("RESTORE");
  const reloading = viewer.waitForEvent("framenavigated", {
    predicate: (frame) => frame === viewer.mainFrame(),
  });
  await dialog.getByRole("button", { name: "Restore & reload" }).click();
  await reloading;
  await expect(
    viewer
      .getByTestId("session-activity-focus")
      .getByPlaceholder("Activity name"),
  ).toHaveValue("Focused work with a deliberately long descriptive name");
  await viewer.close();
});
