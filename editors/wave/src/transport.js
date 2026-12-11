// Where in the song one hears that it is, which is not where the engine has got to: what it works out is
// heard a little later. The playhead and what is recorded both go by this. No browser APIs.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const { PPQ } = need('EngineScore', './engine/score.js');
  const { patternTicks } = need('WaveSong', './song.js');

  const samplesPerTick = (tempo, rate) => (rate * 60) / (tempo * PPQ);

  // The tick that is heard at `frame`, from the engine's last word (`at`: at sample `frame` it is at
  // `tick`). In a loop ([from, to]) it goes round: what is heard may still be the end of the turn before
  // the one the engine is in.
  function tickAt(at, frame, perTick, loop) {
    const tick = at.tick + (frame - at.frame) / perTick;
    if (!loop || tick >= loop[0] && tick < loop[1]) return tick;
    const length = loop[1] - loop[0];
    // Before the loop's start it may be the count-in, or a start before the loop, where it has not gone round.
    if (tick < loop[0] && !at.round) return tick;
    return loop[0] + ((((tick - loop[0]) % length) + length) % length);
  }

  // The tick that is heard at `frame` while it plays from `first` (where it starts, less the count-in), from
  // the engine's last word (`report`, or null before it has said anything). Until it has gone round a loop,
  // what is heard before `first` is still the silence before the start. After that, a loop starts at its start.
  function heardTick(first, report, frame, perTick, loop) {
    if (!report) return first;
    const tick = tickAt(report, frame, perTick, loop);
    return report.round ? tick : Math.max(first, tick);
  }

  // The sample that is heard now: the context's time, less what the browser says the sound takes to come
  // out and what John has added for headphones it does not know enough about (both in seconds).
  const heardFrame = (time, latency, extra, rate) => (time - latency - extra) * rate;

  // Where a tick of the whole song is: { place (in the order), pattern (its id), tick (in the pattern) }.
  // Past the end it is the end of the last one. Null when the song has nothing in it.
  function placeOf(order, lengthOf, tick) {
    if (!order.length) return null;
    let from = 0;
    for (let place = 0; place < order.length; place++) {
      const length = lengthOf(order[place]);
      if (tick < from + length || place === order.length - 1) return { place, pattern: order[place], tick: Math.max(0, Math.min(length, tick - from)) };
      from += length;
    }
    return null;
  }

  // The tick of the whole song where one place in its order starts.
  function startOf(order, lengthOf, place) {
    let from = 0;
    for (let i = 0; i < place && i < order.length; i++) from += lengthOf(order[i]);
    return from;
  }

  // What Play plays from where one is (`at`, compose.js): { whole, order, lengths (of the patterns, by their
  // id), loop, from }. With `loop` the chosen pattern goes round and round. Otherwise the song plays from
  // the chosen place, or from its start when the chosen pattern is not in it, and goes round from its `loopFrom`
  // as a game plays it (John, 2026-12-06: "Ja, som spelet"). With nothing in the song, the pattern plays once.
  function planOf(song, at, loop) {
    const whole = !loop && song.order.length > 0, order = whole ? song.order : [at.pattern];
    const lengths = new Map(song.patterns.map((p) => [p.id, patternTicks(song, p)])), lengthOf = (id) => lengths.get(id);
    const before = whole && at.place !== null ? startOf(order, lengthOf, at.place) : 0;
    const round = song.loopFrom !== null ? [startOf(order, lengthOf, song.loopFrom), startOf(order, lengthOf, order.length)] : null;
    return { whole, order, lengths, loop: loop ? [0, lengths.get(at.pattern)] : round, from: whole && at.place === null ? 0 : before + at.tick };
  }

  // ---- recording

  const EARLY = PPQ / 4; // how much too early a first note may be, without steps to go by

  // Whether a note that starts at a tick is recorded: not in the count-in (before 0), but a first note is
  // often played a little too early.
  const isRecorded = (tick, step) => tick >= -(step ? step / 2 : EARLY);

  // A note that was heard from a tick and `held` as many, in a pattern of this length. `step` moves its
  // start to the nearest one (0 does not); a start nearest to the end is the start of the next turn.
  function recorded({ key, strength, from, held, length, step }) {
    let start = step ? Math.round(from / step) * step : Math.round(from);
    if (start >= length) start = 0;
    return { start: Math.max(0, start), length: Math.min(length, Math.max(step ? Math.min(step, PPQ / 16) : 1, Math.round(held))), key, strength };
  }

  // What a recording did, for the status line. `some` says how many notes (or hits) they are.
  function takenText(added, removed, some) {
    if (!removed) return added ? 'Recorded ' + some(added) : 'Nothing was recorded';
    return (added ? 'Recorded ' + some(added) + ' and removed ' + some(removed) : 'Removed ' + some(removed) + ' and recorded none') + '. Undo takes it back (Ctrl+Z)';
  }

  // Whether a start was passed as what is heard went from one tick to another, round the loop of `length` or not. Used
  // to record over what was there. Back by less than half the loop is not a round but the engine's reports disagreeing
  // (by a fraction of a tick, several at once after the page has stood still), and passes nothing.
  function passed(start, from, to, length) {
    if (to >= from) return start >= from && start < to;
    return from - to > length / 2 && (start >= from || start < to);
  }

  const api = { samplesPerTick, tickAt, heardTick, heardFrame, placeOf, startOf, planOf, isRecorded, recorded, takenText, passed };
  root.WaveTransport = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
