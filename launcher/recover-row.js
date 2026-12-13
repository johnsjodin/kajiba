// Work that was not saved when Kajiba or the computer stopped (docs/recovery.md): a row at the top of the start page with a copy
// that is left (main/recovery.js), in its editor's colour, the newest first. Open copy opens the editor with it; Throw away puts it
// in the Recycle Bin; Next shows the one after it, when there are more. A copy stays until it is saved or thrown away.
/* global KajibaRecover, Session */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const row = $('recover-row'), said = $('recover-said'), next = $('btn-recover-next'), away = $('btn-recover-away'), open = $('btn-recover-open');
  const ICONS = { cut: 'ic-film-slate', bloom: 'ic-flower', wave: 'ic-waveform' };
  let copies = [], at = 0; // the one shown

  function say(text, error = false) {
    said.textContent = said.title = text;
    said.classList.toggle('error', error);
  }
  // Which of how many comes before the names: they can be long, and the sentence has two lines.
  function show() {
    const copy = copies[at];
    row.hidden = false;
    row.dataset.editor = copy.editor;
    $('recover-icon').className = 'ic ' + ICONS[copy.editor];
    next.hidden = copies.length < 2;
    open.disabled = !!copy.broken;
    const of = copies.length > 1 ? ' (' + (at + 1) + ' of ' + copies.length + ')' : '';
    say(Session.NAMES[copy.editor] + ' closed with unsaved work' + of + (copy.broken ? ', but the copy of it cannot be read.'
      : '. Copy from ' + KajibaRecover.when(copy.saved) + ': ' + copy.label + (copy.project ? ', in the project ' + copy.project : '') + '.'));
  }

  open.addEventListener('click', () => { window.location.href = Session.editorUrl(copies[at].editor) + '?recover=' + encodeURIComponent(copies[at].id); });
  next.addEventListener('click', () => {
    at = (at + 1) % copies.length;
    show();
  });
  away.addEventListener('click', async (ev) => {
    if (ev.detail > 1) return said.focus(); // the second half of a double click is not meant for the next copy (UX review 2026-12-13-6, M1)
    const buttons = [next, away, open], copy = copies[at];
    for (const button of buttons) button.disabled = true;
    try {
      await window.kajiba.recovery.discard(copy.id);
      copies = await window.kajiba.recovery.list();
      for (const button of buttons) button.disabled = false;
      at = Math.min(at, Math.max(0, copies.length - 1));
      if (copies.length) show();
      else {
        // The row stays until the page is left, so that what is under it does not come up under the pointer.
        for (const button of buttons) button.hidden = true;
        say('Thrown away: the copy is in the Recycle Bin.');
      }
    } catch (err) {
      for (const button of buttons) button.disabled = false;
      open.disabled = !!copy.broken;
      say('Could not throw away the copy of ' + (copy.label || 'the work in ' + Session.NAMES[copy.editor]) + ': ' + err.message, true);
    }
    said.focus(); // on what happened, not on the button that would throw away the next
  });

  window.kajiba.recovery.list().then((list) => {
    copies = list;
    if (copies.length) show();
  }).catch((err) => {
    row.hidden = false;
    next.hidden = away.hidden = open.hidden = true;
    say('Could not look for unsaved work: ' + err.message, true);
  }).finally(() => { row.dataset.looked = ''; });
})();
