// What can be done with the notes of one track in one pattern. A note is { start, length, key, strength } in
// ticks, and may have slide and repeat. Nothing is changed in place. The chosen notes are a list of places
// in the list of notes, and each change gives { notes, chosen }: the new notes, and where the same ones
// are in them. No browser APIs.
(function (root) {
  'use strict';

  const KEYS = [0, 127], WEAKEST = 0.05;
  const USUAL = 0.8; // the strength of a note that is drawn or played on the keyboard
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
  const endOf = (note) => note.start + note.length;

  // The place of the note that is drawn on top at this time and key, or -1.
  function at(notes, tick, key) {
    for (let i = notes.length - 1; i >= 0; i--) {
      if (notes[i].key === key && tick >= notes[i].start && tick < endOf(notes[i])) return i;
    }
    return -1;
  }

  // The note under the pointer, or -1. `keys` are the ones that are there, the one on top first: a white
  // key's notes go on under its black neighbours.
  function hit(notes, tick, keys) {
    for (const key of keys) {
      const i = at(notes, tick, key);
      if (i >= 0) return i;
    }
    return -1;
  }

  // The notes with any part of them between two times and two keys (both keys are in it).
  function within(notes, fromTick, toTick, lowKey, highKey) {
    const out = [];
    notes.forEach((note, i) => { if (note.start < toTick && endOf(note) > fromTick && note.key >= lowKey && note.key <= highKey) out.push(i); });
    return out;
  }

  function add(notes, note) { return { notes: [...notes, note], chosen: [notes.length] }; }

  // A note, and when `apart` (ticks) is more than 0, copies of it that far apart up to `end`, the pattern's: a drum kit's
  // hits every few rows. No copy goes where one on the same key starts already. The new ones are chosen.
  function fill(notes, note, apart, end) {
    if (!(apart > 0)) return add(notes, note);
    const added = [note];
    for (let start = note.start + apart; start < end; start += apart) {
      if (!notes.some((one) => one.key === note.key && one.start === start)) added.push({ ...note, start });
    }
    return { notes: [...notes, ...added], chosen: added.map((_, i) => notes.length + i) };
  }

  function remove(notes, chosen) {
    const gone = new Set(chosen);
    return { notes: notes.filter((_, i) => !gone.has(i)), chosen: [] };
  }

  const each = (notes, chosen, change) => {
    const mine = new Set(chosen);
    return { notes: notes.map((note, i) => (mine.has(i) ? { ...note, ...change(note) } : note)), chosen: chosen.slice() };
  };

  // Moves the chosen notes in time and pitch, all as far: the one that comes to an edge first stops them all,
  // so that what they are together is kept. A note must start before `length`, the pattern's, and `top` is
  // the highest key there is.
  function move(notes, chosen, ticks, keys, length, top = KEYS[1]) {
    if (!chosen.length) return { notes, chosen };
    const mine = chosen.map((i) => notes[i]);
    const starts = mine.map((note) => note.start), pitches = mine.map((note) => note.key);
    const lowest = -Math.min(...starts), latest = Math.max(lowest, length - 1 - Math.max(...starts));
    const time = clamp(ticks, lowest, latest), pitch = clamp(keys, KEYS[0] - Math.min(...pitches), top - Math.max(...pitches));
    return each(notes, chosen, (note) => ({ start: note.start + time, key: note.key + pitch }));
  }

  // Makes the chosen notes longer or shorter by as much, but none shorter than `shortest` (or than it is).
  function stretch(notes, chosen, ticks, shortest, longest = Infinity) {
    return each(notes, chosen, (note) => ({ length: clamp(note.length + ticks, Math.min(shortest, note.length), Math.max(longest, note.length)) }));
  }

  // Changes their strength by as much, with none silent.
  function stronger(notes, chosen, by) {
    return each(notes, chosen, (note) => ({ strength: clamp(note.strength + by, WEAKEST, 1) }));
  }

  // Sets strength, slide or repeat for all the chosen ones. A slide of 0 and a repeat of 1 are not kept.
  function set(notes, chosen, values) {
    const out = each(notes, chosen, () => values);
    out.notes = out.notes.map((note, i) => {
      if (!chosen.includes(i)) return note;
      const { slide, repeat, ...rest } = note;
      return { ...rest, ...(slide ? { slide } : {}), ...(repeat > 1 ? { repeat } : {}) };
    });
    return out;
  }

  // Moves the starts to the nearest step. The lengths are kept, and nothing is moved out of the pattern.
  function quantize(notes, chosen, step, length) {
    const last = Math.max(0, Math.ceil(length / step) - 1) * step;
    return each(notes, chosen, (note) => ({ start: Math.min(last, Math.round(note.start / step) * step) }));
  }

  // The chosen notes for the clipboard, from the first one's start.
  function copy(notes, chosen) {
    const mine = chosen.map((i) => notes[i]), first = Math.min(...mine.map((note) => note.start));
    return mine.map((note) => ({ ...note, start: note.start - first }));
  }

  // Puts copied notes in from a time. Those that would start after the pattern's end are left out.
  function paste(notes, copied, tick, length) {
    const put = copied.map((note) => ({ ...note, start: note.start + tick })).filter((note) => note.start < length);
    return { notes: [...notes, ...put], chosen: put.map((_, i) => notes.length + i) };
  }

  // Copies the chosen notes to right after themselves: as far on as they take, rounded up to whole steps.
  function duplicate(notes, chosen, step, length) {
    if (!chosen.length) return { notes, chosen };
    const mine = chosen.map((i) => notes[i]), first = Math.min(...mine.map((note) => note.start));
    const span = Math.max(step, Math.ceil((Math.max(...mine.map(endOf)) - first) / step - 1e-9) * step);
    return paste(notes, copy(notes, chosen), first + span, length);
  }

  // Hits as they are drawn and pointed at: each in one row, whichever rows there are, since a hit has no length.
  // But one that is repeated is as long as its repeats take. They are in the same order.
  const rows = new WeakMap(); // a list to { step, shown }
  function asHits(notes, step) {
    const known = rows.get(notes);
    if (known && known.step === step) return known.shown;
    const shown = notes.map((note) => (note.repeat > 1 || note.length === step ? note : { ...note, length: step }));
    rows.set(notes, { step, shown });
    return shown;
  }

  const SAME = ['start', 'length', 'key', 'strength', 'slide', 'repeat'];

  // Whether two lists have the same notes in the same order, so that nothing has been done.
  function same(a, b) {
    return a === b || (a.length === b.length && a.every((note, i) => note === b[i] || SAME.every((what) => note[what] === b[i][what])));
  }

  // The lowest and the highest key, or null when there are no notes.
  function reach(notes) {
    if (!notes.length) return null;
    let low = Infinity, high = -Infinity;
    for (const { key } of notes) { low = Math.min(low, key); high = Math.max(high, key); }
    return [low, high];
  }

  // Where a click or a drag puts something: the start of the step it is in, or with `free` right there.
  const floorTo = (tick, step, free) => Math.max(0, free ? Math.round(tick) : Math.floor(tick / step + 1e-9) * step);
  const roundTo = (tick, step, free) => (free ? Math.round(tick) : Math.round(tick / step) * step);

  const api = { WEAKEST, USUAL, at, hit, within, add, fill, remove, move, stretch, stronger, set, quantize, copy, paste, duplicate, asHits, same, reach, floorTo, roundTo, endOf };
  root.WaveNotes = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
