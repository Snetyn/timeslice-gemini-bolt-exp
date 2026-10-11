import { expect, test, type Page } from "@playwright/test";

async function persistedActivities(page: Page) {
  return page.evaluate(
    () =>
      new Promise<Record<string, unknown>[]>((resolve, reject) => {
        const request = indexedDB.open("timeslice");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const read = db
            .transaction("compatibility")
            .objectStore("compatibility")
            .get("timeSliceActivities");
          read.onsuccess = () => {
            resolve(JSON.parse(read.result?.value || "[]"));
            db.close();
          };
          read.onerror = () => {
            reject(read.error);
            db.close();
          };
        };
      }),
  );
}

async function seedEntry(page: Page) {
  await page.addInitScript(() => {
    if (localStorage.getItem("activity-entry-seed")) return;
    localStorage.setItem("activity-entry-seed", "yes");
    localStorage.setItem(
      "timeslice.state.v2",
      JSON.stringify({
        version: 2,
        values: {
          timeSliceActivities: JSON.stringify([
            {
              id: "locked",
              name: "Protected plan",
              color: "#2563eb",
              percentage: 40,
              duration: 24,
              timeRemaining: 1440,
              isLocked: true,
              countUp: false,
            },
            {
              id: "focus",
              name: "Focus",
              color: "#7c3aed",
              percentage: 60,
              duration: 36,
              timeRemaining: 2160,
              isLocked: false,
              countUp: false,
            },
          ]),
          timeSliceTotalHours: "1",
          timeSliceTotalMinutes: "0",
          timeSliceCustomTags: JSON.stringify(["home", "work"]),
          timeSliceActivityTemplates: JSON.stringify(
            Array.from({ length: 6 }, (_, index) => ({
              id: `template-${index}`,
              name:
                index === 5
                  ? "A deliberately very long saved activity template for testing"
                  : `Template ${index + 1}`,
              color: "#14b8a6",
              category: "planning",
              tags: ["work"],
            })),
          ),
        },
      }),
    );
  });
  await page.goto("/");
}

test.beforeEach(async ({ page }) => seedEntry(page));

async function openEntry(page: Page) {
  await page
    .getByRole("button", { name: "Add Activity", exact: true })
    .last()
    .click();
  return page.getByRole("dialog", { name: "Add New Activity", exact: true });
}

test("repeat entry uses the existing allocator, resets options, and persists", async ({
  page,
  browser,
}) => {
  const dialog = await openEntry(page);
  const name = dialog.getByRole("textbox", {
    name: "Activity name",
    exact: true,
  });
  await expect(name).toBeFocused();
  await expect(
    dialog.getByRole("button", { name: "Add", exact: true }),
  ).toBeDisabled();
  await name.fill("First quick entry");
  await dialog
    .getByRole("button", { name: "Add another", exact: true })
    .click();
  await expect(name).toBeFocused();
  await expect(name).toHaveValue("");
  await expect(dialog.getByRole("status")).toContainText("First quick entry");
  await name.fill("Second quick entry");
  await dialog.getByRole("button", { name: /More options/ }).click();
  await dialog.getByLabel("Category", { exact: true }).fill("chores");
  await dialog.getByRole("checkbox", { name: "home", exact: true }).check();
  await dialog.getByRole("checkbox", { name: "Count up", exact: true }).check();
  await dialog
    .getByRole("button", { name: "Add another", exact: true })
    .click();
  await expect(
    dialog.getByRole("button", { name: /More options/ }),
  ).toHaveAttribute("aria-expanded", "false");
  await dialog.getByRole("button", { name: /More options/ }).click();
  await expect(dialog.getByLabel("Category", { exact: true })).toHaveValue("");
  await expect(
    dialog.getByRole("checkbox", { name: "Count up", exact: true }),
  ).not.toBeChecked();
  await expect(
    dialog.getByRole("checkbox", { name: "home", exact: true }),
  ).not.toBeChecked();
  await name.fill("Third quick entry");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect
    .poll(async () => (await persistedActivities(page)).length)
    .toBe(5);
  const activities = await persistedActivities(page);
  expect(
    activities.find((row) => row.name === "Second quick entry"),
  ).toMatchObject({ category: "chores", tags: ["home"], countUp: true });
  expect(activities.find((row) => row.id === "locked")).toMatchObject({
    percentage: 40,
    isLocked: true,
  });
  expect(
    activities.filter((row) => row.name === "Third quick entry"),
  ).toHaveLength(1);
  await page.reload();
  await expect(page.locator('input[value="First quick entry"]')).toHaveCount(1);
  await expect(page.locator('input[value="Second quick entry"]')).toHaveCount(
    1,
  );
  await expect(page.locator('input[value="Third quick entry"]')).toHaveCount(1);

  // Compare against the old workflow: close and reopen for each identical add.
  // Count-up rows affect planned-minute normalization in the existing model;
  // repeat entry must match that model, not introduce its own synchronization.
  const baselineContext = await browser.newContext();
  try {
    const baseline = await baselineContext.newPage();
    await seedEntry(baseline);
    for (const activityName of [
      "First quick entry",
      "Second quick entry",
      "Third quick entry",
    ]) {
      const entry = await openEntry(baseline);
      await entry
        .getByLabel("Activity name", { exact: true })
        .fill(activityName);
      if (activityName === "Second quick entry") {
        await entry.getByRole("button", { name: /More options/ }).click();
        await entry.getByLabel("Category", { exact: true }).fill("chores");
        await entry
          .getByRole("checkbox", { name: "home", exact: true })
          .check();
        await entry
          .getByRole("checkbox", { name: "Count up", exact: true })
          .check();
      }
      await entry.getByRole("button", { name: "Add", exact: true }).click();
    }
    await expect
      .poll(async () => (await persistedActivities(baseline)).length)
      .toBe(5);
    const planningValues = (rows: Record<string, unknown>[]) =>
      rows.map(
        ({
          name,
          percentage,
          duration,
          timeRemaining,
          isLocked,
          countUp,
          category,
          tags,
        }) => ({
          name,
          percentage,
          duration,
          timeRemaining,
          isLocked,
          countUp,
          category,
          tags,
        }),
      );
    expect(planningValues(await persistedActivities(page))).toEqual(
      planningValues(await persistedActivities(baseline)),
    );
  } finally {
    await baselineContext.close();
  }
});

