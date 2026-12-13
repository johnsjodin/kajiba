// Projects: saving all the sounds in one, and opening them again (design: "Projektmappen"). The rules are in
// project.js and sounds.js; this asks, reads and writes.
/* global WaveApp, KajibaProject, WaveProject, WaveSounds, WaveSong, WaveParts, KajibaPrints, WAV, KajibaLeave */
(function () {
  'use strict';

  const App = WaveApp;
  const { UNDO_LIMIT, EDITOR, kajiba, newWork, state, pause, project, setStatus, closeMenus, canSave, showWork, soundOf, updateUi } = App;
  const P = kajiba.projects;

  // Runs a job with the page busy. Gives what it gives; what it throws becomes `failed` in the status line.
  async function busy(failed, job) {
    state.busy = true;
    updateUi();
    try {
      return await job();
    } catch (err) {
      setStatus(failed + ': ' + err.message, true);
      return undefined;
    } finally {
      state.busy = false;
      updateUi();
    }
  }

  // ---------- saving ----------

  // Asks, in a box in the page (no window of the system's), whether what project `name` has may be replaced:
  // other sounds, or ones something else has saved since they were opened here ('changed'). The box is
  // the suite's (shared/project-ui.js); the page is busy while it is open.
  const askReplace = (name, why) => busy('Save project failed', () => KajibaProject.askReplace(why === 'song' ? {
    title: 'Replace the song in ' + name + '?',
    text: name + ' has a song that could not be opened here. Saving puts the song that is open here in its place. The file of the old one stays, but the project no longer opens it. '
      + 'If another program was using the file, cancel and open the project again.',
    replaceTitle: 'Save the song that is open here in ' + name + ', in a new file',
    cancelTitle: 'Save nothing: the project keeps its song (Escape)',
  } : {
    title: why === 'changed' ? 'Replace what has changed in ' + name + '?' : 'Replace what Wave has in ' + name + '?',
    text: (why === 'changed' ? 'Something else has saved what Wave has in ' + name + ' since it was opened here.' : name + ' already has sounds or a song from Wave.')
      + ' Saving puts what is open here in their place. All the files in its audio folder stay, but the project no longer opens what it has now.',
    replaceTitle: 'Save what is open here in ' + name + ' in place of what is there',
    cancelTitle: 'Save nothing: both stay as they are (Escape)',
  }));

  // `as` asks for the project even when there is one.
  async function saveProject(as) {
    const refused = App.takeTyped() ? '' : ' Not used: ' + App.whyRefused(); // what was typed, which is then not saved
    App.finish(); // also what is being typed
    if (state.busy || !canSave()) return;
    closeMenus();
    const { work } = state;
    const name = (as ? null : project()) || await KajibaProject.choose({ title: as ? 'Save as which project?' : 'Save to which project?' });
    if (!name) {
      setStatus('Save project cancelled');
      return;
    }
    // Something else may have started, or been opened, while a box was open.
    const still = () => {
      if (!state.busy && state.work === work) return true;
      setStatus('Something else was going on, so nothing was saved. Save again when it is done.', true);
      return false;
    };
    if (!still()) return;
    // A project.json that cannot be read stops the save: it may have anything in it. What is not this
    // work's own is replaced only on a yes, also when this is the page's project: it may not have opened.
    const asks = await busy('Save project failed', async () => {
      const answer = WaveProject.beforeSave(await KajibaProject.load(name, EDITOR), work.home === name, work.seen);
      return answer === 'go' && WaveProject.replacesSong(songOf(work), songIn(name, work)) ? 'song' : answer;
    });
    if (!asks) return;
    if (asks !== 'go' && !(await askReplace(name, asks))) {
      setStatus('Save project cancelled');
      return;
    }
    if (!still()) return;
    await busy('Save project failed', async () => {
      setStatus('Saving the project ' + name + '...');
      await pause();
      const { text, notes } = await write(name, work);
      setStatus(text + (refused && (text.endsWith('.') ? '' : '.') + refused), notes || !!refused);
    });
  }

  // The song there is to save, or null, and what work.storedSong says about this project's.
  const songOf = (work) => (WaveSounds.hasSong(work) ? work.song : null);
  const songIn = (name, { storedSong }) => (storedSong && storedSong.project === name ? storedSong : null);

  // The song as its file holds it. Throws a sentence when it could not be opened again.
  function textOf(song) {
    const text = JSON.stringify(WaveSong.fileOf(song));
    if (!WaveSong.keeps(song, WaveSong.read(JSON.parse(text)))) throw new Error('something that its tracks were made from would be lost. Unpack them, and save again.');
    return text;
  }

  // What the project held before: its files are known by fingerprint, so a source is copied in once. What
  // has been said yes to replacing need not be readable.
  async function savedIn(name) {
    const raw = await KajibaProject.load(name, EDITOR);
    WaveProject.beforeSave(raw, false, null); // not one from a newer Wave
    try {
      return raw ? WaveProject.read(raw).sounds : [];
    } catch (err) {
      return [];
    }
  }

  // The source of a sound copied into the project, once for each content. Gives its fingerprint, or null
  // and a sentence when it could not be: a source that has been moved or removed since it was opened does
  // not stop the save, since the edited sound is what the project opens.
  async function copySource(sound, known, name, home) {
    const { source } = sound;
    if (!source) return { entry: null };
    if (source.path) {
      try {
        return { entry: await P.copyIn(name, EDITOR, source.path, [...known, source.entry].filter(Boolean)) };
      } catch (err) {
        return { entry: null, note: 'The source sound could not be copied in (' + err.message + '), so the project has only the edited sound.' };
      }
    }
    // A source with no file (missing when its project was opened) keeps its fingerprint in that
    // project only: in another one it would name a file that is not there.
    if (home || !source.entry) return { entry: source.entry };
    return { entry: null, note: 'The source sound ' + source.entry.name + ' is missing, so the project has only the edited sound.' };
  }

  // The song written into the project, when it has changed since it was last written there (or its file is
  // not as it was). Gives what work.storedSong is then (sounds.js), or null when there is none. As for a sound's WAV,
  // a file that is not the song's own, as it was saved, is never written over. A song that could not be
  // opened stays what the project has, until there is another one.
  // `text` is the song as its file holds it.
  async function writeSong(name, work, folder, text) {
    const { song } = work, here = songIn(name, work);
    const [found = null] = here ? await P.check(name, EDITOR, [here.file]) : [];
    const fate = WaveProject.songFate(songOf(work), here, found);
    if (fate.does !== 'write') return fate.does === 'keep' ? here : null;
    const file = WaveProject.songName(fate.over, await kajiba.files.list(folder));
    const bytes = new TextEncoder().encode(text);
    await P.writeFile(name, EDITOR, file, bytes);
    return { project: name, song, file: { name: file, size: bytes.length, sha256: await KajibaPrints.sha256(bytes, crypto.subtle) } };
  }

  // Writes the project: the sources, then the sounds and the song that have changed since they were last
  // written there (or whose file is not as it was), and project.json last, so that it never names a file
  // that is not there yet.
  async function write(name, work) {
    // Never save what could not be opened, and find that out before anything is written.
    const songText = songOf(work) && textOf(work.song);
    const home = work.home === name, all = work.sounds.slice();
    const folder = await P.folder(name, EDITOR);
    const before = await savedIn(name);
    const known = before.flatMap((s) => [s.source, s.edit]).filter(Boolean);
    const removed = home ? before.filter((old) => !all.some((sound) => sound.id === old.id)).length : 0;
    const notes = [], copied = [], saving = [];
    const { storedSong } = work;
    if (storedSong && !storedSong.song && storedSong.project !== name) notes.push('The song in ' + storedSong.project + ' could not be opened, so it was left out.');
    for (const sound of all) {
      const { doc, stored } = sound;
      const here = stored && stored.project === name ? stored : null;
      if (WaveProject.fate(doc, here, false) === 'leave out') {
        notes.push(sound.name + ' is missing, so it was left out.');
        continue;
      }
      const { entry, note } = await copySource(sound, known, name, home);
      const told = !!note && !!here && here.told === note; // said at an earlier save in this project
      if (note && !told) notes.push(note);
      if (entry) {
        known.push(entry);
        if (entry.copied) copied.push(entry.name);
      }
      saving.push({ sound, doc, here, entry, note });
    }
    const stored = saving.filter((s) => s.doc && s.here);
    const results = await P.check(name, EDITOR, stored.map((s) => s.here.edit));
    stored.forEach((one, i) => { one.file = results[i]; });
    for (const one of saving) {
      if (WaveProject.fate(one.doc, one.here, !!one.file && one.file.ok) === 'keep') one.edit = one.here.edit;
    }
    // A sound's own WAV is written over only while it is as it was saved. One that something else has
    // changed since is left alone, and the sound gets a new name.
    const toWrite = saving.filter((s) => !s.edit);
    const names = WaveProject.editNames(
      toWrite.map(({ sound, here, file }) => ({ stem: WaveProject.stem(sound.name), previous: file && (file.ok || file.missing) ? here.edit.name : null })),
      await kajiba.files.list(folder),
      [...saving.map((s) => s.entry), ...saving.map((s) => s.edit)].filter(Boolean).map((f) => f.name),
    );
    for (const [i, one] of toWrite.entries()) {
      const bytes = new Uint8Array(WAV.encodeWav(one.doc.chs, one.doc.sr));
      await P.writeFile(name, EDITOR, names[i], bytes);
      one.edit = { name: names[i], size: bytes.length, sha256: await KajibaPrints.sha256(bytes, crypto.subtle) };
    }
    const song = await writeSong(name, work, folder, songText);
    const data = WaveProject.record({
      nextId: work.nextId,
      song: song && song.file,
      shown: work.shown.id || null,
      sounds: saving.map(({ sound, doc, here, entry, edit }) => ({
        ...(doc ? { sampleRate: doc.sr, channels: doc.chs.length, samples: doc.chs[0].length, loop: doc.loop } : here.shape), id: sound.id, name: sound.name, source: entry, edit, tab: sound.tab,
      })),
    });
    WaveProject.read(data); // never save what could not be opened
    await P.save(name, EDITOR, data);
    KajibaProject.setCurrent(name);
    for (const { sound, doc, here, entry, edit, note } of saving) {
      sound.savedDoc = doc;
      sound.outDoc = null;
      sound.stored = { project: name, doc, edit, shape: here && here.shape, told: note };
      // From now on the source is the copy in the project, which stays where it is.
      if (entry && sound.source.path) sound.source = { path: KajibaPrints.join(folder, entry.name), entry };
    }
    work.storedSong = song;
    if (!song || song.song) work.songProblem = null;
    work.savedSong = work.song; // nothing changes it while the page is busy
    work.marked = WaveSounds.mark(all);
    work.touched = true;
    work.home = name;
    work.seen = JSON.stringify(data);
    return { text: WaveProject.savedText(name, { files: saving.map((s) => s.edit.name), written: names, copied, removed, song: song && song.file.name, notes }), notes: notes.length > 0 };
  }

  // ---------- opening ----------

  // Opens the sounds saved in a project, `name`, or asks which. A project with no Wave part yet becomes
  // the one Save project writes to.
  async function openProject(name) {
    if (state.busy) return;
    closeMenus();
    if (!name) {
      name = await KajibaProject.choose({ title: 'Open which project?', allowNew: false });
      if (!name) { setStatus('Open project cancelled'); return; }
    }
    // What is open and not saved is saved first, or not, or nothing is opened (as when Wave is left).
    const goOn = await KajibaLeave.settle({
      unsaved: App.unsaved, save: () => saveProject(false),
      title: 'Save changes before opening ' + name + '?', saveTitle: 'Save the project, then open ' + name,
      discardTitle: 'Open ' + name + ' without saving', cancelTitle: 'Open nothing (Escape)',
    });
    if (!goOn || state.busy) {
      if (!goOn) setStatus('Open project cancelled');
      return;
    }
    const opened = await busy('Could not open the project ' + name, async () => {
      setStatus('Opening the project ' + name + '...');
      const raw = await KajibaProject.load(name, EDITOR);
      if (raw) return { ...(await read(name, WaveProject.read(raw), await inProject(name))), seen: JSON.stringify(raw) };
      KajibaProject.setCurrent(name);
      state.work.home = name;
      setStatus('The project ' + name + ' has nothing from Wave yet. Save project saves what is open here there.');
      return undefined;
    });
    if (!opened) return;
    const { work, problems } = opened;
    work.home = name;
    work.seen = opened.seen;
    // What was open can be gone back to, with its project, until something is done in this one.
    WaveSounds.openOver(work, state.work, project());
    KajibaProject.setCurrent(name);
    showWork(work);
    App.setMode(WaveSounds.hasSong(work) ? 'compose' : 'edit');
    setStatus(WaveProject.openedText(name, problems), problems.length > 0);
  }

  // The song of a saved project put in a work. Gives a problem, or null. A song that cannot be read is not
  // opened, and its file stays what the project has until another one is saved.
  async function readSong(name, work, file, from) {
    work.storedSong = { project: name, song: null, file };
    try {
      const data = await from.read(file.name);
      const now = { name: file.name, size: data.byteLength, sha256: await KajibaPrints.sha256(data, crypto.subtle) };
      const song = WaveSong.read(JSON.parse(new TextDecoder().decode(data)));
      // One that has changed since it was saved is from now on what was opened.
      work.storedSong = { project: name, song, file: now };
      work.song = work.savedSong = song;
      work.blank = null;
      return now.sha256 === file.sha256 ? null : file.name + ' has changed since the project was saved';
    } catch (err) {
      work.songProblem = 'the song could not be opened (' + file.name + '): ' + err.message.replace(/\.$/, '');
      return work.songProblem;
    }
  }

  // The sounds and the song of a saved project, read into a new work. A sound whose files are gone is in the
  // list but has no sound; only when there is nothing else is nothing opened.
  // `from`: where the files are, the project's audio folder or the copy kept in case of a crash (copies.js).
  const inProject = async (name) => {
    const folder = await P.folder(name, EDITOR);
    return { folder, check: (prints) => P.check(name, EDITOR, prints), list: () => kajiba.files.list(folder), read: (file) => P.readFile(name, EDITOR, file) };
  };
  async function read(name, saved, from) {
    const { folder } = from;
    const prints = WaveProject.toCheck(saved.sounds.flatMap((s) => [s.edit, s.source]));
    const checks = WaveProject.checked(prints, await from.check(prints));
    const listing = await from.list();
    const problems = [];
    const work = newWork();
    for (const one of saved.sounds) {
      const plan = WaveProject.plan(one, checks, listing);
      problems.push(...plan.problems);
      let doc = null, edit = one.edit, missing = plan.problems.join('; ');
      if (plan.open) {
        const file = plan.open === 'edit' ? one.edit : one.source;
        try {
          const data = await from.read(file.name);
          const { chs, sr } = await soundOf({ path: KajibaPrints.join(folder, file.name), name: file.name, data });
          if (!WaveSounds.hasRoom(work.sounds, chs)) throw new Error('there is no room for more sound in memory');
          // The loop points are the edited sound's, not its source's.
          doc = { chs, sr, loop: plan.open === 'edit' ? WaveProject.loopIn(one.loop, chs[0].length) : null };
          // One that has changed since it was saved is from now on what the sound was opened from.
          if (plan.open === 'edit') edit = { name: file.name, size: data.byteLength, sha256: await KajibaPrints.sha256(data, crypto.subtle) };
        } catch (err) {
          missing = file.name + ' could not be read: ' + err.message.replace(/\.$/, '');
          problems.push(missing);
        }
      }
      const { sampleRate, channels, samples, loop } = one;
      work.sounds.push(WaveSounds.sound({
        // One that is missing keeps its tab, so that it is seen.
        id: one.id, name: one.name, doc, savedDoc: doc, tab: one.tab || !doc, limit: UNDO_LIMIT, missing: doc ? null : missing,
        source: one.source ? { path: plan.sourceThere ? KajibaPrints.join(folder, one.source.name) : null, entry: one.source } : null,
        // One opened from its source is written again at the next save.
        stored: { project: name, doc: plan.open === 'edit' ? doc : null, edit, shape: { sampleRate, channels, samples, loop } },
      }));
    }
    const wrong = saved.song ? await readSong(name, work, saved.song, from) : null;
    if (wrong) problems.unshift(wrong);
    if ((work.sounds.length || wrong) && !WaveSounds.hasSong(work) && work.sounds.every((s) => !s.doc)) throw new Error(problems.slice(0, 2).join('; ') + (problems.length > 2 ? '; and ' + (problems.length - 2) + ' more' : '') + '.');
    const { song, next } = WaveParts.beside(work.song, saved.nextId, WaveSounds.LAST_ID / 2);
    if (song !== work.song) work.song = work.savedSong = work.storedSong.song = song;
    work.nextId = next;
    // The sounds with no tab follow the song, as they did when it was saved (sounds.js). With no song to play them (it could not
    // be read), they get a tab, so that nothing goes.
    const playing = WaveSounds.hasSong(work);
    for (const sound of work.sounds) {
      if (sound.tab) continue;
      if (playing) work.brought.set(sound.id, { sound, doc: sound.doc });
      else sound.tab = true;
    }
    App.knowMade(work);
    work.shown = work.sounds.find((s) => s.id === saved.shown && s.tab) || work.shown;
    work.marked = WaveSounds.mark(work.sounds);
    return { work, problems };
  }

  // File > Close project (docs/first-run.md): what is open stays, with no project; undo goes back to the project while nothing is
  // done after it (WaveSounds.closeOver), as across Open project.
  function closeProject() {
    const name = project();
    if (state.busy || !name) return;
    closeMenus();
    WaveSounds.closeOver(state.work, name);
    KajibaProject.setCurrent(null);
    updateUi();
    setStatus(window.Session.closedSaid(name));
  }

  Object.assign(App, { saveProject, openProject, closeProject, busyWhile: busy, readWork: read, textOf });
})();
