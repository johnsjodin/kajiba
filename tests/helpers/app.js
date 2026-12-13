// Starts Kajiba under Playwright for the tests that need the real app, and
// collects what goes wrong in its pages. Each start gets a settings folder of
// its own in the temp folder, so a test never touches John's settings or
// projects folder.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { _electron: electron } = require('playwright-core');
const { ROOM, zoomFor } = require('../../main/fit.js');

const ROOT = path.resolve(__dirname, '..', '..');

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
// `userData` starts it on a settings folder that is there already, as after a crash (tests/recovery.e2e.test.js); closing removes it.
// KAJIBA_SLOW_FRAMES=<ms>: every picture of a page comes that much later, as on GitHub's slower runner, where a test that read the
// page before the next picture was red three times in one run and green here (2026-12-08). A test that waits for what it reads is
// green with it too: `KAJIBA_SLOW_FRAMES=150 node --test <file>`. (In the page; the order of the frames is kept.)
function slowFrames(ms) {
  const frame = window.requestAnimationFrame.bind(window), cancel = window.cancelAnimationFrame.bind(window), waiting = new Map();
  let last = 0;
  window.requestAnimationFrame = (callback) => {
    const id = ++last, one = {};
    one.timer = setTimeout(() => { one.frame = frame((time) => { waiting.delete(id); callback(time); }); }, ms);
    waiting.set(id, one);
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    const one = waiting.get(id);
    if (!one) return;
    clearTimeout(one.timer);
    if (one.frame) cancel(one.frame);
    waiting.delete(id);
  };
}

// A click with the mouse lets go of the keyboard in a task of its own (Wave's src/app.js: a button clicked outside Edit gives
// the focus up, so that the keys go to the notes). A person never presses the next key in that same task, but a test can: on
// GitHub's slower runner the test's next focus came first and the late blur took it (layers.e2e, two runs of three,
// 2026-12-08). So each click of the page waits until the page has had that task (a timer queued after the page's own).
// Every other action too (John, 2026-12-11: "kör på alternativ 2"): a key the page answers in a task of its own (a <dialog>'s
// close event after Escape) was read before it came on GitHub (tests/settings.e2e.test.js, 2026-12-11). So every action a test
// makes, through the page, its keyboard and mouse, or a locator, waits the same way; a read right after an action then sees what
// the page did with it. tests/waits.test.js makes a call that is not listed here, or in its list of what is no action, red.
const ACTIONS = Object.freeze({
  page: ['click', 'dblclick', 'check', 'uncheck', 'fill', 'type', 'press', 'selectOption', 'setInputFiles', 'hover', 'dragAndDrop', 'tap', 'dispatchEvent', 'focus'],
  keyboard: ['press', 'down', 'up', 'type', 'insertText'],
  mouse: ['click', 'dblclick', 'down', 'up', 'move', 'wheel'],
  locator: ['click', 'dblclick', 'check', 'uncheck', 'fill', 'type', 'press', 'pressSequentially', 'selectOption', 'setInputFiles', 'hover', 'dragTo', 'tap', 'dispatchEvent', 'focus', 'blur'],
});
const settle = (page) => page.evaluate(() => new Promise((done) => setTimeout(done))).catch((err) => {
  if (!page.isClosed() && !/context was destroyed|navigat|closed/i.test(err.message)) throw err;
});
function waitsAfter(owner, names, pageOf) {
  for (const name of names) {
    const own = owner[name];
    owner[name] = async function (...args) { const result = await own.apply(this, args); await settle(pageOf(this)); return result; };
  }
}
let locatorsWait = false;
function waitsAfterActions(page) {
  waitsAfter(page, ACTIONS.page, () => page);
  waitsAfter(page.keyboard, ACTIONS.keyboard, () => page);
  waitsAfter(page.mouse, ACTIONS.mouse, () => page);
  // A locator's actions are its class's, shared by every page: changed once, each waiting on its own page.
  if (!locatorsWait) {
    locatorsWait = true;
    waitsAfter(Object.getPrototypeOf(page.locator('body')), ACTIONS.locator, (locator) => locator.page());
  }
}

