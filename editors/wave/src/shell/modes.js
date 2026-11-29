// The modes: which one is shown. Everything on the page with a data-mode is there only in that mode (or those).
/* global WaveApp, WaveKeys */
(function () {
  'use strict';

  const App = WaveApp;
  const { $, MENUS, state, setStatus, closeMenus } = App;

  const MODES = Object.keys(WaveKeys.TABLES);
  const parts = [...document.querySelectorAll('[data-mode]')];

  // The shortcuts of the mode that is shown.
  const keys = () => WaveKeys.TABLES[state.mode];

  function setMode(mode) {
    if (state.mode === mode || document.querySelector('dialog[open]')) return;
    closeMenus();
    if (state.mode === 'edit') App.stop(); // what stops it is in Edit
    else App.leaveCompose();
    state.mode = mode;
    for (const part of parts) part.hidden = !part.dataset.mode.split(' ').includes(mode);
    for (const one of MODES) {
      if (one === mode) $('mode-' + one).setAttribute('aria-current', 'true');
      else $('mode-' + one).removeAttribute('aria-current');
    }
    // In Edit the song is something else than what one works on, so its buttons say so.
    for (const id of ['btn-song-play', 'btn-song-loop']) {
      $(id).classList.toggle('ic-text', mode === 'edit');
      $(id).classList.toggle('ic-only', mode !== 'edit');
    }
    App.updateUi();
    if (mode === 'edit') App.resizeCanvas();
    else App.showCompose();
    // It looks as if there were no song.
    const { songProblem } = state.work;
    if (mode !== 'edit' && songProblem) setStatus(songProblem.replace(/^t/, 'T') + '. To try again, open the project again.', true);
  }

  // Whether the mouse was used last, and not the keyboard.
  let byMouse = false;
  window.addEventListener('pointerdown', () => { byMouse = true; }, true);
  window.addEventListener('keydown', () => { byMouse = false; }, true);
  const usedMouse = () => byMouse;

  // Closes a menu one is done with. The focus goes back to its heading when the keyboard opened it, and in
  // Compose to the grid when the mouse did: Space then plays.
  let menuByMouse = false;
  document.addEventListener('toggle', (ev) => { if (MENUS.includes(ev.target.id) && ev.target.open) menuByMouse = byMouse; }, true);
  function leaveMenu(menu) {
    const toGrid = menuByMouse && state.mode === 'compose';
    closeMenus();
    if (toGrid) $('grid').focus();
    else menu.firstElementChild.focus();
  }

  for (const mode of MODES) $('mode-' + mode).addEventListener('click', () => setMode(mode));

  Object.assign(App, { keys, setMode, usedMouse, leaveMenu });
})();
