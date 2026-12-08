// The song's key and scale (Kajiba's docs/wave-scale.md): which notes are in it, so that Compose and Sound can tone down the
// others. It is only for people: the engine never reads it, and any note can still be played and written (John, 2026-12-06:
// "Bara tonas ned"). No browser APIs.
(function (root) {
  'use strict';

  const NAMES = Object.freeze(['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']);
  const CHROMATIC = 'chromatic';
  // Each scale's notes, as steps above its key. Chromatic has them all, and tones nothing down. A new one is a row here.
  const SCALES = Object.freeze([
    [CHROMATIC, 'Chromatic', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]],
    ['major', 'Major', [0, 2, 4, 5, 7, 9, 11]],
    ['minor', 'Minor', [0, 2, 3, 5, 7, 8, 10]],
    ['major-pentatonic', 'Major pentatonic', [0, 2, 4, 7, 9]],
    ['minor-pentatonic', 'Minor pentatonic', [0, 3, 5, 7, 10]],
    ['blues', 'Blues', [0, 3, 5, 6, 7, 10]],
    ['harmonic-minor', 'Harmonic minor', [0, 2, 3, 5, 7, 8, 11]],
    ['dorian', 'Dorian', [0, 2, 3, 5, 7, 9, 10]],
    ['mixolydian', 'Mixolydian', [0, 2, 4, 5, 7, 9, 10]],
  ].map(([id, name, steps]) => Object.freeze({ id, name, steps: Object.freeze(steps) })));

  const scaleOf = (id) => SCALES.find((one) => one.id === id) || SCALES[0];
  // A song's key and scale as a file has them: anything else is C, and Chromatic.
  const readKey = (value) => (Number.isInteger(value) && value >= 0 && value < NAMES.length ? value : 0);
  const readScale = (value) => (SCALES.some((one) => one.id === value) ? value : CHROMATIC);

  const above = (key, note) => (((note - key) % 12) + 12) % 12;
  // Whether the song has a scale that is seen: Chromatic, which has every note, is none.
  const hasScale = ({ scale }) => scale !== CHROMATIC;
  // Whether a note (a MIDI key) is in the song's scale. With Chromatic, all are.
  const isIn = ({ key, scale }, note) => scaleOf(scale).steps.includes(above(key, note));
  // Whether a note is the key's own, where the scale begins. With Chromatic none is marked.
  const isRoot = (song, note) => hasScale(song) && above(song.key, note) === 0;

  // The same in words, for hover texts and for those who do not see the colours (UX review 2026-12-06-7, L2): "D major", or ''
  // with Chromatic; its notes, "D, E, F#, G, A, B and C#"; what the pianos say about it; and ", outside D major" for a note outside.
  const said = (song) => (hasScale(song) ? NAMES[song.key] + ' ' + scaleOf(song.scale).name.toLowerCase() : '');
  function notesOf({ key, scale }) {
    const names = scaleOf(scale).steps.map((step) => NAMES[(key + step) % 12]);
    return names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
  }
  const toned = (song) => (said(song) ? '. Keys outside ' + said(song) + ' are toned down (Key and Scale in the Song menu, Alt+O)' : '');
  const outside = (song, note) => (said(song) && !isIn(song, note) ? ', outside ' + said(song) : '');

  const api = { NAMES, SCALES, CHROMATIC, scaleOf, readKey, readScale, hasScale, isIn, isRoot, said, notesOf, toned, outside };
  root.WaveScale = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
