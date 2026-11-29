// The computer's keyboard as a piano, laid out as in the trackers: the row from Z is an octave with its black
// keys in the row above it, and the row from Q is the next one. It goes by where a key is (event.code), so
// it is the same on every layout. No browser APIs.
(function (root) {
  'use strict';

  const LOWER = ['KeyZ', 'KeyS', 'KeyX', 'KeyD', 'KeyC', 'KeyV', 'KeyG', 'KeyB', 'KeyH', 'KeyN', 'KeyJ', 'KeyM'];
  const UPPER = ['KeyQ', 'Digit2', 'KeyW', 'Digit3', 'KeyE', 'KeyR', 'Digit5', 'KeyT', 'Digit6', 'KeyY', 'Digit7', 'KeyU',
    'KeyI', 'Digit9', 'KeyO', 'Digit0', 'KeyP'];
  const STEPS = new Map([...LOWER.map((code, i) => [code, i]), ...UPPER.map((code, i) => [code, 12 + i])]);
  const KEYS = STEPS.size; // how many keys there are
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

  // In a drum kit the same keys play its pads, in order from the one at `first`. There are more pads than
  // keys in a large one, so Page Up and Page Down go on by as many as a row of the keyboard plays.
  function padFor(code, first, count) {
    const step = stepOf(code), pad = step === null ? null : first + step;
    return pad === null || pad >= count ? null : pad;
  }
  const firstNext = (first, way, count) => {
    const next = first + way * LOWER.length;
    return next < 0 || next >= count || (way > 0 && count - first <= KEYS) ? first : next;
  };
  // Which pad the first key plays when one is chosen, so that a key plays it: the same as now, if it does.
  function firstFor(pad, first, count) {
    for (let next = first; ;) {
      if (labelOfPad(pad, next)) return next;
      const on = firstNext(next, pad < next ? -1 : 1, count);
      if (on === next) return next;
      next = on;
    }
  }
  const labelOfPad = (pad, first) => (pad < first ? '' : labelFor(pad - first, -1));

  const api = { stepOf, padFor, firstNext, firstFor, labelOfPad, keyFor, octaveNext, labelFor, KEYS, OCTAVES };
  root.WaveTyping = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
