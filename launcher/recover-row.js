// Work that was not saved when Kajiba or the computer stopped (docs/recovery.md): a row at the top of the start page for the newest
// copy that is left (main/recovery.js), in its editor's colour. Open copy opens the editor with it; Throw away puts it in the
// Recycle Bin and shows the next. A copy stays until one of them is chosen.
/* global KajibaRecover, Session */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const row = $('recover-row'), said = $('recover-said'), open = $('btn-recover-open'), away = $('btn-recover-away');
  const ICONS = { cut: 'ic-film-slate', bloom: 'ic-flower', wave: 'ic-waveform' };
  let first = null;

  function show(copies) {
    [first = null] = copies;
    row.hidden = !first;
    if (!first) return;
    row.dataset.editor = first.editor;
    $('recover-icon').className = 'ic ' + ICONS[first.editor];
    const more = copies.length - 1;
    said.textContent = said.title = Session.NAMES[first.editor] + ' closed with unsaved work. Copy from ' + KajibaRecover.when(first.saved) + ': ' + first.label
      + (first.project ? ', in the project ' + first.project : '') + '.' + (more ? ' ' + more + ' more after this one.' : '');
  }
  function fail(err) {
    said.textContent = said.title = err.message;
    said.classList.add('error');
  }

  open.addEventListener('click', () => { window.location.href = Session.editorUrl(first.editor) + '?recover=' + encodeURIComponent(first.id); });
  away.addEventListener('click', async () => {
    said.classList.remove('error');
    open.disabled = away.disabled = true;
    try {
      await window.kajiba.recovery.discard(first.id);
      show(await window.kajiba.recovery.list());
    } catch (err) {
      fail(err);
    }
    open.disabled = away.disabled = false;
    // The focus goes on to the next copy, or to the editors.
    (first ? said : $('open-cut')).focus();
  });

  window.kajiba.recovery.list().then(show).catch((err) => { row.hidden = false; open.hidden = away.hidden = true; fail(err); }).finally(() => { row.dataset.looked = ''; });
})();
