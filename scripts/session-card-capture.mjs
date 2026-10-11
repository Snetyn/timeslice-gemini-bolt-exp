import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';

const stage = process.argv[2] || 'after';
const directory = `UI_SESSION_CARD_SCREENSHOTS/${stage}`;
await mkdir(directory, { recursive: true });
const browser = await chromium.launch();
const measurements = [];
for (const [viewport, width, height] of [['desktop', 1366, 768], ['mobile-360', 360, 800], ['mobile-412', 412, 915]]) {
  const context = await browser.newContext({ viewport: { width, height }, isMobile: width < 600, hasTouch: width < 600 });
  await context.addInitScript(() => {
    if (localStorage.getItem('card-capture')) return;
    localStorage.setItem('card-capture', 'true');
    const activities = [
      { id: 'design', name: 'Design review with a very long activity name that should fit gracefully', color: '#4f6fca', percentage: 40, duration: 48, timeRemaining: 2880, isCompleted: false, countUp: false },
      { id: 'writing', name: 'Write release notes', color: '#a16f47', percentage: 40, duration: 48, timeRemaining: 2880, isCompleted: false, isLocked: true, countUp: false },
      { id: 'child', parentActivityId: 'design', name: 'Review typography', color: '#4f6fca', percentage: 20, duration: 24, timeRemaining: 1440, isCompleted: false, countUp: false },
      { id: 'research', name: 'Open-ended research', color: '#42816d', percentage: 0, duration: 0, timeRemaining: 0, isCompleted: false, countUp: true },
    ];
    localStorage.setItem('timeslice.state.v2', JSON.stringify({ version: 2, values: {
      timeSliceActivities: JSON.stringify(activities), timeSliceTotalHours: '2', timeSliceTotalMinutes: '0',
    } }));
  });
  const page = await context.newPage();
  await page.goto(process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:5173');
  const cards = page.locator('.ts-session-activity-row');
  await cards.first().waitFor();
  await page.screenshot({ path: `${directory}/${viewport}-session.png`, fullPage: true });
  await cards.first().locator('..').screenshot({ path: `${directory}/${viewport}-cards.png` });
  measurements.push({ viewport, width, ...await page.evaluate(() => ({
    documentWidth: document.documentElement.scrollWidth,
    cards: [...document.querySelectorAll('.ts-session-activity-row')].map(card => ({
      id: card.getAttribute('data-testid'), height: card.getBoundingClientRect().height,
      width: card.getBoundingClientRect().width,
      inputs: [...card.querySelectorAll('input')].map(input => ({ value: input.value, disabled: input.disabled, type: input.type })),
    })),
  })) });
  await context.close();
}
await browser.close();
await writeFile(`${directory}/measurements.json`, JSON.stringify(measurements, null, 2));
console.log(JSON.stringify(measurements, null, 2));
