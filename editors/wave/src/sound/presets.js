// Sound's presets: the list to the left, for a synth and a sampler, and the Preset menu, which has the kits too. The
// rules are in presets.js, and the files are the main process's (main/presets.js).
/* global WaveApp, WaveCompose, WaveFingerprint, WaveParts, WavePresets, WaveProject, WaveSfz, WaveSong, WaveSoundFont, WaveSounds, WAV */
(function () {
  'use strict';

  const App = WaveApp;
  const { $, state, kajiba, make, write, titled, attr, cutName, setStatus, clearError, showItems, choose, arrows, reveal, usedMouse, decode, setDoc, settleSounds, song, track, isKit, changeSong, tryChange, keepSoon,
    markSong, finish, isHeld, at, chosen, soundById } = App;

  const list = $('preset-list'), find = $('preset-find'), box = $('preset-name'), kits = $('kit-preset'), menu = $('menu-preset'), gone = $('btn-preset-delete');
  const LONGEST = 60; // characters of a name
  gone.replaceChildren(make('span', '', { textContent: 'Delete ' }), make('span', '')); // and which
  const HEADING = 'group:'; // before the id of a heading in the list

  // ---------- which there are ----------

  // The names of one's own, by kind, and what is known of them: an id to its instrument, or null when it cannot be
  // read. They are read when they are first needed.
  const mine = { synth: [], sampler: [], drums: [] };
  const known = new Map();
  const keyOf = (kind, id) => kind + ' ' + id;
  const used = new Set(); // what has been loaded or saved here: a song from someone else can only name one
  // The SoundFont that is open, or the folder of SFZ instruments, or null: { file (its name), read, and what
  // WaveSoundFont.open() gives }, or { file, folder (where it is), sfz: true, and what WaveSfz.folder() gives }.
  let font = null;
  let fontKit = null; // the kit that Open SoundFont picked in a drum track: the menu shows it when it opens next

  async function refresh() {
    for (const kind of Object.keys(mine)) {
      try {
        mine[kind] = await kajiba.presets.list(kind);
      } catch (err) {
        setStatus('Could not read your presets: ' + err.message, true);
      }
    }
    App.showCompose(); // and the menu with it
  }

  // The instrument of a preset, or null while it is not known (or when there is none).
  function instrumentOf(kind, { id, name, mine: isMine, index }) {
    const key = keyOf(kind, id);
    if (index !== undefined) {
      if (!known.has(key)) known.set(key, fontInstrument(kind, index));
      return known.get(key);
    }
    if (!isMine) return WavePresets.builtIn(kind, id);
    if (!known.has(key)) {
      known.set(key, null);
      kajiba.presets.read(kind, name).then(({ text, sounds }) => {
        known.set(key, WavePresets.readText(kind, text, sounds).instrument);
        App.showCompose();
      }).catch(() => {}); // it is said when one loads it
    }
    return known.get(key);
  }

  // One in the SoundFont, an instrument or a drum kit, or one of the folder's SFZ instruments, with its sounds. (Its tables, or
  // its .sfz, are in memory already.)
  const fromFont = (from, kind, index) => (from.sfz ? WaveSfz.instrument(from.files[index]) : (kind === 'drums' ? WaveSoundFont.kit : WaveSoundFont.instrument)(from, index));
  // Its instrument, or null when it cannot be played.
  function fontInstrument(kind, index) {
    try {
      return fromFont(font, kind, index).instrument;
    } catch (err) {
      return null; // it is said when one loads it
    }
  }

  // ---------- loading one ----------

  // One's own, and one in a SoundFont, is read from the disk, so going past it with the arrows does not load it: it is loaded where one stops
  // (or at once with the mouse). If something else is being done by then, it comes after that.
  const PAUSE = 350, AGAIN = 60; // ms
  const isOnDisk = ({ mine: isMine, index }) => isMine || index !== undefined;
  let wanted = 0, isWaiting = false, waitsFor = '';
  // Does not load what the arrows have just gone to after all. Gives whether it was waited for: undo is about that then.
  function dropWanted() {
    if (!isWaiting) return false;
    clearTimeout(wanted);
    isWaiting = false;
    last = null; // the list goes back to what the track has
    setStatus(waitsFor + ' was not loaded');
    App.showCompose();
    return true;
  }
  function want(preset, where) {
    const later = (ms) => { wanted = setTimeout(go, ms); };
    function go() {
      if (state.busy) {
        later(AGAIN);
        return;
      }
      isWaiting = false;
      if (state.mode === 'sound' && chosen().track === where) load(preset);
    }
    clearTimeout(wanted);
    isWaiting = true;
    waitsFor = preset.name;
    if (isOnDisk(preset) && !usedMouse()) later(PAUSE);
    else go();
  }

  const already = (name) => setStatus(name + ' is already loaded');

  async function load(preset) {
    if (state.busy) return;
    const { track: where } = chosen(), { kind } = track();
    if (isOnDisk(preset)) {
      await loadFrom(preset.mine ? ofMine(preset, kind) : ofFont(preset, kind), preset, where, kind);
      return;
    }
    const instrument = WavePresets.builtIn(kind, preset.id), has = WavePresets.isShape(kind, preset.id) ? WavePresets.shapeOf : WavePresets.presetIdOf;
    if (has(track()) === preset.id && WavePresets.isAs(track(), instrument)) {
      already(preset.name);
      return;
    }
    if (isHeld()) finish(); // what is being turned is about the old one
    // Going through the list with the arrows is one undo step, as long as one does not stop, and none when one comes back.
    tryChange('Load preset', (s, before) => WavePresets.load(before, where, preset.id, instrument), {}, 'preset ' + where);
    keepSoon();
    if (has(track()) === preset.id) setStatus('Loaded ' + preset.name);
  }

  // A preset that is on the disk, as what loadFrom() needs: open() gives { instrument, needed (the numbers of its sounds),
  // names (of all of them), left (the drums of a kit there was no room for) }, and then sound(n) gives { bytes (that it needs
  // when it is open), open() }.
  function ofMine({ name }, kind) {
    return {
      async open() {
        const { text, sounds } = await kajiba.presets.read(kind, name);
        return WavePresets.readText(kind, text, sounds);
      },
      async sound(n) {
        const file = await kajiba.presets.sound(kind, name, n), bytes = WAV.openBytes(file.buffer);
        if (bytes === null) throw new Error('its sound ' + n + ' is not one that Wave has saved.');
        return { bytes, open: () => decode(file) };
      },
    };
  }
  function ofFont({ index }, kind) {
    const from = font;
    let sounds = [];
    return {
      async open() {
        const found = fromFont(from, kind, index);
        ({ sounds } = found);
        return { instrument: found.instrument, names: sounds.map((one) => one.name), needed: sounds.map((_, i) => i + 1), left: found.left || [], lost: [found.layersLeft ? WaveSoundFont.leftSaid(found.layersLeft, !!found.instrument.drums) : '', WaveSfz.takesSaid(found.takesLeft || 0)].filter(Boolean).join('. ') };
      },
      async sound(n) { return from.sfz ? recording(from, sounds[n - 1]) : { bytes: WaveSoundFont.bytesOf(sounds[n - 1]), open: () => WaveSoundFont.soundOf(from, from.read, sounds[n - 1]) }; },
    };
  }
  // A recording of an SFZ instrument, as loadFrom() needs it: its header is read first, and it is opened as Open file opens a WAV.
  // The file is read in parts.
  async function recording({ folder }, { path }) {
    const where = path.join('\\'), file = folder + '\\' + where, read = (from, length) => kajiba.files.part(file, from, length);
    const unread = (err) => new Error('its recording ' + where + ' cannot be read: ' + err.message);
    const { bytes: needs, end } = await WAV.layoutOf(read).catch((err) => { throw unread(err); });
    // Only what is read is kept: a header can say more than the file has (security review 2026-12-05).
    async function open() {
      const pieces = [];
      for (let at = 0; at < end;) {
        const got = await read(at, Math.min(WaveSoundFont.PIECE, end - at));
        if (!got.length) break; // it ends before its header says
        pieces.push(got);
        at += got.length;
      }
      const bytes = new Uint8Array(pieces.reduce((sum, { length }) => sum + length, 0));
      pieces.reduce((at, piece) => { bytes.set(piece, at); return at + piece.length; }, 0);
      return decode(bytes).catch((err) => { throw unread(err); });
    }
    return { bytes: needs, open };
  }

  // Its sounds, in order: [{ n, doc, sound (the one it is already, or null) }]. It can be one of the
  // track's own, or another that is open, or one that came with a preset and is away. What there is room for is asked
  // before each one is opened, and again when it is. Nothing is added to the work.
  async function readSounds(source, needed, work, where, check) {
    const out = [], ofTrack = new Set(WaveParts.soundsOf(WaveSong.trackOf(work.song, where)));
    const isOpen = (one) => work.sounds.includes(one), away = [...work.brought.values()].map(({ sound }) => sound).filter((one) => !isOpen(one));
    const all = [...work.sounds.filter(({ doc }) => doc).sort((a, b) => ofTrack.has(b.id) - ofTrack.has(a.id)), ...away];
    let bytes = 0, count = 0; // of what will be open that is not now
    for (const n of needed) {
      const { bytes: will, open } = await source.sound(n);
      check();
      // One that is open already needs no more room, but it must be opened to be known again.
      if (!WaveSounds.hasRoomFor(work.sounds, bytes + will)) throw new Error(WaveSounds.NO_ROOM);
      const doc = await open(), isSame = (one) => WaveFingerprint.isSame(one.doc, doc), sound = all.find(isSame) || null;
      const twin = out.find((one) => (sound ? one.sound === sound : !one.sound && isSame(one)));
      check();
      if (!twin && !(sound && isOpen(sound))) {
        bytes += WaveSounds.bytesOf(doc.chs);
        count++;
        const refusal = WaveSounds.refusal(work, count, bytes);
        if (refusal) throw new Error(refusal);
      }
      out.push({ n, doc: twin ? twin.doc : doc, sound });
    }
    return out;
  }

  // One of these, with its sounds. They are in the work as long as the song has them (sounds.js).
  async function loadFrom(source, { id, name }, where, kind) {
    const { work } = state, goneBefore = work.gone || 0, task = App.beginTask();
    const failed = (err) => (err.name === 'AbortError' ? setStatus('Loading cancelled') : setStatus('Could not load ' + name + ': ' + err.message, true));
    let preset = null, read = [];
    state.busy = true;
    App.updateUi();
    setStatus('Loading ' + name + '... Press Cancel or Escape to stop.');
    try {
      preset = await source.open();
      read = await readSounds(source, preset.needed, work, where, task.check);
    } catch (err) {
      failed(err);
      preset = null;
    }
    task.end();
    state.busy = false;
    App.updateUi();
    if (!preset || state.work !== work || !WaveSong.trackOf(song(), where)) return;
    const { instrument, names } = preset, ids = new Map(), byDoc = new Map(), got = new Set();
    let next = null;
    try {
      WavePresets.load(song(), where, id, instrument); // whether the song has room for it, before anything is added
      for (const { n, doc, sound: is } of read) {
        let sound = is || byDoc.get(doc);
        if (!sound) {
          sound = setDoc(doc.chs, doc.sr, names[n - 1] || name + '.wav', { show: false, tab: false }); // no tab (sounds.js)
          work.brought.set(sound.id, { sound, doc: sound.doc });
          byDoc.set(doc, sound);
        }
        ids.set(n, sound.id);
        got.add(sound);
      }
      const here = WavePresets.withSounds(kind, instrument, (n) => ids.get(n) || 0);
      next = (s) => WavePresets.load(s, where, id, here);
    } catch (err) {
      settleSounds(); // none of them stay
      failed(err);
      return;
    }
    known.set(keyOf(kind, id), instrument);
    used.add(keyOf(kind, id));
    // Sound shows the layer that a note of usual strength plays, on the drum that is chosen (M2).
    const change = { chosen: [], zone: 0 }, loaded = (s) => {
      const made = next(s);
      change.layer = WaveCompose.usualLayer(made, at());
      return made;
    };
    if (WaveSong.isSame(next(song()), song())) {
      already(name);
    } else if (changeSong('Load preset', loaded, change)) {
      // Those of its recordings that have no tab are not seen in Edit, so it says where they are (Kajiba's docs/wave-brought-tabs.md).
      const recordings = [...got].filter((one) => !one.tab).length, { left = [], lost = '' } = preset;
      setStatus('Loaded ' + name + (recordings ? ': ' + recordings + (recordings === 1 ? ' recording, ' : ' recordings, ') + (kind === 'drums' ? 'played by its drums. Edit sound opens one in Edit' : 'in Source. Edit sound there opens one in Edit') : '') + (left.length ? '. There was no room in the kit for ' + WaveSong.fewNames(left) : '') + (lost ? '. ' + lost : ''));
    }
    settleSounds();
    if (work.gone > goneBefore) setStatus('Loaded ' + name + '. There was no room to keep all the sounds before it, so undo cannot bring all of them back');
  }

  // ---------- SoundFonts ----------

  function forgetFont() {
    for (const key of known.keys()) if (key.startsWith(keyOf('sampler', 'font:')) || key.startsWith(keyOf('drums', 'font:'))) known.delete(key);
  }

  // What is in a SoundFont that has been opened, and where it is.
  function foundIn({ file, total, presets }) {
    const many = (n, one) => n.toLocaleString('en') + ' ' + one + (n === 1 ? '' : 's'), kits = presets.filter(({ bank }) => bank === WaveSoundFont.DRUMS).length, others = presets.length - kits;
    const where = !kits ? 'They are first in the list of a sampler\'s presets' : !others ? 'They are in the Preset menu of a drum track' : 'The instruments are first in the list of a sampler\'s presets, and the kits are in the Preset menu of a drum track';
    return file + ' has ' + [others ? many(others, 'instrument') : '', kits ? many(kits, 'drum kit') : ''].filter(Boolean).join(' and ')
      + (presets.length < total ? ' in the first ' + presets.length.toLocaleString('en') + ' of its ' + total.toLocaleString('en') + ' presets' : '') + '. ' + where;
  }

  // What is in a folder of SFZ instruments that has been opened.
  function foundInFolder({ file, presets, switches, read, total }) {
    const many = (n, one) => n.toLocaleString('en') + ' ' + one + (n === 1 ? '' : 's');
    return file + ' has ' + many(presets.length, 'SFZ instrument') + (read < total ? ' in the first ' + read.toLocaleString('en') + ' of its ' + many(total, '.sfz file') : '')
      + '. They are first in the list of a sampler\'s presets' + (switches ? '. ' + many(switches, 'other') + ' with key switches ' + (switches === 1 ? 'is' : 'are') + ' left out, since a sampler in Wave cannot switch between sounds' : '');
  }

  // A SoundFont, or a folder of SFZ instruments: `pick()` asks which, and gives { name, open() } or null, and open() gives what
  // is in it. It is then in the lists instead of the one before.
  async function openOne(pick, what, describe) {
    if (state.busy) return;
    App.leaveMenu(menu);
    let picked = null, opened = null, mine = false;
    try {
      picked = await pick();
      if (!picked) return;
      if (state.busy) throw new Error('something else is being done. Open it again after that.');
      state.busy = mine = true;
      App.updateUi();
      setStatus('Opening ' + picked.name + '...');
      opened = await picked.open();
      setStatus(describe(opened));
    } catch (err) {
      setStatus('Could not open ' + (picked ? picked.name : what) + ': ' + err.message, true);
    }
    if (!mine) return;
    state.busy = false;
    App.updateUi();
    if (!opened) return;
    forgetFont();
    font = opened;
    find.value = ''; // it may hide them
    App.showCompose();
    App.showNow();
    list.scrollTop = 0;
    if (isKit()) {
      // Its first kit is the one to load.
      const first = [...kits.options].find((one) => one.value.startsWith('font:'));
      if (first) kits.value = fontKit = first.value;
      showMenu();
    } else if (!usedMouse()) find.focus(); // there one goes on
  }

  const openFont = () => openOne(async () => {
    const [file] = await kajiba.files.open({ title: 'Open a SoundFont', filters: [{ name: 'SoundFont', extensions: ['sf2'] }], inParts: true, remember: 'soundfonts' });
    if (!file) return null;
    const { path, name, size } = file, read = (from, length) => kajiba.files.part(path, from, length);
    return { name, open: async () => ({ ...await WaveSoundFont.open(read, size), file: name, read }) };
  }, 'the file', foundIn);

  // Each .sfz in the folder is read now, as many as there is room for. Their recordings are read when one is loaded.
  const openSfz = () => openOne(async () => {
    const dir = await kajiba.files.chooseFolder({ title: 'Open a folder of SFZ instruments', remember: 'soundfonts' });
    if (!dir) return null;
    const name = dir.split(/[\\/]/).filter(Boolean).pop() || dir, read = (file, length) => kajiba.files.part(dir + '\\' + file, 0, length);
    return { name, open: async () => ({ ...await WaveSfz.readFolder(name, await kajiba.files.list(dir), read), file: name, folder: dir, sfz: true }) };
  }, 'the folder', foundInFolder);

  $('btn-font-open').addEventListener('click', openFont);
  $('btn-sfz-open').addEventListener('click', openSfz);
  $('btn-font-close').addEventListener('click', () => {
    const { file } = font;
    forgetFont();
    font = null;
    App.leaveMenu(menu);
    setStatus('Closed ' + file + '. What you have loaded from it stays as it is');
    App.showCompose();
    App.showNow();
    App.giveFocus(list.querySelector('.chosen .pick'), list.querySelector('.pick'), find);
  });

  // ---------- saving and deleting ----------

  const typed = () => WaveProject.fileName(box.value, LONGEST);
  // Marks the box as wrong, in words too, or as right again.
  function setWrong(why) {
    if (why) {
      setStatus(why, true);
      box.setAttribute('aria-invalid', 'true');
      box.focus();
    } else if (box.hasAttribute('aria-invalid')) {
      box.removeAttribute('aria-invalid');
      clearError();
    }
  }
  const same = (a, b) => a.toLowerCase() === b.toLowerCase(); // to Windows they are the same folder

  async function save() {
    const name = typed(), { track: where } = chosen(), { kind } = track(), { work } = state;
    if (state.busy) return;
    if (!name) {
      setWrong(box.value.trim() ? 'A name needs a letter or a digit.' : 'Type a name for the preset first.');
      return;
    }
    const { data, sounds } = WavePresets.saved(track()), found = sounds.map(soundById);
    if (found.some((sound) => !sound || !sound.doc)) {
      setStatus('It cannot be saved as a preset: some of its sounds are missing.', true);
      return;
    }
    const replaced = mine[kind].some((one) => same(one, name));
    state.busy = true;
    App.updateUi();
    setStatus('Saving ' + name + '...');
    let failed = null, job = null;
    try {
      job = await kajiba.presets.begin(kind, name, replaced);
      for (const { doc } of found) await kajiba.presets.addSound(job, new Uint8Array(WAV.encodeWav(doc.chs, doc.sr)));
      await kajiba.presets.finish(job, { ...data, sounds: found.map((sound) => sound.name) });
    } catch (err) {
      failed = err;
      if (job !== null) kajiba.presets.cancel(job).catch(() => {}); // it may have ended already
    }
    await refresh(); // also when it failed: there may be others now, and then the button says so
    state.busy = false; // not before that: another Enter would save it again
    App.updateUi();
    showMenu();
    if (failed) {
      setStatus('Could not save the preset: ' + failed.message, true);
      return;
    }
    known.delete(keyOf(kind, WavePresets.ofMine(name)));
    used.add(keyOf(kind, WavePresets.ofMine(name)));
    find.value = ''; // it may have hidden the new one
    // It is the track's from now on, as if it had been loaded: a whole instrument, so with no shape on top (wave-shape-memory.md).
    if (state.work === work && WaveSong.trackOf(song(), where)) markSong((s) => WaveSong.changeTrack(s, where, () => ({ preset: WavePresets.ofMine(name), shape: '' })));
    // Sound is shown with the next picture, and until then what had the keyboard before the menu is still off from the save
    // (UX review 2026-12-06-6, L6: the Shape box, and the focus went to the page).
    App.showNow();
    if (menu.open) App.leaveMenu(menu);
    const many = found.length === 1 ? ', with its sound' : found.length ? ', with its ' + found.length + ' sounds' : '';
    setStatus((replaced ? 'Replaced ' : 'Saved ') + name + many + (replaced ? '. The old one is in the Recycle Bin' : '. It is in every project'));
  }

  // One's own that the track has, or null. It counts when it has been loaded or saved here, or when the track is still as it
  // is. Otherwise a song from someone else could choose which of one's presets Replace and Delete are about.
  function ownOf({ kind, preset, ...one }) {
    const own = mineOf(kind, preset);
    if (!own || used.has(keyOf(kind, own.id))) return own;
    const instrument = instrumentOf(kind, own);
    return instrument && WavePresets.isAs({ kind, ...one }, instrument) ? own : null;
  }

  // The one that can be deleted: the track's, or in a kit the one that is picked in the list. Or null.
  function deletable() {
    if (!isKit()) return ownOf(track());
    return mineOf('drums', kits.value);
  }

  async function remove(preset) {
    const { kind } = track();
    if (!preset || state.busy) return;
    let failed = null;
    state.busy = true; // another press of Delete is not about the next one
    App.updateUi();
    try {
      await kajiba.presets.remove(kind, preset.name);
      known.delete(keyOf(kind, preset.id));
    } catch (err) {
      failed = err;
    }
    const row = document.activeElement.closest('#preset-list li'), beside = row && [row.nextElementSibling, row.previousElementSibling].find((li) => li && li.querySelector('.pick'));
    await refresh();
    state.busy = false;
    App.updateUi();
    if (failed) {
      setStatus('Could not delete ' + preset.name + ': ' + failed.message, true);
      return;
    }
    if (beside) beside.querySelector('.pick').focus(); // it is not loaded
    if (menu.open) App.leaveMenu(menu);
    setStatus('Moved ' + preset.name + ' to the Recycle Bin. What you have made with it stays as it is');
  }

  // ---------- the list ----------

  arrows(list);
  list.setAttribute('aria-label', 'Presets');

  const entries = new Map(); // an id in the list to its preset
  const headingOf = (group) => 'preset-group-' + group.toLowerCase().replace(/\W+/g, '-');
  function makeRow(id) {
    const li = make('li', '');
    if (id.startsWith(HEADING)) {
      li.className = 'preset-group';
      li.id = headingOf(id.slice(HEADING.length));
      li.append(make('span', 'name'));
      cutName(li.firstElementChild, id.slice(HEADING.length));
      titled(li, id.slice(HEADING.length));
      return li;
    }
    const pick = make('button', 'pick', { type: 'button' });
    pick.append(make('span', 'name'), make('small', ''));
    pick.addEventListener('click', () => want(entries.get(id), chosen().track));
    li.append(pick);
    if (!entries.get(id).mine) return li;
    // The bin is for the mouse. The keyboard has Delete, so that the list has one stop for Tab.
    const bin = make('button', 'bin ic-only ic-trash', { type: 'button', tabIndex: -1, textContent: 'Delete' });
    bin.setAttribute('aria-hidden', 'true');
    bin.addEventListener('click', () => remove(entries.get(id)));
    li.classList.add('mine');
    li.append(bin);
    pick.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Delete' || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
      ev.preventDefault();
      ev.stopPropagation();
      if (!ev.repeat) remove(entries.get(id));
    });
    return li;
  }

  // All the presets of a kind, as WavePresets.list gives them, by their ids. Listed again only when what they come from
  // changes: a SoundFont has thousands, and they were listed for each step of a knob (review 2026-12-06, 3.3).
  let everyPreset = null;
  function presetsOf(kind) {
    const was = everyPreset;
    if (!was || was.kind !== kind || was.mine !== mine[kind] || was.font !== font) {
      const byId = new Map();
      for (const one of WavePresets.list(kind, mine[kind], '', font)) if (!byId.has(one.id)) byId.set(one.id, one);
      everyPreset = { kind, mine: mine[kind], font, byId };
    }
    return everyPreset.byId;
  }

  // One's own of a kind with an id, or null.
  const mineOf = (kind, id) => { const one = presetsOf(kind).get(id); return one && one.mine ? one : null; };

  // `work()` again only when something in `key` is another than the last time: it is asked for each step of a knob.
  function remembered() {
    let asked = null, answer = false;
    return (key, work) => {
      if (!asked || key.some((one, i) => one !== asked[i])) {
        asked = key;
        answer = work();
      }
      return answer;
    };
  }
  const presetChanged = remembered(), shapeChanged = remembered();
  const presetOf = (one) => presetsOf(one.kind).get(WavePresets.presetIdOf(one)) || null;
  // Whether the track is not as its preset any more (WavePresets.presetChanged).
  function isChanged() {
    const one = track(), entry = presetOf(one), instrument = entry ? instrumentOf(one.kind, entry) : null;
    if (!instrument) return false;
    return presetChanged([one.instrument, one.effects, instrument, one.shape], () => WavePresets.presetChanged(one, instrument));
  }
  // Whether a sampler is not as its shape `id` any more.
  function isShapeChanged(id) {
    const one = track(), instrument = WavePresets.builtIn('sampler', id);
    return shapeChanged([one.instrument, one.effects, instrument], () => !WavePresets.isAs(one, instrument));
  }

  // The list is shown again only when something it shows comes from has changed: it is asked for each step of a knob,
  // and a SoundFont's thousands of rows took 5 ms each time (review 2026-12-06, 3.3).
  let last = null; // what it was shown from: the kind, what was searched for, the presets, the track and its preset
  function showList(kind) {
    const now = WavePresets.presetIdOf(track()), { track: where } = chosen(), changed = isChanged();
    // A shape on top of the chosen one goes when it is loaded (wave-shape-memory.md), and its row says so (UX review 2026-12-06-6, L3).
    const top = WavePresets.isShape(kind, track().shape) ? WavePresets.SHAPES.find((one) => one.id === track().shape).name : '';
    const from = [kind, find.value, font, mine[kind], where, now, changed, top];
    if (last && from.every((one, i) => one === last.from[i])) return;
    const isAnother = !last || last.where !== where || last.now !== now;
    const found = WavePresets.list(kind, mine[kind], find.value, font).filter(({ id }) => !WavePresets.isShape(kind, id)), rows = [];
    entries.clear();
    for (const preset of found) {
      if (!entries.size || rows[rows.length - 1].group !== preset.group) rows.push({ id: HEADING + preset.group, group: preset.group });
      rows.push(preset);
      entries.set(preset.id, preset);
    }
    const isShown = entries.has(now);
    showItems(list, rows, makeRow, (li, { id, name, group, mine: isMine, note }, i) => {
      const [pick, bin] = li.children;
      if (id.startsWith(HEADING)) return;
      cutName(pick.children[0], name);
      write(pick.children[1], id === now && changed ? 'changed' : note || '');
      const said = id === now && changed, whole = name + (isMine ? ', your own' : note ? ', ' + note : '');
      titled(pick, whole + ': click to load it' + (id === now && top ? ' as it came, without ' + top : '') + '. ' + (said ? 'The sound has been changed since it was loaded. Loading it again takes that back' : 'Its settings are copied into the track') + (isMine ? '. Delete moves it to the Recycle Bin' : ''));
      attr(pick, 'aria-label', whole + (said ? ', changed' : ''));
      attr(pick, 'aria-describedby', headingOf(group));
      if (bin) titled(bin, 'Move ' + name + ' to the Recycle Bin. The track and your songs stay as they are (Delete, on its row)');
      choose(li, pick, id === now);
      if (!isShown && i === 1) pick.tabIndex = 0; // the first one
    });
    const words = find.value.trim(), { activeElement: el } = document, row = list.querySelector('.chosen .pick');
    $('preset-none').hidden = found.length > 0;
    write($('preset-none'), words ? `No preset matches "${words}"` : 'A sampler\'s presets here are recorded instruments: open a SoundFont or an SFZ folder in the Preset menu (Alt+R). Your own come here when you save them.');
    write($('preset-found'), !words ? '' : found.length === 1 ? '1 preset' : (found.length || 'No') + ' presets');
    reveal(list, [kind, now, words].join());
    // Undo has gone to another one, and the arrows go on from there. (Not from what will be loaded in a moment.)
    if (isAnother && row && el !== row && list.contains(el) && !isWaiting && !state.busy) row.focus();
    last = { from, where, now }; // only once it is shown: one that failed is tried again (code review 2026-12-06-3)
  }

  // What one searches for is about one kind of track, in one work.
  let sought = null;
  function showFind(kind) {
    if (sought && (sought.kind !== kind || sought.work !== state.work)) find.value = '';
    sought = { kind, work: state.work };
  }

  find.addEventListener('input', () => App.showCompose());
  find.addEventListener('keydown', (ev) => {
    App.showNow(); // what one has just typed may not have been used yet
    const first = list.querySelector('.pick');
    if (first && (ev.key === 'ArrowDown' || ev.key === 'Enter')) {
      first.click();
      first.focus(); // so that one can play it
    } else if (ev.key !== 'Escape') return;
    else if (find.value) find.value = '';
    else find.blur();
    ev.preventDefault();
    ev.stopPropagation();
    App.showCompose();
  });

  // ---------- the menu ----------

  let listed = '';
  function showKits() {
    const now = JSON.stringify([mine.drums, font && font.print]);
    if (now === listed) return;
    listed = now;
    const before = kits.value, groups = new Map();
    for (const { id, name, group, note } of WavePresets.list('drums', mine.drums, '', font)) {
      if (!groups.has(group)) groups.set(group, make('optgroup', '', { label: group }));
      groups.get(group).append(new Option(name + (note ? ' (' + note + ')' : ''), id));
    }
    kits.replaceChildren(...groups.values());
    if ([...kits.options].some((one) => one.value === before)) kits.value = before;
  }

  function showMenu() {
    const { kind } = track(), own = deletable(), name = typed(), now = presetOf(track());
    $('kit-presets').hidden = kind !== 'drums';
    showKits();
    titled(kits, (kits.selectedIndex < 0 ? '' : kits.selectedOptions[0].text + '. ') + 'Wave\'s own drum kits, and yours' + (font && !font.sfz ? ', and those in ' + font.file : ''));
    const [, called, changed] = $('kit-now').children;
    cutName(called, now ? now.name : 'no preset');
    write(changed, now && isChanged() ? ', changed' : '');
    titled($('kit-now'), now ? 'The kit has ' + now.name + (changed.textContent ? ', and has been changed since it was loaded' : '') : 'The kit has no preset, or one that is not here');
    write($('btn-preset-save'), mine[kind].some((one) => same(one, name)) ? 'Replace preset' : 'Save preset');
    cutName(gone.lastElementChild, own ? own.name : 'preset');
    titled(gone, (own ? 'Move ' + own.name + ' to the Recycle Bin' : 'Move a preset to the Recycle Bin') + ': your own that the track has, or the kit that is picked. Wave\'s own cannot be deleted');
    attr(gone, 'aria-label', 'Delete ' + (own ? own.name : 'preset'));
    for (const id of ['btn-preset-save', 'btn-kit-load', 'btn-preset-as']) $(id).disabled = state.busy;
    gone.disabled = !own || state.busy;
    $('btn-font-open').disabled = (kind !== 'sampler' && kind !== 'drums') || state.busy;
    $('btn-sfz-open').disabled = kind !== 'sampler' || state.busy;
    const close = $('btn-font-close'), isFolder = font && font.sfz;
    close.disabled = !font || state.busy;
    write(close, isFolder ? 'Close SFZ folder' : 'Close SoundFont');
    titled(close, isFolder ? 'Take the folder\'s SFZ instruments out of the list. The ones you have loaded stay as they are' : 'Take the SoundFont\'s instruments and kits out of the lists. The ones you have loaded stay as they are');
  }

  // It opens with the name of one's own that the track has, to be replaced. That is written as it opens (an observer comes
  // before anything else can), never at its toggle event, which comes a task later: a name typed by then was lost (2026-12-06).
  let opened = menu.open;
  new MutationObserver(() => {
    if (menu.open === opened) return;
    opened = menu.open;
    setWrong('');
    if (!menu.open) return;
    const { preset, kind } = track(), own = ownOf(track()), shown = kind === 'drums' && [fontKit, preset].find((id) => [...kits.options].some((one) => one.value === id));
    if (shown) kits.value = shown;
    fontKit = null;
    box.value = own ? own.name : '';
    box.select();
    showMenu();
    refresh(); // another Kajiba may have saved some
  }).observe(menu, { attributes: true, attributeFilter: ['open'] });
  box.addEventListener('input', () => {
    setWrong('');
    showMenu();
  });
  box.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter') return;
    ev.preventDefault();
    save();
  });
  kits.addEventListener('change', showMenu);
  $('btn-preset-save').addEventListener('click', save);
  gone.addEventListener('click', () => remove(deletable()));
  $('btn-kit-load').addEventListener('click', async () => {
    const preset = presetsOf('drums').get(kits.value);
    if (!preset) return;
    App.leaveMenu(menu);
    await load(preset);
  });
  // (The click would close the menu it opens.)
  $('btn-preset-as').addEventListener('click', (ev) => {
    ev.stopPropagation();
    menu.open = true;
    box.focus();
  });

  // ---------- a sampler's shapes ----------

  // Wave's own for a sampler, in the bar beside the track (John, 2026-12-05: in the list they were among the recorded
  // instruments). The first choice is never picked: it says what the sampler has when that is no shape, or one that has been
  // changed, so that picking that one again loads it.
  const shape = $('sound-shape'), unpicked = new Option('', '');
  unpicked.disabled = unpicked.hidden = true;
  shape.replaceChildren(unpicked, ...WavePresets.SHAPES.map(({ id, name }) => new Option(name, id)));
  shape.addEventListener('change', () => {
    const preset = WavePresets.SHAPES.find(({ id }) => id === shape.value);
    if (preset) want({ ...preset, mine: false }, chosen().track);
  });

  function showShape(kind) {
    $('sound-shape-label').hidden = kind !== 'sampler';
    if (kind !== 'sampler') return;
    const id = WavePresets.shapeOf(track()), one = WavePresets.SHAPES.find((shaped) => shaped.id === id), changed = !!one && isShapeChanged(id);
    write(unpicked, !one ? 'Choose a shape' : one.name + ', changed');
    shape.value = one && !changed ? one.id : '';
    shape.disabled = state.busy;
    titled(shape, (!one ? 'The sampler has no shape of Wave\'s. ' : 'The sampler has ' + one.name + (changed ? ', and has been changed since. Pick it again to go back to it. ' : '. '))
      + 'Pick one to load it. The recordings stay, and the rest of the sound is the shape\'s, with its effects');
  }

  function showPresets() {
    const { kind } = track();
    $('presets').hidden = kind === 'drums';
    showFind(kind);
    if (kind !== 'drums') showList(kind);
    showShape(kind);
    showMenu();
  }

  refresh();
  Object.assign(App, { showPresets, dropWanted });
})();
