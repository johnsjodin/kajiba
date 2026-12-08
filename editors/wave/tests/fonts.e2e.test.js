'use strict';
// SoundFonts in the real app: opening one, going through its instruments, and what is in the project then. (Test apps are silent:
// main/main.js.)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch, sizePage, answerDialogs, dialogsAsked, dialogAfter } = require('../../../tests/helpers/app.js');
const { makeFont, keys } = require('./sf2.js');
const soundPage = require('./sound-page.js');
const presetPage = require('./preset-page.js');

const tone = (hz) => Float32Array.from({ length: 20000 }, (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / 44100));
const font = {
  name: 'Small font',
  presets: [{ name: 'Standard kit', bank: 128, zones: [{ to: 2 }] }, { name: 'Grand piano', program: 0, zones: [{ to: 0 }] }, { name: 'Bright piano', program: 1, zones: [{ to: 1 }] }, { name: 'Nothing', program: 2, zones: [] },
    ...Array.from({ length: 120 }, (_, i) => ({ name: 'More ' + (i + 1), program: 3 + i, zones: [{ to: 1 }] }))],
  instruments: [
    { name: 'Grand', zones: [{ set: [keys(0, 59)], to: 0 }, { set: [keys(60, 127), [17, -500]], to: 1 }, { set: [keys(60, 127), [17, 500]], to: 2 }] },
    { name: 'Bright', zones: [{ set: [[8, 9000]], to: 1 }] },
    { name: 'Kit', zones: [{ set: [keys(60, 60)], to: 0 }, { set: [keys(61, 61)], to: 1 }] },
  ],
  samples: [{ name: 'Low C3', data: tone(130), root: 48 }, { name: 'High C5 L', data: tone(523), root: 72 }, { name: 'High C5 R', data: tone(526), root: 72 }],
};

