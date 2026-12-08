'use strict';
// A folder of SFZ instruments in the real app: Open SFZ folder in Sound's Preset menu, its instruments in a sampler's list, and
// one loaded with the WAV recordings it names. The rules are tested in sfz.test.js; this is the page and the main process.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch, sizePage } = require('../../../tests/helpers/app.js');
const { makeWav } = require('./wavs.js');
const soundPage = require('./sound-page.js');
const presetPage = require('./preset-page.js');

const tone = (n, level) => Float32Array.from({ length: n }, (_, i) => level * Math.sin(i / 7));
const LOW = [tone(4410, 0.5)], HIGH = [tone(2205, -0.25), tone(2205, 0.75)];

test('Open SFZ folder: its instruments in a sampler\'s list, one loaded with its recordings, and what cannot be used says why', async (t) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-sfz-')), music = path.join(work, 'Music'), fonts = path.join(music, 'SoundFonts');
  const folder = path.join(fonts, 'Little orchestra'), strings = path.join(folder, 'Strings'), empty = path.join(work, 'Nothing here');
  for (const dir of [strings, empty]) fs.mkdirSync(dir, { recursive: true });
  // Its header says 50 MB of sound, and the file has 8820 bytes of it: what is there is read, and no more is kept.
  const low = makeWav({ chs: LOW, bits: 16 }), squeezed = makeWav({ chs: LOW });
  low.writeUInt32LE(50e6, 40);
  fs.writeFileSync(path.join(strings, 'low C3.wav'), low);
  squeezed.writeUInt16LE(0x55, 20); // MP3 in a WAV
  fs.writeFileSync(path.join(strings, 'squeezed.wav'), squeezed);
  // The longer header, as many 24-bit recordings have it, so that it is seen that the browser opens it too.
  fs.writeFileSync(path.join(strings, 'high C5.wav'), makeWav({ chs: HIGH, bits: 24, rate: 48000, extensible: true, before: [['bext', Buffer.alloc(602)]] }));
  fs.writeFileSync(path.join(strings, 'notes.txt'), 'not a sound');
  fs.writeFileSync(path.join(work, 'outside.wav'), makeWav({ chs: LOW }));
  const sfz = {
    'Violin.sfz': '<control>\r\ndefault_path=Strings\\\r\n<global> ampeg_release=0.8\r\n<group> lovel=0 hivel=127\r\n<region> sample=low C3.wav lokey=0 hikey=59 pitch_keycenter=48\r\n<region> sample=high C5.wav lokey=60 hikey=127 pitch_keycenter=72 volume=-6\r\n',
    'Violin-KS.sfz': '<group> sw_lokey=c1 sw_hikey=d1 sw_last=c1 <region> sample=Strings/low C3.wav',
    'Away.sfz': '<region> sample=../outside.wav key=60',
    'Gone.sfz': '<region> sample=Strings/gone.wav key=60',
    'Words.sfz': '<region> sample=Strings/notes.txt key=60',
    'Squeezed.sfz': '<region> sample=Strings/squeezed.wav key=60',
  };
  for (const [name, text] of Object.entries(sfz)) fs.writeFileSync(path.join(folder, name), text);
  const { app, page, errors, userData } = await launch();
  t.after(async () => { await app.close(); fs.rmSync(work, { recursive: true, force: true }); });
  page.setDefaultTimeout(5000);
  // The dialog answers `given` (or Cancel), and keeps where it was asked to open and what it was asked for; Music is the test's own.
  const answer = (given) => app.evaluate(({ app: electron, dialog }, [paths, home]) => {
    electron.setPath('music', home);
    globalThis.__opened = null;
    dialog.showOpenDialog = async (win, options) => { globalThis.__opened = { at: options.defaultPath, properties: options.properties }; return paths ? { canceled: false, filePaths: paths } : { canceled: true, filePaths: [] }; };
  }, [given, music]);
  // What the dialog was asked, once the page's ask has reached the main process (on GitHub's runner it had not, right after
  // the click, 2026-12-08).
  const opened = async () => {
    for (let tries = 0; tries < 100; tries++) {
      const asked = await app.evaluate(() => globalThis.__opened);
      if (asked) return asked;
      await new Promise((done) => setTimeout(done, 50));
    }
    return null;
  };
  const saved = () => JSON.parse(fs.readFileSync(path.join(userData, 'settings.json'), 'utf8')).folders;
  await page.click('#open-wave');
  await page.waitForURL('**/editors/wave/index.html');
  await page.evaluate(() => window.AudioEditor.ready);
  await sizePage(app, page);
  const { open, now, track } = soundPage(page), { rows, row, said, chosen } = presetPage(page);
  const menu = async (id) => { await page.keyboard.press('Alt+r'); await page.click(id); };
  const openFolder = async (dir) => { await answer(dir ? [dir] : null); await menu('#btn-sfz-open'); };
  const sounds = () => page.evaluate(() => window.AudioEditor.state.work.sounds.map(({ name, doc }) => ({ name, sr: doc.sr, chs: doc.chs.map((ch) => Array.from(ch)) })));

  await t.test('only a sampler has it, and a folder without .sfz files says so', async () => {
    for (const kind of ['synth', 'drums']) {
      await open(kind);
      await page.keyboard.press('Alt+r');
      assert.ok(await page.isDisabled('#btn-sfz-open'), kind);
      await page.keyboard.press('Escape');
    }
    await open('sampler');
    await openFolder(empty);
    await said('Could not open Nothing here: there is no .sfz file in it. Choose the folder that they are in.');
    assert.equal((await opened()).at, fonts, 'the first time it opens in the SoundFonts folder');
    assert.deepEqual((await opened()).properties, ['openDirectory', 'createDirectory'], 'a folder is picked');
  });

  await t.test('its instruments are first in the list, and those with key switches are left out', async () => {
    const before = await rows();
    await openFolder(folder);
    await said('Little orchestra has 5 SFZ instruments. They are first in the list of a sampler\'s presets. 1 other with key switches is left out, since a sampler in Wave cannot switch between sounds');
    assert.equal(await page.textContent('#preset-list li:first-child'), 'SFZ: Little orchestra');
    assert.deepEqual((await rows()).slice(0, 5), ['Away', 'Gone', 'Squeezed', 'Violin', 'Words']);
    assert.deepEqual((await rows()).slice(5), before);
    assert.deepEqual(saved(), { soundfonts: fonts }, 'the next one opens where this one is');
    await openFolder(null);
    assert.equal((await opened()).at, fonts);
  });

  await t.test('one is loaded with its recordings, as they are in the files', async () => {
    await row('Violin').click();
    await said('Loaded Violin: 2 recordings, in Source. Edit sound there opens one in Edit');
    await now();
    const { zones, volumeEnvelope } = (await track()).instrument.sampler;
    assert.deepEqual(zones.map(({ low, high, root, level }) => [low, high, root, Math.round(level * 1000) / 1000]), [[0, 59, 48, 1], [60, 127, 72, 0.501]]);
    assert.equal(volumeEnvelope.release, 0.8);
    assert.deepEqual(await chosen(), ['Violin', '']);
    const [low, high] = await sounds();
    assert.deepEqual([low.name, low.sr, low.chs.length, low.chs[0].length, high.name, high.sr, high.chs.length, high.chs[0].length], ['low C3.wav', 44100, 1, 4410, 'high C5.wav', 48000, 2, 2205]);
    // 16 and 24 bits, read as the browser reads a WAV.
    const off = (got, want, bits) => Math.max(...want.map((ch, c) => Math.max(...ch.map((x, i) => Math.abs(x - got[c][i]))))) * 2 ** (bits - 1);
    assert.ok(off(low.chs, LOW, 16) <= 1 && off(high.chs, HIGH, 24) <= 1, [off(low.chs, LOW, 16), off(high.chs, HIGH, 24)].join());
  });

  await t.test('what cannot be used says why, and nothing is added', async () => {
    for (const [name, why] of [['Away', 'there is nothing in it that Wave can play.'], ['Gone', 'its recording Strings\\gone.wav cannot be read: gone.wav is not there any more'], ['Words', 'its recording Strings\\notes.txt cannot be read: it is not a WAV file.'], ['Squeezed', 'its recording Strings\\squeezed.wav cannot be read: its sound is compressed, and Wave reads only WAV files whose sound is not.']]) {
      await row(name).click();
      await said('Could not load ' + name + ': ' + why);
      assert.equal((await sounds()).length, 2, name);
    }
    assert.deepEqual(await chosen(), ['Violin', '']);
  });

  await t.test('Close SFZ folder takes them out of the list, and what was loaded stays', async () => {
    await page.keyboard.press('Alt+r');
    assert.equal(await page.textContent('#btn-font-close'), 'Close SFZ folder');
    await page.click('#btn-font-close');
    await said('Closed Little orchestra. What you have loaded from it stays as it is');
    assert.ok(!(await rows()).includes('Violin'));
    assert.equal((await track()).instrument.sampler.zones.length, 2);
    await page.keyboard.press('Alt+r');
    assert.deepEqual([await page.textContent('#btn-font-close'), await page.isDisabled('#btn-font-close')], ['Close SoundFont', true]);
    await page.keyboard.press('Escape');
  });

  await t.test('no page reported an error', () => {
    assert.deepEqual(errors, []);
  });
});
