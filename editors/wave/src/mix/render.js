// Render, in Mix: the song or a pattern becomes a new sound, or one for each track. And what Compose, Sound and Mix say when the
// page is updated. The rules are in rendering.js.
/* global WaveApp, WaveProject, WaveParts, WaveRendering, WaveLoopFit, WaveSong, WaveSounds, Clock, EngineHost */
(function () {
  'use strict';

  const App = WaveApp;
  const { $, state, project, setStatus, write, titled, arrows, press, closeMenus, setDoc, song, at, pattern, changeSong, keepChange, stopSong, endTake, runJob, isWorking, stopJob } = App;

  const button = $('btn-render');

  // What is chosen: { pattern (its id, or null for the whole song), end, each }. It is not in the song.
  const choices = { what: 'song', end: 'ring', as: 'mix' };
  const chosen = () => ({ pattern: whatNow() === 'pattern' ? at().pattern : null, end: choices.end, each: choices.as === 'tracks' });
  const whatNow = () => (song().order.length ? choices.what : 'pattern'); // an empty song has nothing but its patterns
  const ROWS = { what: { song: 'render-song', pattern: 'render-pattern' }, end: { ring: 'render-ring', loop: 'render-loop' }, as: { mix: 'render-mix', tracks: 'render-tracks' } };
  for (const [row, buttons] of Object.entries(ROWS)) {
    arrows($('render-' + row), 'button');
    for (const [value, id] of Object.entries(buttons)) {
      $(id).addEventListener('click', () => {
        choices[row] = value;
        App.showCompose();
      });
    }
  }

  async function render() {
    if ((App.isRendering() && stopJob()) || state.busy || !App.takeTyped()) return; // it says why
    App.finish();
    endTake();
    keepChange();
    stopSong();
    const { end, ...options } = chosen(), { work } = state;
    const base = options.pattern === null ? project() || 'Song' : pattern().name;
    const jobs = WaveRendering.jobsOf(song(), base, options), nameOf = ({ name }) => WaveProject.stem(name + '.wav') + '.wav';
    const what = options.each ? jobs.length + (jobs.length === 1 ? ' sound' : ' sounds') : nameOf({ name: base });
    const refusal = !jobs.length ? 'no track is heard.' : WaveSounds.refusal(work, jobs.length, WaveRendering.bytesOf(song(), options));
    if (refusal) {
      setStatus('Render failed: ' + refusal, true);
      return;
    }
    const soundsOf = (s) => WaveParts.played(s, work.sounds).map(({ id, doc }) => ({ id, ...doc }));
    await runJob({ begins: 'Rendering ' + what + '...', failed: 'Render failed', stopped: 'Render cancelled', then: () => document.querySelector('#tabs [aria-selected="true"]') }, async (renders) => {
      const made = [];
      for (const [i, one] of jobs.entries()) {
        made.push(await renders(one.song, { order: one.order, end, loopFrom: one.loopFrom, sounds: soundsOf(one.song) }, 'Rendering ' + nameOf(one) + (jobs.length > 1 ? ' (' + (i + 1) + ' of ' + jobs.length + ')' : '')));
        const left = WaveSounds.refusal(work, jobs.length, WaveRendering.bytesWhen(made, jobs.length));
        if (left) throw new Error(left); // it rings out longer than was counted on
      }
      if (!made[0].left.length) throw new Error('the song is empty.');
      return () => {
        const all = WaveRendering.together(made);
        // A loop has its loop points: it goes round from where its intro ends, or from its start (docs/wave-loop.md).
        const loopOf = (one) => (end === 'loop' ? { start: one.loopStart } : null);
        const added = all.map((one, i) => setDoc([one.left, one.right], EngineHost.RATE, nameOf(jobs[i]), { show: i === all.length - 1, loop: loopOf(one) }));
        const names = added.map(({ name }) => name), over = WaveRendering.overText(names, all), loop = loopOf(all[0]);
        // All of them have the song's order, so their loop points start at the same place.
        const points = WaveRendering.loopText(loop && loop.start);
        closeMenus();
        return 'Rendered ' + WaveSong.fewNames(names) + (points && ', ' + points) + (over && '. ' + over);
      };
    });
  }

  button.addEventListener('click', render);

  // What Export does when it is the song one works on: in Mix it renders it, and elsewhere it goes there first.
  function exportSong() {
    if (state.mode === 'mix') {
      render();
      return;
    }
    App.setMode('mix');
    App.showNow();
    button.focus();
    setStatus('Only sounds are exported. Render makes the song one, and opens it in Edit.');
  }
  $('btn-to-render').addEventListener('click', exportSong);

  // With Loop: what swings in its own time and can click at the seam (loopfit.js), what Render says of it, and whether Fit to
  // loop has a pace for any of it.
  function seamOf(options) {
    if (options.end !== 'loop') return { list: [], note: null, fixable: false };
    const loop = WaveLoopFit.loopOf(song(), options.pattern), list = WaveLoopFit.misfits(song(), loop, options);
    return { loop, list, note: WaveLoopFit.noteOf(song(), loop, list), fixable: list.some((one) => WaveLoopFit.paceOf(song(), loop, one).to !== null) };
  }

  $('btn-fit-loop').addEventListener('click', () => {
    const { loop, list, fixable } = seamOf(chosen());
    if (!fixable || state.busy) return;
    const said = WaveLoopFit.fitText(song(), loop, list);
    if (!changeSong('Fit to loop', (s) => WaveLoopFit.fitted(s, loop, list))) return;
    setStatus('Fit to loop: ' + said + '. Undo puts them back (Ctrl+Z)');
    // The keyboard goes to Render when the button has hidden itself (UX review 2026-12-08, L5).
    if (App.usedMouse()) return;
    App.showNow();
    App.giveFocus(button);
  });

  // The panel in Mix.
  function showRender() {
    const options = chosen(), now = { what: whatNow(), end: choices.end, as: choices.as };
    for (const [row, buttons] of Object.entries(ROWS)) for (const [value, id] of Object.entries(buttons)) press($(id), value === now[row]);
    $('render-song').disabled = !song().order.length;
    const { each } = options, count = WaveRendering.jobsOf(song(), '', options).length;
    const length = Clock.format(WaveRendering.lengthOf(song(), options.pattern), WaveRendering.RATE) + (options.end === 'ring' ? ', and then it rings out' : '');
    const size = length + (each ? ', ' + count + (count === 1 ? ' sound' : ' sounds') + ' without Master' : '') + '.';
    const stale = song().tracks.filter(App.isStale).map((track) => track.name), seam = seamOf(options);
    const { short, whole } = WaveRendering.noteOf(song(), options, WaveParts.missingInSong(song(), state.work.sounds), stale, seam.note);
    write($('render-size'), size);
    write($('render-note'), short);
    titled($('render-note'), whole);
    $('btn-fit-loop').hidden = !seam.fixable;
    titled($('render-song'), song().order.length ? 'The whole song' : 'There is nothing in the song yet. Add patterns to it in Compose');
  }

  // Part of updateUi(): the buttons that play are there in every mode.
  function updateCompose() {
    const job = isWorking(), rendering = App.isRendering();
    // It says Cancel only for what it stops: a render, not Length or Pitch in Edit (UX review 2026-12-06-3, L6).
    write(button, rendering ? 'Cancel' : 'Render and open in Edit');
    button.classList.toggle('stops', rendering);
    titled(button, rendering ? 'Stop the render. Nothing is changed (Escape)' : 'Make the sound, and show it in Edit (Ctrl+Shift+E)');
    button.disabled = state.busy && !rendering;
    // Neither the song nor the sound can be changed meanwhile, so nothing looks as if it could: Edit's panels and its
    // sound too, where what was typed or dragged meanwhile was lost (UX review 2026-12-06-3, M1).
    document.body.classList.toggle('rendering', App.isShown());
    $('btn-stop-job').hidden = !App.showsCancel() || (rendering && state.mode === 'mix'); // there Render says Cancel
    for (const part of [$('song-lists'), $('lane-area'), $('instrument'), $('mix-tracks'), $('mix-ends'), $('effect-panel'), $('render-choices'), $('edit'), $('stage'), $('tools'), ...document.querySelectorAll('#modebar .tools')]) part.inert = job;
    for (const id of ['song-beats', 'song-key', 'song-scale', 'extra-delay', 'count-in', 'quantize']) $(id).disabled = job;
    for (const id of ['btn-song-play', 'btn-song-loop', 'btn-to-render', 'btn-fit-loop', ...Object.keys(WaveSong.KINDS).map((kind) => 'btn-add-' + kind), 'btn-pattern-add', 'btn-pattern-copy', 'btn-order-add']) $(id).disabled = state.busy;
    for (const id of ['btn-song-play', 'btn-song-loop']) $(id).hidden = !App.canPlay() && !App.isPlaying();
    App.showCompose();
  }

  Object.assign(App, { updateCompose, exportSong, showRender });
})();
