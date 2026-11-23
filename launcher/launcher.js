// The start page: 1, 2 and 3 open Cut, Bloom and Wave, as the cards' hover
// text says, except while a name is being typed or the list of all projects is open.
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
})();
