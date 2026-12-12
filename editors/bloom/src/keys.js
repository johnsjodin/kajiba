// Bloom's shortcuts, as a table (see shared/keys.js): { action: { keys, does } }.
// The keydown handler in app.js asks Keys.action(BLOOM_KEYS, ev) which action
// a key press is, and tests/help.test.js holds the help page's keyboard
// section to the same table. They follow Photoshop (docs/design.md,
// "Kortkommandon"). Mouse parts are written Click and Wheel; the help writes
// them in lower case. No browser APIs; runs in node tests.
(function (root) {
  'use strict';

  const Keys = root.Keys || require('../../../shared/keys.js');

  const BLOOM_KEYS = {
    ...Keys.COMMON,
    // Open file, Open project, Save project, Save project as, Export (design: "Menyn").
    ...Keys.FILES,
    // Alt and a letter open a menu (shared/menubar.js; the letters are the page's data-access).
    ...Keys.MENUS,
    menuImage: Keys.menu('Image', 'I'),
    menuCanvas: Keys.menu('Canvas', 'C'),
    menuCrop: Keys.menu('Crop', 'R'),
    menuBatch: Keys.menu('Many files', 'M'),
    copy: { keys: ['Ctrl+C'], does: 'Copy the picture' },
    // The browser's paste event does the pasting; the key is here for the help and the clash test.
    paste: { keys: ['Ctrl+V'], does: 'Paste a picture' },
    invert: { keys: ['Ctrl+I'], does: 'Invert the colours of the active layer' },
    fill: { keys: ['Shift+Backspace'], does: 'Fill the active layer with the brush colour (Krita)' },
    selectAll: { keys: ['Ctrl+A'], does: 'Select all' },
    deselect: { keys: ['Ctrl+D'], does: 'Deselect' },
    fit: { keys: ['Ctrl+0'], does: 'Show the whole picture' },
    actualSize: { keys: ['Ctrl+1'], does: 'Show the picture at 100%' },
    // The tools, named as in app.js's TOOLS.
    brush: { keys: ['B'], does: 'Brush' },
    eraser: { keys: ['E'], does: 'Eraser' },
    pipette: { keys: ['I'], does: 'Pipette' },
    move: { keys: ['V'], does: 'Move' },
    select: { keys: ['M'], does: 'Select' },
    lasso: { keys: ['L'], does: 'Lasso' },
    crop: { keys: ['C'], does: 'Crop' },
    wand: { keys: ['W'], does: 'Wand: select the area of like colour (Photoshop)' },
    spot: { keys: ['K'], does: 'Spots: click a thing and say what it should be; Refine and inpaint makes each again' },
    bucket: { keys: ['G'], does: 'Bucket: fill the area of like colour (Photoshop)' },
    pick: { keys: ['Alt+Click'], does: 'With the Brush or the Eraser: pick up the colour under the pointer' },
    peek: { keys: ['H'], does: 'Compare: the picture without the active layer, and with it again' },
    brushSmaller: { keys: ['['], does: 'Smaller brush' },
    brushLarger: { keys: [']'], does: 'Larger brush' },
    brushSize: { keys: ['Alt+Wheel'], does: 'Smaller or larger brush, by the step of [ and ]' },
    // '=' is the '+' key without Shift on an English keyboard.
    zoomIn: { keys: ['+', '='], does: 'Zoom in' },
    zoomOut: { keys: ['-'], does: 'Zoom out' },
    // A pinch on a touchpad reaches the page as Ctrl+wheel: it zooms too.
    zoom: { keys: ['Wheel', 'Ctrl+Wheel'], does: 'Zoom around the pointer' },
    apply: { keys: ['Enter'], does: 'Apply what is only shown, or crop, or apply the Refine result shown' },
    cancel: { keys: ['Escape'], does: 'Stop Refine, Upscale or With a model while it runs; else drop what is only shown, the crop rectangle or the selection; then close a menu' },
    clear: { keys: ['Delete', 'Backspace'], does: 'Rub out what is selected' },
    // In Generate (src/generate.js); there Escape stops the run.
    // In Characters (src/characters.js), where Open file, Save project, Save project as, Export, Undo and Redo are the character's.
    newCharacter: { keys: ['Ctrl+N'], does: 'In Characters: a new character' },
    generate: { keys: ['Ctrl+Enter'], does: 'In Create: generate. In Edit: refine or inpaint' },
    // Held down; app.js follows the key itself (onSpace), whatever modifiers come and go meanwhile.
    pan: { keys: ['Space'], does: 'Held: drag to move the view' },
  };

  // The action a turn of the mouse wheel is, with the modifiers held: written
  // as a key press called Wheel, so Keys.action finds it in the table. Shift is
  // left out, as for every key that is not a letter.
  function wheel(table, ev) {
    return Keys.action(table, { key: 'Wheel', ctrlKey: !!ev.ctrlKey, metaKey: !!ev.metaKey, altKey: !!ev.altKey, shiftKey: !!ev.shiftKey });
  }

  // The picture viewer's own, a window of its own (viewer.html, src/viewer.js); the help says them under Create's picture.
  const VIEWER_KEYS = {
    previous: { keys: ['Left', 'Up'], does: 'The picture made before' },
    next: { keys: ['Right', 'Down'], does: 'The picture made after' },
    first: { keys: ['Home'], does: 'The first picture in the row' },
    last: { keys: ['End'], does: 'The last picture in the row' },
    close: { keys: ['Escape'], does: 'Close the viewer' },
  };

  const api = { BLOOM_KEYS, VIEWER_KEYS, wheel };
  root.BLOOM_KEYS = BLOOM_KEYS;
  root.BloomKeys = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
