// Wave's keyboard shortcuts, as a table { action: { keys, does } } on the
// shared ones (../../shared/keys.js). app.js asks Keys.action(WAVE_KEYS, ev)
// which action a key press is, and tests/help.test.js checks the help page and
// the buttons' hover texts against the same table. No browser APIs.
(function (root) {
  'use strict';

  const Keys = root.Keys || (typeof require === 'function' ? require('../../../shared/keys.js') : null);

  const WAVE_KEYS = {
    ...Keys.COMMON,
    ...Keys.FILES,
    ...Keys.MENUS,
    menuGenerate: Keys.menu('Generate', 'G'),
    menuChannels: Keys.menu('Channels', 'C'),
    menuSplit: Keys.menu('Split', 'S'),
    play: { keys: ['Space'], does: 'Play or stop' },
    start: { keys: ['Home', 'Up'], does: 'The cursor to the start of the sound' },
    end: { keys: ['End', 'Down'], does: 'The cursor to the end of the sound' },
    selectToStart: { keys: ['Shift+Home', 'Shift+Up'], does: 'Select up to the start' },
    selectToEnd: { keys: ['Shift+End', 'Shift+Down'], does: 'Select up to the end' },
    left: { keys: ['Left'], does: 'The cursor a step left' },
    right: { keys: ['Right'], does: 'The cursor a step right' },
    fineLeft: { keys: ['Ctrl+Left'], does: 'The cursor one pixel left' },
    fineRight: { keys: ['Ctrl+Right'], does: 'The cursor one pixel right' },
    selectLeft: { keys: ['Shift+Left'], does: 'Select a step left' },
    selectRight: { keys: ['Shift+Right'], does: 'Select a step right' },
    selectFineLeft: { keys: ['Ctrl+Shift+Left'], does: 'Select one pixel left' },
    selectFineRight: { keys: ['Ctrl+Shift+Right'], does: 'Select one pixel right' },
    selectAll: { keys: ['Ctrl+A'], does: 'Select the whole sound' },
    delete: { keys: ['Delete'], does: 'Delete the selection' },
    // '=' is the key + is on where + needs Shift (as in Bloom).
    zoomIn: { keys: ['+', '='], does: 'Zoom in' },
    zoomOut: { keys: ['-'], does: 'Zoom out' },
    zoomAll: { keys: ['Ctrl+0'], does: 'Show the whole sound' },
    nextSound: { keys: ['Ctrl+Tab'], does: 'Show the next sound' },
    previousSound: { keys: ['Ctrl+Shift+Tab'], does: 'Show the sound before' },
    closeSound: { keys: ['Ctrl+W'], does: 'Close the sound' },
    apply: { keys: ['Enter'], does: 'In a number box: apply its tool' },
    closeMenu: { keys: ['Escape'], does: 'Close an open menu' },
  };

  // The buttons whose hover text names a shortcut, and the action it is.
  const BUTTONS = {
    'btn-open': 'openFile',
    'btn-save': 'saveProject',
    'btn-open-project': 'openProject',
    'btn-save-as': 'saveProjectAs',
    'btn-export-wav': 'export',
    'btn-file-export': 'export',
    'btn-undo': 'undo',
    'btn-redo': 'redo',
    'btn-help': 'help',
    'btn-delete': 'delete',
    'btn-play': 'play',
    'btn-to-start': 'start',
    'btn-zoom-fit': 'zoomAll',
  };

  const api = { WAVE_KEYS, BUTTONS };
  root.WaveKeys = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
