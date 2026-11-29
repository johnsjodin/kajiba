'use strict';
// The effects' pictures (pictures.js) against what the engine's effects do.
const test = require('node:test');
const assert = require('node:assert/strict');
const { PICTURES, eqGain, compressed, driven } = require('../src/pictures.js');
const { EFFECTS, usual } = require('../src/effects.js');
const Knobs = require('../src/knobs.js');
const { create, DEFAULTS } = require('../src/engine/effects.js');
const { RANGES } = require('../src/engine/song.js');
const { RATE, rms } = require('./engine/listen.js');

const BLOCK = 128;
// What an effect makes of a sound, from node to node as the engine gives it.
function through(type, settings, input) {
  const fx = create(type, RATE, settings), L = Float64Array.from(input), R = Float64Array.from(input);
  for (let at = 0; at < L.length; at += BLOCK) fx.process(L.subarray(at, at + BLOCK), R.subarray(at, at + BLOCK), 0, BLOCK);
  return L;
}
const sound = (n, at) => Float64Array.from({ length: n * BLOCK }, (_, i) => at(i));
const dB = (x) => 20 * Math.log10(x);

test('an EQ\'s picture is what the engine\'s EQ does', () => {
  for (const more of [{}, { low: 12 }, { low: -9, high: 6 }, { mid: 15, midHz: 440 }, { mid: -24, midHz: 12000 }, { lowCut: 300 }, { lowCut: 80, low: 6, mid: -6, midHz: 2500, high: -12 }]) {
    const settings = { ...DEFAULTS.eq, ...more }, gain = eqGain(settings);
    for (const hz of [60, 150, 440, 1000, 3000, 7000, 14000]) {
      const tone = sound(200, (i) => 0.1 * Math.sin((2 * Math.PI * hz * i) / RATE)), out = through('eq', settings, tone), from = 100 * BLOCK;
      const heard = dB(rms(out, from) / rms(tone, from)), drawn = dB(gain(hz));
      assert.ok(Math.abs(heard - drawn) < 0.3, `${JSON.stringify(more)} ${hz} Hz: ${heard.toFixed(2)} and ${drawn.toFixed(2)} dB`);
    }
  }
});

test('a compressor\'s picture is what the engine\'s compressor does with a steady sound', () => {
  for (const more of [{}, { threshold: -40, ratio: 20 }, { threshold: -10, ratio: 2, makeUp: 6 }, { threshold: -30, mix: 0.5 }, { threshold: -30, ratio: 8, makeUp: 12, mix: 0.3 }, { ratio: 1 }]) {
    const settings = { ...DEFAULTS.compressor, attack: 0, release: 0.01, ...more };
    for (const level of [-50, -32, -29, -20, -18, -11, -3]) {
      const out = through('compressor', settings, sound(150, () => 10 ** (level / 20)));
      const heard = dB(out[out.length - 1]), drawn = compressed(settings, level);
      assert.ok(Math.abs(heard - drawn) < 0.05, `${JSON.stringify(more)} ${level} dB: ${heard.toFixed(2)} and ${drawn.toFixed(2)}`);
    }
  }
});

test('a drive\'s picture is what the engine\'s drive does with a slow sound', () => {
  const late = create('drive', RATE).latency, wave = sound(60, (i) => 0.9 * Math.sin((2 * Math.PI * 30 * i) / RATE));
  for (const settings of [{ drive: 0, mix: 1 }, { drive: 0.3, mix: 1 }, { drive: 1, mix: 1 }, { drive: 0.6, mix: 0.4 }]) {
    const out = through('drive', settings, wave);
    for (let i = 30 * BLOCK; i < wave.length; i += 97) {
      assert.ok(Math.abs(out[i] - driven(settings, wave[i - late])) < 0.03, `${JSON.stringify(settings)}: ${wave[i - late]} becomes ${out[i]}, drawn as ${driven(settings, wave[i - late])}`);
    }
  }
});

test('every effect has a picture, which stays inside its frame with all the settings there can be', () => {
  assert.deepEqual(Object.keys(PICTURES).sort(), Object.keys(EFFECTS).sort());
  for (const [type, { of, low = 0, marks = [], drags = {} }] of Object.entries(PICTURES)) {
    const ends = Object.keys(EFFECTS[type].controls);
    const all = [usual(type)];
    for (const which of [0, 1]) {
      all.push({ ...usual(type), ...Object.fromEntries(ends.map((id) => [id, RANGES[type][id][which]])) });
      for (const id of ends) all.push({ ...usual(type), [id]: RANGES[type][id][which] }, { ...usual(type), sync: false, [id]: RANGES[type][id][which] });
    }
    for (const settings of all) {
      const { curve, handles = {} } = of(settings), what = type + ' ' + JSON.stringify(settings);
      assert.ok(curve.length < 1000, what);
      assert.deepEqual([curve[0][0], curve[curve.length - 1][0]], [0, 1], what);
      curve.forEach(([x, y], i) => assert.ok(Number.isFinite(y) && y >= low - 1e-9 && y <= 1 + 1e-9 && x >= 0 && x <= 1 + 1e-9 && (!i || x >= curve[i - 1][0] - 1e-9), `${what}: ${x} ${y}`));
      for (const [name, [x, y]] of Object.entries(handles)) assert.ok(x >= 0 && x <= 1 && y >= 0 && y <= 1, what + ' ' + name);
      assert.deepEqual(Object.keys(handles).sort(), type === 'filter' ? ['cutoff'] : Object.keys(drags).sort());
    }
    for (const [x, text] of marks) assert.ok(x > 0 && x < 1 && text);
  }
});

test('a handle goes as far as the pointer, across and up', () => {
  for (const [type, { of, drags = {} }] of Object.entries(PICTURES)) {
    for (const [name, [, moves]] of Object.entries(drags)) {
      for (const [id, { x = 0, y = 0 }] of Object.entries(moves)) {
        const [, knob] = EFFECTS[type].controls[id], settings = usual(type), from = Knobs.placeOf(knob, settings[id]), by = from > 0.5 ? -0.1 : 0.1;
        const moved = { ...settings, [id]: Knobs.valueAt(knob, from + by * (x || y)) }, before = of(settings).handles[name], after = of(moved).handles[name];
        assert.ok(Math.abs(after[x ? 0 : 1] - before[x ? 0 : 1] - by) < 0.012, `${type} ${name} ${id}: ${before} to ${after}`);
      }
    }
  }
});
