// Renders a song to a sound with the engine that plays it live, and warms that engine up.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const { Engine, BLOCK } = need('EngineCore', './engine.js');
  const { scoreOf, PPQ } = need('EngineScore', './score.js');
  const { DEFAULTS: SYNTH } = need('EngineSynth', './synth.js');
  const { DEFAULTS: FORMANT } = need('EngineFormant', './formant.js');
  const { DEFAULTS: LFO } = need('EngineLfo', './lfo.js');
  const { NAMES } = need('EngineEffects', './effects.js');

  const QUIET = 1e-4; // -80 dB: the song has rung out when nothing has been louder than this
  const QUIET_SECONDS = 4.5; // for this long, which is longer than any delay
  const LONGEST_TAIL = 60; // seconds
  const CHUNK = 256; // blocks between two reports of how far it has got

  // Renders `song`, or only the patterns in `order`. `end` is 'ring' (the last notes and effects ring out) or
  // 'loop' (made to be repeated: the end rings on into the start, so that no seam is heard).
  // `progress` is called now and then with how much is done, 0 to 1. Gives { left, right } (Float32Array).
  function render(song, { order = song.order, rate = 44100, end = 'ring', progress = () => {} } = {}) {
    const score = scoreOf(song, order);
    const engine = new Engine(rate);
    engine.setSong(song);
    engine.setScore(score);
    const length = Math.round(score.length * engine.perTick);
    if (length === 0) return { left: new Float32Array(0), right: new Float32Array(0) };
    return end === 'loop' ? renderLoop(engine, score, length, progress) : renderRing(engine, length, rate, progress);
  }

  // Runs the engine for `blocks` and gives each block to `take(left, right, place)`, until it answers false.
  function run(engine, blocks, take) {
    const L = new Float64Array(BLOCK), R = new Float64Array(BLOCK);
    for (let b = 0; b < blocks; b++) {
      engine.render(L, R);
      if (take(L, R, b * BLOCK) === false) return;
    }
  }

  // Two turns, of which the second is kept: its start has the end of the first one ringing in it.
  function renderLoop(engine, score, length, progress) {
    const second = Math.round(2 * score.length * engine.perTick) - length;
    const left = new Float32Array(second), right = new Float32Array(second);
    const blocks = Math.ceil((length + second) / BLOCK);
    engine.play(0, [0, score.length]);
    run(engine, blocks, (L, R, place) => {
      for (let i = 0; i < BLOCK; i++) {
        const at = place + i - length;
        if (at >= 0 && at < second) {
          left[at] = L[i];
          right[at] = R[i];
        }
      }
      if ((place / BLOCK) % CHUNK === 0) progress(place / (length + second));
    });
    return { left, right };
  }

  function renderRing(engine, length, rate, progress) {
    const most = Math.ceil((length + LONGEST_TAIL * rate) / BLOCK);
    let left = new Float32Array(length + 10 * rate), right = new Float32Array(left.length), last = 0;
    engine.play();
    run(engine, most, (L, R, place) => {
      if (place + BLOCK > left.length) {
        left = grown(left);
        right = grown(right);
      }
      left.set(L, place);
      right.set(R, place);
      for (let i = 0; i < BLOCK; i++) if (Math.abs(L[i]) > QUIET || Math.abs(R[i]) > QUIET) last = place + i + 1;
      if ((place / BLOCK) % CHUNK === 0) progress(Math.min(1, place / length));
      return place < length || place - last < QUIET_SECONDS * rate;
    });
    const end = Math.max(length, last);
    return { left: left.slice(0, end), right: right.slice(0, end) };
  }

  function grown(x) {
    const more = new Float32Array(Math.ceil(x.length * 1.5));
    more.set(x);
    return more;
  }

  // Plays everything the engine can do, to nowhere. New code runs slowly until the browser has made it
  // fast: the first block took more than three times its time (measured 2026-11-29), which would be heard.
  function warmUp(rate, blocks = 400) {
    const effects = NAMES.filter((type) => type !== 'limiter').map((type, id) => ({ id, type, on: true, settings: {} }));
    const mix = { volume: 0, pan: 0, mute: false, solo: false };
    const synth = { ...SYNTH, unison: 4, noise: 0.1, oscillators: SYNTH.oscillators.map((o) => ({ ...o, on: true })) };
    const song = {
      seed: 1, tempo: 120, beatsPerBar: 4, swing: 0, order: [1],
      tracks: [{ id: 1, kind: 'synth', effects, sends: { reverb: 0.5, delay: 0.5 }, mix, instrument: { synth, formant: { ...FORMANT, mix: 0.5 }, lfo: { ...LFO, depth: 0.5, moves: ['cutoff', 'vowel'] } } }],
      patterns: [{ id: 1, bars: 1, hits: {}, notes: { 1: Array.from({ length: 64 }, (_, i) => ({ start: (i * PPQ) / 16, length: PPQ / 4, key: 40 + (i % 30), strength: 0.2, slide: i % 2 })) } }],
      returns: { reverb: { effects, mix }, delay: { effects, mix } },
      master: { effects, mix, limiter: { on: true, ceiling: -1 } },
    };
    const engine = new Engine(rate);
    engine.setSong(song);
    engine.setScore(scoreOf(song));
    engine.play(0, [0, 4 * PPQ]);
    run(engine, blocks, () => {});
  }

  const api = { render, warmUp, QUIET };
  root.EngineRender = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
