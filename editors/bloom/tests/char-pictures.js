// Small pictures for the tests of characters, written as rows of letters. Not a test.
'use strict';
const { CELL, AIR } = require('../src/char-map.js');

// A cell's map from rows of letters: '.' is air, any other letter its place in `letters`. Its upper left corner lies at (x, y).
function mapOf(rows, letters, x, y) {
  const map = new Int8Array(CELL.size ** 2).fill(AIR);
  rows.forEach((row, j) => [...row].forEach((c, i) => { if (c !== '.') map[(y + j) * CELL.size + x + i] = letters.indexOf(c); }));
  return map;
}
// The other way round: the box of a map (or of tones), w wide and h high from (x, y), as rows of letters.
const rowsOf = (map, letters, x, y, w, h) => Array.from({ length: h }, (_, j) => Array.from(map.subarray((y + j) * CELL.size + x, (y + j) * CELL.size + x + w), (p) => (p === AIR ? '.' : letters[p])).join(''));

// A drawing: RGBA from rows of letters, each letter a square of `scale` pixels in its colour; '.' is white paper.
function drawingOf(rows, colours, scale = 1) {
  const width = rows[0].length * scale, height = rows.length * scale, data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const c = rows[Math.floor(y / scale)][Math.floor(x / scale)];
    if (c !== '.') data.set(colours[c], (y * width + x) * 4);
  }
  return { data, width, height };
}

// The colour of one pixel of a sheet as six letters, or '' where nothing is.
function at(sheet, x, y) {
  const i = (y * sheet.width + x) * 4;
  return sheet.data[i + 3] ? Buffer.from(sheet.data.subarray(i, i + 3)).toString('hex') : '';
}

module.exports = { mapOf, rowsOf, drawingOf, at };
