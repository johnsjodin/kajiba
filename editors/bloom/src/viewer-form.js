// The picture viewer's rules (viewer.html, src/viewer.js): which picture a key goes to, and the window's title. Pure; node tests.
(function (root) {
  'use strict';

  // The index in a row of `count` pictures that `action` (VIEWER_KEYS) goes to from `at`, or `at` when it goes nowhere. A picture
  // no longer in the row (`at` -1: the row keeps the last twelve) goes on from the first.
  function step(count, at, action) {
    if (!count) return -1;
    const from = Math.min(Math.max(at, 0), count - 1);
    if (action === 'previous') return at < 0 ? 0 : Math.max(0, from - 1);
    if (action === 'next') return at < 0 ? 0 : Math.min(count - 1, from + 1);
    if (action === 'first') return 0;
    if (action === 'last') return count - 1;
    return at;
  }

  // "00012-123.png, seed 123, 2 of 5": the file's name, as Create's line under the picture has it in its hovertext.
  function titleOf(result, at, count) {
    const name = String((result && result.file) || '').split(/[\\/]/).pop() || 'Picture';
    const seed = result && result.seed !== undefined ? ', seed ' + result.seed : '';
    return name + seed + (at >= 0 && count > 1 ? ', ' + (at + 1) + ' of ' + count : '');
  }

  const api = { step, titleOf };
  root.BloomViewerForm = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
