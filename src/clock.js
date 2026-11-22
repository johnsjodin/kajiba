// A place in the sound as a clock: minutes, seconds and thousandths
// ("1:15.250"). No browser APIs, so the same file runs in the page (classic
// script) and in node tests.
(function (root) {
  'use strict';

  // `samples` at `sampleRate`. Rounded to whole thousandths first, so that a
  // time just short of a minute reads 1:00.000 and not 0:60.000.
  function format(samples, sampleRate) {
    const ms = sampleRate > 0 && samples > 0 ? Math.round((samples / sampleRate) * 1000) : 0;
    const m = Math.floor(ms / 60000);
    const s = Math.floor((ms % 60000) / 1000);
    const rest = ms % 1000;
    return m + ':' + String(s).padStart(2, '0') + '.' + String(rest).padStart(3, '0');
  }

  const api = { format };
  root.Clock = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
