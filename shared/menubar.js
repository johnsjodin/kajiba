// The menu bar every editor has at the top (#menus: details.menu, and the
// Help link last), working as a menu bar does in a Windows program (John,
// 2026-11-22: "vanliga snabbtangenter"):
//
// - Alt and a menu's letter (its data-access) opens it with the focus on its
//   first command; the letters are underlined while Alt is down. A link (Help)
//   is followed. A lone Alt does nothing, so Bloom's Alt+wheel keeps working.
// - In an open menu, Up and Down go from command to command, Left and Right to
//   the menu before or after, and Escape closes it with the focus back on its
//   heading. Only while the focus is on a heading or a command: a box in a menu
//   keeps its own keys.
// - A command (.menu-item) closes its menu once it is clicked. After a command or Escape, an editor with a rule
//   of its own for where the focus goes takes the "menuleave" event (Wave does).
// - A menu with data-focus="<a box's id>" opens with the keyboard in that box and its text selected, so that one
//   can type at once (Wave's names). Otherwise Alt and the letter would go to its first command, which there
//   is one that deletes.
// - With an open menu, pointing at another heading opens that one instead. A
//   click on that heading in the same movement keeps it open (M2); a later click
//   closes it, as any click on an open menu's heading does (John, 2026-11-23:
//   it took two clicks).
// - With data-dismiss="outside" on #menus, a click or the focus going outside
//   an open menu closes it, in every editor. A menu with data-stay-for="<selector>"
//   stays open for a click there (Bloom's Crop menu while the crop is dragged
//   on the picture).
//
// A menu that is hidden (one of another mode, in Wave) is not there for any of this.
//
// One menu at a time comes from the browser: the menus share a name. Needs
// shared/keys.js. The rules are pure and tested in node; attach() runs by itself
// when the file loads in a page.
(function (root) {
  'use strict';

  const Keys = root.Keys || (typeof require === 'function' ? require('./keys.js') : null);

  // The letter a key press asks for ('Alt+F' -> 'F'), or null.
  function letterOf(pressed) {
    const m = /^Alt\+([A-Z0-9])$/.exec(String(pressed || ''));
    return m ? m[1] : null;
  }

  // The index `dir` steps from `index` among `count`, round the ends.
  const around = (index, count, dir) => (count ? (index + dir + count) % count : -1);

  // A click on a heading `ms` after pointing at it opened its menu: part of the
  // same movement (keep it open) or a click of its own (close it).
  const SAME_MOVE_MS = 500;
  const sameMove = (ms) => ms >= 0 && ms < SAME_MOVE_MS;

  function attach(doc) {
    const win = doc.defaultView || root;
    const bar = () => doc.getElementById('menus');
    const entries = () => (bar() ? Array.from(bar().children).filter((el) => !el.hidden && el.matches('details.menu, a.menu-link')) : []);
    const menusOf = () => entries().filter((el) => el.tagName === 'DETAILS');
    const commands = (menu) => Array.from(menu.querySelectorAll('.menu-panel .menu-item')).filter((b) => !b.disabled && !b.hidden);
    const heading = (entry) => (entry.tagName === 'DETAILS' ? entry.querySelector('summary') : entry);
    const openOnly = (menu) => { for (const m of menusOf()) m.open = m === menu; };
    const openNow = () => menusOf().find((m) => m.open) || null;

    // Opens `entry` with the focus on its first (or last) command; a link is followed.
    function enter(entry, last) {
      if (entry.tagName !== 'DETAILS') {
        openOnly(null);
        entry.click();
        return;
      }
      remember();
      openOnly(entry);
      const list = commands(entry);
      if (!focusFirst(entry)) (list.length ? list[last ? list.length - 1 : 0] : heading(entry)).focus(SEEN);
    }

    // The keyboard opened it, so the ring shows where the focus is, also when the mouse was used just before.
    const SEEN = { focusVisible: true };

    function focusFirst(menu) {
      const box = menu.dataset.focus && doc.getElementById(menu.dataset.focus);
      if (!box || box.disabled) return false;
      // With its ring also after the mouse: a tick box shows it otherwise only for Tab (UX review 2026-12-06, M1).
      box.focus(SEEN);
      if (typeof box.select === 'function') box.select(); // (a drop-down has none)
      return true;
    }

    const altDown = (on) => doc.body && doc.body.classList.toggle('kajiba-alt', on);

    win.addEventListener('keydown', (ev) => {
      if (ev.key === 'Alt') altDown(true);
      if (!bar() || (ev.target instanceof win.Element && ev.target.closest('dialog'))) return;
      const pressed = Keys.combo(ev);
      const letter = letterOf(pressed);
      if (letter) {
        const entry = entries().find((el) => String(el.dataset.access || '').toUpperCase() === letter);
        if (!entry) return;
        ev.preventDefault();
        ev.stopPropagation();
        altDown(false);
        enter(entry);
        return;
      }
      // Moving about the bar: only from a heading or a command in it.
      const t = ev.target;
      if (!(t instanceof win.Element) || !bar().contains(t)) return;
      const entry = entries().find((el) => el.contains(t));
      if (!entry) return;
      const onHeading = t === heading(entry);
      const onCommand = t.classList.contains('menu-item');
      if (!onHeading && !onCommand) return;
      const all = entries();
      const at = all.indexOf(entry);
      const go = (fn) => { ev.preventDefault(); ev.stopPropagation(); fn(); };
      if (pressed === 'Down' || pressed === 'Up') {
        const dir = pressed === 'Down' ? 1 : -1;
        if (entry.tagName !== 'DETAILS') return;
        if (onHeading) go(() => enter(entry, dir < 0));
        else go(() => { const list = commands(entry); list[around(list.indexOf(t), list.length, dir)].focus(); });
      } else if (pressed === 'Left' || pressed === 'Right') {
        const next = all[around(at, all.length, pressed === 'Right' ? 1 : -1)];
        go(() => {
          if (openNow() && next.tagName === 'DETAILS') enter(next);
          else { openOnly(null); heading(next).focus(); }
        });
      } else if (pressed === 'Escape' && entry.tagName === 'DETAILS' && entry.open) {
        go(() => { entry.open = false; leave(entry, heading(entry)); });
      }
    }, true);
    win.addEventListener('keyup', (ev) => { if (ev.key === 'Alt') altDown(false); }, true);
    win.addEventListener('blur', () => altDown(false));

    // Where the focus was before a menu opened: a command gives it back there,
    // so it is not lost when the menu closes (UX review 2026-11-22, M6).
    let focusBefore = null;
    function remember() {
      const now = doc.activeElement;
      if (now && now !== doc.body && !bar().contains(now)) focusBefore = now;
    }
    doc.addEventListener('toggle', (ev) => {
      const menu = ev.target;
      if (!(menu instanceof win.Element) || !menu.matches('#menus > details.menu') || !menu.open) return;
      remember();
      if (!menu.contains(doc.activeElement) || doc.activeElement === heading(menu)) focusFirst(menu);
    }, true);

    // A command that was clicked closes its menu (after its own handler ran),
    // and the focus goes back to where it was, or to the menu's heading.
    doc.addEventListener('click', (ev) => {
      const item = ev.target instanceof win.Element ? ev.target.closest('#menus .menu-item') : null;
      const menu = item && item.closest('details.menu');
      // Only a command clicked in the open menu: a shortcut clicks the button
      // with its menu shut, and the focus must stay where it is (Cut's Ctrl+S, then Ctrl+Y).
      if (!menu || !menu.open) return;
      menu.open = false;
      const back = focusBefore && focusBefore.isConnected && !focusBefore.disabled ? focusBefore : heading(menu);
      focusBefore = null;
      leave(menu, back);
    });

    // Where the focus goes when a menu is left with Escape or a command: `fallback`, unless the editor has a rule of its own
    // and takes the cancelable "menuleave" event on the menu (Wave: back where it was, so that Space plays; UX review
    // 2026-12-06 (2), L1 and L2).
    function leave(menu, fallback) {
      if (menu.dispatchEvent(new win.Event('menuleave', { bubbles: true, cancelable: true }))) fallback.focus();
    }

    // With a menu open, pointing at another heading opens it, as in a menu
    // bar; a click in the same movement must then not close it again (M2).
    let pointedOpen = null;
    let pointedAt = 0;
    const now = () => (win.performance ? win.performance.now() : Date.now());
    doc.addEventListener('pointerover', (ev) => {
      const summary = ev.target instanceof win.Element ? ev.target.closest('#menus > details.menu > summary') : null;
      const open = openNow();
      if (summary && open && summary.parentElement !== open) {
        openOnly(summary.parentElement);
        pointedOpen = summary.parentElement;
        pointedAt = now();
      }
    });
    doc.addEventListener('click', (ev) => {
      const summary = ev.target instanceof win.Element ? ev.target.closest('#menus > details.menu > summary') : null;
      if (summary && summary.parentElement === pointedOpen && sameMove(now() - pointedAt)) ev.preventDefault();
      pointedOpen = null;
    }, true);

    // A heading's name for a screen reader and for speech is its word, not the
    // split letters and the arrow (M8). Also of those that are hidden now (Wave's other modes).
    for (const entry of bar() ? bar().querySelectorAll(':scope > details.menu, :scope > a.menu-link') : []) heading(entry).setAttribute('aria-label', heading(entry).textContent.trim());

    const dismissOutside = () => bar() && bar().dataset.dismiss === 'outside';
    // Where the open menu stays open although it is outside it (data-stay-for).
    const staysFor = (menu, node) => {
      const where = menu && menu.dataset.stayFor;
      const el = node instanceof win.Element ? node : node && node.parentElement;
      return !!(where && el && el.closest(where));
    };
    doc.addEventListener('pointerdown', (ev) => {
      if (!dismissOutside() || (ev.target instanceof win.Element && ev.target.closest('#menus'))) return;
      if (!staysFor(openNow(), ev.target)) openOnly(null);
    });
    doc.addEventListener('focusout', (ev) => {
      const open = openNow();
      if (dismissOutside() && open && open.contains(ev.target) && ev.relatedTarget instanceof win.Node && !open.contains(ev.relatedTarget)
        && !staysFor(open, ev.relatedTarget)) open.open = false;
    });
  }

  const api = { letterOf, around, sameMove, SAME_MOVE_MS, attach };
  root.KajibaMenus = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else if (root.document && root.document.addEventListener) attach(root.document);
})(typeof globalThis !== 'undefined' ? globalThis : this);
