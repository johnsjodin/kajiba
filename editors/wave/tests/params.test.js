'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Params = require('../src/params.js');
const FX = require('../src/fx.js');

test('Volume: decibels as a factor', () => {
  assert.deepEqual(Params.gain(6), { label: 'Gain 6 dB', factor: 1.9952623149688795 });
  assert.deepEqual(Params.gain(-20), { label: 'Gain -20 dB', factor: 0.1 });
  assert.equal(Params.gain(0).factor, 1);
});

test('Filter: the label says what is cut', () => {
  assert.deepEqual(Params.filter(100, 0), { label: 'Cut bass below 100 Hz', bass: 100, treble: 0 });
  assert.deepEqual(Params.filter(0, 8000), { label: 'Cut treble above 8000 Hz', bass: 0, treble: 8000 });
  assert.deepEqual(Params.filter(100, 8000), { label: 'Filter 100 to 8000 Hz', bass: 100, treble: 8000 });
});

test('Bit crush: the rate is a share of the sound\'s, and the label never says more than the sound has', () => {
  assert.deepEqual(Params.crush(8, 8000, 44100), { label: 'Bit crush to 8 bits, 8000 Hz', bits: 8, ratio: 8000 / 44100 });
  assert.deepEqual(Params.crush(4.6, 96000, 44100), { label: 'Bit crush to 5 bits, 44100 Hz', bits: 4.6, ratio: 96000 / 44100 });
  assert.equal(Params.crush(8, 44100, 44100).label, 'Bit crush to 8 bits, 44100 Hz');
});

test('Echo: the delay in samples, percents as shares, and a tail only when it rings out', () => {
  assert.deepEqual(Params.echo(0.25, 40, 50, false, 44100), { label: 'Echo', delay: 11025, feedback: 0.4, mix: 0.5, tail: 0 });
  const ringing = Params.echo(0.25, 40, 50, true, 44100);
  assert.equal(ringing.tail, FX.echoTail(11025, 0.4, 44100));
  assert.equal(ringing.tail, 88200);
  assert.equal(Params.echo(0.0106, 0, 100, false, 1000).delay, 11, 'the delay is rounded to whole samples');
  assert.equal(Params.echo(0.0104, 0, 100, false, 1000).delay, 10);
});

test('Reverb: size and mix as shares, and the tail from the decay', () => {
  assert.deepEqual(Params.room(2, 150, 30, true, 44100), { label: 'Reverb', opts: { decay: 2, size: 1.5, mix: 0.3, tail: 88200 } });
  assert.deepEqual(Params.room(2, 150, 30, false, 44100).opts.tail, 0);
  assert.equal(Params.room(0.5, 100, 100, true, 48000).opts.tail, FX.roomTail(0.5, 48000));
});
