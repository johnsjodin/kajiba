// Edit: sound files in (open, drop, Mix in file) and out (WAV and MP3).
/* global WaveApp, WAV, Session, WaveProject, WaveSounds, Mp3, lamejs, DSP */
(function () {
  'use strict';

  const App = WaveApp;
  const { $, EDITOR, kajiba, state, pause, bytesOf, project, setStatus, closeMenus, setDoc, getCtx } = App;

  // ---------- opening ----------

  // The bytes of a file (ArrayBuffer or Uint8Array) as { chs, sr }, through the browser engine.
  async function decode(bytes) {
    const buf = bytes instanceof ArrayBuffer ? bytes : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    // Decode at the file's own rate when we can read it; otherwise the device rate.
    const rate = WAV.wavSampleRate(buf) || getCtx().sampleRate;
    let decoded;
    try {
      decoded = await new OfflineAudioContext(1, 1, rate).decodeAudioData(buf.slice(0));
    } catch (e) {
      decoded = await getCtx().decodeAudioData(buf.slice(0));
    }
    const chs = [];
    for (let c = 0; c < decoded.numberOfChannels; c++) chs.push(decoded.getChannelData(c).slice());
    return { chs, sr: decoded.sampleRate };
  }

  // The sound in a file, { path, name, data }, as { chs, sr }: through the
  // browser engine or FFmpeg, in the order project.js gives. `data` (the bytes)
  // may be missing; it is read when the browser engine needs it. Throws a
  // sentence that says why, and whether FFmpeg was there.
  async function soundOf(file) {
    const other = Session.elsewhere(file.name, 'wave'); // a picture: Bloom is named
    if (other) throw new Error(other + '.');
    let last = null;
    for (const way of WaveProject.steps(file.name, state.ffmpeg)) {
      try {
        let sound;
        if (way === 'ffmpeg') {
          setStatus('Taking the sound out of ' + file.name + ' with FFmpeg...');
          sound = await decode(await kajiba.media.toWav(file.path).catch(async (err) => {
            // FFmpeg's last line for a file with no sound is "Error opening output
            // files": ask ffprobe what the file has before saying why.
            const info = await kajiba.media.probe(file.path).catch(() => null);
            throw info && !info.audio ? new Error('there is no sound in it.') : err;
          }));
        } else {
          sound = await decode(file.data || await kajiba.files.read(file.path));
        }
        if (!sound.chs.length || !sound.chs[0].length) throw new Error('there is no sound in it.');
        return sound;
      } catch (err) {
        last = err;
      }
    }
    throw new Error(WaveProject.openError(last && last.message, state.ffmpeg));
  }

  // Opens sound files, [{ path, name, data }], each as one more sound, and shows the last one (or not). Gives it, or
  // null.
  async function loadFiles(list, show = true) {
    if (!list.length) return null;
    if (state.busy) {
      setStatus('Busy with the job before. Open ' + list[0].name + ' again when it is done.', true);
      return null;
    }
    const loaded = [], failed = [];
    let last = null;
    state.busy = true;
    App.updateUi();
    try {
      for (const file of list) {
        setStatus('Loading ' + file.name + '...');
        try {
          const { chs, sr } = await soundOf(file);
          last = setDoc(chs, sr, file.name, { source: file.path ? { path: file.path, entry: null } : null, opened: true, show });
          const { name } = last;
          loaded.push(file.name + (name === file.name ? '' : ' as ' + name));
        } catch (err) {
          failed.push('Could not read ' + file.name + ': ' + err.message);
        }
      }
      const opened = loaded.length === 1 ? 'Loaded ' + loaded[0] : loaded.length ? 'Loaded ' + loaded.length + ' sounds' : '';
      setStatus([opened, WaveProject.fewSentences(failed)].filter(Boolean).join('. '), failed.length > 0);
    } finally {
      state.busy = false;
      App.updateUi();
    }
    return last;
  }

  // Asks for sound files (or one) in the main process's dialog: [{ path, name, data }], empty when cancelled.
  const chooseSounds = (title, multiple) => kajiba.files.open({ title, filters: WaveProject.filters(state.ffmpeg), multiple });

  async function openFile() {
    if (state.busy) return;
    closeMenus();
    try {
      await loadFiles(await chooseSounds('Open sounds, or the sound of videos', true));
    } catch (err) {
      setStatus('Could not open the file: ' + err.message, true);
    }
  }

  // Asks for one sound file and adds it, without showing it. Gives the sound, or null.
  async function openSound(title) {
    if (state.busy) return null;
    try {
      return await loadFiles(await chooseSounds(title, false), false);
    } catch (err) {
      setStatus('Could not open the file: ' + err.message, true);
      return null;
    }
  }

  // The sound that Mix in file lays on top of the open one.
  function setMix(chs, sr, name) {
    state.mix = { chs, sr, name };
    App.updateUi();
  }

  async function loadMix(file) {
    if (state.busy) return;
    state.busy = true;
    App.updateUi();
    setStatus('Loading ' + file.name + '...');
    try {
      const { chs, sr } = await soundOf(file);
      setMix(chs, sr, file.name);
      setStatus('Chose ' + file.name + ' (' + (chs[0].length / sr).toFixed(2) + ' s) to mix in.');
    } catch (err) {
      setStatus('Could not read ' + file.name + ': ' + err.message, true);
    } finally {
      state.busy = false;
      App.updateUi();
    }
  }

  // ---------- export ----------

  // The rules (channels, rate, frames) are in mp3.js; lamejs does the encoding.
  const encodeMp3 = (chs, sr, kbps) => new Blob(Mp3.encode(chs, sr, kbps, lamejs.Mp3Encoder), { type: 'audio/mpeg' });

  const KINDS = { wav: 'WAV audio', mp3: 'MP3 audio', ogg: 'Ogg Vorbis audio' };

  // What an export is of (#export-what): the shown sound, its selection, or every sound. updateUi keeps the choice
  // to one that can be: no selection, no "Its selection".
  const exportWhat = () => $('export-what').value;
  const ofSelection = () => exportWhat() === 'selection' && !!state.sel;

  // A WAV or an MP3 of the shown sound, or of its selection, as an export writes it, without the save dialog.
  function build(kind) {
    const d = state.doc, sel = ofSelection();
    const chs = sel ? DSP.crop(d.chs, state.sel.s, state.sel.e) : d.chs;
    return kind === 'wav'
      ? new Blob([WAV.encodeWav(chs, d.sr, sel ? null : loopOf(d))], { type: 'audio/wav' })
      : encodeMp3(chs, d.sr, Number($('mp3-bitrate').value));
  }

  // A whole sound's loop points (docs/wave-loop.md), or null. A WAV carries them in its smpl chunk, which Godot reads; an Ogg
  // Vorbis or an MP3 cannot, so the status line says the loop offset to type into Godot's import.
  const loopOf = (doc) => doc.loop || null;
  const offsetText = (kind, loop, sr) => (loop && kind !== 'wav' ? '. Loop offset for Godot: ' + (loop.start / sr).toFixed(3) + ' s' : '');

  // The bytes of a file of `kind`, with `loop` (or null) in a WAV. An Ogg Vorbis is made by FFmpeg from the WAV without it
  // (main/ffmpeg.js, toOgg), since the smpl chunk's last sample is a copy.
  async function bytesFor(kind, chs, sr, loop) {
    if (kind !== 'ogg') return bytesOf(kind === 'wav' ? new Blob([WAV.encodeWav(chs, sr, loop)]) : encodeMp3(chs, sr, Number($('mp3-bitrate').value)));
    return kajiba.media.toOgg(new Uint8Array(WAV.encodeWav(chs, sr)), Number($('ogg-quality').value));
  }

  // Exports into the project's audio folder with no dialog (never over a file:
  // a taken name gets a number), or with no project where the save dialog says.
  // The file is named as the sound is (WaveProject.exportName). An export of the
  // whole sound counts as saved; one of the selection does not.
  async function exportAs(kind) {
    if (state.mode !== 'edit') {
      closeMenus();
      App.exportSong();
      return;
    }
    if (state.busy) return;
    if (exportWhat() === 'all') return exportAll(kind);
    if (!state.doc) return;
    closeMenus();
    const sound = state.work.shown;
    const fileName = WaveProject.exportName(sound.name, kind, sound.source);
    const where = project();
    const doc = sound.doc;
    const sel = ofSelection() ? state.sel : null;
    state.busy = true;
    App.updateUi();
    try {
      setStatus('Encoding ' + kind.toUpperCase() + '...');
      await pause();
      const loop = sel ? null : loopOf(doc);
      const bytes = await bytesFor(kind, sel ? DSP.crop(doc.chs, sel.s, sel.e) : doc.chs, doc.sr, loop);
      let written;
      if (where) {
        written = (await kajiba.projects.export(where, EDITOR, fileName, bytes)) + ' in the project ' + where;
      } else {
        written = await kajiba.files.saveAs({
          title: 'Export ' + kind.toUpperCase(),
          suggestedName: fileName,
          filters: [{ name: KINDS[kind], extensions: [kind] }],
          data: bytes,
        });
        if (!written) { setStatus('Export cancelled'); return; }
      }
      if (!sel) sound.savedDoc = doc;
      setStatus('Exported ' + written + ' (' + Math.round(bytes.length / 1024) + ' kB)' + offsetText(kind, loop, doc.sr));
    } catch (err) {
      setStatus('Export failed: ' + err.message, true);
    } finally {
      state.busy = false;
      App.updateUi();
    }
  }

  // Every sound in a tab there is a sound of (one whose files are missing has none; one with no tab follows the song,
  // sounds.js), each as a file of its own named as the sound is: in a project into its audio folder, with none into a folder
  // the user picks. Never over a file: a name that is taken gets a number (main/files.js, writeNew), and the status line says
  // how many did.
  async function exportAll(kind) {
    const tabs = WaveSounds.tabbed(state.work.sounds), sounds = tabs.filter((s) => s.doc);
    if (!sounds.length) return;
    closeMenus();
    const where = project();
    state.busy = true;
    App.updateUi();
    let written = 0, numbered = 0;
    const offsets = [];
    try {
      let dir = null;
      if (!where) {
        dir = await kajiba.files.chooseFolder({ title: 'Export every sound as ' + kind.toUpperCase() + ' in which folder?' });
        if (!dir) { setStatus('Export cancelled'); return; }
      }
      for (const sound of sounds) {
        setStatus('Encoding ' + kind.toUpperCase() + ' ' + (written + 1) + ' of ' + sounds.length + '...');
        await pause();
        const doc = sound.doc, loop = loopOf(doc);
        const name = WaveProject.exportName(sound.name, kind, sound.source);
        const bytes = await bytesFor(kind, doc.chs, doc.sr, loop);
        const used = where ? await kajiba.projects.export(where, EDITOR, name, bytes) : await kajiba.files.writeNew(dir, name, bytes);
        if (used !== name) numbered++;
        if (loop && kind !== 'wav') offsets.push(used + ' ' + (loop.start / doc.sr).toFixed(3) + ' s');
        sound.savedDoc = doc;
        written++;
      }
      setStatus(WaveProject.exportedText({ count: written, kind, where: where ? 'the project ' + where : dir, numbered, left: tabs.length - sounds.length, offsets }));
    } catch (err) {
      setStatus('Export failed after ' + written + ' of ' + sounds.length + ' sounds: ' + err.message, true);
    } finally {
      state.busy = false;
      App.updateUi();
    }
  }

  Object.assign(App, { decode, soundOf, loadFiles, chooseSounds, openFile, openSound, setMix, loadMix, encodeMp3, build, exportAs });
})();