async function launch(options = {}) {
  const userData = options.userData || fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-user-'));
  // KAJIBA_HOME: Kajiba's home (main/home.js), where its projects and pictures go unless others are chosen; never the repo.
  const home = path.join(userData, 'home');
  if (options.settings) fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify(options.settings));
  // KAJIBA_QUIET: the window opens out of sight and without the focus (main/main.js).
  // options.visible shows it on the screen, for a look while building.
  const base = options.noFfmpeg ? withoutFfmpeg(process.env) : process.env;
  // KAJIBA_COMFY: a test app never starts the real ComfyUI (main/ipc.js); options.comfy gives it a stand-in's script, port and
  // arguments instead ({ script, port, args }).
  // KAJIBA_COMFY_LOOK: the folders the start page's first-start row looks for ComfyUI in (main/comfy-find.js), options.comfyLook;
  // with none, a test app asks nothing (it never looks on this computer).
  const comfy = {
    ...(options.comfy ? { KAJIBA_COMFY: options.comfy.script, KAJIBA_COMFY_PORT: String(options.comfy.port), KAJIBA_COMFY_ARGS: options.comfy.args || '' } : { KAJIBA_COMFY: 'off' }),
    KAJIBA_COMFY_LOOK: (options.comfyLook || []).join(path.delimiter),
  };
  // KAJIBA_FORGE: a test app imports nothing from John's Forge; options.forge gives it a folder to import from.
  // KAJIBA_CIVITAI: a test app never reaches Civitai; options.civitai gives it a stand-in's address (tests/helpers/fake-civitai.js).
  // KAJIBA_MOTRIX likewise: never John's Motrix; options.motrix gives a stand-in's address (tests/helpers/fake-motrix.js).
  const env = { ...base, ...comfy, KAJIBA_FORGE: options.forge || 'off', KAJIBA_CIVITAI: options.civitai || 'off', KAJIBA_MOTRIX: options.motrix || 'off', KAJIBA_USER_DATA: userData, KAJIBA_HOME: home, KAJIBA_QUIET: options.visible ? '0' : '1' };
  // At John's scale, 150 %, on any screen: the tests are written on his, and at another scale lines and clicks land on
  // other pixels (at GitHub's 100 % Bloom's brush ring was grey and Wave's eight pixels another distance, 2026-12-08).
  const app = await electron.launch({ args: ['--force-device-scale-factor=1.5', ROOT], cwd: ROOT, env });
  if (process.env.KAJIBA_SLOW_FRAMES) await app.context().addInitScript(slowFrames, Number(process.env.KAJIBA_SLOW_FRAMES));
  const page = await app.firstWindow();
  const errors = [];
  const watch = (p) => {
    p.on('pageerror', (err) => errors.push(p.url() + ': ' + err.message));
    p.on('console', (msg) => { if (msg.type() === 'error') errors.push(p.url() + ': ' + msg.text()); });
  };
  watch(page);
  waitsAfterActions(page);
  app.on('window', watch);
  await page.waitForLoadState('domcontentloaded');
  // Windows makes a new window no larger than the screen (1024 x 720 on GitHub's runner, tools/ci-env.js, 2026-12-08), so
  // the page a test app has from the start on John's screen is set here: the page of his maximized window (ROOM), as main/main.js
  // makes it, so that it is drawn at zoom 1. (Main's 1694 x 875, from before main/fit.js, was drawn at 0.984, and Compose's line
  // between patterns fell between the pixels its test looks at.)
  if (!options.visible) await sizePage(app, page);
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
  return { app, page, errors, userData, home, close: () => app.close() };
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
// They count how often they were asked (`dialogsAsked`): a page asks through the main process, so a test that goes on before the
// dialog was asked can have its next answer taken by the one before (fonts.e2e.test.js, once in CI, 2026-12-08).
async function answerDialogs(app, { paths, file } = {}) {
  await app.evaluate(({ dialog }, answer) => {
    globalThis.__dialogs = globalThis.__dialogs || 0;
    dialog.showOpenDialog = async () => { globalThis.__dialogs++; return answer.paths ? { canceled: false, filePaths: answer.paths } : { canceled: true, filePaths: [] }; };
    dialog.showSaveDialog = async () => { globalThis.__dialogs++; return answer.file ? { canceled: false, filePath: answer.file } : { canceled: true }; };
  }, { paths: paths || null, file: file || null });
}

// How many file dialogs have been asked, and a wait until there have been more than `before`.
const dialogsAsked = (app) => app.evaluate(() => globalThis.__dialogs || 0);
async function dialogAfter(app, before, timeout = 5000) {
  for (const end = Date.now() + timeout; Date.now() < end; await new Promise((done) => setTimeout(done, 20))) if ((await dialogsAsked(app)) > before) return;
  throw new Error('no file dialog was asked in ' + timeout + ' ms');
}

// Makes the inside of the window this large (the page in John's maximized window, if nothing else is said; main/fit.js),
// waits until the page is drawn for it, and returns the page's own size. It throws when either is not reached:
// setContentSize gave 1722 x 950 for 1707 x 912 (2026-11-29), so the size is reached in turns.
// A window smaller than John's draws its page smaller, so that the page is then larger than the window, as large as John's.
// The window is the page's, found by its address: with a help window open, it is not always the first (2026-12-06).
async function sizePage(app, page, width = ROOM.width, height = ROOM.height) {
  const href = page.url();
  await app.evaluate(({ BrowserWindow }, at) => BrowserWindow.getAllWindows().find((one) => one.webContents.getURL() === at).unmaximize(), href);
  const inside = () => app.evaluate(({ BrowserWindow }, at) => {
    const bounds = BrowserWindow.getAllWindows().find((one) => one.webContents.getURL() === at).getContentBounds();
    return [bounds.width, bounds.height];
  }, href);
  const near = ([w, h]) => Math.abs(w - width) <= 1 && Math.abs(h - height) <= 1;
  let now = await inside();
  for (let turn = 0; turn < 10 && !near(now); turn++) {
    await app.evaluate(({ BrowserWindow }, [at, dx, dy]) => {
      const win = BrowserWindow.getAllWindows().find((one) => one.webContents.getURL() === at), [nowX, nowY] = win.getSize();
      win.setSize(nowX + dx, nowY + dy);
    }, [href, width - now[0], height - now[1]]);
    await page.waitForTimeout(150);
    now = await inside();
  }
  if (!near(now)) throw new Error('the window is ' + now.join(' x ') + ' inside, not ' + width + ' x ' + height);
  const zoom = zoomFor(now[0], now[1]), want = [now[0] / zoom, now[1] / zoom];
  const drawn = () => page.evaluate(() => [innerWidth, innerHeight]);
  try {
    await page.waitForFunction(([w, h]) => Math.abs(innerWidth - w) <= 2 && Math.abs(innerHeight - h) <= 2, want, { timeout: 5000 });
  } catch (err) {
    throw new Error('the page is ' + (await drawn()).join(' x ') + ', not ' + want.map(Math.round).join(' x ') + ' (zoom ' + zoom + ')');
  }
  const [w, h] = await drawn();
  return { width: w, height: h, zoom };
}

module.exports = { ROOT, ACTIONS, launch, sizePage, answerLeave, answerDialogs, dialogsAsked, dialogAfter };
