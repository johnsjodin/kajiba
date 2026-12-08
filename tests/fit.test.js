'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { ROOM, HELP, zoomFor, helpBounds } = require('../main/fit.js');
const { USUAL } = require('./helpers/sizes.js');

test('a page is drawn smaller in a smaller window, so that it always has John\'s room, and never larger', () => {
  for (const [w, h] of USUAL) {
    const zoom = zoomFor(w, h);
    assert.ok(zoom > 0 && zoom <= 1, w + ' x ' + h + ': ' + zoom);
    assert.ok(w / zoom >= ROOM.width && h / zoom >= ROOM.height, w + ' x ' + h + ' has ' + (w / zoom).toFixed(1) + ' x ' + (h / zoom).toFixed(1));
    assert.ok(Math.min(w / zoom - ROOM.width, h / zoom - ROOM.height) < 2, 'and no more than it needs: ' + w + ' x ' + h);
  }
  assert.equal(zoomFor(1707, 889), 1, 'John\'s window');
  assert.equal(zoomFor(2560, 1392), 1, 'a larger one is not drawn larger');
  assert.equal(zoomFor(3000, 700), Math.floor((700 / 889) * 1000) / 1000, 'a wide but low one by its height');
});

test('a window within a few pixels of the room is drawn as it is, not blurred by a zoom of 0.998', () => {
  assert.equal(zoomFor(1707, 886), 1);
  assert.equal(zoomFor(1700, 889), 1);
  assert.ok(zoomFor(1707, 880) < 1);
});

// Electron refuses a zoom of 0 with an error, which in the main process's resize listener is a dialog on the screen, and Chromium
// draws nothing smaller than 0.25 (both measured 2026-12-06). A window so small has a page larger than itself, as before.
test('a very small window is drawn at the smallest zoom Chromium has, never at 0', () => {
  for (const [w, h] of [[1, 889], [1707, 1], [1, 1], [300, 200], [426, 889]]) assert.equal(zoomFor(w, h), 0.25, w + ' x ' + h);
  assert.equal(zoomFor(428, 889), 0.25);
  assert.equal(zoomFor(440, 889), 0.257);
});

test('a window without a size (minimized) leaves the zoom as it was', () => {
  for (const [w, h] of [[0, 0], [0, 889], [1707, 0], [NaN, 889], [-5, 10]]) assert.equal(zoomFor(w, h), null, w + ' x ' + h);
});

// UX review 2026-12-06-5, L4: the help window was always 1100 x 900, higher than a 1280 x 720 screen shows.
test('a help window is as large as it was made, but fits the screen it opens on, in its middle', () => {
  const inside = (box, area) => box.x >= area.x && box.y >= area.y && box.x + box.width <= area.x + area.width && box.y + box.height <= area.y + area.height;
  const john = { x: 0, y: 0, width: 1707, height: 912 }, small = { x: 0, y: 0, width: 1280, height: 672 }, right = { x: 2560, y: -200, width: 1920, height: 1032 };
  assert.deepEqual(helpBounds(right), { x: 2560 + 410, y: -200 + 66, width: HELP.width, height: HELP.height }, 'a large screen, to the right of the first and higher');
  assert.deepEqual(helpBounds(john), { x: 303, y: 46, width: HELP.width, height: 820 });
  assert.deepEqual(helpBounds(small), { x: 90, y: 34, width: HELP.width, height: 604 });
  for (const area of [john, small, right, { x: 0, y: 0, width: 800, height: 600 }]) {
    const box = helpBounds(area);
    assert.ok(inside(box, area), JSON.stringify(area));
    assert.ok(box.width <= area.width * 0.9 && box.height <= area.height * 0.9 && box.width <= HELP.width && box.height <= HELP.height, JSON.stringify(area));
  }
});
