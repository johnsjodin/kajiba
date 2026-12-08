'use strict';
// What the app's tests of presets do to the page, and read from it: one place for it all.

module.exports = function presetPage(page) {
  const rows = () => page.locator('#preset-list .pick [role=img]').evaluateAll((all) => all.map((el) => el.getAttribute('aria-label')));
  // The chosen row: its name, and whether it says changed. Or null.
  const chosen = () => page.evaluate(() => { const row = document.querySelector('#preset-list .chosen'); return row && [row.querySelector('[role=img]').getAttribute('aria-label'), row.querySelector('small').textContent]; });
  const row = (name) => page.locator(`#preset-list .pick:has([aria-label="${name}"])`);
  const isThere = (name) => page.waitForFunction((want) => document.querySelector(`#preset-list [aria-label="${want}"]`), name);
  // The row that has the keyboard, or ''.
  const focused = () => page.evaluate(() => { const name = document.activeElement.querySelector('#preset-list .pick [role=img]'); return name ? name.getAttribute('aria-label') : ''; });
  const status = () => page.textContent('#status');
  // (One that does not come says what the status said instead: once in CI, 2026-12-08, it did not come, and nothing said why.)
  const said = (text) => page.waitForFunction((want) => document.getElementById('status').textContent.startsWith(want), text).catch(async (err) => {
    throw new Error(`${err.message}\n  wanted: ${text}\n  status: ${await page.textContent('#status').catch(() => '?')}`);
  });
  const steps = (n) => page.waitForFunction((want) => window.AudioEditor.state.work.songHistory.undo.length === want, n);
  const saveAs = async (name) => {
    await page.keyboard.press('Alt+r');
    await page.fill('#preset-name', name);
    await page.keyboard.press('Enter');
  };
  return { rows, chosen, row, isThere, focused, status, said, steps, saveAs };
};
