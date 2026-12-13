// The shell of Wave: the buttons and menus for the whole page, the keyboard, and the start.
/* global WaveApp, Sel, View, Keys, NumberBox, KajibaLeave, WaveSounds */
(function () {
  'use strict';

  const {
    $, MENUS, kajiba, keys, setMode, usedMouse, leaveMenu, isText, COMPOSE_DOES, escapeCompose, SOUND_DOES, escapeSound, MIX_DOES, escapeMix, stopJob, toggleSong, silence, state, project, setStatus, unsaved, len, place, selectBetween, setDoc, undo,
    redo, wrap, zoomFit, zoomTo, zoomStep, resizeCanvas, draw, goTo, selectTo, moveCursor, stop, play, toStart,
    loadFiles, openFile, setMix, encodeMp3, build, exportAs, updateUi, deleteSelection, buildPieces, stepSound, closeSound, saveProject,
    openProject, live, showNow, copySelection, cutSelection, paste, pasteMix, endRename,
  } = WaveApp;

  // ---------- opening and drag and drop ----------

  $('btn-open').addEventListener('click', openFile);
  $('btn-save').addEventListener('click', () => saveProject(false));
  $('btn-save-as').addEventListener('click', () => saveProject(true));
  $('btn-open-project').addEventListener('click', () => openProject(null));
  $('btn-close-project').addEventListener('click', () => WaveApp.closeProject());

  window.addEventListener('dragover', (ev) => { ev.preventDefault(); wrap.classList.add('dragover'); });
  window.addEventListener('dragleave', () => wrap.classList.remove('dragover'));
  // Dropped files are opened by their paths (the main process lets the page read
  // them), so Save project can copy them in.
  window.addEventListener('drop', async (ev) => {
    ev.preventDefault();
    wrap.classList.remove('dragover');
    // What went wrong on the way to the main process is said, not a promise nobody hears (code review 2026-12-06).
    const files = [], others = [], failed = [];
    for (const f of [...ev.dataTransfer.files]) {
      let wrong = null;
      const where = await kajiba.files.dropped(f).catch((err) => { wrong = err; return null; });
      if (where) files.push({ path: where, name: f.name, data: null });
      else if (wrong) failed.push(f.name + ' (' + wrong.message + ')');
      else others.push(f.name);
    }
    await loadFiles(files);
    if (!others.length && !failed.length) return;
    setStatus((files.length ? $('status').textContent + '. ' : '') + (failed.length ? 'Wave could not open ' + failed.join(', ') + '. ' : '')
      + (!others.length ? '' : others.length === 1 ? others[0] + ' is not a sound or a video, so Wave cannot open it.'
        : others.length + ' files are not sounds or videos, so Wave cannot open them.'), true);
  });

  // ---------- buttons ----------

  // A click or the focus going outside an open menu closes it: shared/menubar.js
  // (data-dismiss="outside" on #menus), with Alt and a menu's letter and the arrows.

  $('btn-undo').addEventListener('click', undo);
  $('btn-redo').addEventListener('click', redo);
  $('btn-play').addEventListener('click', () => (state.playing ? stop() : play()));
  $('btn-zoom-fit').addEventListener('click', zoomFit);
  $('btn-zoom-sel').addEventListener('click', () => state.sel && zoomTo(state.sel.s, state.sel.e));
  $('btn-export-wav').addEventListener('click', () => exportAs('wav'));
  $('btn-file-export').addEventListener('click', () => exportAs('wav'));
  $('btn-export-mp3').addEventListener('click', () => exportAs('mp3'));
  $('btn-export-ogg').addEventListener('click', () => exportAs('ogg'));

  // ---------- keyboard ----------

  // An arrow: dir -1 or 1, a step of eight pixels of the view or one (`fine`).
  const arrow = (dir, fine, shift) => goTo(Sel.arrow(place(), dir, View.arrowStep(state.view.spp, fine), shift, len()));

  // What the keys in the table do to the sound (src/keys.js). Undo and redo,
  // play, apply, help and closing a menu have handlers of their own.
  const SOUND_KEYS = {
    start: toStart,
    end: () => moveCursor(len()),
    selectToStart: () => selectTo(0),
    selectToEnd: () => selectTo(len()),
    left: () => arrow(-1, false, false),
    right: () => arrow(1, false, false),
    fineLeft: () => arrow(-1, true, false),
    fineRight: () => arrow(1, true, false),
    selectLeft: () => arrow(-1, false, true),
    selectRight: () => arrow(1, false, true),
    selectFineLeft: () => arrow(-1, true, true),
    selectFineRight: () => arrow(1, true, true),
    selectAll: () => { selectBetween(0, len()); updateUi(); draw(); },
    delete: deleteSelection,
    cut: cutSelection,
    copy: copySelection,
    paste,
    pasteMix,
    zoomIn: () => zoomStep(1),
    zoomOut: () => zoomStep(-1),
    zoomAll: zoomFit,
  };

  // Files and projects (Keys.FILES): the same from inside a box, since no box
  // has a use of its own for them. Not while the project box is open.
  const FILE_KEYS = {
    openFile: openFile,
    openProject: () => openProject(null),
    saveProject: () => saveProject(false),
    saveProjectAs: () => saveProject(true),
    export: () => exportAs('wav'),
  };

  // What the other keys do in the modes that are about the song, and what Escape does when there is no menu to close.
  const DOES = { compose: COMPOSE_DOES, sound: SOUND_DOES, mix: MIX_DOES };
  const ESCAPES = { edit: silence, compose: escapeCompose, sound: escapeSound, mix: escapeMix };

  // The same for the modes, and for playing the song.
  const MODE_KEYS = {
    modeEdit: () => setMode('edit'),
    modeCompose: () => setMode('compose'),
    modeSound: () => setMode('sound'),
    modeMix: () => setMode('mix'),
    playSong: toggleSong,
  };

  // The same for the sounds in the row of tabs (in Edit).
  const TAB_KEYS = {
    nextSound: () => stepSound(1),
    previousSound: () => stepSound(-1),
    closeSound: () => closeSound(state.work.shown),
  };

  // The project box (shared/project-ui.js) keeps every key: its name box takes spaces, arrows and Ctrl+Z.
  const inDialog = (ev) => ev.target instanceof Element && !!ev.target.closest('dialog');

  window.addEventListener('keydown', (ev) => {
    if (inDialog(ev)) return;
    const act = Keys.action(keys(), ev);
    const todo = FILE_KEYS[act] || MODE_KEYS[act] || TAB_KEYS[act];
    if (!todo) return;
    ev.preventDefault();
    if (ev.repeat || document.querySelector('dialog[open]')) return;
    endRename(); // a name half typed in a tab is taken first, so that it is saved, and the box is not left behind
    todo();
  });

  window.addEventListener('keydown', (ev) => {
    const t = ev.target;
    if (inDialog(ev)) return;
    // A box keeps its own Ctrl+Z; a box, a slider and a drop-down keep the arrows, Home, End, Delete, +
    // and -.
    const typing = NumberBox.is(t) || isText(t);
    // A control in an open menu keeps its keys for the menu: nothing reaches the sound or the notes behind it, which cannot be
    // seen there (UX review 2026-12-07, M1: the arrows on Coin moved the cursor, and Up played the whole sound).
    const inMenu = t instanceof Element && !!t.closest('#menus .menu-panel');
    const ownKeys = typing || inMenu || (t instanceof HTMLInputElement && t.type === 'range') || t instanceof HTMLSelectElement;
    const act = Keys.action(keys(), ev);
    if (act === 'undo' || act === 'redo') {
      if (typing) return;
      ev.preventDefault();
      if (act === 'redo') redo();
      else undo();
      return;
    }
    const does = DOES[state.mode];
    if (does) {
      if (act === 'play' || act === 'playStart' || !does[act] || ownKeys || state.busy) return;
      // Enter is the click of what has the keyboard, unless that is the grid.
      if (['delete', 'noteBox', 'chooseMore'].includes(act) && t instanceof Element && t.closest('button, input, summary, a, .small-box')) return;
      ev.preventDefault();
      if ((!ev.repeat || keys()[act].repeats) && !(state.mode === 'compose' && WaveApp.curveKey(act))) does[act]();
      return;
    }
    if (!SOUND_KEYS[act] || ownKeys || !state.doc || state.busy) return;
    // A button, tick box or menu heading keeps the focus after a click; Delete
    // there is not meant for the sound (the same rule as in Bloom and Cut).
    if (act === 'delete' && t instanceof Element && t.closest('button, input, select, summary, a')) return;
    ev.preventDefault();
    SOUND_KEYS[act]();
  });

  const isTickBox = (el) => el instanceof HTMLInputElement && el.type === 'checkbox';
  const isMenuItem = (el) => el instanceof Element && el.getAttribute('role') === 'menuitem';
  const isHeading = (el) => el instanceof HTMLElement && el.tagName === 'SUMMARY';

  // A tick box or a group heading that was clicked with the mouse gives the
  // focus up again, so that Space goes back to play/stop; one reached with Tab keeps it. Outside Edit so does
  // a button, a slider and a knob, so that Enter, Delete and Page Up are for the notes and the piano. (But not in the box
  // with the notes' strength, or in a list one adds from, and not a row in one of Sound's or Mix's lists when that is where the click was (`clicked`): the arrows
  // go on from it, and have no other use there.)
  const letsGo = (el, clicked) => isTickBox(el) || isHeading(el)
    || (state.mode !== 'edit' && el.matches('button, input[type="range"], [role="slider"]') && !el.closest('.small-box, dialog, [role="menu"]') && !(el.matches('#instrument .pick, #mix .pick') && el.closest('ul').contains(clicked)));
  document.addEventListener('click', (ev) => {
    if (ev.detail > 0) {
      setTimeout(() => {
        const el = document.activeElement;
        if (letsGo(el, ev.target)) el.blur();
      }, 0);
    }
  });

  // Escape closes an open menu and puts the focus back where it was, and with none it stops what is being worked out (the
  // nearest first: from a box in a menu it stopped the job and left the menu open; UX review 2026-12-06-3, L2). With neither,
  // it silences the song. In Compose it first lets go of what else there is.
  window.addEventListener('keydown', (ev) => {
    if (Keys.action(keys(), ev) !== 'closeMenu' || inDialog(ev)) return;
    const open = MENUS.map($).find((m) => m.open);
    if (open) {
      ev.preventDefault();
      leaveMenu(open);
      return;
    }
    if (!stopJob()) ESCAPES[state.mode]();
  });

  // The same for a drop-down: a value picked with the mouse gives the focus up.
  document.addEventListener('change', (ev) => {
    if (usedMouse() && ev.target instanceof HTMLSelectElement) ev.target.blur();
  });

  // F1 opens the help page in a new tab, with or without a sound open, and
  // from inside a box or a menu too: no control has a use of its own for it.
  window.addEventListener('keydown', (ev) => {
    if (Keys.action(keys(), ev) !== 'help') return;
    ev.preventDefault();
    $('btn-help').click();
  });

  // Space is play/stop wherever nothing else needs it: a tick box and a drop-down
  // with keyboard focus keep it, everything else gives it up. Swallowing both
  // keydown and keyup keeps a focused button from also being clicked.
  const onSpace = (ev) => {
    const act = Keys.action(keys(), ev);
    if ((act !== 'play' && act !== 'playStart') || inDialog(ev) || isText(ev.target) || isTickBox(ev.target) || isHeading(ev.target) || ev.target instanceof HTMLSelectElement || isMenuItem(ev.target)) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (ev.type !== 'keydown' || ev.repeat || state.busy) return;
    if (DOES[state.mode]) DOES[state.mode][act]();
    else if (state.doc || state.playing) state.playing ? stop() : play();
  };
  window.addEventListener('keydown', onSpace, true);
  window.addEventListener('keyup', onSpace, true);

  // Leaving with work that is not saved asks first: Save, Don't save, Cancel (shared/leave.js).
  // Another projects folder was chosen (shared/session.js, MOVED): undo does not go into a project any more.
  window.addEventListener(window.Session.MOVED, () => WaveSounds.forgetProjects(WaveApp.state.work));
  KajibaLeave.attach({ unsaved: () => { WaveApp.takeTyped(); return unsaved(); }, save: () => saveProject(false), copies: WaveApp.copies });

  new ResizeObserver(resizeCanvas).observe(wrap);
  updateUi();
  resizeCanvas();

  // Whether FFmpeg is there, then the copy of unsaved work from the start page (?recover=), or the project (?project=),
  // opened at once when it has a Wave part. `ready` resolves when that is done.
  const asked = window.KajibaRecover.asked();
  const ready = (async () => {
    try {
      state.ffmpeg = !!(await kajiba.media.available());
    } catch (err) {
      state.ffmpeg = false;
    }
    if (asked) await WaveApp.openCopy(asked);
    else if (project()) await openProject(project());
    updateUi();
  })();

  // For debugging and automated checks from the console.
  // select(s, e) selects samples s to e; select(n, n) leaves a bare cursor at n.
  function select(s, e) {
    if (s === e) Object.assign(state, Sel.cursorTo(s, len()));
    else { selectBetween(s, e); state.cursor = state.sel.s; }
    updateUi();
    draw();
  }

  window.AudioEditor = { state, ready, unsaved, setDoc, setMix, select, encodeMp3, build, buildPieces, play, stop, draw, undo, redo, setMode, live, showNow, hasSong: () => WaveSounds.hasSong(state.work) };
})();
