// What all of Wave's page code shares. The files in shell/ and edit/ put what other files use in one object,
// WaveApp. A file takes what it needs from the files before it at its top, and calls what comes from a
// later file as App.name(). app.js is last. They touch the page when they load, so node cannot load them:
// rules belong in the pure files right under src/, which have tests.
/* global WaveKeys, WaveSounds, KajibaProject */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const UNDO_LIMIT = 50;
  const MENUS = ['menu-file', 'menu-edit', 'menu-generate', 'menu-channels', 'menu-split'];
  const EDITOR = 'wave'; // Wave's folder in a project is audio/ (main/projects.js)
  const kajiba = window.kajiba; // the main process: files, projects, FFmpeg (main/preload.js)
  const KEYS = WaveKeys.WAVE_KEYS;

  const state = {
    work: WaveSounds.work(UNDO_LIMIT), // the sounds that are open, and which one is shown (sounds.js)
    playing: null,
    busy: false,
    mix: null,        // the sound chosen in Mix in file: { chs, sr, name }
    pieces: null,     // what Find pieces found: { doc, list: [{ s, e }], scope }
    ffmpeg: false,    // whether kajiba.media can turn files into WAV
  };

  // The shown sound's own fields, as if they were the state's: Edit works on one sound at a time.
  //   doc      { sr, chs: Float32Array[] }, or null with no sound
  //   sel      { s, e } in samples, s < e; head: the end that moves with Shift (sel.js); cursor
  //   view     { start, spp }: the left edge's sample, and samples per CSS pixel; null before it is shown
  //   history  of steps that are snapshot()s (history.js)
  //   source   where it came from: { path, entry } (path: a file the main process lets the page read, entry:
  //            its fingerprint in a project), or null for a generated sound. Save project copies it in.
  //   savedDoc the doc last opened, saved or exported
  for (const field of ['doc', 'name', 'sel', 'head', 'cursor', 'view', 'history', 'source', 'savedDoc']) {
    Object.defineProperty(state, field, {
      get: () => state.work.shown[field],
      set: (value) => { state.work.shown[field] = value; },
      enumerable: true,
    });
  }

  const pause = () => new Promise((r) => setTimeout(r, 20)); // lets the status line be painted first
  const bytesOf = async (blob) => new Uint8Array(await blob.arrayBuffer());
  const project = () => KajibaProject.current();

  function setStatus(text, isError) {
    $('status').textContent = text;
    $('status').title = text; // it is one line, so a long one is cut
    $('status').classList.toggle('error', !!isError);
  }

  // Closes the menus. The focus goes to the button of a menu it was inside,
  // so that it is not lost when what was focused disappears.
  function closeMenus() {
    for (const id of MENUS) {
      const menu = $(id);
      const inside = menu.open && menu.contains(document.activeElement);
      menu.open = false;
      if (inside) menu.firstElementChild.focus();
    }
  }

  window.WaveApp = { $, UNDO_LIMIT, MENUS, EDITOR, kajiba, KEYS, state, pause, bytesOf, project, setStatus, closeMenus };
})();
