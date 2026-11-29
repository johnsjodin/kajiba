// Make sample, Merge tracks, Update and Unpack: what they do to the page's sounds and its song. The rules are in packing.js.
/* global WaveApp, WaveFingerprint, WavePacking, WaveParts, WaveProject, WaveSong, WaveSounds, EngineHost */
(function () {
  'use strict';

  const App = WaveApp;
  const { $, state, setStatus, showItems, write, titled, cutName, make, song, at, track, counted, changeSong, visit, setDoc, settleSounds, keepChange, stopSong, endTake, runJob } = App;

  const soundById = (id) => state.work.sounds.find((sound) => sound.id === id) || null;
  // What tells a sound from others: one of `made` ({ id: a doc }), or of those that are open.
  function printOf(made = new Map()) {
    const open = new Map(state.work.sounds.map((sound) => [sound.id, sound.doc]));
    return (id) => {
      const doc = made.get(id) || open.get(id);
      return doc ? WaveFingerprint.ofSound(doc) : WavePacking.MISSING;
    };
  }

  // ---------- making the sounds ----------

  // Renders what track `id` in the song `s` is made from, and gives the song where it plays that. `made` gets the new
  // sounds: an id to { doc, name }.
  async function fill(render, s, id, made) {
    const docs = new Map([...made].map(([one, { doc }]) => [one, doc])), { name } = WaveSong.everyTrack(s).find((one) => one.id === id);
    const jobs = WavePacking.jobs(s, id, printOf(docs)), rendered = [];
    // Before anything is rendered: whether all that is played is there, and whether the song has room for what is made.
    const open = [...state.work.sounds, ...[...made].map(([one, { doc }]) => ({ id: one, doc }))];
    const missing = [...new Set(jobs.flatMap((job) => WaveParts.lacking(job.song.tracks, open)))];
    if (missing.length) throw new Error('some of its sounds are missing: ' + WaveSong.fewNames(missing) + '.');
    WaveParts.roomForZones(s, jobs.length - WaveParts.zonesOf(WaveSong.everyTrack(s).find((one) => one.id === id)).length);
    for (const [i, job] of jobs.entries()) {
      const sounds = WaveParts.played(job.song, open).map(({ id: one, doc }) => ({ id: one, ...doc }));
      rendered.push(await render(job.song, { order: job.order, from: job.from, sounds }, 'Making ' + name + (jobs.length > 1 ? ' (' + (i + 1) + ' of ' + jobs.length + ')' : '')));
      const bytes = [...rendered.map(({ left, right }) => [left, right]), ...[...made.values()].map(({ doc }) => doc.chs)].reduce((sum, chs) => sum + WaveSounds.bytesOf(chs), 0);
      const refusal = WaveSounds.refusal(state.work, made.size + jobs.length, bytes);
      if (refusal) throw new Error(refusal);
    }
    const peak = rendered.reduce((most, { left, right }) => [left, right].reduce((top, side) => side.reduce((high, x) => Math.max(high, Math.abs(x)), top), most), 0);
    const { gain, lift } = WavePacking.gainFor(peak);
    const results = jobs.map((job, i) => {
      const { left, right } = rendered[i], sound = state.work.nextId + made.size;
      for (const side of [left, right]) for (let k = 0; k < side.length; k++) side[k] *= gain;
      const doc = { sr: EngineHost.RATE, chs: [left, right] };
      made.set(sound, { doc, name: name + (jobs.length > 1 ? ' - ' + WaveSong.patternOf(s, job.pattern).name : '') });
      return { ...job, sound, content: WaveFingerprint.ofSound(doc) };
    });
    return WavePacking.filled(s, id, results, lift);
  }

  // Puts a song with new sounds in place, as one undo step. They are open as long as the song plays them (sounds.js).
  // (`from` is the song that it was made of, which nothing can have changed meanwhile.)
  function place(label, from, next, made, change) {
    const { work } = state, added = [];
    if (song() !== from) throw new Error('the song has been changed meanwhile.');
    try {
      for (const [id, { doc, name }] of made) {
        const sound = setDoc(doc.chs, doc.sr, WaveProject.stem(name + '.wav') + '.wav', { show: false });
        if (sound.id !== id) throw new Error('something else was opened meanwhile.');
        work.brought.set(id, { sound, doc: sound.doc, made: true });
        added.push([sound, name]);
      }
      if (!changeSong(label, () => next, change)) throw new Error('the song was not changed.');
    } finally {
      settleSounds(); // those that the song does not play do not stay
    }
    // The old ones have gone, and their names with them.
    for (const [sound, name] of added) sound.name = WaveSounds.freeName(WaveProject.stem(name + '.wav') + '.wav', work.sounds.filter((one) => one !== sound).map((one) => one.name));
  }

  // Ends what is going on, and stops the song: it cannot be changed meanwhile.
  function ready() {
    if (state.busy) return false;
    App.finish();
    endTake();
    keepChange();
    stopSong();
    return true;
  }

  // `begin(song)` gives { song, id } (packing.js), and `says(track, before)` what is said when it is done. What was going on is
  // a part of the song by then.
  async function makeTrack(label, begin, change, says) {
    if (!ready()) return;
    const before = song();
    let began;
    try {
      began = begin(before);
    } catch (err) {
      setStatus(label + ' failed: ' + err.message, true);
      return;
    }
    await runJob({ begins: label + '...', failed: label + ' failed', stopped: label + ' cancelled' }, async (render) => {
      const made = new Map(), next = await fill(render, began.song, began.id, made);
      return () => {
        place(label, before, next, made, { track: began.id, ...change });
        return says(track(), before);
      };
    });
  }

  const maybe = (names) => (names.length ? '. It may sound a little different from before, because of ' + WaveSong.fewNames(names) : '');

  // The chosen notes become a sample, or all of the track's in the pattern when none are chosen.
  function makeSample() {
    let id = 0, left = false, count = '';
    makeTrack('Make sample', (before) => {
      const { pattern, chosen } = at(), all = App.notes().length;
      id = at().track;
      left = chosen.length > 0 && chosen.length < all;
      count = counted(chosen.length || all);
      return WavePacking.sample(before, { pattern, track: id, chosen });
    }, { chosen: [0] }, ({ name }, before) => 'Made ' + name + ' from ' + count + '. Unpack brings them back' + maybe(WavePacking.otherwise(before, [id], left)));
  }

  function mergeTracks(ids) {
    makeTrack('Merge tracks', (before) => WavePacking.merge(before, ids), { chosen: [] },
      (one, before) => 'Made ' + one.name + ' from ' + WavePacking.madeFrom(song(), one) + '. Unpack brings them back' + maybe(WavePacking.otherwise(before, ids)));
  }

  // Makes a track again, as what it was made from is now, with those inside it first.
  async function updateTrack(id) {
    if (!ready()) return;
    const { name } = WaveSong.trackOf(song(), id), changed = new Set(WaveSong.trackOf(song(), id).packed.made.filter(({ sound, content }) => soundById(sound) && printOf()(sound) !== content).map(({ sound }) => soundById(sound).name));
    await runJob({ begins: 'Updating ' + name + '...', failed: 'Could not update ' + name, stopped: 'Update cancelled' }, async (render) => {
      const made = new Map(), print = printOf(new Map());
      const now = (one) => (made.has(one) ? WaveFingerprint.ofSound(made.get(one).doc) : print(one));
      const before = song();
      let next = before;
      for (let stale = WavePacking.nextStale(next, id, now); stale !== null; stale = WavePacking.nextStale(next, id, now)) next = await fill(render, next, stale, made);
      return () => {
        if (next === before) return name + ' is already up to date';
        place('Update', before, next, made, {});
        // Those that have been changed in Edit are one's own, and are not lost.
        return 'Updated ' + name + (changed.size ? '. What you had changed in Edit is still there: ' + WaveSong.fewNames([...changed]) : '');
      };
    });
  }

  function unpackTrack(id) {
    const before = WaveSong.trackOf(song(), id), from = WavePacking.madeFrom(song(), before);
    let out = null;
    if (!changeSong('Unpack', (s) => (out = WavePacking.unpack(s, id)).song)) return;
    visit({ track: out.id });
    setStatus('Unpacked ' + before.name + ': ' + from + (from.startsWith('1 ') ? ' is' : ' are') + ' back'
      + (out.notes ? '. It stays, as it has ' + out.notes + (out.notes === 1 ? ' note' : ' notes') + ' of its own' : '') + '. Undo packs it again (Ctrl+Z)');
  }

  // Whether a track should be made again. It is asked each time Compose is shown, and remembers what it can (packing.js).
  // When it cannot be told, Update says why, and the rest is shown.
  function isStale(one) {
    if (!one.packed) return false;
    try {
      return WavePacking.nextStale(song(), one.id, printOf()) !== null;
    } catch (err) {
      return true;
    }
  }

  // The sounds of a project that were made from its song, and have not been changed: they go when they are made again.
  function knowMade(work) {
    const byId = new Map(work.sounds.filter((sound) => sound.doc).map((sound) => [sound.id, sound]));
    const ids = WavePacking.madeSounds(work.song, (id) => (byId.has(id) ? WaveFingerprint.ofSound(byId.get(id).doc) : null));
    for (const id of ids) work.brought.set(id, { sound: byId.get(id), doc: byId.get(id).doc, made: true });
  }

  // ---------- which tracks to merge ----------

  const box = $('merge-box'), list = $('merge-list'), opener = $('btn-merge');
  let picked = new Set();

  function openMergeBox() {
    if (state.busy) return;
    if (closeMergeBox()) return;
    App.closeNoteBox();
    App.closePointBox();
    picked = new Set([at().track]);
    box.hidden = false;
    opener.setAttribute('aria-expanded', 'true');
    showMerge();
    const first = list.querySelector('input:checked');
    first.focus();
    first.scrollIntoView({ block: 'nearest' });
  }

  // Gives whether it was open.
  function closeMergeBox() {
    if (box.hidden) return false;
    const inside = box.contains(document.activeElement);
    box.hidden = true;
    opener.setAttribute('aria-expanded', 'false');
    if (inside) opener.focus();
    return true;
  }

  function mergeRow(id) {
    const li = make('li', ''), label = make('label', 'check'), tick = make('input', '', { type: 'checkbox' });
    label.append(tick, make('span', 'name'));
    li.append(label);
    tick.addEventListener('change', () => {
      if (tick.checked) picked.add(id);
      else picked.delete(id);
      showMerge();
    });
    return li;
  }

  function showMerge() {
    opener.disabled = state.busy;
    if (box.hidden) return;
    const s = song(), ids = s.tracks.map(({ id }) => id).filter((id) => picked.has(id)), chosen = s.tracks.filter(({ id }) => picked.has(id));
    showItems(list, s.tracks, mergeRow, (li, one) => {
      const [tick, name] = li.firstElementChild.children;
      tick.checked = picked.has(one.id);
      cutName(name, one.name);
      titled(li.firstElementChild, 'Merge ' + one.name);
      li.style.setProperty('--track', `var(--track-${one.colour})`);
    });
    const muted = chosen.filter((one) => WaveSong.silent(s).includes(one.name) && one.mix.mute).map(({ name }) => name), other = WavePacking.otherwise(s, ids);
    const notes = [
      ids.length ? 'One sound for each pattern' : 'Choose the tracks to merge',
      muted.length ? 'Muted now, but heard in it: ' + WaveSong.fewNames(muted) : '',
      other.length ? 'It may sound a little different, because of ' + WaveSong.fewNames(other) : '',
    ].filter(Boolean).join('. ') + '.';
    write($('merge-note'), notes);
    titled($('merge-note'), notes);
    $('btn-merge-tracks').disabled = !ids.length || state.busy;
  }

  opener.addEventListener('click', openMergeBox);
  $('btn-merge-cancel').addEventListener('click', closeMergeBox);
  $('btn-merge-tracks').addEventListener('click', () => {
    const ids = song().tracks.map(({ id }) => id).filter((id) => picked.has(id));
    closeMergeBox();
    mergeTracks(ids);
  });
  // A press anywhere else closes it.
  window.addEventListener('pointerdown', (ev) => { if (!box.contains(ev.target) && !opener.contains(ev.target)) closeMergeBox(); }, true);

  Object.assign(App, { makeSample, updateTrack, unpackTrack, isStale, knowMade, showMerge, closeMergeBox });
})();
