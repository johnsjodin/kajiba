'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { ROOM, zoomFor } = require('../main/fit.js');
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
