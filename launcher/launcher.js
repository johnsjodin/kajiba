// The start page: 1, 2 and 3 open Cut, Bloom and Wave, as the cards' hover
// text says, except while a name is being typed or the list of all projects is open;
// and the name in the colour of the card one points at.
(function () {
  'use strict';
  const KEYS = { 1: 'open-cut', 2: 'open-bloom', 3: 'open-wave' };
  window.addEventListener('keydown', (ev) => {
    if (ev.ctrlKey || ev.altKey || ev.metaKey) return;
    if (ev.target instanceof HTMLInputElement || ev.target instanceof HTMLTextAreaElement) return;
    if (document.querySelector('dialog[open]')) return;
    const id = KEYS[ev.key];
    if (id) document.getElementById(id).click();
  });

  // The name takes the colour of the editor card under the pointer or with the focus
  // (launcher.css, h1[data-editor]; John, 2026-11-23).
  const name = document.querySelector('h1');
  for (const card of document.querySelectorAll('.editor[data-editor]')) {
    const show = () => { name.dataset.editor = card.dataset.editor; };
    const hide = () => { if (name.dataset.editor === card.dataset.editor) delete name.dataset.editor; };
    card.addEventListener('pointerenter', show);
    card.addEventListener('pointerleave', hide);
    card.addEventListener('focus', show);
    card.addEventListener('blur', hide);
  }
})();
