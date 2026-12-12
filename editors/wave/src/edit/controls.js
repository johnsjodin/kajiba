// Edit: which controls can be used, and what the page says about the sound.
/* global WaveApp, Clock, KajibaProject, WaveLoudness, WaveSounds */
(function () {
  'use strict';

  const App = WaveApp;
  const { $, state, pieces, len, canvas, canUndo, canRedo, canSave } = App;

  const DROP_HINT = $('drop-hint').textContent;
  const OGG_TITLES = { 'btn-export-ogg': $('btn-export-ogg').title, 'ogg-quality': $('ogg-quality').title };
  const MEASURING = 'measuring...';

  // The widest each value in the readout can come to say is its width from the start (data-room, styles.css), so that
  // nothing there moves, or goes onto a second row and moves the wave, while the cursor, the selection or the loudness
  // changes (UX review 2026-12-06-4, M2). No texts: no room.
  function room(id, texts) {
    const all = texts.join('\n');
    if (!all) $(id).removeAttribute('data-room');
    else if ($(id).dataset.room !== all) $(id).dataset.room = all;
  }
  // The lowest loudness there is is -70 LUFS, where blocks are no longer counted (loudness.js).
  room('ro-loudness', ['-', MEASURING, WaveLoudness.say(null), WaveLoudness.say(WaveLoudness.SILENT), WaveLoudness.say(-70)]);

  // The readout's Loudness of each doc, measured once: a doc is never changed (dsp.js). A short sound is measured at
  // once. A longer one is measured a piece at a time between frames, and only while it is shown: ten minutes of stereo
  // take about a third of a second, and the largest sound Wave holds about two (6.8 ns a sample in node, 2026-12-06).
  const loudness = new WeakMap();
  const AT_ONCE = 2e6; // samples of all channels together, about 14 ms
  const PIECE = 5e5; // the same in one piece, about 3 ms
  let measuring = null; // the one measurement a piece at a time that goes on: { doc }
  function showLoudness(doc) {
    const out = $('ro-loudness');
    if (!doc) { out.textContent = '-'; return; }
    if (!loudness.has(doc) && doc.chs.length * doc.chs[0].length <= AT_ONCE) loudness.set(doc, WaveLoudness.integrated(doc.chs, doc.sr));
    if (loudness.has(doc)) { out.textContent = WaveLoudness.say(loudness.get(doc)); return; }
    out.textContent = MEASURING;
    if (measuring && measuring.doc === doc) return;
    const mine = (measuring = { doc });
    const work = WaveLoudness.measuring(doc.chs, doc.sr), count = Math.max(1, Math.floor(PIECE / doc.chs.length));
    const next = () => {
      if (measuring !== mine) return; // another one has begun since
      if (state.doc !== doc) { measuring = null; return; } // it is measured again if it is shown again
      if (!work.step(count)) { setTimeout(next, 0); return; }
      measuring = null;
      loudness.set(doc, work.result());
      out.textContent = WaveLoudness.say(loudness.get(doc));
    };
    setTimeout(next, 30);
  }

  // What Export can be of (#export-what): its selection only while there is one, and every sound while one of those in a
  // tab has a sound (exportAll). A choice that cannot be goes back to the shown sound, as the box once was unticked.
  function showExport(has, sel) {
    const box = $('export-what');
    const any = WaveSounds.tabbed(state.work.sounds).some((s) => s.doc);
    box.querySelector('option[value="selection"]').disabled = !sel;
    box.querySelector('option[value="all"]').disabled = !any;
    if (box.selectedOptions[0] && box.selectedOptions[0].disabled) box.value = 'sound';
    const can = box.value === 'all' ? any : has;
    for (const id of ['btn-export-wav', 'btn-export-mp3']) $(id).disabled = !can || state.busy;
    // Ogg Vorbis is made by FFmpeg, so without it the button and its quality say why they cannot (UX review 2026-12-06-4, L8).
    $('btn-export-ogg').disabled = !can || !state.ffmpeg || state.busy;
    $('ogg-quality').disabled = !state.ffmpeg || state.busy;
    for (const [id, title] of Object.entries(OGG_TITLES)) $(id).title = state.ffmpeg ? title : title + '. FFmpeg makes it, and Kajiba did not find FFmpeg';
  }

  const fmtTime = (samples) => Clock.format(samples, state.doc.sr);

  function updateUi() {
    const has = !!state.doc;
    const sel = !!state.sel;
    const lock = state.busy;
    const set = (id, on) => { $(id).disabled = !on || lock; };
    set('btn-undo', canUndo());
    set('btn-redo', canRedo());
    for (const id of ['btn-to-start', 'btn-zoom-fit', 'btn-length', 'btn-length-preview',
      'btn-pitch', 'btn-pitch-preview', 'btn-reverse', 'btn-gain', 'btn-normalize', 'btn-trim', 'btn-insert-silence', 'btn-seamless',
      'btn-filter', 'btn-filter-preview', 'btn-crush', 'btn-crush-preview', 'btn-echo', 'btn-echo-preview',
      'btn-room', 'btn-room-preview', 'btn-split-find']) set(id, has);
    set('btn-file-export', has || state.mode !== 'edit');
    set('btn-play', has || !!state.playing); // a generated sound can be previewed, and stopped, with no file open
    App.syncGenerate(set, has);
    set('btn-mix-choose', true);
    set('btn-mix', has && !!state.mix);
    $('mix-name').textContent = state.mix ? state.mix.name : 'No file chosen';
    $('mix-name').title = state.mix ? state.mix.name : '';
    const found = pieces();
    set('btn-split-save', !!found && found.length > 0);
    $('split-info').textContent = !found ? 'Find the pieces first. Each one is saved as a WAV file of its own.'
      : !found.length ? 'No sound found in ' + state.pieces.scope + ' at these settings.'
        : found.length + (found.length === 1 ? ' piece' : ' pieces') + ' found in ' + state.pieces.scope + ', marked in the sound.';
    for (const id of ['btn-delete', 'btn-crop', 'btn-fade-in', 'btn-fade-out', 'btn-zoom-sel', 'btn-mute', 'btn-cut', 'btn-copy']) set(id, has && sel);
    for (const id of ['btn-paste', 'btn-paste-mix']) set(id, has && !!state.clip);
    // What the channel buttons can do follows the sound that is open.
    const nch = has ? state.doc.chs.length : 0;
    set('btn-mono', nch > 1);
    set('btn-stereo', nch === 1);
    set('btn-swap', nch === 2);
    showExport(has, sel);
    $('btn-open').disabled = lock;
    $('btn-open-project').disabled = lock;
    $('btn-close-project').disabled = lock || !App.project();
    set('btn-save', canSave());
    set('btn-save-as', canSave());
    set('btn-duplicate', has);
    set('btn-rename', state.work.sounds.includes(state.work.shown));
    App.showTabs();
    KajibaProject.showIn($('project-name'));
    // The play button says, and shows as its icon, what a click does.
    $('btn-play').textContent = state.playing ? 'Stop' : 'Play';
    $('btn-play').classList.toggle('ic-play', !state.playing);
    $('btn-play').classList.toggle('ic-stop', !!state.playing);
    const { missing } = state.work.shown, empty = WaveSounds.emptyWords(state.work.sounds, DROP_HINT);
    $('drop-hint').hidden = has;
    $('drop-hint').textContent = missing ? 'The files of this sound are missing: ' + missing + '. Put them back in the project\'s audio folder and open the project again, or close the sound.' : empty.hint;
    $('file-name').textContent = has || missing ? state.name : empty.name;
    $('file-name').title = has || missing ? state.name : '';
    $('scope').textContent = 'Applies to: ' + (sel ? 'selection' : 'whole file');
    canvas.setAttribute('aria-valuemax', String(len()));
    canvas.setAttribute('aria-valuenow', String(sel ? state.sel.s : state.cursor));
    canvas.setAttribute('aria-valuetext', !has ? (missing ? 'The files of this sound are missing' : empty.name)
      : sel ? 'Selection ' + fmtTime(state.sel.s) + ' to ' + fmtTime(state.sel.e) : 'Cursor at ' + fmtTime(state.cursor));

    if (has) {
      const d = state.doc, end = len();
      const selected = (s, e, n = e - s) => fmtTime(s) + ' to ' + fmtTime(e) + ' (' + (n / d.sr).toFixed(3) + ' s)';
      $('ro-cursor').textContent = fmtTime(state.cursor);
      $('ro-selection').textContent = sel ? selected(state.sel.s, state.sel.e) : 'none';
      // Nothing in the sound has more digits than its end.
      room('ro-cursor', [fmtTime(end)]);
      room('ro-selection', [selected(end, end, end)]);
      $('ro-length').textContent = fmtTime(end);
      $('ro-format').textContent = d.sr + ' Hz, ' + (d.chs.length === 1 ? 'mono' : d.chs.length === 2 ? 'stereo' : d.chs.length + ' ch');
      // The loop points (docs/wave-loop.md): from where it goes round; the hover text says to the end. Short, so that the
      // readout stays one row (UX review 2026-12-07-2, M1).
      const loopWords = (at) => 'from ' + fmtTime(at);
      $('ro-loop').textContent = d.loop ? loopWords(d.loop.start) : 'none';
      room('ro-loop', [loopWords(end)]);
    } else {
      for (const id of ['ro-cursor', 'ro-selection', 'ro-length', 'ro-format', 'ro-loop']) $(id).textContent = '-';
      for (const id of ['ro-cursor', 'ro-selection', 'ro-loop']) room(id, []);
    }
    showLoudness(state.doc);
    App.syncLengthInputs('refresh');
    App.updateCompose();
  }

  Object.assign(App, { updateUi });
})();
