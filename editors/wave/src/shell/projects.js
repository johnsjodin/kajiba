// Projects: saving all the sounds in one, and opening them again (design: "Projektmappen"). The rules are in
// project.js and sounds.js; this asks, reads and writes.
/* global WaveApp, KajibaProject, Session, WaveProject, WAV, KajibaPrints, WaveSounds */
(function () {
  'use strict';

  const App = WaveApp;
  const { UNDO_LIMIT, EDITOR, kajiba, state, pause, project, setStatus, closeMenus, canSave, showWork, soundOf, updateUi } = App;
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

  // Asks, in a box in the page (no window of the system's), whether the sounds in project `name` may be
  // replaced. The box is the suite's (shared/project-ui.js); the page is busy while it is open.
  const askReplace = (name) => busy('Save project failed', () => KajibaProject.askReplace({
    title: 'Replace the Wave sound in ' + name + '?',
    text: name + ' already has sound from Wave. Saving puts what is open here in its place; the source sounds and exports in its audio folder stay.',
    replaceTitle: 'Save what is open here in ' + name + ' in place of what is there',
    cancelTitle: 'Save nothing: both stay as they are (Escape)',
  }));

  // `as` asks for the project even when there is one.
  async function saveProject(as) {
    if (state.busy || !canSave()) return;
    closeMenus();
    let name = as ? null : project();
    if (!name) {
      name = await KajibaProject.choose({ title: as ? 'Save as which project?' : 'Save to which project?' });
      // Sounds already in the project picked are replaced only on a yes.
      const listed = name ? await P.list().catch(() => []) : [];
      if (!name || (Session.asksBeforeReplace(EDITOR, name, project(), listed) && !(await askReplace(name)))) {
        setStatus('Save project cancelled');
        return;
      }
    }
    await busy('Save project failed', async () => {
      setStatus('Saving the project ' + name + '...');
      await pause();
      const { text, notes } = await write(name);
      setStatus(text, notes);
    });
  }

  // What the project held before: its files are known by fingerprint, and its WAVs are replaced.
  async function savedIn(name) {
    const raw = await P.load(name, EDITOR).catch(() => null); // one that cannot be read is replaced
    if (raw && raw.version > WaveProject.VERSION) throw new Error('project.json was saved by a newer version of Wave');
    try {
      return raw ? WaveProject.read(raw).sounds : [];
    } catch (err) {
      return [];
    }
  }

  // The source of a sound copied into the project, once for each content. Gives its fingerprint, or null
  // and a sentence when it could not be: a source that has been moved or removed since it was opened does
  // not stop the save, since the edited sound is what the project opens.
  async function copySource(name, sound, known) {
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
    if (name === project() || !source.entry) return { entry: source.entry };
    return { entry: null, note: 'The source sound ' + source.entry.name + ' is missing, so the project has only the edited sound.' };
  }

  // Writes the project: the sources, then the sounds that have changed since they were last written there
  // (or whose file is not as it was), and project.json last, so that it never names a file that is not
  // there yet.
  async function write(name) {
    const { work } = state;
    const folder = await P.folder(name, EDITOR);
    const before = await savedIn(name);
    const known = before.flatMap((s) => [s.source, s.edit]).filter(Boolean);
    const notes = [], copied = [], saving = [];
    for (const sound of work.sounds) {
      const { doc, stored } = sound;
      const here = stored && stored.project === name ? stored : null;
      if (!doc && !here) {
        notes.push(sound.name + ' is missing, so it was left out.');
        continue;
      }
      const { entry, note } = await copySource(name, sound, known);
      const told = !!note && !!here && here.told === note; // said at an earlier save in this project
      if (note && !told) notes.push(note);
      if (entry) {
        known.push(entry);
        if (entry.copied) copied.push(entry.name);
      }
      saving.push({ sound, doc, here, entry, note });
    }
    const kept = saving.filter((s) => s.here && s.here.doc === s.doc);
    const checks = await P.check(name, EDITOR, kept.filter((s) => s.doc).map((s) => s.here.edit));
    for (const one of kept) {
      // One with no doc is missing: what project.json says about it is kept, so that the next open says so too.
      if (!one.doc || checks.some((c) => c.name === one.here.edit.name && c.ok)) one.edit = one.here.edit;
    }
    const toWrite = saving.filter((s) => !s.edit);
    const names = WaveProject.editNames(
      toWrite.map(({ sound, here }) => ({ stem: WaveProject.stem(sound.name), previous: here && here.edit.name })),
      await kajiba.files.list(folder),
      [...saving.map((s) => s.entry), ...saving.map((s) => s.edit)].filter(Boolean).map((f) => f.name),
      before.map((s) => s.edit.name),
    );
    for (const [i, one] of toWrite.entries()) {
      const bytes = new Uint8Array(WAV.encodeWav(one.doc.chs, one.doc.sr));
      await P.writeFile(name, EDITOR, names[i], bytes);
      one.edit = { name: names[i], size: bytes.length, sha256: await KajibaPrints.sha256(bytes, crypto.subtle) };
    }
    await P.save(name, EDITOR, WaveProject.record({
      nextId: work.nextId,
      shown: work.shown.id || null,
      sounds: saving.map(({ sound, doc, here, entry, edit }) => ({
        ...(doc ? { sampleRate: doc.sr, channels: doc.chs.length, samples: doc.chs[0].length } : here.shape), id: sound.id, name: sound.name, source: entry, edit,
      })),
    }));
    KajibaProject.setCurrent(name);
    for (const { sound, doc, here, entry, edit, note } of saving) {
      sound.savedDoc = doc;
      sound.stored = { project: name, doc, edit, shape: here && here.shape, told: note };
      // From now on the source is the copy in the project, which stays where it is.
      if (entry && sound.source.path) sound.source = { path: KajibaPrints.join(folder, entry.name), entry };
    }
    work.marked = WaveSounds.mark(work.sounds);
    return { text: WaveProject.savedText(name, { files: saving.map((s) => s.edit.name), written: names, copied, notes }), notes: notes.length > 0 };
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
    const opened = await busy('Could not open the project ' + name, async () => {
      setStatus('Opening the project ' + name + '...');
      const raw = await P.load(name, EDITOR);
      if (raw) return read(name, WaveProject.read(raw));
      KajibaProject.setCurrent(name);
      setStatus('The project ' + name + ' has no sound from Wave yet. Save project saves the sound there.');
      return undefined;
    });
    if (!opened) return;
    const { work, problems } = opened;
    // What was open can be gone back to, with its project, until something is done in this one.
    if (state.work.sounds.length) work.before = { work: state.work, project: project() };
    KajibaProject.setCurrent(name);
    showWork(work);
    setStatus('Opened the project ' + name + (problems.length ? ': ' + problems.join('; ') : '') + '.', problems.length > 0);
  }

  // The sounds of a saved project, read into a new work. One whose files are gone is in the list but has
  // no sound; only when that is all of them is nothing opened.
  async function read(name, saved) {
    const folder = await P.folder(name, EDITOR);
    const prints = saved.sounds.flatMap((s) => [s.edit, s.source]).filter(Boolean);
    const checks = await P.check(name, EDITOR, prints);
    const listing = await kajiba.files.list(folder);
    const problems = [];
    const work = WaveSounds.work(UNDO_LIMIT);
    for (const one of saved.sounds) {
      const plan = WaveProject.plan(one, checks, listing);
      problems.push(...plan.problems);
      let doc = null, missing = plan.problems.join('; ');
      if (plan.open) {
        const file = plan.open === 'edit' ? one.edit : one.source;
        try {
          const { chs, sr } = await soundOf({ path: KajibaPrints.join(folder, file.name), name: file.name, data: await P.readFile(name, EDITOR, file.name) });
          doc = { chs, sr };
        } catch (err) {
          missing = file.name + ' could not be read: ' + err.message.replace(/\.$/, '');
          problems.push(missing);
        }
      }
      const { sampleRate, channels, samples } = one;
      work.sounds.push(WaveSounds.sound({
        id: one.id, name: one.name, doc, savedDoc: doc, limit: UNDO_LIMIT, missing: doc ? null : missing,
        source: one.source ? { path: plan.sourceThere ? KajibaPrints.join(folder, one.source.name) : null, entry: one.source } : null,
        // Opened from anything but its own WAV as it was, it is written again at the next save.
        stored: { project: name, doc: plan.open === 'edit' || !doc ? doc : null, edit: one.edit, shape: { sampleRate, channels, samples } },
      }));
    }
    if (work.sounds.length && work.sounds.every((s) => !s.doc)) throw new Error(problems.join('; ') + '.');
    work.nextId = saved.nextId;
    work.shown = work.sounds.find((s) => s.id === saved.shown) || work.shown;
    work.marked = WaveSounds.mark(work.sounds);
    return { work, problems };
  }

  Object.assign(App, { saveProject, openProject });
})();
