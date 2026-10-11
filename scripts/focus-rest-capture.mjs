import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';

const directory = process.env.FOCUS_REST_CAPTURE_DIR || 'UI_REFRESH_SCREENSHOTS/focus-rest-banked';
await mkdir(directory, { recursive: true });
const browser = await chromium.launch();
const measurements = [];
for (const [name, width, height] of [['desktop', 1366, 900], ['mobile-360', 360, 800], ['mobile-412', 412, 915]]) {
  const context = await browser.newContext({ viewport: { width, height }, isMobile: width < 600, hasTouch: width < 600, reducedMotion: 'reduce' });
  const page = await context.newPage();
  const time = new Date('2026-10-04T12:00:00Z');
  await page.clock.install({ time });
  await page.clock.pauseAt(time);
  await page.addInitScript(() => localStorage.setItem('timeslice.state.v2', JSON.stringify({ version: 2, values: {
    timeSliceSettings: JSON.stringify({ flowmodoroRatio: 5, flowmodoroQuickReserveMinutes: 1, flowmodoroRelaxationVaultMaxMinutes: 30, flowmodoroBankGoalMinutes: 3, flowmodoroRelaxationVaultExpiry: 'never' }),
    timeSliceFlowmodoro: JSON.stringify({ availableRestTime: 0, availableRestMinutes: 0, relaxationVaultSeconds: 0, totalEarnedToday: 0, accumulatedFractionalTime: 0, relaxationVaultPeriodKey: 'never', relaxationVaultExpiryPolicy: 'never', lastResetDate: new Date().toDateString(), isOnBreak: false, breakTimeRemaining: 0 }),
  } })));
  await page.goto(process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:4173');
  await page.getByRole('tab', { name: 'Focus & Rest', exact: true }).click();
  const focus = page.getByTestId('focus-rest-workspace');
  if (process.env.FOCUS_REST_CAPTURE_DISPLAY === 'bar') {
    await focus.getByRole('button', { name: 'Vertical bar', exact: true }).click();
  }
  if (process.env.FOCUS_REST_CAPTURE_DISPLAY === 'yin-yang') {
    await focus.getByRole('button', { name: 'Yin Yang', exact: true }).click();
  }
  if (process.env.FOCUS_REST_CAPTURE_FILL === 'fluid') {
    await focus.getByRole('button', { name: 'Fluid', exact: true }).click();
  }
  await page.screenshot({ path: `${directory}/${name}-setup.png`, fullPage: true });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: `${directory}/${name}-setup-viewport.png` });
  await focus.getByRole('button', { name: 'Start activity' }).click();
  await page.clock.fastForward(150000);
  await focus.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${directory}/${name}-focus.png`, fullPage: true });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: `${directory}/${name}-focus-viewport.png` });
  await focus.screenshot({ path: `${directory}/${name}-focus-detail.png` });
  if (process.env.FOCUS_REST_CAPTURE_COUNTERS === 'yes') {
    await focus.locator('summary').click();
    await focus.getByRole('checkbox', { name: 'Activity time / focus left', exact: true }).uncheck();
    await focus.screenshot({ path: `${directory}/${name}-two-counters.png` });
    for (const label of ['Main timer', 'Quick / rest time', 'Banked rest']) {
      await focus.getByRole('checkbox', { name: label, exact: true }).uncheck();
    }
    await focus.screenshot({ path: `${directory}/${name}-all-counters-hidden.png` });
    await focus.getByRole('checkbox', { name: 'Banked rest', exact: true }).check();
    await focus.screenshot({ path: `${directory}/${name}-bank-counter-only.png` });
    for (const label of ['Main timer', 'Activity time / focus left', 'Quick / rest time']) {
      await focus.getByRole('checkbox', { name: label, exact: true }).check();
    }
    await focus.locator('summary').click();
  }
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.clock.fastForward(25000);
  for (const [frame, elapsed] of [['drop', 120], ['stretch', 430], ['settle', 900]]) {
    await page.evaluate(elapsed => {
      for (const animation of document.getAnimations()) {
        animation.pause();
        animation.currentTime = elapsed;
      }
    }, elapsed);
    await focus.locator('.ts-fr-orbit').screenshot({ path: `${directory}/${name}-liquid-${frame}.png` });
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.fastForward(425000);
  await page.screenshot({ path: `${directory}/${name}-banked.png`, fullPage: true });
  await focus.getByRole('button', { name: 'Use banked rest' }).click();
  await page.clock.fastForward(15000);
  await page.screenshot({ path: `${directory}/${name}-rest.png`, fullPage: true });
  await focus.screenshot({ path: `${directory}/${name}-rest-detail.png` });
  await focus.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.screenshot({ path: `${directory}/${name}-paused.png`, fullPage: true });
  measurements.push({ viewport: name, ...await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth,
    actions: [...document.querySelectorAll('.ts-focus-rest button')].map(el => ({ label: el.textContent.trim(), height: el.getBoundingClientRect().height })),
  })) });
  await focus.locator('summary').click();
  await page.screenshot({ path: `${directory}/${name}-settings.png`, fullPage: true });
  await focus.getByRole('button', { name: 'Finish activity', exact: true }).click();
  await focus.getByRole('button', { name: 'New activity', exact: true }).click();
  await focus.getByRole('button', { name: 'Set Duration', exact: true }).click();
  await page.screenshot({ path: `${directory}/${name}-timed-setup.png`, fullPage: true });
  await focus.getByRole('button', { name: 'Start focus', exact: true }).click();
  await page.clock.fastForward(300000);
  await focus.screenshot({ path: `${directory}/${name}-timed-progress.png` });
  await context.close();
}
await browser.close();
await writeFile(`${directory}/measurements.json`, JSON.stringify(measurements, null, 2));
console.log(JSON.stringify(measurements, null, 2));
