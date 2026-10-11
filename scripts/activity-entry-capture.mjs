import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';

const stage = process.argv[2] === 'before' ? 'before' : 'after';
const directory = `UI_REFRESH_SCREENSHOTS/activity-entry-${stage}`;
await mkdir(directory, { recursive: true });
const browser = await chromium.launch();
const measurements = [];
for (const [name, width, height] of [['desktop', 1366, 768], ['mobile-360', 360, 800], ['mobile-412', 412, 915]]) {
  const context = await browser.newContext({ viewport: { width, height }, isMobile: width < 600, hasTouch: width < 600 });
  const page = await context.newPage();
  await page.goto(process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:4173');
  await page.getByRole('button', { name: 'Add Activity', exact: true }).last().click();
  await page.getByText('Add New Activity', { exact: true }).waitFor();
  await page.screenshot({ path: `${directory}/${name}-empty.png` });
  await page.getByPlaceholder('e.g., Study Math, Exercise, Reading...').fill('Plan tomorrow');
  await page.screenshot({ path: `${directory}/${name}-named.png` });
  measurements.push({ viewport: name, ...await page.evaluate(() => {
    const modal = document.querySelector('.ts-add-activity .ts-overlay-panel') || document.querySelector('.max-w-md.max-h-\\[92dvh\\]');
    const field = document.querySelector('input[placeholder="e.g., Study Math, Exercise, Reading..."]');
    return { width: innerWidth, scrollWidth: document.documentElement.scrollWidth, fieldTop: field.getBoundingClientRect().top, panelHeight: modal?.getBoundingClientRect().height };
  }) });
  const options = page.getByRole('button', { name: /More options/ });
  if (await options.count()) await options.click();
  await page.screenshot({ path: `${directory}/${name}-options.png` });
  await page.locator('#use-preset-time').click();
  await page.locator('#use-count-up').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${directory}/${name}-options-time.png` });
  await page.getByRole('button', { name: 'bulk', exact: true }).click();
  await page.getByRole('textbox', { name: 'Bulk activity names' }).fill('Cleaning\nReading\nWalking');
  await page.screenshot({ path: `${directory}/${name}-bulk.png` });
  await context.close();
}
await browser.close();
await writeFile(`${directory}/measurements.json`, JSON.stringify(measurements, null, 2));
console.log(JSON.stringify({ stage, captures: 15, measurements }, null, 2));
