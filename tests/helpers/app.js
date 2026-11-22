// Starts Kajiba under Playwright for the tests that need the real app, and
// collects what goes wrong in its pages.
'use strict';
const path = require('path');
const { _electron: electron } = require('playwright-core');

const ROOT = path.resolve(__dirname, '..', '..');

async function launch() {
  const app = await electron.launch({ args: [ROOT], cwd: ROOT });
  const page = await app.firstWindow();
  const errors = [];
  const watch = (p) => {
    p.on('pageerror', (err) => errors.push(p.url() + ': ' + err.message));
    p.on('console', (msg) => { if (msg.type() === 'error') errors.push(p.url() + ': ' + msg.text()); });
  };
  watch(page);
  app.on('window', watch);
  await page.waitForLoadState('domcontentloaded');
  return { app, page, errors };
}

// Makes the main process answer the next "leave without saving?" with `choice` (0 Leave, 1 Stay).
// globalThis.__asked in the main process counts the questions.
async function answerLeave(app, choice) {
  await app.evaluate(({ dialog }, answer) => {
    globalThis.__asked = globalThis.__asked || 0;
    dialog.showMessageBoxSync = () => { globalThis.__asked++; return answer; };
  }, choice);
}

module.exports = { ROOT, launch, answerLeave };
