// Edit: Split at silence, which saves each piece of a sound as a file of its own.
/* global WaveApp, FX, DSP, WAV, KajibaPrints, WaveProject */
(function () {
  'use strict';

  const App = WaveApp;
  const {
    $, EDITOR, kajiba, state, pause, bytesOf, project, setStatus, closeMenus, pieces, range, draw, updateUi, field,
  } = App;

  $('btn-split-find').addEventListener('click', () => {
    if (!state.doc || state.busy) return;
    const db = field('split-db', -90, -6, 'The silence level');
    if (db === null) return;
    const pause = field('split-pause', 0.01, 60, 'The pause');
    if (pause === null) return;
    const sr = state.doc.sr;
    const { s, e } = range();
    const list = FX.findPieces(DSP.crop(state.doc.chs, s, e), sr, db, pause).map((p) => ({ s: p.s + s, e: p.e + s }));
    if (list.length > FX.MAX_PIECES) {
      state.pieces = null;
      updateUi();
      draw();
      setStatus('That would be ' + list.length + ' pieces, more than ' + FX.MAX_PIECES + '. Try a longer pause or a lower level.', true);
      return;
    }
    state.pieces = { doc: state.doc, list, scope: state.sel ? 'the selection' : 'the whole file' };
    updateUi();
    draw();
    setStatus(list.length ? 'Found ' + list.length + (list.length === 1 ? ' piece.' : ' pieces.') : 'Found no sound at these settings.', !list.length);
  });

  // The pieces as WAV files, named after the sound: [{ name, blob }].
  function buildPieces() {
    const found = pieces() || [];
    const names = FX.pieceNames(state.name, found.length, 'wav');
    return found.map((p, i) => ({
      name: names[i],
      blob: new Blob([WAV.encodeWav(DSP.crop(state.doc.chs, p.s, p.e), state.doc.sr)], { type: 'audio/wav' }),
    }));
  }

  // In a project: a new folder of its own, audio/pieces/<name>_1 (_2 the next
  // time), so nothing is ever in the way. With no project: a folder the user
  // picks, refused when it already has any of the names (a piece from an
  // earlier split would otherwise be left among the new ones).
  $('btn-split-save').addEventListener('click', async () => {
    const found = pieces();
    if (!found || !found.length || state.busy) return;
    closeMenus();
    const where = project();
    state.busy = true;
    updateUi();
    let written = 0;
    try {
      let dir;
      if (where) {
        const folder = await kajiba.projects.folder(where, EDITOR);
        dir = await kajiba.files.numberedFolder(KajibaPrints.join(folder, 'pieces'), WaveProject.stem(state.name));
      } else {
        dir = await kajiba.files.chooseFolder({ title: 'Save the pieces in which folder?' });
        if (!dir) { setStatus('Save pieces cancelled'); return; }
      }
      const out = buildPieces();
      if (!where) {
        const taken = WaveProject.clashes(out.map((p) => p.name), await kajiba.files.list(dir));
        if (taken.length) {
          setStatus('The folder ' + dir + ' already has ' + taken[0] + (taken.length > 1 ? ' and ' + (taken.length - 1) + ' more of these files' : '')
            + '. Nothing was saved: choose an empty folder, or move them first.', true);
          return;
        }
      }
      setStatus('Saving ' + found.length + ' pieces...');
      await pause();
      for (const piece of out) {
        await kajiba.files.writeNew(dir, piece.name, await bytesOf(piece.blob));
        written++;
      }
      const folderName = dir.split(/[\\/]/).pop();
      setStatus('Saved ' + written + (written === 1 ? ' piece' : ' pieces') + ' in ' + (where ? 'pieces\\' + folderName + ' in the project ' + where : dir) + '.');
    } catch (err) {
      setStatus('Save pieces failed after ' + written + ' of ' + found.length + ': ' + err.message, true);
    } finally {
      state.busy = false;
      updateUi();
    }
  });

  Object.assign(App, { buildPieces });
})();
