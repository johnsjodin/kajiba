// What a tool's boxes mean once they have been read: the numbers the effect
// in fx.js or dsp.js is given, and what the status line calls the change. The
// boxes are read and checked against their limits in app.js (field()); the
// values here are the numbers as typed. No browser APIs, so the same file runs
// in the page (classic script) and in node tests.
(function (root) {
  'use strict';

  const FX = root.FX || (typeof require === 'function' ? require('./fx.js') : null);

  // Volume in dB, as the factor the samples are multiplied by.
  const gain = (db) => ({ label: 'Gain ' + db + ' dB', factor: Math.pow(10, db / 20) });

  // Filter: `bass` and `treble` in Hz, 0 for a tick box that is not ticked.
  function filter(bass, treble) {
    const label = bass && treble ? 'Filter ' + bass + ' to ' + treble + ' Hz'
      : bass ? 'Cut bass below ' + bass + ' Hz' : 'Cut treble above ' + treble + ' Hz';
    return { label, bass, treble };
  }

  // Bit crush: the rate is given as a share of the sound's own rate. A rate
  // above the sound's changes nothing, so the label says the sound's.
  const crush = (bits, rate, sampleRate) => ({
    label: 'Bit crush to ' + Math.round(bits) + ' bits, ' + Math.min(rate, sampleRate) + ' Hz',
    bits,
    ratio: rate / sampleRate,
  });

  // Echo: the delay in seconds, feedback and mix in percent; `ringOut` adds
  // the tail that lets the repeats die away past the end.
  function echo(seconds, feedbackPercent, mixPercent, ringOut, sampleRate) {
    const delay = Math.round(seconds * sampleRate);
    const feedback = feedbackPercent / 100;
    return { label: 'Echo', delay, feedback, mix: mixPercent / 100, tail: ringOut ? FX.echoTail(delay, feedback, sampleRate) : 0 };
  }

  // Reverb: the decay in seconds, size and mix in percent; `ringOut` as for echo.
  const room = (decay, sizePercent, mixPercent, ringOut, sampleRate) => ({
    label: 'Reverb',
    opts: { decay, size: sizePercent / 100, mix: mixPercent / 100, tail: ringOut ? FX.roomTail(decay, sampleRate) : 0 },
  });

  const api = { gain, filter, crush, echo, room };
  root.Params = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
