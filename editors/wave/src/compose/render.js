// Render: the song, or a pattern, becomes a new sound. And what Compose says when the page is updated.
/* global WaveApp, WaveProject, WaveParts, WaveSong, EngineHost */
(function () {
  'use strict';

  const App = WaveApp;
  const { $, state, project, setStatus, closeMenus, setDoc, song, at, pattern, keepChange, stopSong, endTake } = App;

  const button = $('btn-render');
  let job = null; // a render that is going on (engine/host.js)

  async function render() {
    if (job) {
      job.stop();
      return;
    }
    if (state.busy) return;
    endTake();
    keepChange();
    stopSong();
    const whole = $('render-what').value === 'song';
    const name = WaveProject.stem((whole ? project() || 'Song' : pattern().name) + '.wav') + '.wav';
    state.busy = true;
    const mine = job = EngineHost.render(song(), { order: whole ? song().order : [at().pattern], end: $('render-end').value, sounds: WaveParts.played(song(), state.work.sounds).map(({ id, doc }) => ({ id, ...doc })) },
      (done) => { if (job === mine) setStatus('Rendering ' + name + ': ' + Math.round(done * 100) + ' %. Press ' + (state.mode === 'compose' ? 'Cancel or ' : '') + 'Escape to stop.'); });
    App.updateUi();
    setStatus('Rendering ' + name + '...');
    let text, failed = false;
    try {
      const { left, right } = await job.done;
      state.busy = false;
      if (!left.length) throw new Error('the song is empty.');
      text = 'Rendered ' + setDoc([left, right], EngineHost.RATE, name).name;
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

  // Stops a render. Gives whether there was one.
  function cancelRender() {
    if (!job) return false;
    job.stop();
    return true;
  }

  // Part of updateUi(): the buttons that play are there in every mode.
  function updateCompose() {
    button.textContent = job ? 'Cancel' : 'Render';
    button.disabled = state.busy && !job;
    // The song cannot be changed meanwhile, so nothing looks as if it could.
    document.body.classList.toggle('rendering', !!job);
    for (const part of [$('song-lists'), $('lane-area'), $('instrument'), ...document.querySelectorAll('#modebar .tools')]) part.inert = !!job;
    for (const id of ['song-beats', 'extra-delay', 'render-what', 'render-end']) $(id).disabled = !!job;
    for (const id of ['btn-song-play', 'btn-song-loop', ...Object.keys(WaveSong.KINDS).map((kind) => 'btn-add-' + kind), 'btn-pattern-add', 'btn-pattern-copy', 'btn-order-add']) $(id).disabled = state.busy;
    for (const id of ['btn-song-play', 'btn-song-loop']) $(id).hidden = !App.canPlay() && !App.isPlaying();
    App.showCompose();
  }

  Object.assign(App, { updateCompose, cancelRender });
})();
