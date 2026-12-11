'use strict';
// What tests/helpers/app.js promises (ACTIONS): after an action a test makes, the page has had the tasks it queued while it
// answered, so a read right after sees them. Each kind of action here answers in a timer of its own, as the editors do (a menu's
// command, Wave's blur after a click), and a <dialog> closed with Escape sends its close event in a task of its own.
const test = require('node:test');
const assert = require('node:assert/strict');
const { launch } = require('./helpers/app.js');

test('a read right after an action sees what the page did in a task after it', async (t) => {
  const { page, errors, close } = await launch();
  t.after(close);
  await page.evaluate(() => {
    window.seen = [];
    const later = (what) => () => setTimeout(() => window.seen.push(what));
    const box = document.createElement('input');
    box.id = 'waits-box';
    box.addEventListener('keydown', later('key'));
    box.addEventListener('input', later('fill'));
    box.addEventListener('focus', later('focus'));
    const button = document.createElement('button');
    button.id = 'waits-button';
    button.textContent = 'Waits';
    button.addEventListener('click', later('click'));
    button.addEventListener('mousedown', later('mouse'));
    document.body.prepend(box, button);
  });
  const seen = () => page.evaluate(() => window.seen.splice(0));

  await page.click('#waits-button');
  assert.deepEqual(await seen(), ['mouse', 'click'], 'page.click');
  await page.locator('#waits-button').click();
  assert.deepEqual(await seen(), ['mouse', 'click'], 'a locator\'s click');
  const at = await page.locator('#waits-button').boundingBox();
  await page.mouse.move(at.x + 4, at.y + 4);
  await page.mouse.down();
  assert.deepEqual(await seen(), ['mouse'], 'page.mouse.down');
  await page.mouse.up();
  await seen();
  await page.focus('#waits-box');
  assert.deepEqual(await seen(), ['focus'], 'page.focus');
  await page.keyboard.press('a');
  assert.deepEqual(await seen(), ['key', 'fill'], 'page.keyboard.press');
  await page.fill('#waits-box', 'b');
  assert.deepEqual(await seen(), ['fill'], 'page.fill');

  // Escape on a modal <dialog>: its close event comes a task after it is shut (tests/settings.e2e.test.js, GitHub 2026-12-11).
  await page.evaluate(() => {
    const d = document.createElement('dialog');
    d.id = 'waits-dialog';
    d.append(document.createElement('button'));
    d.addEventListener('close', () => window.seen.push('close'));
    document.body.append(d);
    d.showModal();
  });
  await page.keyboard.press('Escape');
  assert.ok((await seen()).includes('close'), 'a dialog closed with Escape'); // and the box it gave the focus back to
  assert.deepEqual(errors, []);
});
