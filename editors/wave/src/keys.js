// Wave's keyboard shortcuts: a table { action: { keys, does } } for each mode, on the shared ones
// (../../shared/keys.js). app.js asks Keys.action(TABLES[mode], ev) which action a key press is, and
// tests/help.test.js checks the help page and the buttons' hover texts against the same tables. In
// Compose the letters and digits play the piano (typing.js), so no shortcut is one of them alone. No
// browser APIs.
(function (root) {
  'use strict';

  const Keys = root.Keys || (typeof require === 'function' ? require('../../../shared/keys.js') : null);

  // The same in every mode. (A function key changes mode, and Tab moves the focus as usual.)
  const EVERYWHERE = {
    ...Keys.COMMON,
    ...Keys.FILES,
    ...Keys.MENUS,
    modeEdit: { keys: ['F2'], does: 'Edit: cut and change one sound' },
    modeCompose: { keys: ['F3'], does: 'Compose: write the notes of a song' },
    modeSound: { keys: ['F4'], does: 'Sound: shape the sound of a track' },
    modeMix: { keys: ['F5'], does: 'Mix: the volumes, the effects and Render' },
    playSong: { keys: ['Ctrl+Space'], does: 'Play or stop the song, or the pattern with Loop pattern on' },
  };

  const WAVE_KEYS = {
    ...EVERYWHERE,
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
    cut: { keys: ['Ctrl+X'], does: 'Copy the selection and remove it' },
    copy: { keys: ['Ctrl+C'], does: 'Copy the selection' },
    paste: { keys: ['Ctrl+V'], does: 'Put what was copied in at the cursor, or in place of the selection' },
    pasteMix: { keys: ['Ctrl+Shift+V'], does: 'Lay what was copied on top of the sound, at the Level of Mix in file' },
    // '=' is the key + is on where + needs Shift (as in Bloom).
    zoomIn: { keys: ['+', '='], does: 'Zoom in' },
    zoomOut: { keys: ['-'], does: 'Zoom out' },
    zoomAll: { keys: ['Ctrl+0'], does: 'Show the whole sound' },
    nextSound: { keys: ['Ctrl+Tab'], does: 'Show the next sound' },
    previousSound: { keys: ['Ctrl+Shift+Tab'], does: 'Show the sound before' },
    closeSound: { keys: ['Ctrl+W'], does: 'Close the sound' },
    apply: { keys: ['Enter'], does: 'In a number box: apply its tool' },
    closeMenu: { keys: ['Escape'], does: 'Close an open menu, or silence the song and what rings on' },
  };

  // With notes chosen, the arrows move them. With none, they move the playhead and the cursor on it. Only
  // what `repeats` is done again and again while its keys are held down.
  const COMPOSE_KEYS = {
    ...EVERYWHERE,
    menuPattern: Keys.menu('Pattern', 'P'),
    menuTrack: Keys.menu('Track', 'T'),
    menuSong: Keys.menu('Song', 'O'),
    menuRecording: Keys.menu('Recording', 'D'),
    play: { keys: ['Space'], does: 'Play or stop the song, or the pattern with Loop pattern on' },
    playStart: { keys: ['Shift+Space'], does: 'Play from the start of the pattern, or of the song' },
    toGrid: { keys: ['F6'], does: 'The keyboard to the grid' },
    record: { keys: ['Ctrl+R'], does: 'Record what you play into the pattern, or stop recording' },
    earlier: { repeats: true, keys: ['Up'], does: 'The playhead a row up. Chosen notes: a row earlier' },
    later: { repeats: true, keys: ['Down'], does: 'The playhead a row down. Chosen notes: a row later' },
    lower: { repeats: true, keys: ['Left'], does: 'The cursor a key to the left. Chosen notes: a semitone lower' },
    higher: { repeats: true, keys: ['Right'], does: 'The cursor a key to the right. Chosen notes: a semitone higher' },
    octaveLower: { repeats: true, keys: ['Shift+Left'], does: 'The same, an octave' },
    octaveHigher: { repeats: true, keys: ['Shift+Right'], does: 'The same, an octave' },
    shorter: { repeats: true, keys: ['Shift+Up'], does: 'Chosen notes: a row shorter' },
    longer: { repeats: true, keys: ['Shift+Down'], does: 'Chosen notes: a row longer' },
    barUp: { repeats: true, keys: ['Ctrl+Up'], does: 'The playhead a bar up' },
    barDown: { repeats: true, keys: ['Ctrl+Down'], does: 'The playhead a bar down' },
    start: { keys: ['Home'], does: 'The playhead to the start of the pattern' },
    end: { keys: ['End'], does: 'The playhead to the last row' },
    put: { keys: ['Insert'], does: 'Add a note at the cursor, or remove the one there' },
    chooseMore: { keys: ['Ctrl+Enter'], does: 'Choose the note at the cursor too, or not any more' },
    delete: { keys: ['Delete'], does: 'Remove the chosen notes, or the one at the cursor' },
    noteBox: { keys: ['Enter'], does: 'The settings of the chosen notes, or of the one at the cursor' },
    selectAll: { keys: ['Ctrl+A'], does: 'Choose all of the track\'s notes in the pattern' },
    copy: { keys: ['Ctrl+C'], does: 'Copy the chosen notes' },
    cut: { keys: ['Ctrl+X'], does: 'Cut the chosen notes' },
    paste: { keys: ['Ctrl+V'], does: 'Paste notes at the playhead' },
    duplicate: { keys: ['Ctrl+D'], does: 'Put a copy of the chosen notes right after them' },
    quantize: { keys: ['Ctrl+Q'], does: 'Move the chosen notes to the nearest rows' },
    sample: { keys: ['Ctrl+M'], does: 'Make the chosen notes a sample, or all of the track\'s in the pattern' },
    octaveDown: { repeats: true, keys: ['PageDown'], does: 'The keys you play with: an octave lower' },
    octaveUp: { repeats: true, keys: ['PageUp'], does: 'The keys you play with: an octave higher' },
    nextTrack: { repeats: true, keys: ['Ctrl+Tab'], does: 'The next track' },
    previousTrack: { repeats: true, keys: ['Ctrl+Shift+Tab'], does: 'The track before' },
    moreRows: { repeats: true, keys: ['+', '='], does: 'More rows per beat' },
    fewerRows: { repeats: true, keys: ['-'], does: 'Fewer rows per beat' },
    closeMenu: { keys: ['Escape'], does: 'Close a menu or a box, stop a drag, let go of the chosen notes, or silence everything that sounds' },
  };

  // In Sound the letters and digits play too. The arrows are for the knobs.
  const SOUND_KEYS = {
    ...EVERYWHERE,
    menuPreset: Keys.menu('Preset', 'R'),
    play: COMPOSE_KEYS.play,
    playStart: COMPOSE_KEYS.playStart,
    octaveDown: COMPOSE_KEYS.octaveDown,
    octaveUp: COMPOSE_KEYS.octaveUp,
    nextTrack: COMPOSE_KEYS.nextTrack,
    previousTrack: COMPOSE_KEYS.previousTrack,
    closeMenu: { keys: ['Escape'], does: 'Close a menu, take back what a knob or a slider is being turned to, or silence everything that sounds' },
  };

  // In Mix the same, where the next track is the next strip.
  const MIX_KEYS = {
    ...EVERYWHERE,
    play: COMPOSE_KEYS.play,
    playStart: COMPOSE_KEYS.playStart,
    octaveDown: COMPOSE_KEYS.octaveDown,
    octaveUp: COMPOSE_KEYS.octaveUp,
    nextTrack: { ...COMPOSE_KEYS.nextTrack, does: 'The next strip' },
    previousTrack: { ...COMPOSE_KEYS.previousTrack, does: 'The strip before' },
    toEffect: { keys: ['F6'], does: 'The keyboard to the knobs of the chosen effect, or back to it in its strip' },
    closeMenu: SOUND_KEYS.closeMenu,
  };

  const TABLES = { edit: WAVE_KEYS, compose: COMPOSE_KEYS, sound: SOUND_KEYS, mix: MIX_KEYS };

  // The buttons whose hover text names a shortcut, and the action it is.
  const BUTTONS = {
    'mode-edit': 'modeEdit',
    'mode-compose': 'modeCompose',
    'mode-sound': 'modeSound',
    'mode-mix': 'modeMix',
    'btn-render': 'export',
    'btn-previous-track': 'previousTrack',
    'btn-next-track': 'nextTrack',
    'btn-keys-lower': 'octaveDown',
    'btn-keys-higher': 'octaveUp',
    'btn-song-play': 'playSong',
    'btn-record': 'record',
    'btn-note-cut': 'cut',
    'btn-note-copy': 'copy',
    'btn-note-paste': 'paste',
    'btn-note-duplicate': 'duplicate',
    'btn-note-delete': 'delete',
    'btn-note-all': 'selectAll',
    'btn-note-quantize': 'quantize',
    'btn-note-sample': 'sample',
    'btn-note-settings': 'noteBox',
    'btn-open': 'openFile',
    'btn-save': 'saveProject',
    'btn-open-project': 'openProject',
    'btn-save-as': 'saveProjectAs',
    'btn-export-wav': 'export',
    'btn-file-export': 'export',
    'btn-undo': 'undo',
    'btn-redo': 'redo',
    'btn-cut': 'cut',
    'btn-copy': 'copy',
    'btn-paste': 'paste',
    'btn-paste-mix': 'pasteMix',
    'btn-help': 'help',
    'btn-settings': 'settings',
    'btn-delete': 'delete',
    'btn-play': 'play',
    'btn-to-start': 'start',
    'btn-zoom-fit': 'zoomAll',
  };

  const api = { WAVE_KEYS, COMPOSE_KEYS, SOUND_KEYS, MIX_KEYS, TABLES, BUTTONS };
  root.WaveKeys = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