test("optional drafts survive disclosure and Single/Bulk switching", async ({
  page,
}) => {
  const dialog = await openEntry(page);
  await dialog
    .getByLabel("Activity name", { exact: true })
    .fill("Draft activity");
  await dialog.getByRole("button", { name: /More options/ }).click();
  await dialog.getByLabel("Category", { exact: true }).fill("planning");
  await dialog.getByRole("checkbox", { name: "work", exact: true }).check();
  await dialog.getByLabel("Set preset time?").click();
  await dialog.getByLabel("Preset minutes").fill("7");
  await dialog.getByLabel("Preset seconds").fill("25");
  await dialog.getByRole("button", { name: /More options/ }).click();
  await dialog.getByRole("button", { name: "bulk", exact: true }).click();
  await dialog.getByLabel("Bulk activity names").fill("One, Two");
  await dialog.getByRole("button", { name: "single", exact: true }).click();
  await expect(dialog.getByLabel("Activity name", { exact: true })).toHaveValue(
    "Draft activity",
  );
  await dialog.getByRole("button", { name: /More options/ }).click();
  await expect(dialog.getByLabel("Category", { exact: true })).toHaveValue(
    "planning",
  );
  await expect(
    dialog.getByRole("checkbox", { name: "work", exact: true }),
  ).toBeChecked();
  await expect(dialog.getByLabel("Preset minutes")).toHaveValue("7");
  await expect(dialog.getByLabel("Preset seconds")).toHaveValue("25");
  await dialog.getByRole("button", { name: "bulk", exact: true }).click();
  await expect(dialog.getByLabel("Bulk activity names")).toHaveValue(
    "One, Two",
  );
});

test("visible templates retain saved color, category, and tags", async ({
  page,
}) => {
  const dialog = await openEntry(page);
  await expect(
    dialog.getByRole("button", { name: "Template 1", exact: true }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "All (6)", exact: true }).click();
  const longName =
    "A deliberately very long saved activity template for testing";
  await dialog.getByRole("button", { name: longName, exact: true }).click();
  await expect(dialog.getByLabel("Activity name", { exact: true })).toHaveValue(
    longName,
  );
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect
    .poll(async () =>
      (await persistedActivities(page)).find((row) => row.name === longName),
    )
    .toMatchObject({ color: "#14b8a6", category: "planning", tags: ["work"] });
});

test("Enter adds once but IME composition does not submit", async ({
  page,
}) => {
  const dialog = await openEntry(page);
  const name = dialog.getByLabel("Activity name", { exact: true });
  await name.fill("Keyboard entry");
  await name.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  await expect(dialog).toBeVisible();
  await name.press("Enter");
  await expect(dialog).toBeHidden();
  await expect
    .poll(
      async () =>
        (await persistedActivities(page)).filter(
          (row) => row.name === "Keyboard entry",
        ).length,
    )
    .toBe(1);
});