test('the instruments of a SoundFont in the real app', async (t) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-fonts-')), projects = path.join(work, 'projects'), file = path.join(work, 'small.sf2'), wrong = path.join(work, 'wrong.sf2');
  fs.mkdirSync(projects);
  fs.writeFileSync(file, makeFont(font));
  fs.writeFileSync(wrong, 'this is no SoundFont at all');
  const { app, page, errors } = await launch({ settings: { projectsRoot: projects } });
  t.after(async () => { await app.close(); fs.rmSync(work, { recursive: true, force: true }); });
  page.setDefaultTimeout(5000);
  await page.click('#open-wave');
  await page.waitForURL('**/editors/wave/index.html');
  await page.evaluate(() => window.AudioEditor.ready);
  await sizePage(app, page);
  const { now, track, undoSteps, open } = soundPage(page), { rows, chosen, row, isThere, focused, said, saveAs } = presetPage(page);
  const sounds = () => page.evaluate(() => window.AudioEditor.state.work.sounds.map(({ name, doc }) => [name, doc.chs.length]));
  const menu = async (id) => { await page.keyboard.press('Alt+r'); await page.click(id); };
  const openFont = async (from = file) => { await answerDialogs(app, { paths: [from] }); await menu('#btn-font-open'); };
  const zones = async () => (await track()).instrument.sampler.zones.map(({ low, high, root }) => [low, high, root]);

  await t.test('it is for a sampler or a drum track, and a file that is none says so', async () => {
    await open('synth');
    await page.keyboard.press('Alt+r');
    assert.ok(await page.isDisabled('#btn-font-open') && await page.isDisabled('#btn-font-close'));
    await page.keyboard.press('Escape');
    await open('sampler');
    const before = await rows();
    await openFont(wrong);
    await said('Could not open wrong.sf2: it is not a SoundFont (.sf2).');
    assert.deepEqual(await rows(), before);
    const asked = await dialogsAsked(app);
    await answerDialogs(app, {});
    await menu('#btn-font-open');
    await dialogAfter(app, asked); // (before the next test's answer is given: helpers/app.js)
    await now();
    assert.deepEqual(await rows(), before, 'the dialog was cancelled');
  });

  await t.test('its instruments are first, can be found, and only what is needed is added', async () => {
    const before = await rows();
    await openFont();
    await said('small.sf2 has 123 instruments and 1 drum kit. The instruments are first in the list of a sampler\'s presets, and the kits are in the Preset menu of a drum track');
    await isThere('Grand piano');
    assert.deepEqual((await rows()).slice(0, 3), ['Grand piano', 'Bright piano', 'Nothing']);
    assert.deepEqual((await rows()).slice(123), before);
    assert.equal(await page.textContent('#preset-list li:first-child'), 'SoundFont: Small font');
    assert.ok(!(await rows()).includes('Standard kit'), 'a kit is a drum track\'s');
    assert.deepEqual([await sounds(), await undoSteps()], [[], 1]);
    await row('Grand piano').click();
    await said('Loaded Grand piano: 2 recordings, in Source. Edit sound there opens one in Edit');
    await now();
    assert.deepEqual([await sounds(), await zones(), await chosen(), await undoSteps()], [[['Low C3.wav', 1], ['High C5.wav', 2]], [[0, 59, 48], [60, 127, 72]], ['Grand piano', ''], 2]);
    await page.keyboard.press('z');
    await page.keyboard.press('Control+z');
    await now();
    assert.deepEqual([await sounds(), await zones()], [[], []]);
    await page.keyboard.press('Control+y');
    await now();
    assert.deepEqual([(await sounds()).length, await chosen()], [2, ['Grand piano', '']]);
    // A change is seen, and loading it again takes it back.
    await page.locator('#set-voice-filter-cutoff').focus();
    await page.keyboard.press('ArrowDown');
    await now();
    assert.deepEqual(await chosen(), ['Grand piano', 'changed']);
    await row('Grand piano').click();
    await said('Loaded Grand piano');
    await now();
    assert.deepEqual([await chosen(), (await sounds()).length], [['Grand piano', ''], 2]);
  });

  await t.test('with the keyboard: find, Down, and on with the arrows', async () => {
    await page.click('#preset-find');
    await page.keyboard.type('piano');
    await page.keyboard.press('ArrowDown');
    await now();
    assert.deepEqual(await rows(), ['Grand piano', 'Bright piano']);
    assert.equal(await focused(), 'Grand piano');
    await page.keyboard.press('ArrowDown');
    await said('Loaded Bright piano');
    await now();
    assert.deepEqual([await focused(), await chosen(), (await sounds()).map(([name]) => name)], ['Bright piano', ['Bright piano', ''], ['High C5 L.wav']]);
    const { filter } = (await track()).instrument.sampler;
    assert.ok(Math.abs(filter.cutoff - 1480) < 2);
    await page.keyboard.press('Control+z');
    await now();
    assert.deepEqual([(await sounds()).length, await chosen()], [2, ['Grand piano', '']]);
  });

  await t.test('one with nothing in it says so', async () => {
    await page.fill('#preset-find', '');
    await now();
    await row('Nothing').click();
    await said('Could not load Nothing: there is nothing in it that Wave can play.');
    assert.equal((await sounds()).length, 2);
  });

  await t.test('it is saved with the project, and as a preset of one\'s own, and needs the file no more', async () => {
    await row('Grand piano').click();
    await said('Grand piano is already loaded');
    await saveAs('My piano');
    await said('Saved My piano, with its 2 sounds');
    await page.keyboard.press('Control+s');
    await page.waitForSelector('dialog.kajiba-dialog form:not([hidden]) input');
    await page.type('dialog.kajiba-dialog form input', 'Fonts');
    await page.press('dialog.kajiba-dialog form input', 'Enter');
    await page.waitForFunction(() => !window.AudioEditor.state.busy && /^Saved the project/.test(document.getElementById('status').textContent));
    assert.equal(await page.evaluate(() => new URLSearchParams(location.search).get('project')), 'Fonts');
    // The file is gone: what is read from it says so, and the rest is as it was.
    fs.renameSync(file, file + '.away');
    await row('Bright piano').click();
    await said('Could not load Bright piano: ');
    assert.deepEqual([(await sounds()).length, await chosen()], [2, ['My piano', '']]);
    fs.renameSync(file + '.away', file);
    await menu('#btn-font-close');
    await said('Closed small.sf2');
    await now();
    assert.ok(!(await rows()).includes('Grand piano') && (await rows()).includes('My piano'));
    assert.deepEqual([(await sounds()).length, await chosen()], [2, ['My piano', '']]);
    await page.reload();
    await page.waitForFunction(() => window.AudioEditor && window.WaveApp.song().tracks.length === 2 && !window.AudioEditor.state.busy);
    await page.evaluate(() => { const { WaveApp: App } = window; App.visit({ track: App.song().tracks[1].id }); App.setMode('sound'); });
    await now();
    assert.deepEqual([await zones(), (await sounds()).map(([, sides]) => sides)], [[[0, 59, 48], [60, 127, 72]], [1, 2]]);
  });

  await t.test('what is changed is known also when the font has been closed, or the project opened again', async () => {
    await openFont();
    await row('Bright piano').click();
    await said('Loaded Bright piano');
    await page.locator('#set-voice-filter-cutoff').focus();
    await page.keyboard.press('ArrowDown');
    await now();
    assert.deepEqual(await chosen(), ['Bright piano', 'changed']);
    await menu('#btn-font-close');
    await now();
    assert.equal(await chosen(), null);
    await openFont();
    await isThere('Bright piano');
    await now();
    assert.deepEqual(await chosen(), ['Bright piano', 'changed']);
    await page.keyboard.press('Control+s');
    await page.waitForFunction(() => !window.AudioEditor.state.busy && /^Saved the project/.test(document.getElementById('status').textContent));
    await page.reload();
    await page.waitForFunction(() => window.AudioEditor && window.WaveApp.song().tracks.length === 2 && !window.AudioEditor.state.busy);
    await page.evaluate(() => { const { WaveApp: App } = window; App.visit({ track: App.song().tracks[1].id }); App.setMode('sound'); });
    await now();
    await openFont();
    await isThere('Bright piano');
    await now();
    assert.deepEqual(await chosen(), ['Bright piano', 'changed']);
  });

  await t.test('the same font is known in another folder, and another one with its name is not taken for it', async () => {
    const a = path.join(work, 'a'), b = path.join(work, 'b');
    for (const dir of [a, b]) fs.mkdirSync(dir);
    fs.writeFileSync(path.join(a, 'small.sf2'), makeFont(font));
    fs.writeFileSync(path.join(b, 'small.sf2'), makeFont({ ...font, presets: [{ name: 'Oboe', zones: [{ to: 0 }] }, { name: 'Harp', program: 1, zones: [{ to: 0 }] }, { name: 'Flute', program: 2, zones: [{ to: 1 }] }] }));
    await row('Bright piano').click();
    await said('Loaded Bright piano');
    await openFont(path.join(a, 'small.sf2'));
    await said('small.sf2 has'); // its rows are there already, but it is still being opened
    await now();
    assert.deepEqual(await chosen(), ['Bright piano', '']);
    await openFont(path.join(b, 'small.sf2'));
    await isThere('Flute');
    await now();
    assert.equal(await chosen(), null);
  });

  await t.test('with the keyboard one goes on in the list that was opened, and from there when it is closed', async () => {
    await row('Oboe').focus();
    await answerDialogs(app, { paths: [file] });
    await page.keyboard.press('Alt+r');
    await page.focus('#btn-font-open');
    await page.keyboard.press('Enter');
    await isThere('Grand piano');
    await now();
    assert.equal((await now()).focus, 'preset-find');
    await row('Bright piano').focus();
    await page.keyboard.press('Alt+r');
    await page.focus('#btn-font-close');
    await page.keyboard.press('Enter');
    await said('Closed small.sf2');
    assert.notEqual((await now()).focus, 'BODY');
    assert.notEqual(await focused(), '');
  });

  await t.test('Ctrl+Z right after Down is about what was to be loaded, and leaves what there was', async () => {
    await openFont();
    await isThere('Grand piano');
    await row('Grand piano').click();
    await said('Loaded Grand piano');
    await now();
    const steps = await undoSteps();
    await row('Grand piano').focus();
    await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(150);
    await page.keyboard.press('Control+z');
    await said('Bright piano was not loaded');
    await page.waitForTimeout(600);
    await now();
    assert.deepEqual([await chosen(), await undoSteps(), await focused()], [['Grand piano', ''], steps, 'Grand piano']);
  });

  await t.test('a long name of a font is one line that can be read whole, and what is wrong is said in words', async () => {
    const long = path.join(work, 'long.sf2'), packed = path.join(work, 'packed.sf2');
    fs.writeFileSync(long, makeFont({ ...font, name: 'W'.repeat(80) }));
    fs.writeFileSync(packed, makeFont({ ...font, samples: font.samples.map((one) => ({ ...one, type: 0x11 })) }));
    await openFont(long);
    await said('long.sf2 has');
    await now();
    const heading = await page.$eval('#preset-list .preset-group', (el) => [el.offsetHeight, el.parentElement.scrollWidth - el.parentElement.clientWidth, el.title]);
    assert.ok(heading[0] < 34 && heading[1] <= 0 && heading[2] === 'SoundFont: ' + 'W'.repeat(80), JSON.stringify(heading));
    await openFont(packed);
    await said('Could not open packed.sf2: its sounds are compressed (.sf3), which Wave cannot read.');
    assert.ok((await rows()).includes('Grand piano'), 'the one before is still open');
    await openFont(path.join(work, 'nowhere.sf2'));
    await said('Could not open the file: nowhere.sf2 is not there any more');
  });

  await t.test('a loading can be stopped with Cancel or Escape, and then nothing has changed', async () => {
    const large = path.join(work, 'large.sf2'), wave = Float32Array.from({ length: 300000 }, (_, i) => Math.sin(i));
    fs.writeFileSync(large, makeFont({ ...font, presets: [{ name: 'Large', zones: [{ to: 0 }] }], instruments: [{ name: 'L', zones: Array.from({ length: 60 }, (_, i) => ({ set: [keys(i, i)], to: i })) }], samples: Array.from({ length: 60 }, (_, i) => ({ name: 'S' + i, data: wave.map((x) => x * (1 - i / 100)) })) }));
    await openFont(large);
    await isThere('Large');
    const before = [await undoSteps(), (await sounds()).length];
    for (const stop of [() => page.click('#btn-stop-job'), () => page.keyboard.press('Escape')]) {
      await row('Large').click();
      await page.waitForSelector('#btn-stop-job', { state: 'visible' });
      await stop();
      await said('Loading cancelled');
      await now();
      assert.deepEqual([await undoSteps(), (await sounds()).length, await page.isVisible('#btn-stop-job')], [...before, false]);
    }
    await openFont();
    await isThere('Grand piano');
  });

  await t.test('another SoundFont takes its place, also one with the same name', async () => {
    assert.ok((await rows()).includes('Grand piano'), 'small.sf2 is open, and nothing is being opened'); // (opening it again would not be waited for: its rows are there)
    fs.writeFileSync(file, makeFont({ ...font, name: '', presets: [{ name: 'Only one', zones: [{ to: 1 }] }] }));
    await openFont();
    await said('small.sf2 has 1 instrument.');
    await now();
    assert.equal((await rows())[0], 'Only one');
    assert.equal(await page.textContent('#preset-list li:first-child'), 'SoundFont: small.sf2');
  });

  await t.test('no page reported an error', () => assert.deepEqual(errors, []));
});

