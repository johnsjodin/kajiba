'use strict';
// The song in a project, in the real app: it is saved and opened again, and neither it nor any other file is
// lost or written over, whatever happens in between. Every file is checked on disk.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch, answerDialogs } = require('../../../tests/helpers/app.js');

test('the song in a project', async (t) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-song-'));
  const projects = path.join(work, 'projects');
  fs.mkdirSync(projects);
  const { app, page, errors, close } = await launch({ settings: { projectsRoot: projects } });
  t.after(async () => { await close(); fs.rmSync(work, { recursive: true, force: true }); });
  await answerDialogs(app, {});

  const dir = (name) => path.join(projects, name, 'audio');
  const read = (name, file) => fs.readFileSync(path.join(dir(name), file), 'utf8');
  const json = (name, file) => JSON.parse(read(name, file));
  const files = (name) => fs.readdirSync(dir(name)).sort();
  const songFile = (name) => { const { song } = json(name, 'project.json'); return song && song.name; };
  const write = (name, file, text) => fs.writeFileSync(path.join(dir(name), file), text);

  const open = async (name) => {
    await page.goto('kajiba://app/editors/wave/index.html' + (name ? '?project=' + encodeURIComponent(name) : ''));
    await page.waitForFunction(() => window.AudioEditor && !window.AudioEditor.state.busy);
    await page.evaluate(() => window.AudioEditor.ready);
  };
  const now = () => page.evaluate(() => {
    const { state, unsaved, hasSong } = window.AudioEditor;
    return {
      mode: state.mode, keys: window.WaveApp.notes().map((n) => n.key), sounds: state.work.sounds.length, song: hasSong(), unsaved: unsaved(),
      project: document.getElementById('project-name').textContent, status: document.getElementById('status').textContent,
    };
  });
  const until = async (pattern) => {
    await page.waitForFunction((re) => !window.AudioEditor.state.busy && new RegExp(re).test(document.getElementById('status').textContent), pattern.source);
    return now();
  };
  // Adds a note to the song, which makes it one to save.
  const compose = (key) => page.evaluate((k) => {
    window.AudioEditor.setMode('compose');
    window.WaveApp.changeNotes('Add note', (list) => window.WaveNotes.add(list, { start: 0, length: 240, key: k, strength: 0.8 }));
  }, key);
  const sound = () => page.evaluate(() => {
    window.AudioEditor.setDoc([new Float32Array(1000).fill(0.1)], 44100, 'step.wav');
  });
  const save = async (pattern = /^Saved the project/) => {
    await page.evaluate(() => { window.WaveApp.setStatus('...'); });
    await page.keyboard.press('Control+S');
    return until(pattern);
  };
  const saveNew = async (name, keys = 'Control+S') => {
    await page.keyboard.press(keys);
    await page.waitForSelector('dialog.kajiba-dialog form:not([hidden]) input');
    await page.type('dialog.kajiba-dialog form input', name);
    await page.press('dialog.kajiba-dialog form input', 'Enter');
    return until(/^Saved the project/);
  };
  const pick = async (keys, name) => {
    await page.keyboard.press(keys);
    await page.waitForSelector('dialog.kajiba-dialog .kajiba-project-list button');
    await page.click('dialog.kajiba-dialog .kajiba-project-list button >> text="' + name + '"');
  };

  await t.test('a song with no sounds is saved, and opened again in Compose with nothing to save', async () => {
    await open();
    await compose(60);
    let s = await saveNew('Tune');
    assert.equal(s.status, 'Saved the project Tune: the song (song.json).');
    assert.deepEqual([s.unsaved, files('Tune'), songFile('Tune')], [false, ['project.json', 'song.json'], 'song.json']);
    assert.equal(json('Tune', 'song.json').format, 'kajiba-song');
    await open('Tune');
    s = await now();
    assert.deepEqual([s.mode, s.keys, s.sounds, s.unsaved, s.status], ['compose', [60], 0, false, 'Opened the project Tune.']);
  });

  await t.test('one that has not changed is not written again, and one that has is, in its own file', async () => {
    const before = fs.statSync(path.join(dir('Tune'), 'song.json')).mtimeMs;
    await sound();
    let s = await save();
    assert.equal(s.status, 'Saved the project Tune: the song (song.json), and step-project.wav.');
    assert.equal(fs.statSync(path.join(dir('Tune'), 'song.json')).mtimeMs, before);
    await compose(64);
    assert.equal((await now()).unsaved, true);
    s = await save();
    assert.deepEqual([s.unsaved, files('Tune')], [false, ['project.json', 'song.json', 'step-project.wav']]);
    await open('Tune');
    s = await now();
    assert.deepEqual([s.keys, s.sounds, s.mode], [[60, 64], 1, 'compose']);
  });

  await t.test('a name that is still being typed is saved', async () => {
    await page.click('#menu-track > summary');
    await page.fill('#track-name', 'Half a na');
    await save();
    assert.equal(json('Tune', 'song.json').tracks[0].name, 'Half a na');
    assert.equal((await now()).unsaved, false);
    await page.keyboard.press('Escape');
  });

  await t.test('a song.json that something else has changed is never written over', async () => {
    const other = JSON.stringify({ ...json('Tune', 'song.json'), tempo: 99 });
    write('Tune', 'song.json', other);
    await compose(67);
    const s = await save();
    assert.equal(s.status, 'Saved the project Tune: the song (song-2.json), and step-project.wav.');
    assert.equal(read('Tune', 'song.json'), other);
    assert.equal(songFile('Tune'), 'song-2.json');
    await open('Tune');
    assert.deepEqual((await now()).keys, [60, 64, 67]);
  });

  await t.test('one that was changed before it was opened is opened with a word about it, and saved in its own file', async () => {
    write('Tune', 'song-2.json', JSON.stringify({ ...json('Tune', 'song-2.json'), tempo: 101 }));
    await open('Tune');
    let s = await now();
    assert.deepEqual([s.status, s.unsaved], ['Opened the project Tune: song-2.json has changed since the project was saved.', false]);
    await compose(69);
    await save();
    assert.deepEqual([songFile('Tune'), json('Tune', 'song-2.json').tempo, files('Tune')], ['song-2.json', 101, ['project.json', 'song-2.json', 'song.json', 'step-project.wav']]);
  });

  for (const [what, text, why] of [
    ['a broken one', '{"format": "kajiba-so', /JSON/],
    ['one from a newer Wave', JSON.stringify({ format: 'kajiba-song', version: 99, engine: 1 }), /newer version of Wave/],
  ]) {
    await t.test(what + ' is not opened, stays the project\'s own, and is never written over', async () => {
      write('Tune', 'song-2.json', text);
      await open('Tune');
      let s = await now();
      assert.deepEqual([s.mode, s.song, s.sounds > 0, s.unsaved], ['edit', false, true, false]);
      assert.match(s.status, /the song could not be opened \(song-2\.json\)/);
      assert.match(s.status, why);
      // Saving something else keeps it as what the project has.
      await sound();
      await save();
      assert.deepEqual([songFile('Tune'), read('Tune', 'song-2.json')], ['song-2.json', text]);
      // Compose says so, and not only when it was opened.
      await page.keyboard.press('F3');
      assert.match((await now()).status, /^The song could not be opened .*open the project again\.$/);
      // Another song takes its place only with a yes, in a file of its own.
      await compose(50);
      await page.keyboard.press('Control+S');
      assert.equal(await page.textContent('#replace-box h2'), 'Replace the song in Tune?');
      await page.click('#btn-replace-no');
      await until(/^Save project cancelled/);
      assert.deepEqual([songFile('Tune'), read('Tune', 'song-2.json')], ['song-2.json', text]);
      await page.keyboard.press('Control+S');
      await page.click('#btn-replace-yes');
      s = await until(/^Saved the project/);
      assert.equal(read('Tune', 'song-2.json'), text);
      assert.match(songFile('Tune'), /^song-[3-9]\.json$/);
      await open('Tune');
      assert.deepEqual((await now()).keys, [50]);
      // Back to where the next one starts.
      const project = json('Tune', 'project.json');
      write('Tune', 'project.json', JSON.stringify({ ...project, song: { ...project.song, name: 'song-2.json' } }));
    });
  }

  await t.test('Save as says that a song that could not be opened was left out', async () => {
    write('Tune', 'song-2.json', 'x');
    await open('Tune');
    const s = await saveNew('Without', 'Control+Shift+S');
    assert.match(s.status, /The song in Tune could not be opened, so it was left out\./);
    assert.deepEqual([songFile('Without'), read('Tune', 'song-2.json')], [null, 'x']);
  });

  await t.test('a song that cannot be saved stops the save before any file is written', async () => {
    await open();
    await sound();
    await compose(60);
    await saveNew('Whole');
    const list = () => files('Whole').map((f) => [f, read('Whole', f)]);
    const before = list();
    await page.evaluate(() => {
      window.AudioEditor.setDoc([new Float32Array(500).fill(0.2)], 44100, 'new.wav');
      window.AudioEditor.state.work.song = { ...window.AudioEditor.state.work.song, format: 'nonsense' }; // nothing in the page can
    });
    const s = await save(/^Save project failed/);
    assert.match(s.status, /not a Wave song/);
    assert.deepEqual(list(), before);
  });

  await t.test('a song.json that is far too large is not even read', async () => {
    await open();
    await sound();
    await compose(60);
    await saveNew('Large');
    const big = fs.openSync(path.join(dir('Large'), 'song.json'), 'w');
    fs.ftruncateSync(big, 64 * 1024 * 1024 + 1);
    fs.closeSync(big);
    await open('Large');
    const s = await now();
    assert.match(s.status, /the song could not be opened \(song\.json\): song\.json is too large to open/);
    assert.deepEqual([s.sounds, s.song], [1, false]);
  });

  await t.test('one that is missing: the sounds open, and nothing else is lost', async () => {
    const project = json('Tune', 'project.json');
    write('Tune', 'project.json', JSON.stringify({ ...project, song: { ...project.song, name: 'song-77.json' } }));
    await open('Tune');
    const s = await now();
    assert.match(s.status, /the song could not be opened \(song-77\.json\)/);
    assert.ok(s.sounds > 0);
    await sound();
    await save();
    assert.equal(songFile('Tune'), 'song-77.json', 'it can still be put back');
  });

  await t.test('a project with only a song that cannot be opened is not opened, and not replaced without a yes', async () => {
    await open();
    await compose(60);
    await saveNew('Only');
    write('Only', 'song.json', 'x');
    const before = read('Only', 'project.json');
    await open('Only');
    let s = await now();
    assert.match(s.status, /^Could not open the project Only: the song could not be opened/);
    await compose(40);
    await page.keyboard.press('Control+S');
    if (s.project === 'No project') await page.click('dialog.kajiba-dialog .kajiba-project-list button >> text="Only"');
    await page.click('#btn-replace-no');
    s = await until(/^Save project cancelled/);
    assert.deepEqual([read('Only', 'project.json'), read('Only', 'song.json'), s.unsaved], [before, 'x', true]);
  });

  await t.test('saved over another project with a yes, its song stays on the disk and is not mixed up with this work', async () => {
    await open();
    await compose(70);
    await saveNew('Other');
    const theirs = read('Other', 'song.json');
    await open();
    await compose(40);
    await pick('Control+S', 'Other');
    await page.click('#btn-replace-yes');
    await until(/^Saved the project Other/);
    assert.deepEqual([songFile('Other'), read('Other', 'song.json')], ['song-2.json', theirs]);
    // And work with no song has none there.
    await open();
    await sound();
    await pick('Control+S', 'Other');
    await page.click('#btn-replace-yes');
    await until(/^Saved the project Other/);
    assert.deepEqual([songFile('Other'), files('Other')], [null, ['project.json', 'song-2.json', 'song.json', 'step-project.wav']]);
    await open('Other');
    const s = await now();
    assert.deepEqual([s.mode, s.song], ['edit', false]);
  });

  await t.test('a song that was saved and then undone to nothing: nothing is left to save, and its file stays', async () => {
    await open();
    await compose(60);
    await saveNew('Undone');
    await page.keyboard.press('Control+Z');
    let s = await now();
    assert.deepEqual([s.song, s.unsaved], [false, true]);
    s = await save();
    assert.deepEqual([s.unsaved, songFile('Undone'), files('Undone')], [false, null, ['project.json', 'song.json']]);
    // Redone and saved again: the file that is there is not the project's any more.
    await page.keyboard.press('Control+Y');
    s = await save();
    assert.deepEqual([s.keys, s.unsaved, songFile('Undone')], [[60], false, 'song-2.json']);
  });

  await t.test('Save as writes the song into the other project too, and goes on there', async () => {
    await open('Undone');
    await compose(61);
    const before = read('Undone', 'song-2.json');
    await saveNew('Copy', 'Control+Shift+S');
    assert.deepEqual([read('Undone', 'song-2.json'), songFile('Copy')], [before, 'song.json']);
    await compose(62);
    await save();
    assert.deepEqual([read('Undone', 'song-2.json'), json('Copy', 'song.json').patterns[0].notes[1].map((n) => n.key)], [before, [60, 61, 62]]);
  });

  await t.test('opening another project with a song that is not saved asks first, and undo brings it back', async () => {
    await open();
    await compose(33);
    await pick('Control+Shift+O', 'Copy');
    await page.click('#btn-leave-cancel');
    let s = await until(/^Open project cancelled/);
    assert.deepEqual([s.keys, s.unsaved], [[33], true]);
    await pick('Control+Shift+O', 'Copy');
    await page.click('#btn-leave-discard');
    s = await until(/^Opened the project Copy/);
    assert.deepEqual([s.keys, s.unsaved, s.project], [[60, 61, 62], false, 'Copy']);
    await page.keyboard.press('Control+Z');
    s = await now();
    assert.deepEqual([s.keys, s.unsaved, s.project], [[33], true, 'No project']);
    await page.keyboard.press('Control+Y');
    s = await now();
    assert.deepEqual([s.keys, s.unsaved, s.project], [[60, 61, 62], false, 'Copy']);
    // But not once something has been done, not even when it has been undone.
    await compose(34);
    await page.keyboard.press('Control+Z');
    await page.keyboard.press('Control+Z');
    s = await now();
    assert.deepEqual([s.keys, s.project], [[60, 61, 62], 'Copy']);
  });

  await t.test('a kit that plays a sound is opened as it was, and a new sound never gets an id the song has', async () => {
    await open();
    await sound();
    await page.evaluate(() => {
      const { WaveApp: App, WaveSong, WaveParts } = window;
      App.setMode('compose');
      App.changeSong('test', (s) => {
        const { song, id } = WaveSong.addTrack(s, 'drums'), pads = WaveSong.padsOf(WaveSong.trackOf(song, id));
        return WaveParts.setPadSound(WaveParts.setPadSound(song, id, pads[1].id, 1), id, pads[2].id, 7);
      });
    });
    await saveNew('Kit');
    const before = json('Kit', 'song.json');
    await open('Kit');
    assert.equal(before.version, 1, 'an older Wave can open a song that has nothing it would lose');
    assert.deepEqual([(await now()).unsaved, await page.evaluate(() => window.WaveSong.fileOf(window.WaveApp.song()))], [false, before]);
    const used = () => page.evaluate(() => window.AudioEditor.state.work.sounds.map(({ id }) => [id, window.WaveParts.usedBy(window.WaveApp.song(), id)]));
    await sound();
    assert.deepEqual(await used(), [[1, 'Drums (Snare)'], [8, '']]);
    // An id no sound ever had, and where counting would end: it is left out, and the song can be saved.
    const pads = before.tracks[1].instrument.drums.pads;
    pads[2].clip.sound = 1e9;
    write('Kit', 'song.json', JSON.stringify(before));
    await open('Kit');
    await sound();
    assert.deepEqual(await used(), [[1, 'Drums (Snare)'], [2, '']]);
    await save();
    await open('Kit');
    await sound();
    assert.deepEqual((await used()).map(([id]) => id), [1, 2, 3]);
    await compose(60);
    await save();
    assert.equal(json('Kit', songFile('Kit')).tracks[1].instrument.drums.pads[2].clip.sound, 0);
    await open('Kit');
    assert.equal((await now()).unsaved, false);
  });

  await t.test('leaving with a song that is not saved asks, and Save saves it', async () => {
    await open('Copy');
    await compose(35);
    await page.evaluate(() => setTimeout(() => document.getElementById('btn-home').click()));
    await page.click('#btn-leave-save');
    await page.waitForURL('**/launcher/**');
    assert.ok(json('Copy', 'song.json').patterns[0].notes[1].some((n) => n.key === 35));
  });

  await t.test('no page reported an error', () => {
    assert.deepEqual(errors, []);
  });
});
