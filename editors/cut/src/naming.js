// The names of the files Cut writes, made from the first clip's file name. A
// sprite sheet's name carries what a game engine needs to cut it up again. No
// browser APIs, so the same file runs in the page and in node tests.
(function (root) {
  'use strict';

  // A file name without its extension; 'video' when nothing is left.
  const base = (name) => String(name).replace(/\.[^.]+$/, '') || 'video';

  // An export of the whole sequence: smile-edit.mp4.
  const edit = (name, ext) => base(name) + '-edit.' + ext;

  // A project file: smile-project.json.
  const project = (name) => base(name) + '-project.json';

  // A saved frame: smile-frame007.png, numbered as the frame of the clip's file, from 1.
  const savedFrame = (name, frame) => base(name) + '-frame' + String(frame + 1).padStart(3, '0') + '.png';

  // File `i` (from 0) of `n` in the PNG files export: smile-0001.png. At least
  // four digits, more when the sequence has more frames, so the files sort in order.
  const frameFile = (name, i, n) => base(name) + '-' + String(i + 1).padStart(Math.max(4, String(n).length), '0') + '.png';

  // A sprite sheet: columns x rows, frame count, frame rate, as in
  // smile-sheet-9x9-81f-16fps.webp. Without a grid the layout is left out.
  function sheet(name, ext, grid, count, fps) {
    const layout = grid ? grid.cols + 'x' + grid.rows + '-' : '';
    return base(name) + '-sheet-' + layout + count + 'f-' + fps + 'fps.' + ext;
  }

  // A name cut in the middle to `max` characters for a line with little room;
  // the start and the end (the number and the extension) stay.
  function shorten(text, max) {
    if (text.length <= max) return text;
    const head = Math.floor((max - 3) / 2);
    return text.slice(0, head) + '...' + text.slice(-(max - 3 - head));
  }

  const api = { base, edit, project, savedFrame, frameFile, sheet, shorten };
  root.Naming = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
