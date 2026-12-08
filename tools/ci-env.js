// Prints what the computer the tests run on is like, as the app sees it: the screen, the window and the page, the
// focus, and whether a sound can play. CI runs it before the tests, so that a test that is red only there can be read
// against it rather than guessed at.
//   node tools/ci-env.js
'use strict';
const { launch, sizePage } = require('../tests/helpers/app');

const windowNow = (app) => app.evaluate(({ screen, BrowserWindow }) => {
  const win = BrowserWindow.getAllWindows()[0], display = screen.getPrimaryDisplay();
  return {
    screen: display.size, workArea: display.workAreaSize, scale: display.scaleFactor,
    window: win.getSize(), content: win.getContentSize(), zoom: win.webContents.getZoomFactor(), focused: win.isFocused(),
  };
});

const pageNow = (page) => page.evaluate(async () => {
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  const button = document.createElement('button');
  document.body.append(button);
  button.focus();
  const focus = { took: document.activeElement === button };
  await wait(300);
  focus.kept = document.activeElement === button;
  button.remove();
  const context = new AudioContext();
  const resumed = await Promise.race([
    context.resume().then(() => 'resumed', (err) => 'failed: ' + err.message),
    wait(3000).then(() => 'no answer in 3 s'),
  ]);
  const sound = { state: context.state, resumed, rate: context.sampleRate, time: context.currentTime };
  await wait(500);
  sound.timeHalfASecondLater = context.currentTime;
  await context.close();
  return { page: [innerWidth, innerHeight], pixelRatio: devicePixelRatio, hasFocus: document.hasFocus(), visibility: document.visibilityState, focus, sound };
});

// How soon the page draws, and whether what a click leaves for later (a timeout, the next picture) has been done when
// Playwright next looks. On GitHub's runner it had not, where the app shows a click with the next picture and lets go of
// the keyboard after a timeout (2026-12-08).
const timingNow = async (page) => {
  const frames = await page.evaluate(() => new Promise((done) => {
    const times = [];
    const step = (t) => { times.push(t); if (t - times[0] < 1000) requestAnimationFrame(step); else done(times); };
    requestAnimationFrame(step);
  }));
  const gaps = frames.slice(1).map((t, i) => t - frames[i]);
  await page.evaluate(() => {
    const button = document.createElement('button');
    button.id = 'ci-env-button';
    button.textContent = 'ci-env';
    Object.assign(button.style, { position: 'fixed', left: '10px', top: '10px', zIndex: 99999 });
    button.addEventListener('click', () => {
      window.ciEnv = { timeout: false, frame: false };
      setTimeout(() => { window.ciEnv.timeout = true; });
      requestAnimationFrame(() => { window.ciEnv.frame = true; });
    });
    document.body.append(button);
  });
  const clicks = { tries: 20, timeoutDone: 0, frameDone: 0 };
  for (let i = 0; i < clicks.tries; i++) {
    await page.click('#ci-env-button');
    const { timeout, frame } = await page.evaluate(() => window.ciEnv);
    clicks.timeoutDone += timeout;
    clicks.frameDone += frame;
  }
  await page.evaluate(() => document.getElementById('ci-env-button').remove());
  return { framesInASecond: gaps.length, longestGap: Math.round(Math.max(...gaps)), afterAClickWhenPlaywrightLooks: clicks };
};

(async () => {
  const { app, page, close } = await launch();
  try {
    const started = { ...(await windowNow(app)), ...(await pageNow(page)) };
    let sized = 'reached';
    try {
      await sizePage(app, page);
    } catch (err) {
      sized = err.message;
    }
    console.log(JSON.stringify({ node: process.version, started, sizePage: { sized, ...(await windowNow(app)) }, timing: await timingNow(page) }, null, 2));
  } finally {
    await close();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
