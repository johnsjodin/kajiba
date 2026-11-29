// Render, in Mix: the song or a pattern becomes a new sound, or one for each track. And what Compose, Sound and Mix say when the
// page is updated. The rules are in rendering.js.
/* global WaveApp, WaveProject, WaveParts, WaveRendering, WaveSong, WaveSounds, Clock, EngineHost */
(function () {
  'use strict';

  const App = WaveApp;
  const { $, state, project, setStatus, write, titled, arrows, press, closeMenus, setDoc, song, at, pattern, keepChange, stopSong, endTake } = App;

  const button = $('btn-render');
  let job = null; // a render that is going on: { stop (ends what it is at), stopped }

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
    if (job) {
      job.stopped = true;
      job.stop();
      return;
    }
    if (state.busy) return;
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
    const mine = job = { stop: () => {}, stopped: false }, made = [];
    state.busy = true;
    App.updateUi();
    setStatus('Rendering ' + what + '...');
    let text, failed = false;
    try {
      for (const [i, one] of jobs.entries()) {
        const said = (done) => {
          if (job !== mine) return;
          setStatus('Rendering ' + nameOf(one) + (jobs.length > 1 ? ' (' + (i + 1) + ' of ' + jobs.length + ')' : '') + ': ' + Math.round(done * 100) + ' %. Press ' + (state.mode === 'mix' ? 'Cancel or ' : '') + 'Escape to stop.');
        };
        const { done, stop } = EngineHost.render(one.song, { order: one.order, end, sounds: soundsOf(one.song) }, said);
        mine.stop = stop;
        if (mine.stopped) stop();
        made.push(await done);
        const left = WaveSounds.refusal(work, jobs.length, WaveRendering.bytesWhen(made, jobs.length));
        if (left) throw new Error(left); // it rings out longer than was counted on
      }
      state.busy = false;
      if (!made[0].left.length) throw new Error('the song is empty.');
      const all = WaveRendering.together(made);
      const added = all.map((one, i) => setDoc([one.left, one.right], EngineHost.RATE, nameOf(jobs[i]), { show: i === all.length - 1 }));
      const names = added.map(({ name }) => name), over = WaveRendering.overText(names, all);
      text = 'Rendered ' + WaveSong.fewNames(names) + (over && '. ' + over);
      closeMenus();
    } catch (err) {
      failed = err.name !== 'AbortError';
      text = failed ? 'Render failed: ' + err.message : 'Render cancelled';
    }
    job = null;
    state.busy = false;
    App.updateUi();
    setStatus(text, failed);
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

  // Stops a render. Gives whether there was one.
  function cancelRender() {
    if (!job) return false;
    job.stopped = true;
    job.stop();
    return true;
  }

  // The panel in Mix.
  function showRender() {
    const options = chosen(), now = { what: whatNow(), end: choices.end, as: choices.as };
    for (const [row, buttons] of Object.entries(ROWS)) for (const [value, id] of Object.entries(buttons)) press($(id), value === now[row]);
    $('render-song').disabled = !song().order.length;
    const { each } = options, count = WaveRendering.jobsOf(song(), '', options).length;
    const length = Clock.format(WaveRendering.lengthOf(song(), options.pattern), WaveRendering.RATE) + (options.end === 'ring' ? ', and then it rings out' : '');
    const size = length + (each ? ', ' + count + (count === 1 ? ' sound' : ' sounds') + ' without Master' : '') + '.';
    const { short, whole } = WaveRendering.noteOf(song(), options, WaveParts.missingInSong(song(), state.work.sounds));
    write($('render-size'), size);
    write($('render-note'), short);
    titled($('render-note'), whole);
    titled($('render-song'), song().order.length ? 'The whole song' : 'There is nothing in the song yet. Add patterns to it in Compose');
  }

  // Part of updateUi(): the buttons that play are there in every mode.
  function updateCompose() {
    write(button, job ? 'Cancel' : 'Render and open in Edit');
    button.disabled = state.busy && !job;
    // The song cannot be changed meanwhile, so nothing looks as if it could.
    document.body.classList.toggle('rendering', !!job);
    for (const part of [$('song-lists'), $('lane-area'), $('instrument'), $('mix-tracks'), $('mix-ends'), $('effect-panel'), $('render-choices'), ...document.querySelectorAll('#modebar .tools')]) part.inert = !!job;
    for (const id of ['song-beats', 'extra-delay']) $(id).disabled = !!job;
    for (const id of ['btn-song-play', 'btn-song-loop', 'btn-to-render', ...Object.keys(WaveSong.KINDS).map((kind) => 'btn-add-' + kind), 'btn-pattern-add', 'btn-pattern-copy', 'btn-order-add']) $(id).disabled = state.busy;
    for (const id of ['btn-song-play', 'btn-song-loop']) $(id).hidden = !App.canPlay() && !App.isPlaying();
    App.showCompose();
  }

  Object.assign(App, { updateCompose, cancelRender, exportSong, showRender });
})();
