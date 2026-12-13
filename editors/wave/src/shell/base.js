// What all of Wave's page code shares. The files in shell/ and edit/ put what other files use in one object,
// WaveApp. A file takes what it needs from the files before it at its top, and calls what comes from a
// later file as App.name(). app.js is last. They touch the page when they load, so node cannot load them:
// rules belong in the pure files right under src/, which have tests.
/* global WaveSounds, WaveSong, KajibaProject, NumberBox */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const UNDO_LIMIT = 50;
  const MENUS = [...document.querySelectorAll('#menus > details.menu')].map((menu) => menu.id);
  const EDITOR = 'wave'; // Wave's folder in a project is audio/ (main/projects.js)
  const kajiba = window.kajiba; // the main process: files, projects, FFmpeg (main/preload.js)

  // New work, with an empty song. Its seed decides all of the song's chance, and is saved with it.
  const newWork = () => WaveSounds.work(UNDO_LIMIT, WaveSong.blank(crypto.getRandomValues(new Uint32Array(1))[0]));

  const state = {
    mode: 'edit',     // or 'compose', 'sound' or 'mix' (modes.js)
    work: newWork(),  // the sounds that are open, which one is shown, and the song (sounds.js)
    loop: true,       // Loop pattern: the pattern plays round and round, not the whole song
    rows: 4,          // for each beat, in Compose
    octave: 4,        // of the keys from Z, when the keyboard is a piano
    piano: true,      // whether it is one, in Compose
    playing: null,
    busy: false,
    mix: null,        // the sound chosen in Mix in file: { chs, sr, name }
    clip: null,       // what Copy or Cut took in Edit, for any sound: { chs, sr, name }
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

  window.addEventListener('numberrefused', (ev) => setStatus(ev.detail)); // something a number box would not take (shared/number-box.js)
  function setStatus(text, isError) {
    $('status').textContent = text;
    $('status').title = text; // it is one line, so a long one is cut
    $('status').classList.toggle('error', !!isError);
    // An error said here goes into Wave's error log too (Help > Error log, shared/help-menu.js).
    if (isError && window.KajibaErrorLog) window.KajibaErrorLog.report(text);
  }

  // An error that is there has been read when something else is done.
  const clearError = () => { if ($('status').classList.contains('error')) setStatus('Ready'); };

  // A box one types words in (not a number box): it has a use of its own for most keys.
  const isText = (el) => el instanceof HTMLInputElement && el.type === 'text' && !NumberBox.is(el);

  // Shows `items` (each with an id) in `box`, one element each. An element is made once, with make(id), and
  // after that only changed, with update(el, item, i): so nothing moves, and the focus stays. What goes is taken away first:
  // one that is put in again loses the focus, and the pointer that drags it.
  const inBox = new WeakMap();
  function showItems(box, items, make, update) {
    const old = inBox.get(box) || new Map(), now = new Map(), stay = new Set(items.map(({ id }) => id));
    for (const [id, el] of old) if (!stay.has(id)) el.remove();
    items.forEach((item, i) => {
      const el = old.get(item.id) || make(item.id);
      now.set(item.id, el);
      update(el, item, i);
      if (box.children[i] !== el) box.insertBefore(el, box.children[i] || null);
    });
    while (box.children.length > items.length) box.lastElementChild.remove();
    inBox.set(box, now);
  }

  // Writes a text or a hover text, unless it is there already: what is written again has to be laid out again.
  const write = (el, text) => { if (el.textContent !== text) el.textContent = text; };
  const titled = (el, title) => { if (el.title !== title) el.title = title; };

  // Writes a name that is cut in its middle when it does not fit (.cut in styles.css). Its two parts would be read as
  // two words, so what it is called is said as that of a picture.
  function cutName(el, name) {
    const [first, last] = WaveSounds.nameParts(name);
    if (!el.children.length) {
      el.classList.add('cut');
      el.setAttribute('role', 'img');
      el.append(document.createElement('span'), document.createElement('span'));
    }
    write(el.children[0], first);
    write(el.children[1], last);
    if (el.getAttribute('aria-label') !== name) el.setAttribute('aria-label', name);
  }

  const make = (tag, className, props = {}) => Object.assign(document.createElement(tag), { className, ...props });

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

  window.WaveApp = { $, UNDO_LIMIT, MENUS, EDITOR, kajiba, newWork, state, pause, bytesOf, project, setStatus, clearError, isText, showItems, write, titled, cutName, make, closeMenus };
})();
