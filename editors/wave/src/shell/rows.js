// What the lists of rows have in common (tracks, patterns, the song's order, a kit's drums). A row is a <li>
// with a button of the class `pick`, which chooses it.
/* global WaveApp, WaveSong */
(function () {
  'use strict';

  const App = WaveApp;

  const WAYS = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 };

  // A list is one stop for Tab: its chosen row. The arrows go from there to the others and choose them.
  function choose(li, pick, isChosen) {
    li.classList.toggle('chosen', isChosen);
    if (isChosen) pick.setAttribute('aria-current', 'true');
    else pick.removeAttribute('aria-current');
    pick.tabIndex = isChosen ? 0 : -1;
  }

  // `which` are what they go between: rows, or the buttons of a choice.
  function arrows(list, which = '.pick') {
    list.addEventListener('keydown', (ev) => {
      if (!ev.target.matches(which) || ev.ctrlKey || ev.altKey || ev.shiftKey) return;
      const all = [...list.querySelectorAll(which)], here = all.indexOf(ev.target);
      const to = ev.key === 'Home' ? all[0] : ev.key === 'End' ? all[all.length - 1] : Object.hasOwn(WAYS, ev.key) ? all[here + WAYS[ev.key]] : null;
      if (!to && !Object.hasOwn(WAYS, ev.key)) return;
      ev.preventDefault();
      ev.stopPropagation();
      if (!to) return;
      to.click();
      to.focus();
    });
  }

  // Rolls a list to its chosen row, when another has been chosen. (Not each time: one may have rolled away.) Not the one under
  // the pointer: it was clicked, and what was just used does not move (UX review 2026-12-07-3, M3: a half-seen layer moved 9 px
  // under the mouse). A list that is hidden cannot be rolled, and forgets how far it was, so it is rolled when it is shown again
  // (UX review 2026-12-07-4, M1: a drum's layers after a calculated drum, or after another track).
  const revealed = new Map(), wanted = new Map(), isShown = (list) => list.getClientRects().length > 0;
  const shown = new ResizeObserver((entries) => {
    for (const { target } of entries) {
      if (!isShown(target)) revealed.delete(target);
      else if (!revealed.has(target)) reveal(target, wanted.get(target));
    }
  });
  function reveal(list, id) {
    if (!wanted.has(list)) shown.observe(list);
    wanted.set(list, id);
    if (revealed.get(list) === id || !isShown(list)) return;
    revealed.set(list, id);
    const li = list.querySelector('.chosen');
    if (li && !li.matches(':hover')) li.scrollIntoView({ block: 'nearest' });
  }

  // Lets the rows of a list (made with draggable: true) be dragged to another place. `move` is given where from
  // and where to. A row goes before or after the one it is dropped on, whichever half of it that is (`across`:
  // left or right, otherwise above or below), and last when it is dropped on the empty part of the list.
  function sortable(list, move, across) {
    let dragged = null;
    const unmark = () => { for (const li of list.querySelectorAll('.before, .after')) li.classList.remove('before', 'after'); };
    function spotAt(ev) {
      const inside = [...list.children].find((one) => one.contains(ev.target)), li = inside || list.lastElementChild;
      const { left, top, width, height } = li.getBoundingClientRect();
      return { li, target: [...list.children].indexOf(li), after: !inside || (across ? ev.clientX > left + width / 2 : ev.clientY > top + height / 2) };
    }
    list.addEventListener('dragstart', (ev) => {
      dragged = [...list.children].findIndex((one) => one.contains(ev.target));
      ev.dataTransfer.effectAllowed = 'move';
      ev.dataTransfer.setData('text/plain', ev.target.textContent);
    });
    list.addEventListener('dragend', () => { dragged = null; });
    list.addEventListener('dragover', (ev) => {
      if (dragged === null) return;
      ev.preventDefault();
      const { li, after } = spotAt(ev);
      unmark();
      li.classList.add(after ? 'after' : 'before');
    });
    list.addEventListener('dragleave', unmark);
    list.addEventListener('drop', (ev) => {
      unmark();
      if (dragged === null) return;
      ev.preventDefault();
      ev.stopPropagation(); // it is no file
      const { target, after } = spotAt(ev);
      move(dragged, WaveSong.droppedAt(dragged, target, after));
    });
  }

  // A button in a list's head that the keyboard used, and that has turned itself off (Move up at the top, the bin when one
  // row is left): the keyboard goes to the list's chosen row, which the button was for. (Not after the mouse: modes.js.)
  document.addEventListener('click', ({ target }) => {
    const button = target instanceof Element ? target.closest('section.list > .tool-head button') : null;
    if (!button || App.usedMouse()) return;
    App.showNow();
    if (button.disabled) App.giveFocus(button.closest('section.list').querySelector('.pick[aria-current]'));
  });

  Object.assign(App, { WAYS, choose, arrows, reveal, sortable });
})();