test('a SoundFont\'s drum kits are in a drum track\'s Kit, and a beat goes on with the same kind of drum', async (t) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-font-kits-')), file = path.join(work, 'kits.sf2');
  fs.writeFileSync(file, makeFont({
    name: 'Drum font',
    presets: [{ name: 'Standard kit', bank: 128, zones: [{ to: 0 }] }, { name: 'Standard kit', bank: 128, program: 8, zones: [{ to: 1 }] }, { name: 'Piano', zones: [{ to: 1 }] }],
    instruments: [
      { name: 'Kit', zones: [{ set: [keys(36, 36)], to: 0 }, { set: [keys(38, 38)], to: 1 }, { set: [keys(42, 42)], to: 2 }] },
      { name: 'One', zones: [{ set: [keys(36, 36)], to: 0 }] },
    ],
    samples: [{ name: 'Bass Drum 1', data: tone(60), root: 36 }, { name: 'Acoustic Snare', data: tone(200), root: 38 }, { name: 'Closed Hi-Hat', data: tone(3000), root: 42 }],
  }));
  const { app, page, errors } = await launch();
  t.after(async () => { await app.close(); fs.rmSync(work, { recursive: true, force: true }); });
  page.setDefaultTimeout(5000);
  await page.click('#open-wave');
  await page.waitForURL('**/editors/wave/index.html');
  await page.evaluate(() => window.AudioEditor.ready);
  await sizePage(app, page);
  const { now, open, pads } = soundPage(page), { said } = presetPage(page);
  const sounds = () => page.evaluate(() => window.AudioEditor.state.work.sounds.map(({ name }) => name));
  const beat = () => page.evaluate(() => JSON.stringify(window.WaveApp.song().patterns));
  const kit = () => page.evaluate(() => { const box = document.getElementById('kit-preset'), one = box.selectedOptions[0]; return [one.parentElement.label, one.text, [...box.options].filter((option) => option.value.startsWith('font:')).length]; });
  const menu = async (id) => { await page.keyboard.press('Alt+r'); await page.click(id); };

  await open('drums');
  await page.evaluate(() => window.WaveApp.changeNotes('test', () => ({ notes: [0, 1, 3].map((key, i) => ({ start: i * 480, key, length: 100, strength: 0.8 })), chosen: [] })));
  // A kit of Wave's own, which the menu would show otherwise.
  await page.keyboard.press('Alt+r');
  await page.selectOption('#kit-preset', { label: 'Hard kit' });
  await page.click('#btn-kit-load');
  await said('Loaded Hard kit');
  await now();
  const before = await pads(), song = await beat();
  await answerDialogs(app, { paths: [file] });
  await menu('#btn-font-open');
  await said('kits.sf2 has 1 instrument and 2 drum kits. The instruments are first in the list of a sampler\'s presets, and the kits are in the Preset menu of a drum track');
  await page.keyboard.press('Alt+r');
  assert.deepEqual(await kit(), ['SoundFont: Drum font', 'Standard kit (128:0)', 2], 'its first kit is picked');
  await page.click('#btn-kit-load');
  await said('Loaded Standard kit');
  await now();
  const after = await pads();
  assert.deepEqual(after.map(({ id, name }) => [id, name]), [[before[0].id, 'Bass Drum 1'], [before[1].id, 'Acoustic Snare'], [before[3].id, 'Closed Hi-Hat']], 'Kick, Snare and Hat');
  assert.equal(await beat(), song);
  assert.deepEqual(await sounds(), ['Bass Drum 1.wav', 'Acoustic Snare.wav', 'Closed Hi-Hat.wav']);
  assert.deepEqual(after.map(({ source, clip, tune }) => [source, clip.end, tune]), [['sound', 0, 0], ['sound', 0, 0], ['sound', 0, 0]]);
  await page.keyboard.press('Control+z');
  await now();
  assert.deepEqual([(await pads()).map(({ name }) => name), await sounds()], [before.map(({ name }) => name), []]);
  await menu('#btn-font-close');
  await said('Closed kits.sf2');
  await page.keyboard.press('Alt+r');
  assert.equal((await kit())[2], 0, 'its kits are gone from the menu');
  await page.keyboard.press('Escape');
  assert.deepEqual(errors, []);
});