test("focus stays inside, Escape returns focus, and short viewport keeps actions accessible", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({
    width:
      testInfo.project.name === "desktop"
        ? 800
        : Number(testInfo.project.name.split("-")[1]),
    height: 380,
  });
  const opener = page
    .getByRole("button", { name: "Add Activity", exact: true })
    .last();
  const dialog = await openEntry(page);
  await dialog
    .getByLabel("Activity name", { exact: true })
    .fill(
      "A long activity name that must never push the action buttons outside the viewport",
    );
  await dialog.getByRole("button", { name: /More options/ }).click();
  const add = dialog.getByRole("button", { name: "Add", exact: true });
  const bounds = await add.boundingBox();
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(380);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await add.focus();
  await page.keyboard.press("Tab");
  await expect(
    dialog.getByRole("button", { name: "Close add activity", exact: true }),
  ).toBeFocused();
  await page.screenshot({
    path: `UI_REFRESH_SCREENSHOTS/activity-entry-after/${testInfo.project.name}-short-viewport.png`,
  });
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
  expect(await page.evaluate(() => document.body.style.overflow)).not.toBe(
    "hidden",
  );
});

test("active-session preset time still opens existing funding confirmation", async ({
  page,
}) => {
  await page
    .getByRole("button", { name: "Start Session", exact: true })
    .click();
  const dialog = await openEntry(page);
  await expect(
    dialog.getByRole("button", { name: "Add another", exact: true }),
  ).toHaveCount(0);
  await dialog
    .getByLabel("Activity name", { exact: true })
    .fill("Funded new activity");
  await dialog.getByRole("button", { name: /More options/ }).click();
  await dialog.getByLabel("Set preset time?").click();
  await dialog.getByLabel("Preset minutes").fill("2");
  await dialog.getByLabel("Preset seconds").fill("15");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect(dialog).toBeHidden();
  const funding = page.getByRole("dialog", {
    name: "Fund activity time",
    exact: true,
  });
  await expect(funding).toBeVisible();
  await expect(
    funding.getByRole("textbox", { name: "Minutes", exact: true }),
  ).toHaveValue("2");
  await expect(
    funding.getByRole("textbox", { name: "Seconds", exact: true }),
  ).toHaveValue("15");
});

test("Daily repeat entry keeps its existing one-hour default and persists", async ({
  page,
}) => {
  await page.getByRole("tab", { name: "Daily", exact: true }).click();
  await page.getByTitle("Add Activity", { exact: true }).click();
  const dialog = page.getByRole("dialog", {
    name: "Add New Activity",
    exact: true,
  });
  await dialog
    .getByLabel("Activity name", { exact: true })
    .fill("Daily first entry");
  await dialog
    .getByRole("button", { name: "Add another", exact: true })
    .click();
  await expect(
    dialog.getByLabel("Activity name", { exact: true }),
  ).toBeFocused();
  await dialog
    .getByLabel("Activity name", { exact: true })
    .fill("Daily second entry");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(
    page
      .getByTestId(/^daily-activity-name-/)
      .filter({ hasText: "Daily first entry" }),
  ).toHaveCount(1);
  await expect(
    page
      .getByTestId(/^daily-activity-name-/)
      .filter({ hasText: "Daily second entry" }),
  ).toHaveCount(1);
  await expect(page.getByText("1h 0m", { exact: true })).toHaveCount(2);
  // Wait for the existing debounced persistence before reloading the UI.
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
                .get("timeSliceDailyActivities");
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
    .toContain("Daily second entry");
  await page.reload();
  await page.getByRole("tab", { name: "Daily", exact: true }).click();
  await expect(
    page
      .getByTestId(/^daily-activity-name-/)
      .filter({ hasText: "Daily first entry" }),
  ).toHaveCount(1);
  await expect(
    page
      .getByTestId(/^daily-activity-name-/)
      .filter({ hasText: "Daily second entry" }),
  ).toHaveCount(1);
});

test("cancel discards the draft without creating an activity", async ({
  page,
}) => {
  const dialog = await openEntry(page);
  await dialog
    .getByLabel("Activity name", { exact: true })
    .fill("Do not create this");
  await dialog.getByRole("button", { name: /More options/ }).click();
  await dialog.getByLabel("Category", { exact: true }).fill("unsaved-category");
  await dialog.getByRole("checkbox", { name: "Count up", exact: true }).check();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await openEntry(page);
  await expect(dialog.getByLabel("Activity name", { exact: true })).toHaveValue(
    "",
  );
  await expect(
    dialog.getByRole("button", { name: /More options/ }),
  ).toHaveAttribute("aria-expanded", "false");
  await dialog.getByRole("button", { name: /More options/ }).click();
  await expect(dialog.getByLabel("Category", { exact: true })).toHaveValue("");
  await expect(
    dialog.getByRole("checkbox", { name: "Count up", exact: true }),
  ).not.toBeChecked();
  await page.keyboard.press("Escape");
  await expect(page.locator('input[value="Do not create this"]')).toHaveCount(
    0,
  );
  await expect
    .poll(async () => (await persistedActivities(page)).length)
    .toBe(2);
});
