// What Bloom and Cut say about their engine, ComfyUI (main/engine.js), in the header: a word or two, a hover text with the rest, and
// the look of its dot (steady when ready, beating while it starts, none when it cannot run); and the timer beside a job's progress.
// No browser APIs; runs in the pages and in node tests (tests/engine-words.test.js).
(function (root) {
  'use strict';

  // s: { state, message, version, port, ours, seconds }, as the main process sends it. `editor`: whose header it is; Bloom starts
  // ComfyUI when it opens, Cut when Create is shown. Null: nothing to show (a test app).
  function describe(s, editor = 'Bloom') {
    const opens = editor === 'Bloom' ? 'Bloom opens' : 'Create is shown', makes = editor === 'Bloom' ? 'at the first picture' : 'for each clip';
    const state = s && s.state;
    if (state === 'ready') {
      const how = s.ours ? 'started by ' + editor + (s.seconds ? ' in ' + s.seconds + ' s' : '') : 'already running';
      return { text: 'ComfyUI ready', look: 'ready', title: 'ComfyUI ' + (s.version || '') + ', ' + how + ', on port ' + s.port + '. It loads its models ' + makes + ', and lets go of them when you leave ' + editor };
    }
    if (state === 'starting') return { text: 'Starting ComfyUI', look: 'starting', title: editor + ' starts ComfyUI, its engine, when ' + opens + '. It is ready in about 18 seconds' };
    if (state === 'missing') return { text: 'ComfyUI not found', look: 'off', title: s.message || 'ComfyUI was not found' };
    // Start again beside it tries once more (uicheck 2026-12-09, L11; John: "Ja, starta om").
    if (state === 'failed') return { text: 'ComfyUI stopped', look: 'off', title: (s.message || 'ComfyUI stopped.') + ' Start again beside it tries once more', again: true };
    if (state === 'idle') return { text: 'ComfyUI not started', look: 'off', title: 'ComfyUI starts when ' + opens };
    return null;
  }

  // The timer beside a job's progress (John, 2026-12-09: "Kanske en timer också"): m:ss.
  function clock(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }
  // Its line: the time since Generate, and the time left when it is known, rounded up.
  const timeLine = (elapsed, left) => clock(elapsed) + (left === null ? '' : ', about ' + clock(Math.ceil(left / 1000) * 1000) + ' left');

  const api = { describe, clock, timeLine };
  root.KajibaEngine = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
