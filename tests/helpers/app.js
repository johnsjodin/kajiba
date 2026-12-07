// Starts Kajiba under Playwright for the tests that need the real app, and
// collects what goes wrong in its pages. Each start gets a settings folder of
// its own in the temp folder, so a test never touches John's settings or
// projects folder.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { _electron: electron } = require('playwright-core');

const ROOT = path.resolve(__dirname, '..', '..');
// The page of a test app when it starts on John's screen: the window main/main.js asks for, 1707 x 912, less its frame at 150 %.
const START_PAGE = [1694, 875];

// The environment with no way to FFmpeg (main/ffmpeg.js looks in KAJIBA_FFMPEG, then on the PATH).
// CI names its FFmpeg in KAJIBA_FFMPEG, so taking it off the PATH alone is not enough.
function withoutFfmpeg(env) {
  const has = (dir) => ['ffmpeg.exe', 'ffmpeg'].some((name) => fs.existsSync(path.join(dir, name)));
  const { KAJIBA_FFMPEG, ...rest } = env;
  const key = Object.keys(rest).find((name) => name.toUpperCase() === 'PATH') || 'PATH';
  return { ...rest, [key]: (rest[key] || '').split(path.delimiter).filter((dir) => !has(dir)).join(path.delimiter) };
}

// `settings` is written as the app's settings.json before it starts (for example { projectsRoot }).
// `noFfmpeg` starts it as on a computer without FFmpeg.
async function launch(options = {}) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-user-'));
  if (options.settings) fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify(options.settings));
  // KAJIBA_QUIET: the window opens out of sight and without the focus (main/main.js).
  // options.visible shows it on the screen, for a look while building.
  const base = options.noFfmpeg ? withoutFfmpeg(process.env) : process.env;
  const env = { ...base, KAJIBA_USER_DATA: userData, KAJIBA_QUIET: options.visible ? '0' : '1' };
  // At John's scale, 150 %, on any screen: the tests are written on his, and at another scale lines and clicks land on
  // other pixels (at GitHub's 100 % Bloom's brush ring was grey and Wave's eight pixels another distance, 2026-12-08).
  const app = await electron.launch({ args: ['--force-device-scale-factor=1.5', ROOT], cwd: ROOT, env });
  const page = await app.firstWindow();
  const errors = [];
  const watch = (p) => {
    p.on('pageerror', (err) => errors.push(p.url() + ': ' + err.message));
    p.on('console', (msg) => { if (msg.type() === 'error') errors.push(p.url() + ': ' + msg.text()); });
  };
  watch(page);
  app.on('window', watch);
  await page.waitForLoadState('domcontentloaded');
  // Windows makes a new window no larger than the screen (1024 x 720 on GitHub's runner, tools/ci-env.js, 2026-12-08), so
  // the page a test app has from the start on John's screen is set here; on his it is that already.
  if (!options.visible) await sizePage(app, page, ...START_PAGE);
  // A real "Leave without saving?" box must never wait on John's screen: it
  // happened twice on 2026-11-22, once when a test closed the app and once when
  // one left a page with unsaved work. From the start every test app answers
  // Leave by itself; a test that tries the question sets its own answer
  // (answerLeave). Closing answers Leave again and removes the settings folder,
  // whether the test calls close() or app.close().
  await answerLeave(app, 0);
  const closeApp = app.close.bind(app);
  app.close = async () => {
    try {
      await answerLeave(app, 0);
    } catch (err) {
      // the app is already gone
    }
    await closeApp();
    fs.rmSync(userData, { recursive: true, force: true });
  };
  return { app, page, errors, userData, close: () => app.close() };
}

// Makes the main process answer the next "leave without saving?" with `choice`
// (0 Leave, 1 Stay). globalThis.__asked in the main process counts the questions.
async function answerLeave(app, choice) {
  await app.evaluate(({ dialog }, answer) => {
    globalThis.__asked = globalThis.__asked || 0;
    dialog.showMessageBoxSync = () => { globalThis.__asked++; return answer; };
  }, choice);
}

// Makes the main process's file dialogs answer with `paths` (an open dialog, or
// a folder dialog) or `file` (a save dialog) without showing anything.
async function answerDialogs(app, { paths, file } = {}) {
  await app.evaluate(({ dialog }, answer) => {
    dialog.showOpenDialog = async () => (answer.paths ? { canceled: false, filePaths: answer.paths } : { canceled: true, filePaths: [] });
    dialog.showSaveDialog = async () => (answer.file ? { canceled: false, filePath: answer.file } : { canceled: true });
  }, { paths: paths || null, file: file || null });
}

// Makes the page exactly this large (John's full window, if nothing else is said), and throws if it is not:
// setContentSize gave 1722 x 950 for 1707 x 912 (2026-11-29).
async function sizePage(app, page, width = 1707, height = 912) {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].unmaximize());
  const inside = () => page.evaluate(() => [innerWidth, innerHeight]);
  for (let turn = 0; turn < 10; turn++) {
    const [w, h] = await inside();
    if (Math.abs(w - width) <= 1 && Math.abs(h - height) <= 1) return;
    await app.evaluate(({ BrowserWindow }, [dx, dy]) => {
      const win = BrowserWindow.getAllWindows()[0], [nowX, nowY] = win.getSize();
      win.setSize(nowX + dx, nowY + dy);
    }, [width - w, height - h]);
    await page.waitForTimeout(150);
  }
  throw new Error('the page is ' + (await inside()).join(' x ') + ', not ' + width + ' x ' + height);
}

module.exports = { ROOT, launch, sizePage, answerLeave, answerDialogs };
