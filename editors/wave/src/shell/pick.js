// A button that opens a list of things to add. Nothing is done until one of them is chosen. (In a drop-down each press of an
// arrow chooses, so there it would add one after the other.)
/* global WaveApp */
(function () {
  'use strict';

  const App = WaveApp;
  const { make, titled, cutName, state } = App;

  const ROOM = 6; // px, to the edges of the window
  const menu = make('div', '', { id: 'pick-menu', hidden: true });
  menu.setAttribute('role', 'menu');
  document.body.append(menu);

  const label = (el, name, value) => el.setAttribute(name, value);

  let open = null; // { button }

  // Closes it. The keyboard goes back to its button when `back` is true.
  function close(back = false) {
    if (!open) return;
    const { button } = open;
    open = null;
    menu.hidden = true;
    label(button, 'aria-expanded', 'false');
    if (back) button.focus();
  }

  // Below its button, or above it where there is more room, and never outside the window.
  function place(button) {
    const { left, top, bottom } = button.getBoundingClientRect(), below = window.innerHeight - bottom - ROOM, above = top - ROOM;
    menu.style.maxHeight = Math.max(below, above) + 'px';
    const { offsetHeight: height, offsetWidth: width } = menu;
    menu.style.left = Math.max(ROOM, Math.min(window.innerWidth - width - ROOM, left)) + 'px';
    menu.style.top = (height <= below || below >= above ? bottom : top - height) + 'px';
  }

  // A button with this name and icon, which opens the list. `items()` gives [{ value, name, does }], and `use` is given the
  // value of the one that is chosen, and what was chosen in the song (`where()`) when the list was opened.
  function pickButton(className, props, { where = () => null, items, use }) {
    const button = make('button', className, { type: 'button', ...props });
    let wasOpen = false; // a click on it closes it again
    label(button, 'aria-haspopup', 'menu');
    label(button, 'aria-expanded', 'false');
    button.addEventListener('pointerdown', () => { wasOpen = !!open && open.button === button; });
    button.addEventListener('click', (ev) => {
      const again = ev.detail > 0 && wasOpen;
      wasOpen = false;
      close();
      if (again || state.busy) return;
      const about = where();
      menu.replaceChildren(...items().map(({ value, name, does }) => {
        // A long name is cut in its middle, where takes of the same thing differ (UX review 2026-12-08, L8); its hover text is whole.
        const item = make('button', '', { type: 'button', tabIndex: -1 }), text = make('span', '');
        item.append(text);
        cutName(text, name);
        item.setAttribute('role', 'menuitem');
        item.dataset.value = value;
        titled(item, does || name);
        item.addEventListener('click', (chosen) => {
          close(chosen.detail === 0);
          use(value, about);
        });
        return item;
      }));
      label(menu, 'aria-label', button.getAttribute('aria-label') || button.textContent);
      open = { button };
      label(button, 'aria-expanded', 'true');
      menu.hidden = false;
      place(button);
      menu.firstElementChild.focus();
    });
    return button;
  }

  menu.addEventListener('keydown', (ev) => {
    if (ev.ctrlKey || ev.altKey || ev.metaKey || /^F\d/.test(ev.key)) return;
    ev.stopPropagation(); // the letters are not for the piano, and Escape only closes this
    const all = [...menu.children], here = all.indexOf(document.activeElement);
    const go = (to) => { ev.preventDefault(); all[(to + all.length) % all.length].focus(); };
    if (ev.key === 'ArrowDown') go(here + 1);
    else if (ev.key === 'ArrowUp') go(here - 1);
    else if (ev.key === 'Home') go(0);
    else if (ev.key === 'End') go(-1);
    else if (ev.key === 'Escape' || ev.key === 'Tab') {
      ev.preventDefault();
      close(true);
    } else if (ev.key.length === 1 && ev.key !== ' ') {
      // The next one that begins with it.
      const found = [...all.slice(here + 1), ...all.slice(0, here + 1)].find((one) => one.textContent.toLowerCase().startsWith(ev.key.toLowerCase()));
      if (found) go(all.indexOf(found));
    }
  });
  menu.addEventListener('focusout', (ev) => { if (!menu.contains(ev.relatedTarget)) close(); });
  window.addEventListener('resize', () => close());
  // Another mode closes it (modes.js), so that a choice there does nothing in a part that is not seen (UX review 2026-12-08, M5).
  const closePick = () => close();

  Object.assign(App, { pickButton, closePick });
})();
