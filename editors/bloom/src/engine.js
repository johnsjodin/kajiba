// What Bloom says about its engine, ComfyUI (main/engine.js), in the header: a word or two, a hover text with the rest, and the
// look of its dot (steady when ready, beating while it starts, none when it cannot run). No browser APIs; runs in the page and in
// node tests (tests/engine.test.js).
(function (root) {
  'use strict';

  // s: { state, message, version, port, ours, seconds }, as the main process sends it. Null: nothing to show (a test app).
  function describe(s) {
    const state = s && s.state;
    if (state === 'ready') {
      const how = s.ours ? 'started by Bloom' + (s.seconds ? ' in ' + s.seconds + ' s' : '') : 'already running';
      return { text: 'ComfyUI ready', look: 'ready', title: 'ComfyUI ' + (s.version || '') + ', ' + how + ', on port ' + s.port + '. It loads a model at the first picture, and lets go of it when you leave Bloom' };
    }
    if (state === 'starting') return { text: 'Starting ComfyUI', look: 'starting', title: 'Bloom starts ComfyUI, its engine, when Bloom opens. It is ready in about 18 seconds' };
    if (state === 'missing') return { text: 'ComfyUI not found', look: 'off', title: s.message || 'ComfyUI was not found' };
    // Start again beside it tries once more (uicheck 2026-12-09, L11; John: "Ja, starta om").
    if (state === 'failed') return { text: 'ComfyUI stopped', look: 'off', title: (s.message || 'ComfyUI stopped.') + ' Start again beside it tries once more', again: true };
    if (state === 'idle') return { text: 'ComfyUI not started', look: 'off', title: 'ComfyUI starts when Bloom opens' };
    return null;
  }

  const api = { describe };
  root.BloomEngine = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
