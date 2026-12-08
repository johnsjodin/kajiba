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
    App.closePick();
    if (state.mode === 'edit') App.stop(); // what stops it is in Edit
    else App.leaveCompose();
    state.mode = mode;
    App.live.clicks(App.metronomeOn()); // heard in Compose only, also when the song plays on in another mode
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
    if (mode !== 'sound') App.quietChop();
    App.settleSounds();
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

  // After something that took away what had the keyboard, gives it to the first of these that can have it. (Not after the
  // mouse: then the keys are for the notes and the piano.)
  function giveFocus(...all) {
    const { activeElement: now } = document; // (one that has just been hidden still has it for a moment)
    if (usedMouse() || (now !== document.body && now.checkVisibility() && !now.disabled)) return;
    const el = all.find((one) => one && one !== document.body && one.isConnected && !one.disabled && one.checkVisibility() && !one.closest('[inert]'));
    if (el) el.focus({ preventScroll: true });
  }

  // Closes a menu one is done with, in every mode alike: Space plays afterwards. The focus goes back to where it was before
  // Alt and the menu's letter; when the mouse opened it, to the grid in Compose and to the page elsewhere; to the heading only
  // when Tab came to it. (UX review 2026-12-06, L4: in Compose it went to the heading, and Space opened the menu again; in the
  // second round the same after Escape or a command in File, Edit, Channels and Generate, which the menu bar leaves here.)
  let menuByMouse = false;
  document.addEventListener('toggle', (ev) => { if (MENUS.includes(ev.target.id) && ev.target.open) menuByMouse = byMouse; }, true);
  // What had the keyboard before it came to the menus, and whether it came to a heading (with Tab, and not with Alt).
  let entered = { from: null, isHeading: false };
  $('menus').addEventListener('focusin', ({ target, relatedTarget: from }) => {
    if (!$('menus').contains(from)) entered = { from, isHeading: target.matches('summary, a') };
  });
  function leaveMenu(menu) {
    closeMenus();
    if (menuByMouse && state.mode === 'compose') {
      $('grid').focus();
    } else if (!menuByMouse && entered.isHeading) {
      menu.firstElementChild.focus();
    } else {
      document.activeElement.blur();
      if (!menuByMouse && entered.from) entered.from.focus();
    }
  }
  // Escape on a heading or a command, and a command that was used, come here from the menu bar.
  document.addEventListener('menuleave', (ev) => {
    ev.preventDefault();
    leaveMenu(ev.target);
  });

  for (const mode of MODES) $('mode-' + mode).addEventListener('click', () => setMode(mode));

  Object.assign(App, { keys, setMode, usedMouse, giveFocus, leaveMenu });
})();
