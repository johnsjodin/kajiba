// Keyboard shortcuts as data. Each editor has a table, { action: { keys, does } },
// where `keys` lists the combinations that do it ('Ctrl+Shift+Z', 'Up', 'Alt+Wheel')
// and `does` says what in a few words. The editor asks Keys.action(table, ev)
// which action a key press is, the help page is tested against the same table,
// and so the two cannot drift apart. No browser APIs, so it runs in node tests.
(function (root) {
  'use strict';

  // The names keys have in a combination, from KeyboardEvent.key.
  const NAMES = {
    ' ': 'Space', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
    Escape: 'Escape', Enter: 'Enter', Delete: 'Delete', Backspace: 'Backspace', Home: 'Home', End: 'End',
    Tab: 'Tab', PageUp: 'PageUp', PageDown: 'PageDown', Insert: 'Insert',
  };

  // The combination a key event is, written as in a table: modifiers in the
  // order Ctrl, Alt, Shift, then the key. Letters are upper case; Cmd counts as Ctrl.
  // A key that is only a modifier gives ''.
  function combo(ev) {
    const key = ev && typeof ev.key === 'string' ? ev.key : '';
    if (!key || key === 'Control' || key === 'Alt' || key === 'Shift' || key === 'Meta') return '';
    let name = NAMES[key] || (key.length === 1 ? key.toUpperCase() : key);
    // Shift turns some keys into others ('+' on the main row is Shift+'='):
    // the character typed is the name, and Shift is left out for anything that is not a letter.
    const shift = ev.shiftKey && (/^[A-Z]$/.test(name) || NAMES[key] !== undefined || /^F\d+$/.test(name));
    // AltGr types a character on many keyboards (on a Swedish one [, ], { and }), and
    // Chromium on Windows reports it as Ctrl+Alt: then the character is the key, with no Ctrl or Alt.
    const altGr = typeof ev.getModifierState === 'function' && ev.getModifierState('AltGraph');
    const parts = [];
    if ((ev.ctrlKey || ev.metaKey) && !altGr) parts.push('Ctrl');
    if (ev.altKey && !altGr) parts.push('Alt');
    if (shift) parts.push('Shift');
    parts.push(name);
    return parts.join('+');
  }

  // The action in `table` that the event's combination belongs to, or null.
  function action(table, ev) {
    const pressed = combo(ev);
    if (!pressed) return null;
    for (const [name, entry] of Object.entries(table)) {
      if (entry.keys.includes(pressed)) return name;
    }
    return null;
  }

  // Every combination in the table, for the help test: [{ action, key }].
  function all(table) {
    const out = [];
    for (const [name, entry] of Object.entries(table)) for (const key of entry.keys) out.push({ action: name, key });
    return out;
  }

  // The same combination in two places of one table is a mistake: only the first would ever be found.
  function clashes(table) {
    const seen = new Map();
    const out = [];
    for (const { action: name, key } of all(table)) {
      if (seen.has(key)) out.push(key + ': ' + seen.get(key) + ' and ' + name);
      else seen.set(key, name);
    }
    return out;
  }

  // The shortcuts all three editors share (design: "lika i alla tre").
  const COMMON = {
    undo: { keys: ['Ctrl+Z'], does: 'Undo' },
    redo: { keys: ['Ctrl+Y', 'Ctrl+Shift+Z'], does: 'Redo' },
    help: { keys: ['F1'], does: 'Open the help' },
    settings: { keys: ['Ctrl+,'], does: 'Open the settings' },
  };

  // Files and projects, the same in all three (design: "Menyn"). An editor adds
  // these to its table when its menu has them.
  const FILES = {
    openFile: { keys: ['Ctrl+O'], does: 'Open a file' },
    openProject: { keys: ['Ctrl+Shift+O'], does: 'Open a project' },
    saveProject: { keys: ['Ctrl+S'], does: 'Save the project' },
    saveProjectAs: { keys: ['Ctrl+Shift+S'], does: 'Save as another or a new project' },
    export: { keys: ['Ctrl+Shift+E'], does: 'Export the result' },
  };

  // Alt and a letter open a menu of the menu bar, as in any Windows program
  // (John, 2026-11-22: "vanliga snabbtangenter"). The letter is the menu's
  // data-access in the page (shared/menubar.js), and underlined while Alt is
  // down. `menu('Image', 'I')` is one entry; File and Edit are in every editor.
  const menu = (name, letter) => ({ keys: ['Alt+' + letter], does: 'Open the ' + name + ' menu' });
  // Help is a menu in every editor too: Help and Error log (John, 2026-12-09); F1 opens the help at once.
  const MENUS = { menuFile: menu('File', 'F'), menuEdit: menu('Edit', 'E'), menuHelp: menu('Help', 'H') };

  const api = { combo, action, all, clashes, COMMON, FILES, MENUS, menu };
  root.Keys = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
