// Sound's presets: the list to the left, for a synth and a sampler, and the Preset menu, which has the kits too. The
// rules are in presets.js, and the files are the main process's (main/presets.js).
/* global WaveApp, WavePresets, WaveProject, WaveSong, WAV */
(function () {
  'use strict';

  const App = WaveApp;
  const { $, state, kajiba, make, write, titled, cutName, setStatus, showItems, choose, arrows, reveal, decode, setDoc, removeSound, song, track, isKit, changeSong, tryChange, keepSoon, markSong,
    chosen, soundById } = App;

  const list = $('preset-list'), find = $('preset-find'), box = $('preset-name'), kits = $('kit-preset'), menu = $('menu-preset');
  const LONGEST = 60; // characters of a name
  const HEADING = 'group:'; // before the id of a heading in the list

  // ---------- which there are ----------

  // The names of one's own, by kind, and what is known of them: an id to its instrument, or null when it cannot be
  // read. They are read when they are first needed.
  const mine = { synth: [], sampler: [], drums: [] };
  const known = new Map();
  const keyOf = (kind, id) => kind + ' ' + id;

  async function refresh() {
    for (const kind of Object.keys(mine)) {
      try {
        mine[kind] = await kajiba.presets.list(kind);
      } catch (err) {
        setStatus('Could not read your presets: ' + err.message, true);
      }
    }
    App.showCompose();
  }

  // The instrument of a preset, or null while it is not known (or when there is none).
  function instrumentOf(kind, { id, name, mine: isMine }) {
    if (!isMine) return WavePresets.builtIn(kind, id);
    const key = keyOf(kind, id);
    if (!known.has(key)) {
      known.set(key, null);
      kajiba.presets.read(kind, name).then(({ data, sounds }) => {
        known.set(key, WavePresets.read(kind, data, sounds));
        App.showCompose();
      }).catch(() => {}); // it is said when one loads it
    }
    return known.get(key);
  }

  // ---------- loading one ----------

  const sameSound = (a, b) => a.sr === b.sr && a.chs.length === b.chs.length && a.chs[0].length === b.chs[0].length && a.chs.every((ch, c) => ch.every((x, i) => x === b.chs[c][i]));

  async function load(preset) {
    if (state.busy) return;
    const { track: where } = chosen(), { kind } = track();
    if (preset.mine) {
      await loadMine(preset, where, kind);
      return;
    }
    const instrument = WavePresets.builtIn(kind, preset.id);
    if (track().preset === preset.id && WavePresets.isAs(track(), instrument)) {
      setStatus('It is as ' + preset.name + ' already');
      return;
    }
    // Going through the list with the arrows is one undo step, as long as one does not stop.
    tryChange('Load preset', (s) => WavePresets.load(s, where, preset.id, instrument), {}, 'preset ' + where);
    keepSoon();
    if (track().preset === preset.id) setStatus('Loaded ' + preset.name);
  }

  // One of one's own, with its sounds. A sound that is open already is used again.
  async function loadMine({ id, name }, where, kind) {
    const { work } = state, read = new Map();
    let instrument = null, names = [];
    state.busy = true;
    App.updateUi();
    setStatus('Loading ' + name + '...');
    try {
      const { data, sounds } = await kajiba.presets.read(kind, name);
      instrument = WavePresets.read(kind, data, sounds);
      names = WavePresets.soundNames(data);
      const needed = new Set();
      WavePresets.withSounds(kind, instrument, (n) => { if (n) needed.add(n); return n; });
      for (const n of needed) read.set(n, await decode(await kajiba.presets.sound(kind, name, n)));
    } catch (err) {
      setStatus('Could not load ' + name + ': ' + err.message, true);
      instrument = null;
    }
    state.busy = false;
    App.updateUi();
    if (!instrument || state.work !== work || !WaveSong.trackOf(song(), where)) return;
    known.set(keyOf(kind, id), instrument);
    const added = [], ids = new Map();
    try {
      WavePresets.load(song(), where, id, instrument); // whether there is room for it, before anything is added
      for (const [n, doc] of read) {
        let sound = work.sounds.find((one) => one.doc && sameSound(one.doc, doc));
        if (!sound) {
          sound = setDoc(doc.chs, doc.sr, names[n - 1] || name + '.wav', { show: false });
          added.push(sound);
        }
        ids.set(n, sound.id);
      }
    } catch (err) {
      for (const sound of added) removeSound(sound);
      setStatus('Could not load ' + name + ': ' + err.message, true);
      return;
    }
    const here = WavePresets.withSounds(kind, instrument, (n) => ids.get(n) || 0);
    if (!changeSong('Load preset', (s) => WavePresets.load(s, where, id, here), { chosen: [], zone: 0 })) return;
    setStatus('Loaded ' + name + (added.length ? ', and added ' + WaveSong.fewNames(added.map((sound) => sound.name)) + ' to the sounds' : ''));
  }

  // ---------- saving and deleting ----------

  const typed = () => WaveProject.fileName(box.value, LONGEST);
  const same = (a, b) => a.toLowerCase() === b.toLowerCase(); // to Windows they are the same folder

  async function save() {
    const name = typed(), { track: where } = chosen(), { kind } = track(), { work } = state;
    if (state.busy) return;
    if (!name) {
      setStatus('Type a name for the preset first.', true);
      box.focus();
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
    let failed = null;
    try {
      const bytes = found.map(({ doc }) => new Uint8Array(WAV.encodeWav(doc.chs, doc.sr)));
      await kajiba.presets.save(kind, name, { ...data, sounds: found.map((sound) => sound.name) }, bytes);
    } catch (err) {
      failed = err;
    }
    state.busy = false;
    App.updateUi();
    if (failed) {
      setStatus('Could not save the preset: ' + failed.message, true);
      return;
    }
    known.delete(keyOf(kind, WavePresets.ofMine(name)));
    if (state.work === work && WaveSong.trackOf(song(), where)) markSong((s) => WaveSong.changeTrack(s, where, () => ({ preset: WavePresets.ofMine(name) })));
    await refresh();
    if (menu.open) App.leaveMenu(menu);
    const many = found.length === 1 ? ', with its sound' : found.length ? ', with its ' + found.length + ' sounds' : '';
    setStatus((replaced ? 'Replaced ' : 'Saved ') + name + many + (replaced ? '. The old one is in the Recycle Bin' : '. It is in every project'));
  }

  // The one that can be deleted: one's own that the track has, or in the list of kits. Or null.
  function deletable() {
    const id = isKit() ? kits.value : track().preset;
    return WavePresets.list(track().kind, mine[track().kind]).find((one) => one.mine && one.id === id) || null;
  }

  async function remove() {
    const preset = deletable(), { kind } = track();
    if (!preset || state.busy) return;
    try {
      await kajiba.presets.remove(kind, preset.name);
    } catch (err) {
      setStatus('Could not delete ' + preset.name + ': ' + err.message, true);
      return;
    }
    known.delete(keyOf(kind, preset.id));
    await refresh();
    if (menu.open) App.leaveMenu(menu);
    setStatus('Moved ' + preset.name + ' to the Recycle Bin. What you have made with it stays as it is');
  }

  // ---------- the list ----------

  arrows(list);

  const entries = new Map(); // an id in the list to its preset
  function makeRow(id) {
    const li = make('li', '');
    if (id.startsWith(HEADING)) {
      li.className = 'preset-group';
      li.textContent = id.slice(HEADING.length);
      return li;
    }
    const pick = make('button', 'pick', { type: 'button' });
    pick.append(make('span', 'name'), make('small', ''));
    pick.addEventListener('click', () => load(entries.get(id)));
    li.append(pick);
    return li;
  }

  // Whether the track is not as its preset any more. (Worked out once for each instrument.)
  let asked = null, answer = false;
  function isChanged() {
    const one = track(), entry = entries.get(one.preset), instrument = entry ? instrumentOf(one.kind, entry) : null;
    if (!instrument) return false;
    if (!asked || asked[0] !== one.instrument || asked[1] !== instrument) {
      asked = [one.instrument, instrument];
      answer = !WavePresets.isAs(one, instrument);
    }
    return answer;
  }

  function showList(kind) {
    const found = WavePresets.list(kind, mine[kind], find.value), rows = [];
    entries.clear();
    for (const preset of found) {
      if (!entries.size || rows[rows.length - 1].group !== preset.group) rows.push({ id: HEADING + preset.group, group: preset.group });
      rows.push(preset);
      entries.set(preset.id, preset);
    }
    const { preset: now } = track(), changed = isChanged(), isShown = entries.has(now);
    showItems(list, rows, makeRow, (li, { id, name, mine: isMine }, i) => {
      const [pick] = li.children;
      if (!pick) return;
      cutName(pick.children[0], name);
      write(pick.children[1], id === now && changed ? 'changed' : '');
      titled(pick, name + (isMine ? ', your own' : '') + ': click to load it. ' + (id === now && changed ? 'The sound has been changed since it was loaded. Loading it again takes that back' : 'Its settings are copied into the track'));
      choose(li, pick, id === now);
      if (!isShown && i === 1) pick.tabIndex = 0; // the first one
    });
    $('preset-none').hidden = found.length > 0;
    reveal(list, [kind, now].join());
  }

  find.addEventListener('input', () => App.showCompose());
  find.addEventListener('keydown', (ev) => {
    const first = list.querySelector('.pick');
    if (ev.key === 'ArrowDown' && first) first.focus();
    else if (ev.key !== 'Escape') return;
    else if (find.value) find.value = '';
    else find.blur();
    ev.preventDefault();
    ev.stopPropagation();
    App.showCompose();
  });

  // ---------- the menu ----------

  let listed = '';
  function showKits() {
    const now = JSON.stringify(mine.drums);
    if (now === listed) return;
    listed = now;
    const before = kits.value, groups = new Map();
    for (const { id, name, group } of WavePresets.list('drums', mine.drums)) {
      if (!groups.has(group)) groups.set(group, make('optgroup', '', { label: group }));
      groups.get(group).append(new Option(name, id));
    }
    kits.replaceChildren(...groups.values());
    if ([...kits.options].some((one) => one.value === before)) kits.value = before;
  }

  function showMenu() {
    const { kind } = track(), gone = deletable(), name = typed();
    $('kit-presets').hidden = kind !== 'drums';
    showKits();
    write($('btn-preset-save'), mine[kind].some((one) => same(one, name)) ? 'Replace preset' : 'Save preset');
    write($('btn-preset-delete'), gone ? 'Delete ' + gone.name : 'Delete preset');
    for (const id of ['btn-preset-save', 'btn-kit-load', 'btn-preset-as']) $(id).disabled = state.busy;
    $('btn-preset-delete').disabled = !gone || state.busy;
  }

  // It opens with the name of one's own that the track has, to be replaced.
  menu.addEventListener('toggle', () => {
    if (!menu.open) return;
    const { preset, kind } = track(), own = WavePresets.list(kind, mine[kind]).find((one) => one.id === preset);
    if (kind === 'drums' && own) kits.value = own.id;
    box.value = own && own.mine ? own.name : '';
    box.select();
    showMenu();
  });
  box.addEventListener('input', showMenu);
  box.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter') return;
    ev.preventDefault();
    save();
  });
  kits.addEventListener('change', showMenu);
  $('btn-preset-save').addEventListener('click', save);
  $('btn-preset-delete').addEventListener('click', remove);
  $('btn-kit-load').addEventListener('click', async () => {
    const preset = WavePresets.list('drums', mine.drums).find((one) => one.id === kits.value);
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

  function showPresets() {
    const { kind } = track();
    $('presets').hidden = kind === 'drums';
    if (kind !== 'drums') showList(kind);
    showMenu();
  }

  refresh();
  Object.assign(App, { showPresets });
})();
