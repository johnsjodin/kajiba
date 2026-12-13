// Wave's copy of unsaved work (shared/recover.js says when one is due), and opening one after a crash: the sounds and the song as a
// project has them (project.js), each written again only when it has changed. A sound's samples and a song are never changed in
// place, so the same one is the same file.
/* global WaveApp, KajibaProject, KajibaRecover, KajibaPrints, WaveProject, WaveSounds, WAV */
(function () {
  'use strict';

  const App = WaveApp;
  const { EDITOR, kajiba, state, project, setStatus, canSave, showWork, unsaved } = App;
  const R = kajiba.recovery;
  const run = Date.now().toString(36); // names no copy opened here has
  let files = new WeakMap(), made = 0; // a doc or a song to the fingerprint of the file that has it

  async function fileFor(thing, ext, bytesOf) {
    if (!files.has(thing)) {
      const bytes = await bytesOf(), name = run + '-' + ++made + ext;
      await R.write(EDITOR, name, bytes);
      files.set(thing, { name, size: bytes.length, sha256: await KajibaPrints.sha256(bytes, crypto.subtle) });
    }
    return files.get(thing);
  }

  // What the start page calls it: "the song, laugh.wav and 2 more sounds".
  function labelOf(sounds, song) {
    const [first] = sounds, more = sounds.length - 1;
    return [song && 'the song', first && first.name + (more > 0 ? ' and ' + more + (more > 1 ? ' more sounds' : ' more sound') : '')].filter(Boolean).join(', ');
  }

  // The work as it is when this is called: a sound opened or closed meanwhile is for the next copy.
  async function write(fresh) {
    if (!canSave()) return false;
    if (fresh) files = new WeakMap();
    const { work } = state, { nextId, song } = work, shown = work.shown.id || null, home = project();
    const hasSong = WaveSounds.hasSong(work);
    const sounds = work.sounds.filter((s) => s.doc || s.stored).map(({ id, name, doc, source, stored, tab }) => ({ id, name, doc, source, stored, tab }));
    const list = [], paths = [], beside = {};
    // Before the sounds: a song can refuse, and they are large.
    const songFile = hasSong ? await fileFor(song, '.json', () => new TextEncoder().encode(App.textOf(song))) : null;
    for (const { id, name, doc, source, stored, tab } of sounds) {
      // One whose files are missing keeps what its project says of it, so that a save does not lose it.
      const edit = doc ? await fileFor(doc, '.wav', () => WAV.encodeWavSlowly(doc.chs, doc.sr, () => new Promise((done) => setTimeout(done)))) : stored.edit;
      const shape = doc ? { sampleRate: doc.sr, channels: doc.chs.length, samples: doc.chs[0].length, loop: doc.loop } : stored.shape;
      list.push({ ...shape, id, name, source: null, edit, tab });
      beside[id] = { source: source && { entry: source.entry || null, at: source.path ? paths.push(source.path) - 1 : null }, stored: doc ? null : stored.project };
    }
    const data = WaveProject.record({ nextId, shown, song: songFile, sounds: list });
    WaveProject.read(data); // never keep what could not be opened
    const kept = [...sounds.map((s) => s.doc), hasSong && song].filter(Boolean).map((thing) => [thing, files.get(thing)]);
    await R.save(EDITOR, { label: labelOf(sounds, hasSong), project: home, paths, data: JSON.stringify({ project: data, beside }), files: kept.map(([, file]) => file.name) });
    files = new WeakMap(kept); // the others are gone now (main/recovery.js)
    return true;
  }

  const copies = KajibaRecover.attach({
    unsaved: () => unsaved() || WaveSounds.onlyOut(state.work), busy: () => state.busy, write, say: setStatus,
    now: () => [state.work, state.work.song, WaveSounds.mark(state.work.sounds), ...state.work.sounds.map((s) => s.doc)],
  });

  // Opens the copy the start page offered. Nothing in it is saved, so each sound and the song count as changed, and Save project
  // asks before it replaces what the project has.
  async function openCopy(id) {
    await App.busyWhile('Could not open the copy', () => KajibaRecover.opening(id, async (got) => {
      const { project: saved, beside } = JSON.parse(got.data);
      const { work, problems } = await App.readWork(null, WaveProject.read(saved), {
        folder: '', check: (prints) => R.check(prints), list: () => R.names(), read: (name) => R.read(name),
      });
      for (const sound of work.sounds) {
        const { source = null, stored = null } = beside[sound.id] || {};
        if (source) sound.source = { path: source.at === null ? null : got.paths[source.at], entry: source.entry };
        sound.savedDoc = null;
        sound.stored = sound.doc ? null : { ...sound.stored, project: stored };
      }
      work.savedSong = WaveSounds.hasSong(work) ? null : work.song;
      work.storedSong = null;
      work.marked = null;
      KajibaProject.setCurrent(got.project);
      showWork(work);
      App.setMode(WaveSounds.hasSong(work) ? 'compose' : 'edit');
      copies.adopted();
      setStatus([KajibaRecover.openedText(got), ...problems].join('. '), problems.length > 0);
    }));
  }

  Object.assign(App, { copies, openCopy });
})();
