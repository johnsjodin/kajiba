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
    console.log(JSON.stringify({ node: process.version, started, sizePage: { sized, ...(await windowNow(app)) } }, null, 2));
  } finally {
    await close();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
