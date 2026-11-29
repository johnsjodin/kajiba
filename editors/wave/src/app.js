// The shell of Wave: projects, the buttons and menus for the whole page, the keyboard, and the start.
/* global WaveApp, KajibaProject, Session, WaveProject, WAV, KajibaPrints, Sel, View, Keys, NumberBox, KajibaLeave */
(function () {
  'use strict';

  const {
    $, MENUS, EDITOR, kajiba, KEYS, state, pause, project, setStatus, closeMenus, unsaved, len, place, selectBetween,
    setDoc, undo, redo, wrap, zoomFit, zoomTo, zoomStep, resizeCanvas, draw, goTo, selectTo, moveCursor, stop, play,
    toStart, soundOf, loadFile, openFile, setMix, encodeMp3, build, exportAs, updateUi, deleteSelection, buildPieces,
  } = WaveApp;

  // ---------- projects ----------

  // Asks, in a box in the page (no window of the system's), whether the Wave
  // sound in project `name` may be replaced. Resolves to true for Replace;
  // Cancel and Escape give false. The page is busy meanwhile. (As in Cut.)
  // The box is the suite's (shared/project-ui.js); the page is busy while it is open.
  async function askReplace(name) {
    state.busy = true;
    updateUi();
    try {
      return await KajibaProject.askReplace({
        title: 'Replace the Wave sound in ' + name + '?',
        text: name + ' already has a sound from Wave. Saving puts this one in its place; the source sounds and exports in its audio folder stay.',
        replaceTitle: 'Save this sound in ' + name + ' in place of the one there',
        cancelTitle: 'Save nothing: both sounds stay as they are (Escape)',
      });
    } finally {
      state.busy = false;
      updateUi();
    }
  }

  // Saves the work in a project (design: "Projektmappen"): the source copied in
  // once per content, the edited sound written as the project's own WAV
  // (replaced at each save), and project.json with both fingerprints. `as`
  // asks for the project even when there is one.
  async function saveProject(as) {
    if (!state.doc || state.busy) return;
    closeMenus();
    let name = as ? null : project();
    if (!name) {
      name = await KajibaProject.choose({ title: as ? 'Save as which project?' : 'Save to which project?' });
      // A Wave sound already in the project picked is replaced only on a yes.
      const listed = name ? await kajiba.projects.list().catch(() => []) : [];
      if (!name || (Session.asksBeforeReplace('wave', name, project(), listed) && !(await askReplace(name)))) {
        setStatus('Save project cancelled');
        return;
      }
    }
    const doc = state.doc;
    const shown = state.name;
    const source = state.source;
    state.busy = true;
    updateUi();
    setStatus('Saving the project ' + name + '...');
    await pause();
    try {
      const P = kajiba.projects;
      const folder = await P.folder(name, EDITOR);
      // What the project held before: its files are known by fingerprint, and its WAV is replaced.
      let before = null;
      try {
        before = WaveProject.read(await P.load(name, EDITOR));
      } catch (err) {
        before = null; // none yet, or one that cannot be read: this save replaces it
      }
      // A source that cannot be copied (moved or removed since it was opened)
      // does not stop the save: the edited sound is what the project opens.
      // A source with no file (missing when its project was opened) keeps its
      // fingerprint in that project only: in another one it would name a file that is not there.
      let entry = source && !source.path && name === project() ? source.entry : null;
      let notCopied = source && !source.path && source.entry && !entry
        ? ' The source sound ' + source.entry.name + ' is missing, so the project has only the edited sound.' : '';
      if (source && source.path) {
        const known = [before && before.source, before && before.edit, entry].filter(Boolean);
        try {
          entry = await P.copyIn(name, EDITOR, source.path, known);
        } catch (err) {
          entry = null;
          notCopied = ' The source sound could not be copied in (' + err.message + '), so the project has only the edited sound.';
        }
      }
      const editName = WaveProject.editName(WaveProject.stem(shown), before && before.edit.name,
        await kajiba.files.list(folder), entry ? [entry.name] : []);
      const bytes = new Uint8Array(WAV.encodeWav(doc.chs, doc.sr));
      await P.writeFile(name, EDITOR, editName, bytes);
      const edit = { name: editName, size: bytes.length, sha256: await KajibaPrints.sha256(bytes, crypto.subtle) };
      await P.save(name, EDITOR, WaveProject.record({ name: shown, sampleRate: doc.sr, channels: doc.chs.length, samples: doc.chs[0].length, source: entry, edit }));
      KajibaProject.setCurrent(name);
      state.savedDoc = doc;
      // From now on the source is the copy in the project, which stays where it is.
      if (entry && source.path && state.source === source) state.source = { path: KajibaPrints.join(folder, entry.name), entry };
      setStatus('Saved the project ' + name + ': ' + editName + (entry && entry.copied ? ', and ' + entry.name + ' copied in' : '') + '.' + notCopied, !!notCopied);
    } catch (err) {
      setStatus('Save project failed: ' + err.message, true);
    } finally {
      state.busy = false;
      updateUi();
    }
  }

  // Opens the sound saved in a project, `name`, or asks which. A project with
  // no Wave part yet becomes the one Save project writes to.
  async function openProject(name) {
    if (state.busy) return;
    closeMenus();
    if (!name) {
      name = await KajibaProject.choose({ title: 'Open which project?', allowNew: false });
      if (!name) { setStatus('Open project cancelled'); return; }
    }
    state.busy = true;
    updateUi();
    setStatus('Opening the project ' + name + '...');
    let opened = null;
    try {
      const P = kajiba.projects;
      const raw = await P.load(name, EDITOR);
      if (!raw) {
        KajibaProject.setCurrent(name);
        setStatus('The project ' + name + ' has no sound from Wave yet. Save project saves the sound there.');
        return;
      }
      const saved = WaveProject.read(raw);
      const files = [saved.edit].concat(saved.source ? [saved.source] : []);
      const folder = await P.folder(name, EDITOR);
      const plan = WaveProject.plan(saved, await P.check(name, EDITOR, files), await kajiba.files.list(folder));
      const problems = plan.problems.length ? ': ' + plan.problems.join('; ') + '.' : '.';
      if (!plan.open) throw new Error(plan.problems.join('; ') + '.');
      const file = plan.open === 'edit' ? saved.edit : saved.source;
      const sound = await soundOf({ path: KajibaPrints.join(folder, file.name), name: file.name, data: await P.readFile(name, EDITOR, file.name) });
      opened = { sound, saved, folder, problems, bad: plan.problems.length > 0, sourceThere: plan.sourceThere };
    } catch (err) {
      setStatus('Could not open the project ' + name + ': ' + err.message, true);
      return;
    } finally {
      state.busy = false;
      updateUi();
    }
    const { sound, saved, folder } = opened;
    const fromProject = project();
    KajibaProject.setCurrent(name);
    // A source that is missing keeps its fingerprint (the next save says so again) but has no file to copy.
    setDoc(sound.chs, sound.sr, saved.name, {
      source: saved.source ? { path: opened.sourceThere ? KajibaPrints.join(folder, saved.source.name) : null, entry: saved.source } : null,
      opened: true,
      fromProject,
    });
    setStatus('Opened the project ' + name + opened.problems, opened.bad);
  }

  // ---------- opening and drag and drop ----------

  $('btn-open').addEventListener('click', openFile);
  $('btn-save').addEventListener('click', () => saveProject(false));
  $('btn-save-as').addEventListener('click', () => saveProject(true));
  $('btn-open-project').addEventListener('click', () => openProject(null));

  window.addEventListener('dragover', (ev) => { ev.preventDefault(); wrap.classList.add('dragover'); });
  window.addEventListener('dragleave', () => wrap.classList.remove('dragover'));
  // A dropped file is opened by its path (the main process lets the page read
  // it), so Save project can copy it in.
  window.addEventListener('drop', async (ev) => {
    ev.preventDefault();
    wrap.classList.remove('dragover');
    const f = ev.dataTransfer.files[0];
    if (!f) return;
    const where = await kajiba.files.dropped(f);
    if (!where) { setStatus(f.name + ' is not a sound or a video, so Wave cannot open it.', true); return; }
    loadFile({ path: where, name: f.name, data: null });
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

  // The project box (shared/project-ui.js) keeps every key: its name box takes spaces, arrows and Ctrl+Z.
  const inDialog = (ev) => ev.target instanceof Element && !!ev.target.closest('dialog');

  window.addEventListener('keydown', (ev) => {
    const act = Keys.action(KEYS, ev);
    if (!FILE_KEYS[act]) return;
    ev.preventDefault();
    if (ev.repeat || document.querySelector('dialog[open]')) return;
    FILE_KEYS[act]();
  });

  window.addEventListener('keydown', (ev) => {
    const t = ev.target;
    if (inDialog(ev)) return;
    // A number box keeps its own Ctrl+Z; a number box, a slider and a drop-down
    // keep the arrows, Home, End, Delete, + and -.
    const typing = NumberBox.is(t);
    const ownKeys = typing || (t instanceof HTMLInputElement && t.type === 'range') || t instanceof HTMLSelectElement;
    const act = Keys.action(KEYS, ev);
    if (act === 'undo' || act === 'redo') {
      if (typing) return;
      ev.preventDefault();
      if (act === 'redo') redo();
      else undo();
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
  const isHeading = (el) => el instanceof HTMLElement && el.tagName === 'SUMMARY';

  // A tick box or a group heading that was clicked with the mouse gives the
  // focus up again, so that Space goes back to play/stop; one reached with Tab keeps it.
  document.addEventListener('click', (ev) => {
    if (ev.detail > 0) {
      setTimeout(() => {
        const el = document.activeElement;
        if (isTickBox(el) || isHeading(el)) el.blur();
      }, 0);
    }
  });

  // Escape closes an open menu and puts the focus back on its button.
  window.addEventListener('keydown', (ev) => {
    if (Keys.action(KEYS, ev) !== 'closeMenu') return;
    const open = MENUS.map($).find((m) => m.open);
    if (!open) return;
    ev.preventDefault();
    closeMenus();
    open.firstElementChild.focus();
  });

  // The same for a drop-down: a value picked with the mouse gives the focus up.
  let byMouse = false;
  window.addEventListener('pointerdown', () => { byMouse = true; }, true);
  window.addEventListener('keydown', () => { byMouse = false; }, true);
  document.addEventListener('change', (ev) => {
    if (byMouse && ev.target instanceof HTMLSelectElement) ev.target.blur();
  });

  // F1 opens the help page in a new tab, with or without a sound open, and
  // from inside a box or a menu too: no control has a use of its own for it.
  window.addEventListener('keydown', (ev) => {
    if (Keys.action(KEYS, ev) !== 'help') return;
    ev.preventDefault();
    $('btn-help').click();
  });

  // Space is play/stop wherever nothing else needs it: a tick box and a drop-down
  // with keyboard focus keep it, everything else gives it up. Swallowing both
  // keydown and keyup keeps a focused button from also being clicked.
  const onSpace = (ev) => {
    if (Keys.action(KEYS, ev) !== 'play' || inDialog(ev) || isTickBox(ev.target) || isHeading(ev.target) || ev.target instanceof HTMLSelectElement) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (ev.type === 'keydown' && !ev.repeat && (state.doc || state.playing) && !state.busy) state.playing ? stop() : play();
  };
  window.addEventListener('keydown', onSpace, true);
  window.addEventListener('keyup', onSpace, true);

  // Leaving with work that is not saved asks first: Save, Don't save, Cancel (shared/leave.js).
  KajibaLeave.attach({ unsaved, save: () => saveProject(false) });

  new ResizeObserver(resizeCanvas).observe(wrap);
  updateUi();
  resizeCanvas();

  // Whether FFmpeg is there, then the project from the start page (?project=),
  // opened at once when it has a Wave part. `ready` resolves when that is done.
  const ready = (async () => {
    try {
      state.ffmpeg = !!(await kajiba.media.available());
    } catch (err) {
      state.ffmpeg = false;
    }
    if (project()) await openProject(project());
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

  window.AudioEditor = { state, ready, unsaved, setDoc, setMix, select, encodeMp3, build, buildPieces, play, stop, draw, undo, redo };
})();
