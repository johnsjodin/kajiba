// The numbers of an export: picture size, bitrate, frame times, how many pixels
// a GIF's colours are chosen from, and file sizes in words. No browser APIs, so
// the same file runs in the page and in node tests.
(function (root) {
  'use strict';

  // The picture size of every export: the sequence's size at `scale`, kept even
  // because H.264 needs that, and at least 2 x 2. A scale that is no number is 1.
  function size(width, height, scale) {
    const s = Number(scale) || 1;
    return { width: Math.max(2, Math.round(width * s) & ~1), height: Math.max(2, Math.round(height * s) & ~1) };
  }

  // The bitrate asked of the video encoder: 0.8 bits a pixel a frame, at least 2 Mbit/s.
  const bitrate = (width, height, rate) => Math.max(2000000, Math.round(width * height * rate * 0.8));

  // When frame `i` starts and how long it lasts, in microseconds, at `rate` fps.
  const timing = (i, rate) => ({ timestamp: Math.round((i * 1e6) / rate), duration: Math.round(1e6 / rate) });

  // Every how many pixels a GIF looks at when it chooses its colours, so that
  // about `budget` pixels of the `count` frames are looked at in all.
  const sampleStep = (count, width, height, budget) => Math.max(1, Math.floor((count * width * height) / budget));

  // A file size for the status line: one decimal under 10 MB.
  const megabytes = (bytes) => (bytes / 1048576).toFixed(bytes < 10485760 ? 1 : 0) + ' MB';

  const api = { size, bitrate, timing, sampleStep, megabytes };
  root.Output = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
