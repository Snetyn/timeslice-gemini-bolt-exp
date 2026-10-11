import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';

const stage = process.argv[2] || 'after';
const baseURL = process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:4173';
const directory = `UI_REFRESH_SCREENSHOTS/${stage}`;
await mkdir(directory, { recursive: true });
const browser = await chromium.launch();
const measurements = [];
for (const [name, width, height] of [['desktop', 1366, 768], ['mobile-360', 360, 800], ['mobile-412', 412, 915]]) {
  const context = await browser.newContext({ viewport: { width, height }, isMobile: width < 600, hasTouch: width < 600 });
  const page = await context.newPage();
  const capture = async (surface) => {
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${directory}/${name}-${surface}.png`, fullPage: true });
    measurements.push({ viewport: name, surface, ...await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight })) });
  };
  await page.goto(baseURL);
  await page.getByRole('tab', { name: 'Session', exact: true }).waitFor();
  await capture('session-empty');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await capture('settings');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  for (const [button, surface] of [['Choose next', 'decision'], ['History', 'history'], ['Insights', 'insights'], ['Quick action', 'quick-action']]) {
    await page.getByRole('button', { name: new RegExp(button, 'i') }).first().click();
    await capture(surface);
    await page.reload();
    await page.getByRole('tab', { name: 'Session', exact: true }).waitFor();
  }
  await page.getByRole('button', { name: /Tasks/ }).first().click();
  await page.getByTestId('unified-organizer').waitFor();
  await capture('organizer');
  await page.getByRole('button', { name: 'Back to Timer' }).click();
  for (const [mode, surface] of [['Daily', 'daily'], ['Free Flow', 'free-flow'], ['Flowmodoro', 'flowmodoro']]) {
    await page.getByRole('tab', { name: mode, exact: true }).click();
    await capture(surface);
  }
  await context.close();
  const seeded = await browser.newContext({ viewport: { width, height }, isMobile: width < 600, hasTouch: width < 600 });
  await seeded.addInitScript(() => {
    if (localStorage.getItem('refresh-capture-seeded')) return;
    localStorage.setItem('refresh-capture-seeded', 'true');
    localStorage.setItem('timeslice.state.v2', JSON.stringify({version: 2, values: {
      timeSliceActivities: JSON.stringify([
        {id:'design', name:'Design review', color:'#4f6fca', percentage:60, duration:72, timeRemaining:4320, isCompleted:false, countUp:false},
        {id:'writing', name:'Write release notes', color:'#a16f47', percentage:40, duration:48, timeRemaining:2880, isCompleted:false, countUp:false}
      ]), timeSliceTotalHours:'2', timeSliceTotalMinutes:'0'
    }}));
  });
  const active = await seeded.newPage();
  await active.goto(baseURL);
  await active.getByRole('button', {name:'Start Session', exact:true}).waitFor();
  await active.screenshot({path:`${directory}/${name}-session-populated.png`, fullPage:true});
  await active.getByRole('button', {name:'Start Session', exact:true}).click();
  await active.getByLabel('Current activity time').waitFor();
  await active.screenshot({path:`${directory}/${name}-active.png`, fullPage:true});
  await active.getByRole('button', {name:'Pause', exact:true}).click();
  await active.screenshot({path:`${directory}/${name}-paused.png`, fullPage:true});
  if (stage !== 'before') {
    const viewer = await seeded.newPage();
    await viewer.goto(baseURL);
    await viewer.getByRole('button', { name: 'Take control' }).waitFor();
    await viewer.screenshot({path:`${directory}/${name}-view-only.png`, fullPage:true});
    await viewer.close();
    await active.getByRole('checkbox', {name:'Complete Design review', exact:true}).click();
    await active.getByRole('checkbox', {name:'Complete Write release notes', exact:true}).click();
    await active.getByRole('dialog', { name:'Session Report' }).waitFor();
    await active.screenshot({path:`${directory}/${name}-completed-report.png`, fullPage:true});
  }
  await seeded.close();
  if (stage !== 'before') {
    const extra = await browser.newContext({ viewport: { width, height }, isMobile: width < 600, hasTouch: width < 600 });
    await extra.addInitScript(() => {
      if (localStorage.getItem('refresh-extra-seeded')) return;
      localStorage.setItem('refresh-extra-seeded', 'true');
      localStorage.setItem('timeslice.state.v2', JSON.stringify({version:2, values: {
        timeSliceFlowmodoro: JSON.stringify({availableRestTime:120, availableRestMinutes:2, relaxationVaultSeconds:1200, relaxationVaultPeriodKey:'never', relaxationVaultExpiryPolicy:'never', totalEarnedToday:1320, cycleCount:0, isOnBreak:false, breakTimeRemaining:0, initialBreakDuration:0, lastResetDate:new Date().toDateString(), accumulatedFractionalTime:0})
      }}));
    });
    const flow = await extra.newPage();
    await flow.goto(baseURL);
    await flow.getByRole('tab', {name:'Flowmodoro', exact:true}).click();
    await flow.getByRole('button', {name:'Custom Vault Rest', exact:true}).click();
    await flow.getByLabel('Minutes', {exact:true}).fill('1');
    await flow.screenshot({path:`${directory}/${name}-flowmodoro-custom.png`, fullPage:true});
    await flow.getByRole('button', {name:'Start', exact:true}).click();
    await flow.getByRole('button', {name:'Stop & return unused time'}).waitFor();
    await flow.screenshot({path:`${directory}/${name}-flowmodoro-break.png`, fullPage:true});
    await flow.getByRole('button', {name:'Stop & return unused time'}).click();
    await flow.getByRole('tab', {name:'Session', exact:true}).click();
    await flow.getByRole('checkbox', {name:'Enable Session Reward Goal'}).check();
    await flow.getByRole('spinbutton', {name:'Reward Rest goal (minutes)'}).fill('60');
    await flow.screenshot({path:`${directory}/${name}-reward-invalid.png`, fullPage:true});
    await flow.getByRole('tab', {name:'Free Flow', exact:true}).click();
    await flow.getByRole('button', {name:'Start blank run'}).click();
    await flow.getByPlaceholder('Add an action…').fill('Review design details');
    await flow.getByRole('button', {name:'Add',exact:true}).click();
    await flow.getByRole('button', {name:'Start',exact:true}).click();
    await flow.getByLabel('Free Flow elapsed time').waitFor();
    await flow.screenshot({path:`${directory}/${name}-free-flow-active.png`, fullPage:true});
    await extra.close();
    const overtime = await browser.newContext({ viewport: {width,height} });
    await overtime.addInitScript(() => {
      localStorage.setItem('timeslice.state.v2', JSON.stringify({version:2,values:{
        timeSliceActivities:JSON.stringify([{id:'late',name:'Review overrun',color:'#4f6fca',percentage:100,duration:1,timeRemaining:-75,isCompleted:false,countUp:false}]),
        timeSliceTotalHours:'0', timeSliceTotalMinutes:'1',
        timeSliceSettings:JSON.stringify({overtimeType:'postpone'}),
        timeSliceSessionState:JSON.stringify({isTimerActive:true,isPaused:true,currentActivityIndex:0,sessionPlanFrozen:true,initialAllocatedSeconds:60})
      }}));
    });
    const late = await overtime.newPage();
    await late.goto(baseURL);
    await late.getByLabel('Current activity time').waitFor();
    await late.screenshot({path:`${directory}/${name}-overtime.png`,fullPage:true});
    await overtime.close();
  }
}
await writeFile(`${directory}/measurements.json`, JSON.stringify(measurements, null, 2));
await browser.close();
console.log(JSON.stringify({ stage, captures: stage === 'before' ? 39 : 60, measurements }, null, 2));
