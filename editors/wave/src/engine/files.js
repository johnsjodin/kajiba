// The engine's files, each after the ones it uses. The AudioWorklet, the Worker and the page load them in
// this order; none of them can look for files by itself (tests/engine/files.test.js).
(function (root) {
  'use strict';

  const CORE = ['random.js', 'waves.js', 'envelope.js', 'filters.js', 'voices.js', 'synth.js', 'recorded.js', 'sampler.js', 'drums.js', 'formant.js', 'lfo.js', 'effects.js', 'song.js', 'automation.js', 'score.js', 'strip.js', 'click.js', 'engine.js', 'render.js'];

  const api = { CORE };
  root.EngineFiles = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
