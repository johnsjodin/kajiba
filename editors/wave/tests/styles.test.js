'use strict';
// Compose's colours (styles.css): each track's is there, can be told from what it lies on, and is dark text's
// ground on a key that sounds. And the page's boxes allow just what the engine does.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { COLOURS } = require('../src/song.js');
const { RANGES, MOST } = require('../src/engine/song.js');
const Lanes = require('../src/lanes.js');

const read = (...file) => fs.readFileSync(path.join(__dirname, '..', ...file), 'utf8');
const page = read('index.html');
const vars = Object.fromEntries([...(read('..', '..', 'shared', 'theme.css') + read('styles.css')).matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})\b/g)].reverse().map((m) => [m[1], m[2]]));

const lum = (hex) => {
  const c = hex.slice(1).match(/\w\w/g).map((h) => parseInt(h, 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
// A colour laid over another one, as solid as `alpha`.
const over = (top, under, alpha) => '#' + [1, 3, 5].map((i) => {
  const [a, b] = [top, under].map((hex) => parseInt(hex.slice(i, i + 2), 16));
  return Math.round(a * alpha + b * (1 - alpha)).toString(16).padStart(2, '0');
}).join('');

test('every track colour can be told from what it lies on, also in the weakest note, and dark text reads on it', () => {
  const weak = Number(/const WEAK = ([\d.]+);/.exec(read('src', 'compose', 'grid.js'))[1]);
  for (let i = 0; i < COLOURS; i++) {
    const colour = vars['track-' + i];
    assert.ok(colour, '--track-' + i);
    assert.ok(ratio(colour, vars.panel) >= 3 && ratio(colour, vars.select || '#1c332e') >= 3, '--track-' + i);
    assert.ok(ratio(vars['on-track'], colour) >= 7, 'text on --track-' + i + ': ' + ratio(vars['on-track'], colour));
    for (const ground of ['stage', 'grid-black', 'grid-in']) {
      const r = ratio(over(colour, vars[ground], weak), vars[ground]);
      assert.ok(r >= 3, `the weakest note in --track-${i} on --${ground}: ${r.toFixed(2)}`);
    }
  }
  assert.equal(vars['track-' + COLOURS], undefined);
  assert.equal((page.match(/<select id="track-colour">([\s\S]*?)<\/select>/)[1].match(/<option/g) || []).length, COLOURS);
});

test('in Sound, the meter, the lines in a wave and the marks in the pictures are seen in every track colour', () => {
  const solid = Number(/\.picture \.area \{[^}]*opacity: ([\d.]+)/.exec(read('styles.css'))[1]);
  assert.ok(ratio(vars['control-border'], vars.panel) >= 3, 'the edge of the meter');
  for (const line of ['text', 'cursor']) assert.ok(ratio(vars[line], vars.field) >= 3, 'a line and its dark edges');
  for (let i = 0; i < COLOURS; i++) {
    assert.ok(ratio(vars['track-' + i], vars.field) >= 3, 'the meter in --track-' + i);
    assert.ok(ratio(vars.text, over(vars['track-' + i], vars.field, solid)) >= 7, 'a mark over --track-' + i);
  }
});

test('the mark beside each volume is at 0 dB, as the handle is there', () => {
  const [, at] = /\.levels::after \{[^}]*bottom: ([\d.]+)%/.exec(read('styles.css'));
  assert.ok(Math.abs(Number(at) - 100 * require('../src/knobs.js').placeOf('volume', 0)) < 0.05, at);
});

test('a chosen row that is pointed at is still a chosen one, and its text reads', () => {
  const select = /\[data-editor="wave"\][^}]*--select: (#[0-9a-f]{6})/.exec(read('..', '..', 'shared', 'theme.css'))[1];
  assert.notEqual(vars['select-hover'], select);
  assert.ok(ratio(vars.text, vars['select-hover']) >= 7);
  assert.ok(ratio(vars.muted, vars['select-hover']) >= 3, 'its icons');
});

test('the letters on the keys read at 7:1', () => {
  assert.ok(ratio(vars['on-key-white'], vars['key-white']) >= 7);
  assert.ok(ratio(vars['on-key-black'], vars['key-black']) >= 7);
});

// Kajiba's docs/wave-scale.md: the keys outside the song's scale are toned down, toward each other's grey (grid.js drawKeys).
test('with a scale, the keys outside it are toned down and still read, and the line at its key is clearer than an octave\'s', () => {
  const white = vars['key-white-out'], black = vars['key-black-out'];
  assert.ok(ratio(vars['on-key-white-out'], white) >= 7, 'the letters on a white key outside it');
  assert.ok(ratio(vars['on-key-black'], black) >= 7, 'on a black one');
  assert.ok(lum(white) < lum(vars['key-white']) && ratio(white, vars['key-white']) >= 1.5, 'a white key outside it is darker, and seen to be');
  assert.ok(lum(black) > lum(vars['key-black']) && ratio(black, vars['key-black']) >= 1.5, 'a black one lighter');
  assert.ok(ratio(white, black) >= 3, 'and white and black keys are still told apart');
  for (const ground of ['stage', 'grid-black', 'grid-in']) assert.ok(ratio(vars['grid-root'], vars[ground]) >= 3, 'the key\'s line on --' + ground);
  assert.ok(ratio(vars['grid-root'], vars.stage) > ratio(vars['grid-octave'], vars.stage));
});

// UX review 2026-12-06-7, M2: with the stage as the columns of a scale they were 1.04:1 from those outside it, and the scale was not
// seen in the grid. John chose level C of docs/mockups/grid-levels.html (2026-12-06).
test('with a scale, its columns are seen apart from the others, and the lines across them are still seen', () => {
  const inside = vars['grid-in'], row = vars['grid-row-in'];
  assert.ok(lum(inside) > lum(vars.stage) && ratio(inside, vars['grid-black']) >= 1.12, 'the scale\'s columns: ' + ratio(inside, vars['grid-black']).toFixed(3));
  assert.ok(lum(row) > lum(inside) && ratio(row, inside) >= ratio(vars['grid-row'], vars.stage), 'a line between rows on them, as clear as one on the stage');
  assert.ok(lum(vars['grid-beat']) > lum(row) && lum(vars['grid-bar']) > lum(vars['grid-beat']), 'a beat\'s line is still lighter than a row\'s, and a bar\'s than a beat\'s');
  assert.ok(ratio(vars['grid-octave'], inside) > 1.05, 'the line at each C');
});

test('a box in Compose takes just what the engine does', () => {
  const limits = (id) => {
    const tag = new RegExp('<input id="' + id + '"[^>]*>').exec(page)[0];
    return [Number(/min="([^"]+)"/.exec(tag)[1]), Number(/max="([^"]+)"/.exec(tag)[1])];
  };
  assert.deepEqual(limits('song-tempo'), RANGES.song.tempo);
  assert.deepEqual(limits('song-swing'), RANGES.song.swing.map((x) => x * 100));
  assert.deepEqual(limits('song-beats'), RANGES.song.beatsPerBar);
  assert.deepEqual(limits('pattern-bars'), RANGES.song.bars);
  assert.deepEqual(limits('note-slide'), RANGES.note.slide);
  assert.deepEqual(limits('note-repeat'), [1, MOST.repeat]);
  const rows = [...page.match(/<select id="rows-per-beat">([\s\S]*?)<\/select>/)[1].matchAll(/<option[^>]*>(\d+)/g)].map((m) => Number(m[1]));
  assert.deepEqual(rows, Lanes.ROWS_PER_BEAT);
});

test('buttons with the same name have the same icon', () => {
  const icons = new Map();
  for (const [, attributes, name] of page.matchAll(/<button\b([^>]*)>([^<]*)<\/button>/g)) {
    const icon = (/class="([^"]*)"/.exec(attributes) || ['', ''])[1].split(/\s+/).filter((one) => one.startsWith('ic-') && one !== 'ic-only').join(' ');
    if (icon) icons.set(name.trim(), [...new Set([...(icons.get(name.trim()) || []), icon])]);
  }
  assert.ok(icons.size > 40, String(icons.size));
  assert.deepEqual([...icons].filter(([, all]) => all.length > 1), []);
});
