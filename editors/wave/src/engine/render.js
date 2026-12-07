// Renders a song to a sound with the engine that plays it live, and warms that engine up.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const { Engine, BLOCK } = need('EngineCore', './engine.js');
  const { prepare } = need('EngineRecorded', './recorded.js');
  const { scoreOf, swung, PPQ } = need('EngineScore', './score.js');
  const { DEFAULTS: SYNTH } = need('EngineSynth', './synth.js');
  const { DEFAULTS: FORMANT } = need('EngineFormant', './formant.js');
  const { DEFAULTS: LFO } = need('EngineLfo', './lfo.js');
  const { NAMES } = need('EngineEffects', './effects.js');
  const { MOST, NO_ROOM, soundsWithRoom } = need('EngineSong', './song.js');

  const QUIET = 1e-4; // -80 dB: the song has rung out when nothing has been louder than this
  const QUIET_SECONDS = 4.5; // for this long, which is longer than any delay
  const LONGEST_TAIL = 60; // seconds
  const SHORTEST = 441; // samples, of a part where nothing is heard
  const CHUNK = 256; // blocks between two reports of how far it has got

  // Renders `song`, or only the patterns in `order`. `end` is 'ring' (the last notes and effects ring out) or
  // 'loop' (made to be repeated: the end rings on into the start, so that no seam is heard).
  // `progress` is called now and then with how much is done, 0 to 1. Gives { left, right } (Float32Array),
  // from the song's very start: what the limiter holds back is cut away. `sounds` are the recorded ones it
  // plays, [{ id, sr, chs }]. Throws when they or the song are too long to be kept in memory, before it
  // takes any.
  // With `from` (a tick, as it is written) it is only from a note there to the last that is heard, and rings out.
  // A loop with `loopFrom` (a tick, where a place in the order starts) has an intro, played once, and goes round from there: it gives
  // { left, right, loopStart }, the sample where the part that goes round starts (0 without an intro).
  function render(song, { order = song.order, rate = 44100, end = 'ring', from = null, loopFrom = 0, sounds = [], progress = () => {} } = {}) {
    const score = scoreOf(song, order);
    const engine = new Engine(rate);
    if (soundsWithRoom(sounds).length < sounds.length) throw new Error(NO_ROOM);
    engine.setSong(song);
    engine.setScore(score);
    const length = Math.round(score.length * engine.perTick);
    if (!(needed(length, rate) <= MOST.samples)) throw new Error('The song is too long to hold in memory.');
    if (length === 0) return { left: new Float32Array(0), right: new Float32Array(0) };
    for (const sound of sounds) engine.setSound(sound.id, prepare(sound));
    if (end === 'loop') return renderLoop(engine, score, length, progress, Math.max(0, Math.min(score.length, swung(loopFrom, song.swing))));
    return renderRing(engine, length, rate, progress, from === null ? null : Math.round(swung(from, song.swing) * engine.perTick));
  }

  // The most samples rendering may hold at once, in both sides: what it has (which grows by half), and the
  // copy it gives back.
  const needed = (length, rate) => 2 * 2.5 * (length + LONGEST_TAIL * rate);

  // Runs the engine for `blocks` and gives each block to `take(left, right, place)`, until it answers false.
  function run(engine, blocks, take) {
    const L = new Float64Array(BLOCK), R = new Float64Array(BLOCK);
    for (let b = 0; b < blocks; b++) {
      engine.render(L, R);
      if (take(L, R, b * BLOCK) === false) return;
    }
  }

  // The intro (to `first`, a tick) once, and then what goes round, two turns, of which the second is kept after the intro: its start
  // has the end of the first turn ringing in it. (So the first time the intro goes over into it, it is that end that rings there, not
  // the intro's: a file has one start of its loop.)
  function renderLoop(engine, score, length, progress, first) {
    const intro = Math.round(first * engine.perTick), late = engine.latency;
    const second = Math.round((2 * score.length - first) * engine.perTick) - length, all = length + second;
    const left = new Float32Array(intro + second), right = new Float32Array(intro + second);
    const blocks = Math.ceil((all + late) / BLOCK);
    engine.fitSway((score.length - first) * engine.perTick);
    engine.play(0, [first, score.length]);
    run(engine, blocks, (L, R, place) => {
      for (let i = 0; i < BLOCK; i++) {
        const at = place + i - late, to = at < intro ? at : at >= length ? intro + at - length : -1; // (the first turn is not kept)
        if (to >= 0 && to < left.length) {
          left[to] = L[i];
          right[to] = R[i];
        }
      }
      if ((place / BLOCK) % CHUNK === 0) progress(place / all);
    });
    return { left, right, loopStart: intro };
  }

  // `first` is the sample to begin at, or null for all of it. Such a part may be turned up afterwards, so it has rung out
  // later.
  function renderRing(engine, length, rate, progress, first) {
    const late = engine.latency;
    const most = Math.ceil((length + late + LONGEST_TAIL * rate) / BLOCK);
    const quiet = first === null ? QUIET : QUIET / 10;
    let left = new Float32Array(length + 10 * rate), right = new Float32Array(left.length), last = 0;
    engine.play();
    run(engine, most, (L, R, place) => {
      if (place + BLOCK > left.length) {
        left = grown(left);
        right = grown(right);
      }
      left.set(L, place);
      right.set(R, place);
      for (let i = 0; i < BLOCK; i++) if (Math.abs(L[i]) > quiet || Math.abs(R[i]) > quiet) last = place + i + 1;
      if ((place / BLOCK) % CHUNK === 0) progress(Math.min(1, place / length));
      return place < length + late || place - last < QUIET_SECONDS * rate;
    });
    const start = late + (first || 0), end = first === null ? Math.max(length + late, last) : Math.max(start + SHORTEST, last);
    return { left: left.slice(start, end), right: right.slice(start, end) };
  }

  function grown(x) {
    const more = new Float32Array(Math.ceil(x.length * 1.5));
    more.set(x);
    return more;
  }

  // Plays everything the engine can do, to nowhere. New code runs slowly until the browser has made it
  // fast: the first block took more than three times its time (measured 2026-11-29), which would be heard.
  function warmUp(rate, blocks = 400) {
    const effects = NAMES.filter((type) => type !== 'limiter').map((type, i) => ({ id: i + 1, type, on: true, settings: {} }));
    const mix = { volume: 0, pan: 0, mute: false, solo: false };
    const sound = prepare({ sr: rate, chs: [new Float32Array(4000).fill(0.1)] });
    const synth = { ...SYNTH, unison: 4, noise: 0.1, oscillators: SYNTH.oscillators.map((o) => ({ ...o, on: true })) };
    const notes = Array.from({ length: 64 }, (_, i) => ({ start: (i * PPQ) / 16, length: PPQ / 4, key: 40 + (i % 30), strength: 0.2, slide: i % 2 }));
    const song = {
      seed: 1, tempo: 120, beatsPerBar: 4, swing: 0, order: [1],
      tracks: [
        { id: 1, kind: 'synth', effects, sends: { reverb: 0.5, delay: 0.5 }, mix, instrument: { synth, formant: { ...FORMANT, mix: 0.5 }, lfo: { ...LFO, depth: 0.5, moves: ['cutoff', 'vowel'] } } },
        { id: 2, kind: 'sampler', mix, instrument: { sampler: { zones: [{ sound: 1, high: 59, loop: { on: true, start: 500, end: 3000, fade: 400 } }, { sound: 1, reverse: true }] } } },
        { id: 3, kind: 'drums', mix, instrument: { drums: { pads: ['synth', 'sound'].map((source, i) => ({
          id: i + 1, source, drive: 0.3, clip: { sound: 1 }, synth: { noise: 0.5, metal: 0.5, click: 0.5 }, drop: { amount: 12, time: 0.1 }, sends: { reverb: 0.5, delay: 0.5 },
        })) } } },
      ],
      patterns: [{ id: 1, bars: 1, notes: { 1: notes, 2: notes }, hits: { 3: notes.map((note, i) => ({ ...note, pad: 1 + (i % 2) })) } }],
      returns: { reverb: { effects, mix }, delay: { effects, mix } },
      master: { effects, mix, limiter: { on: true, ceiling: -1 } },
    };
    const engine = new Engine(rate);
    engine.setSound(1, sound);
    engine.setSong(song);
    engine.setScore(scoreOf(song));
    engine.play(0, [0, 4 * PPQ]);
    run(engine, blocks, () => {});
  }

  const api = { render, warmUp, QUIET };
  root.EngineRender = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