// As GeneralUser GS's 808 kit: 61 drums on the keys 27 to 87, whose recordings say nothing of what they are, in columns about 13 px wide.
test('in Compose, the hover text says which drum of a large SoundFont kit the pointer is at, with General MIDI\'s name', async (t) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-font-names-')), file = path.join(work, '808.sf2');
  fs.writeFileSync(file, makeFont({
    name: 'Big kit',
    presets: [{ name: '808', bank: 128, program: 25, zones: [{ to: 0 }] }],
    instruments: [{ name: 'Kit', zones: Array.from({ length: 61 }, (_, i) => ({ set: [keys(27 + i, 27 + i)], to: 0 })) }],
    samples: [{ name: 'Sine', data: tone(100), root: 60 }],
  }));
  const { app, page, errors } = await launch();
  t.after(async () => { await app.close(); fs.rmSync(work, { recursive: true, force: true }); });
  page.setDefaultTimeout(5000);
  await page.click('#open-wave');
  await page.waitForURL('**/editors/wave/index.html');
  await page.evaluate(() => window.AudioEditor.ready);
  await sizePage(app, page);
  const { now, open } = soundPage(page), { said } = presetPage(page);
  await open('drums');
  await answerDialogs(app, { paths: [file] });
  await page.keyboard.press('Alt+r');
  await page.click('#btn-font-open');
  await said('808.sf2 has');
  await page.keyboard.press('Alt+r');
  await page.click('#btn-kit-load');
  await said('Loaded 808');
  await page.keyboard.press('F3');
  await now();
  // The middle of a drum's column, on the keys above the lanes and in the grid.
  const column = (name) => page.evaluate((called) => {
    const { WaveApp: App, WaveSong: Song } = window, lane = App.wideLane(), place = Song.padsOf(App.track()).findIndex((pad) => pad.name === called), one = lane.keys[place];
    const keyboard = document.getElementById('keyboard').getBoundingClientRect(), grid = document.getElementById('grid').getBoundingClientRect();
    return { x: keyboard.x + lane.x + one.x + one.width / 2, keys: keyboard.y + 20, grid: grid.y + App.headY() + 8, width: one.width };
  }, name);
  const hat = await column('Open Hi-Hat'), far = await column('Sine 40');
  assert.ok(hat.width < 20, 'the columns are narrow: ' + hat.width);
  await page.mouse.move(hat.x, hat.keys);
  assert.match(await page.getAttribute('#keyboard', 'title'), /^Open Hi-Hat, key \w: click to hear it$/);
  await page.mouse.move(hat.x, hat.grid);
  await now();
  assert.match(await page.getAttribute('#grid', 'title'), /^Open Hi-Hat, key \w\. Click: add a hit/);
  await page.mouse.move(far.x, far.keys);
  assert.equal(await page.getAttribute('#keyboard', 'title'), 'Sine 40: click to hear it', 'past the 29 letters, the name alone');
  assert.deepEqual(errors, []);
});

