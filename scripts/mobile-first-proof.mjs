import { chromium } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const directory = 'UI_REFRESH_SCREENSHOTS/mobile-first-after';
await mkdir(directory, { recursive: true });
const browser = await chromium.launch();
const measurements = [];
for (const [name, width, height] of [['desktop', 1366, 768], ['mobile-360', 360, 800], ['mobile-412', 412, 915]]) {
  const context = await browser.newContext({ viewport: { width, height }, isMobile: width < 600, hasTouch: width < 600 });
  await context.addInitScript(() => {
    if (localStorage.getItem('mobile-proof-seeded')) return;
    localStorage.setItem('mobile-proof-seeded', 'yes');
    localStorage.setItem('timeslice.state.v2', JSON.stringify({ version: 2, values: {
      timeSliceActivities: JSON.stringify([{ id: 'focus', name: 'Focused work', color: '#2563eb', percentage: 60, duration: 72, timeRemaining: 4320, countUp: false }, { id: 'writing', name: 'Writing', color: '#7c3aed', percentage: 40, duration: 48, timeRemaining: 2880, countUp: false }]),
      timeSliceTotalHours: '2', timeSliceTotalMinutes: '0',
    }}));
  });
  const page = await context.newPage();
  await page.goto(process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:4173');
  await page.getByTestId('session-activity-focus').waitFor();
  measurements.push({ viewport: name, ...await page.evaluate(() => {
    const first = document.querySelector('[data-testid="session-activity-focus"]').getBoundingClientRect();
    const metrics = document.querySelector('.ts-active-metrics');
    return { width: innerWidth, scrollWidth: document.documentElement.scrollWidth, firstCardY: first.top, cardHeight: first.height, bodyFont: getComputedStyle(document.querySelector('.ts-app')).fontFamily, metricColumns: metrics ? getComputedStyle(metrics).gridTemplateColumns : null };
  }) });
  await page.getByRole('button', { name: 'Session presets', exact: true }).click();
  const presets = page.getByRole('dialog', { name: 'Session presets', exact: true });
  await presets.getByLabel('Preset name').fill('Morning focus');
  await presets.getByRole('button', { name: 'Save current plan', exact: true }).click();
  await presets.getByRole('button', { name: 'Review & load', exact: true }).waitFor();
  await page.screenshot({ path: `${directory}/${name}-presets.png`, fullPage: false });
  await presets.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.screenshot({ path: `${directory}/${name}-backup-controls.png`, fullPage: false });
  await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: 'Daily', exact: true }).click();
  await page.screenshot({ path: `${directory}/${name}-settings-jump.png`, fullPage: false });
  await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: 'Backup', exact: true }).click();
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export backup', exact: true }).click();
  const bytes = await readFile(await (await downloading).path());
  await page.getByLabel('Choose backup').setInputFiles({ name: 'proof.json', mimeType: 'application/json', buffer: bytes });
  await page.getByRole('dialog', { name: 'Review backup restore' }).waitFor();
  await page.screenshot({ path: `${directory}/${name}-restore-review.png`, fullPage: false });
  await context.close();
}
await browser.close();
await writeFile(`${directory}/feature-proof-measurements.json`, JSON.stringify(measurements, null, 2));
console.log(JSON.stringify({ captures: 12, measurements }, null, 2));
