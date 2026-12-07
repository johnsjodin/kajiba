// Edit: playing the sound, and previews of what a tool would do.
/* global WaveApp, Play, DSP, View */
(function () {
  'use strict';

  const App = WaveApp;
  const { $, state, setStatus, len, range, width, setView, draw, busyWith } = App;

  const PREVIEW_SECONDS = 15;

  let audioCtx = null;
  let audioBuffer = null;

  function getCtx() {
    if (!audioCtx) audioCtx = new AudioContext();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    return audioCtx;
  }

  // Everything that is heard in Edit goes through this: the listening volume (shell/listen.js).
  let output = null;
  function listenGain() {
    const ctx = getCtx();
    if (!output) {
      output = new GainNode(ctx, { gain: App.listening() });
      output.connect(ctx.destination);
    }
    return output;
  }
  App.onListen((gain) => { if (output) output.gain.setTargetAtTime(gain, audioCtx.currentTime, 0.015); });

  function playheadSample() {
    const p = state.playing;
    return p ? Play.position(p, audioCtx.currentTime - p.t0, state.doc.sr, len()) : null;
  }

  // Everything that is played is made here, so that none of it is louder than it may be.
  function bufferOf(chs, sr) {
    const buffer = getCtx().createBuffer(chs.length, Math.max(1, chs[0].length), sr);
    chs.forEach((ch, c) => buffer.copyToChannel(Play.heard(ch), c));
    return buffer;
  }

  function getAudioBuffer() {
    if (!audioBuffer) audioBuffer = bufferOf(state.doc.chs, state.doc.sr);
    return audioBuffer;
  }

  // The sound that is open has changed: what was made of it to play is old.
  function forgetBuffer() { audioBuffer = null; }
  function stop() {
    const p = state.playing;
    if (!p) return;
    state.playing = null;
    p.src.onended = null;
    try { p.src.stop(); } catch (e) { /* already stopped */ }
    App.updateUi();
    draw();
  }

  function play() {
    stop();
    if (!state.doc || !len()) return;
    const ctx = getCtx();
    const src = ctx.createBufferSource();
    src.buffer = getAudioBuffer();
    const p = Play.plan(state.sel, state.cursor, len(), state.doc.sr, $('loop').checked, state.doc.loop);
    if (p.loop) {
      src.loop = true;
      src.loopStart = p.loopStart;
      src.loopEnd = p.loopEnd;
      src.start(0, p.offset);
    } else {
      src.start(0, p.offset, p.duration);
    }
    started(src, { from: p.from, loop: p.loop, ls: p.ls, le: p.le });
  }

  // Marks src as what is playing and keeps the playhead moving while it does.
  function started(src, where) {
    const ctx = getCtx();
    src.connect(listenGain());
    src.onended = () => { if (state.playing && state.playing.src === src) stop(); };
    state.playing = Object.assign({ src, t0: ctx.currentTime }, where);
    App.updateUi();
    const tick = () => {
      if (!state.playing || state.playing.src !== src) return;
      draw();
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  // Plays channels that are not the open sound; the playhead runs from sample `from`.
  function playSound(chs, sr, from) {
    stop();
    if (!chs.length || !chs[0].length) throw new Error('nothing to play.');
    const src = getCtx().createBufferSource();
    src.buffer = bufferOf(chs, sr);
    src.start(0);
    started(src, { from, loop: false });
  }

  // Plays what an effect would make of the selection (or the whole file)
  // without changing the sound: at most the first PREVIEW_SECONDS of it.
  // fn may give a promise (Length and Pitch, on the Worker); one that is stopped plays nothing. `refuses(samples)` says
  // whether what is made of that many would be too large, and why, as Apply's check does (security review 2026-12-06-3).
  async function preview(label, fn, refuses = () => false) {
    if (!state.doc || state.busy || !len()) return;
    const { doc } = state, { sr } = doc, r = range();
    const part = Play.previewPart(r.s, r.e, sr, PREVIEW_SECONDS);
    if (refuses(part.e - part.s)) return;
    stop();
    const chs = await busyWith('Preview: ' + label, async () => {
      try {
        const made = await fn(DSP.crop(doc.chs, part.s, part.e));
        if (state.doc !== doc) throw new Error('the sound was changed meanwhile.');
        return made;
      } catch (err) {
        if (err.name === 'AbortError') setStatus('Preview: ' + label + ' cancelled.'); // as an edit says which
        else setStatus('Preview failed: ' + err.message, true);
        return null;
      }
    });
    if (!chs) return;
    try {
      playSound(chs, sr, part.s);
      setStatus('Preview: ' + label + (part.cut ? ' (the first ' + PREVIEW_SECONDS + ' seconds)' : '') + '. Nothing is changed until you apply.');
    } catch (err) {
      setStatus('Preview failed: ' + err.message, true);
    }
  }

  // Cursor back to the very start, selection cleared, view scrolled there.
  function toStart() {
    if (!state.doc) return;
    const wasPlaying = !!state.playing;
    stop();
    state.sel = null;
    state.cursor = 0;
    setView(View.clamp({ start: 0, spp: state.view.spp }, len(), width()));
    App.updateUi();
    draw();
    if (wasPlaying) play();
  }

  $('btn-to-start').addEventListener('click', toStart);

  Object.assign(App, { getCtx, listenGain, bufferOf, playheadSample, forgetBuffer, stop, play, playSound, preview, toStart });
})();
