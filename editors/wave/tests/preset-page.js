'use strict';
// What the app's tests of presets do to the page, and read from it: one place for it all.

module.exports = function presetPage(page) {
  const rows = () => page.locator('#preset-list .pick [role=img]').evaluateAll((all) => all.map((el) => el.getAttribute('aria-label')));
  // The chosen row: its name, and whether it says changed. Or null.
  const chosen = () => page.evaluate(() => { const row = document.querySelector('#preset-list .chosen'); return row && [row.querySelector('[role=img]').getAttribute('aria-label'), row.querySelector('small').textContent]; });
  const row = (name) => page.locator(`#preset-list .pick:has([aria-label="${name}"])`);
  // (One that does not come says what the page said instead: once in CI, 2026-12-08, it did not come, and nothing said why.)
  const telling = (wanted) => async (err) => {
    const now = await page.evaluate(() => ({ status: document.getElementById('status').textContent, busy: window.AudioEditor.state.busy, rows: document.querySelectorAll('#preset-list .pick').length })).catch(() => '?');
    throw new Error(`${err.message}\n  wanted: ${wanted}\n  page: ${JSON.stringify(now)}`);
  };
  const isThere = (name) => page.waitForFunction((want) => document.querySelector(`#preset-list [aria-label="${want}"]`), name).catch(telling('a row ' + name));
  // The row that has the keyboard, or ''.
  const focused = () => page.evaluate(() => { const name = document.activeElement.querySelector('#preset-list .pick [role=img]'); return name ? name.getAttribute('aria-label') : ''; });
  const status = () => page.textContent('#status');
  const said = (text) => page.waitForFunction((want) => document.getElementById('status').textContent.startsWith(want), text).catch(telling(text));
  const steps = (n) => page.waitForFunction((want) => window.AudioEditor.state.work.songHistory.undo.length === want, n);
  const saveAs = async (name) => {
    await page.keyboard.press('Alt+r');
    await page.fill('#preset-name', name);
    await page.keyboard.press('Enter');
  };
  return { rows, chosen, row, isThere, focused, status, said, steps, saveAs };
};
