// One turn of each wave an oscillator can play, as tables. A saw has endless overtones, and those above
// half the sample rate would fold down as false notes. So each wave has one table per half octave, with only
// the overtones that fit, and a note uses the richest table that is safe for it.
(function (root) {
  'use strict';

  const SIZE = 4096; // one turn; each table has one value more, so that reading between two needs no wrap
  const MOST = 512; // overtones in the richest table; more than SIZE / 8 would be read too roughly
  const NAMES = ['saw', 'square', 'triangle', 'sine'];

  // How loud overtone h is. Every wave rises through 0 at its start and peaks near 1.
  const STRENGTH = {
    saw: (h) => (h % 2 ? 2 : -2) / (Math.PI * h),
    square: (h) => (h % 2 ? 4 / (Math.PI * h) : 0),
    triangle: (h) => (h % 2 ? ((h % 4 === 1 ? 8 : -8) / (Math.PI * Math.PI * h * h)) : 0),
    sine: (h) => (h === 1 ? 1 : 0),
  };

  // The overtones in each table: 1, 2, 3, 4, 6, 8, 11, 16 ... MOST (half octaves, rounded).
  const COUNTS = [];
  for (let i = 0; Math.round(Math.pow(2, i / 2)) <= MOST; i++) {
    const count = Math.round(Math.pow(2, i / 2));
    if (count !== COUNTS[COUNTS.length - 1]) COUNTS.push(count);
  }

  const sines = new Float64Array(SIZE);
  for (let i = 0; i < SIZE; i++) sines[i] = Math.sin((2 * Math.PI * i) / SIZE);

  // Each table is the one before with more overtones added, so the whole set costs no more than the last.
  function tablesOf(name) {
    if (name === 'sine') {
      const only = new Float32Array(SIZE + 1);
      for (let i = 0; i <= SIZE; i++) only[i] = sines[i % SIZE];
      return COUNTS.map(() => only);
    }
    const sum = new Float64Array(SIZE);
    let h = 1;
    return COUNTS.map((count) => {
      for (; h <= count; h++) {
        const strength = STRENGTH[name](h);
        if (!strength) continue;
        for (let i = 0, at = 0; i < SIZE; i++, at = (at + h) % SIZE) sum[i] += strength * sines[at];
      }
      const table = new Float32Array(SIZE + 1);
      table.set(sum);
      table[SIZE] = sum[0];
      return table;
    });
  }

  let tables = null;

  // The tables, made the first time they are asked for: TABLES[wave][level].
  function all() {
    if (!tables) tables = Object.fromEntries(NAMES.map((name) => [name, tablesOf(name)]));
    return tables;
  }

  // Which level is safe for a tone that moves `step` table places per sample: the richest one whose
  // highest overtone stays under half the sample rate.
  function levelFor(step) {
    const most = SIZE / (2 * Math.max(step, 1e-9));
    let level = COUNTS.length - 1;
    while (level > 0 && COUNTS[level] > most) level--;
    return level;
  }

  const api = { SIZE, NAMES, COUNTS, all, levelFor };
  root.EngineWaves = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