test('Open SoundFont opens in the SoundFonts folder in Music the first time, and then where the last one was opened', async (t) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-font-folder-')), music = path.join(work, 'music'), fonts = path.join(music, 'SoundFonts'), other = path.join(work, 'other');
  fs.mkdirSync(fonts, { recursive: true });
  fs.mkdirSync(other);
  fs.writeFileSync(path.join(other, 'small.sf2'), makeFont(font));
  const { app, page, errors, userData } = await launch();
  t.after(async () => { await app.close(); fs.rmSync(work, { recursive: true, force: true }); });
  page.setDefaultTimeout(5000);
  // The dialog answers `paths` (or Cancel) and keeps where it was asked to open; Music is a folder of the test's own.
  const answer = (paths) => app.evaluate(({ app: electron, dialog }, [given, home]) => {
    electron.setPath('music', home);
    globalThis.__opened = null;
    dialog.showOpenDialog = async (win, options) => { globalThis.__opened = { at: options.defaultPath }; return given ? { canceled: false, filePaths: given } : { canceled: true, filePaths: [] }; };
  }, [paths, music]);
  const openedIn = async () => {
    for (let turn = 0; turn < 250; turn++) {
      const asked = await app.evaluate(() => globalThis.__opened);
      if (asked) return asked.at;
      await page.waitForTimeout(20);
    }
    throw new Error('no dialog was opened');
  };
  const saved = () => JSON.parse(fs.readFileSync(path.join(userData, 'settings.json'), 'utf8')).folders;
  await page.click('#open-wave');
  await page.waitForURL('**/editors/wave/index.html');
  await page.evaluate(() => window.AudioEditor.ready);
  await sizePage(app, page);
  const { open } = soundPage(page), { said } = presetPage(page);
  const openFont = async (paths) => { await answer(paths); await page.keyboard.press('Alt+r'); await page.click('#btn-font-open'); };
  await open('sampler');

  await openFont([path.join(other, 'small.sf2')]);
  await said('small.sf2 has');
  assert.equal(await openedIn(), fonts, 'the first time');
  assert.deepEqual(saved(), { soundfonts: other });
  await openFont(null);
  assert.equal(await openedIn(), other, 'then where the last one was');
  assert.deepEqual(saved(), { soundfonts: other }, 'Cancel changes nothing');

  for (const remember of [undefined, '__proto__', 'nothing']) {
    await answer(null);
    await page.evaluate((kind) => window.kajiba.files.open({ title: 'Open', remember: kind }), remember);
    assert.equal(await openedIn(), undefined, 'a dialog of no known kind is as before: ' + remember);
  }
  assert.deepEqual(saved(), { soundfonts: other });

  // Settings that cannot be saved do not stop a SoundFont from opening: the folder is only a convenience.
  await page.keyboard.press('Alt+r');
  await page.click('#btn-font-close');
  await said('Closed small.sf2');
  fs.rmSync(path.join(userData, 'settings.json'));
  fs.mkdirSync(path.join(userData, 'settings.json'));
  fs.copyFileSync(path.join(other, 'small.sf2'), path.join(fonts, 'small.sf2'));
  await openFont([path.join(fonts, 'small.sf2')]);
  await said('small.sf2 has');
  assert.deepEqual(errors, []);
});
