// The computer's keyboard as a piano, laid out as in the trackers: the row from Z is an octave with its black
// keys in the row above it, and the row from Q is the next one. It goes by where a key is (event.code), so
// it is the same on every layout. No browser APIs.
(function (root) {
  'use strict';

  const LOWER = ['KeyZ', 'KeyS', 'KeyX', 'KeyD', 'KeyC', 'KeyV', 'KeyG', 'KeyB', 'KeyH', 'KeyN', 'KeyJ', 'KeyM'];
  const UPPER = ['KeyQ', 'Digit2', 'KeyW', 'Digit3', 'KeyE', 'KeyR', 'Digit5', 'KeyT', 'Digit6', 'KeyY', 'Digit7', 'KeyU',
    'KeyI', 'Digit9', 'KeyO', 'Digit0', 'KeyP'];
  const STEPS = new Map([...LOWER.map((code, i) => [code, i]), ...UPPER.map((code, i) => [code, 12 + i])]);
  const OCTAVES = [0, 8]; // the lowest and the highest one the row from Z can be

  // How many semitones above the lowest key this one is (or which pad in a drum kit), or null.
  const stepOf = (code) => (STEPS.has(code) ? STEPS.get(code) : null);

  // The note it plays with the row from Z in this octave (middle C is in octave 4), or null.
  function keyFor(code, octave) {
    const step = stepOf(code), key = step === null ? null : (octave + 1) * 12 + step;
    return key === null || key > 127 ? null : key;
  }

  const octaveNext = (octave, way) => Math.max(OCTAVES[0], Math.min(OCTAVES[1], octave + way));

  // What is printed on the key that plays a note on a usual keyboard, or ''. The first of two rows that can.
  function labelFor(key, octave) {
    for (const [code, step] of STEPS) if ((octave + 1) * 12 + step === key) return code.replace(/^(Key|Digit)/, '');
    return '';
  }

  const api = { stepOf, keyFor, octaveNext, labelFor, OCTAVES };
  root.WaveTyping = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
