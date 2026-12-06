// The score: all the notes of a song, or of one pattern, in the order they are played. The page (or the one
// who renders) makes it, and the engine only reads it, so that nothing is worked out on the audio thread.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const { MOST, RANGES, number, own, listOf } = need('EngineSong', './song.js');
  const { curvesOf } = need('EngineAutomation', './automation.js');

  const PPQ = 960; // ticks in a beat
  // One note is a row of this many numbers: start and end (ticks, with the swing in them), which track (its
  // place in the song), key (in a drum kit: the pad's place), strength, slide (semitones), and the start
  // without the swing. Chance depends on the last one, so more swing does not change the sound.
  const ROW = 7;
  const START = 0, END = 1, TRACK = 2, KEY = 3, STRENGTH = 4, SLIDE = 5, WRITTEN = 6;

  const wholeOf = (value, usual, range) => Math.round(number(value, usual, range));
  const barTicks = (song) => wholeOf(song.beatsPerBar, 4, RANGES.song.beatsPerBar) * PPQ;
  const patternTicks = (song, pattern) => wholeOf(pattern.bars, 1, RANGES.song.bars) * barTicks(song);
  const timesOf = (note) => wholeOf(note.repeat, 1, [1, MOST.repeat]);
  const isTime = (x) => typeof x === 'number' && Number.isFinite(x) && x >= 0;

  // Swing: every other sixteenth comes late. 0 is straight, and 1 puts it three quarters into its eighth.
  // What lies between is stretched evenly, so notes keep their order.
  function swung(tick, swing) {
    if (!(swing > 0)) return tick;
    const pair = PPQ / 2, middle = 0.5 + Math.min(1, swing) * 0.25;
    const whole = Math.floor(tick / pair), part = tick / pair - whole;
    return (whole + (part < 0.5 ? part * 2 * middle : middle + (part - 0.5) * 2 * (1 - middle))) * pair;
  }

  // The score of `order`, a list of pattern ids (the song's own when it is left out). A note longer than
  // its pattern rings on into the next. A note that is repeated is as many short ones, one after the other.
  // Gives { rows, length, curves }: all rows in one array, by start, the length in ticks, and the automation
  // (automation.js), which has no swing.
  // Throws as soon as there turn out to be more than MOST.rows notes, or MOST.order patterns.
  function scoreOf(song, order = song.order) {
    const places = listOf(order), tracks = listOf(song.tracks);
    if (places.length > MOST.order) throw new Error('The song is too long: more than ' + MOST.order + ' patterns.');
    if (tracks.length > MOST.tracks) throw new Error('The song has more than ' + MOST.tracks + ' tracks.');
    const patterns = new Map(listOf(song.patterns).map((pattern) => [own(pattern, 'id'), pattern]));
    const played = places.map((id) => patterns.get(id)).filter(Boolean);
    const work = { looked: 0 }; // at how many notes, also those that are left out
    const perPattern = new Map(); // the rows of each pattern, from its own start
    let count = 0;
    for (const pattern of played) {
      if (!perPattern.has(pattern)) perPattern.set(pattern, rowsOf(song, pattern, work));
      count += perPattern.get(pattern).length;
      if (count > MOST.rows) throw new Error('The song has more than ' + MOST.rows + ' notes.');
    }
    const swing = number(song.swing, 0, RANGES.song.swing);
    const notes = [];
    let from = 0;
    for (const pattern of played) {
      for (const [start, end, place, key, strength, slide] of perPattern.get(pattern)) {
        notes.push([swung(from + start, swing), swung(from + end, swing), place, key, strength, slide, from + start]);
      }
      from += patternTicks(song, pattern);
    }
    // Notes that start together are in the order of their tracks and keys, however they were drawn.
    notes.sort((a, b) => a[START] - b[START] || a[TRACK] - b[TRACK] || a[KEY] - b[KEY] || a[END] - b[END]);
    // No more of a track's notes start together than its voices could play, or one block would take too long.
    let together = 0;
    const kept = notes.filter((note, i) => {
      together = i && note[START] === notes[i - 1][START] && note[TRACK] === notes[i - 1][TRACK] ? together + 1 : 1;
      return together <= MOST.together;
    });
    const rows = new Float64Array(kept.length * ROW);
    kept.forEach((note, i) => rows.set(note, i * ROW));
    const curves = curvesOf(tracks, played.map((pattern) => ({ automation: own(pattern, 'automation'), length: patternTicks(song, pattern) })));
    return { rows, length: from, curves };
  }

  // The notes and hits of one pattern as [start, end, track, key, strength, slide], repeated ones as many.
  // Gives no more than one above MOST.rows, so that a song with far too many is told apart without making
  // them, and throws when there are far too many to look at (`work` counts them over all the patterns).
  function rowsOf(song, pattern, work) {
    const out = [], length = patternTicks(song, pattern);
    for (const [place, track] of song.tracks.entries()) {
      const id = own(track, 'id'), drums = own(track, 'kind') === 'drums';
      const pads = drums ? new Map(listOf(own(own(track.instrument, 'drums'), 'pads')).map((pad, i) => [pad.id, i])) : null;
      const given = listOf(own(own(pattern, drums ? 'hits' : 'notes'), id));
      work.looked += given.length;
      if (work.looked > MOST.looked) throw new Error('The song has more than ' + MOST.looked + ' notes.');
      for (const note of given) {
        if (!note || typeof note !== 'object') continue;
        const key = drums ? pads.get(note.pad) : number(note.key, null, RANGES.note.key);
        if (key === undefined || key === null || !isTime(note.start) || !isTime(note.length) || note.start >= length) continue;
        const times = timesOf(note), each = note.length / times;
        const strength = number(note.strength, 1, RANGES.note.strength), slide = number(note.slide, 0, RANGES.note.slide);
        for (let k = 0; k < times; k++) {
          const at = note.start + k * each;
          if (at >= length) break; // what goes on past the pattern's end is not played, or it would ring into what comes next
          out.push([at, Math.min(at + each, length), place, key, strength, slide]);
          if (out.length > MOST.rows) return out;
        }
      }
    }
    return out;
  }

  // What the score reads from a track, as text: tracks that give the same make the same score. That is its id and kind,
  // the ids of its pads and effects, the types of its effects, and which settings it has for a curve to move (that one
  // is a number), but no number, name or tick box in it: a knob turned while the song plays changes how it sounds,
  // never the score, and making the score again took 20 ms for each step of the knob (review 2026-12-06, 3.2).
  // Remembered for each track, since a track is never changed.
  const KEPT = ['id', 'kind', 'type'];
  const prints = new WeakMap();
  function readOf(track) {
    if (!track || typeof track !== 'object') return String(track);
    if (!prints.has(track)) {
      prints.set(track, JSON.stringify(track, (key, value) => {
        if (typeof value === 'object' || (KEPT.includes(key) && typeof value !== 'boolean')) return value;
        return { number: 0, string: '', boolean: false }[typeof value];
      }));
    }
    return prints.get(track);
  }

  const api = { PPQ, ROW, START, END, TRACK, KEY, STRENGTH, SLIDE, WRITTEN, scoreOf, readOf, swung, barTicks, patternTicks, timesOf };
  root.EngineScore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
