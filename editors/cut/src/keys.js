// Cut's keyboard shortcuts as data (see shared/keys.js): the keydown handler in
// app.js asks Keys.action(CutKeys.TABLE, ev) which action a key press is, and
// tests/help.test.js holds help.html and the button hover texts to the same
// table. The shortcuts all three editors share come from Keys.COMMON; the rest
// follow Premiere and DaVinci Resolve (docs/design.md, "Kortkommandon").
(function (root) {
  'use strict';

  const Keys = root.Keys || require('../../../shared/keys.js');

  const TABLE = {
    ...Keys.COMMON,
    ...Keys.FILES,
    ...Keys.MENUS,
    play: { keys: ['Space'], does: 'Play or stop' },
    prevFrame: { keys: ['Left'], does: 'One frame back' },
    nextFrame: { keys: ['Right'], does: 'One frame forward' },
    back: { keys: ['Shift+Left'], does: 'Ten frames back' },
    forward: { keys: ['Shift+Right'], does: 'Ten frames forward' },
    first: { keys: ['Home'], does: 'The first frame of the sequence' },
    last: { keys: ['End'], does: 'The last frame of the sequence' },
    clipStart: { keys: ['Up'], does: 'The first frame of the clip, then of the clip before' },
    clipEnd: { keys: ['Down'], does: 'The last frame of the clip, then of the next' },
    startHere: { keys: ['I'], does: 'The current clip starts at the frame shown' },
    endHere: { keys: ['O'], does: 'The current clip ends at the frame shown' },
    remove: { keys: ['Delete'], does: 'Remove the current clip' },
    copyFrame: { keys: ['Ctrl+C'], does: 'Copy the frame shown' },
    generate: { keys: ['Ctrl+Enter'], does: 'Make the clip, in Create' },
    cancel: { keys: ['Escape'], does: 'Stop making clips, in Create' },
  };

  // The buttons and links that do an action of the table. Their hover text ends
  // with the action's keys in brackets, as in "Undo (Ctrl+Z)".
  const BUTTONS = {
    'btn-undo': 'undo',
    'btn-redo': 'redo',
    'btn-help': 'help',
    'btn-play': 'play',
    'btn-prev': 'prevFrame',
    'btn-next': 'nextFrame',
    'btn-to-start': 'first',
    'btn-start-here': 'startHere',
    'btn-end-here': 'endHere',
    'btn-remove': 'remove',
    'btn-copy-frame': 'copyFrame',
    'btn-open': 'openFile',
    'btn-open-project': 'openProject',
    'btn-save-project': 'saveProject',
    'btn-save-project-as': 'saveProjectAs',
    'btn-export': 'export',
    'btn-file-export': 'export',
    'cg-run': 'generate',
  };

  // The end of a hover text that names the action's keys: " (Ctrl+Y or Ctrl+Shift+Z)".
  const hint = (action) => ' (' + TABLE[action].keys.join(' or ') + ')';

  const api = { TABLE, BUTTONS, hint };
  root.CutKeys = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
