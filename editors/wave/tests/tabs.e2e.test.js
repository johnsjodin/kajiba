'use strict';
// Which sounds have a tab in Edit, in the real app (John, 2026-12-06: "Ja, bara fliken", "Ja, samma regel"): the recordings of an
// instrument have none until Edit sound, the cross on one that the song plays closes only its tab, and a project keeps the tabs
// as they were. The rules are tested in sounds.test.js and project.test.js; this is the page, the files and the main process.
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

test('tabs: an instrument\'s recordings have none until Edit sound, the cross lets the song keep them, and a project keeps the tabs', async (t) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-tabs-')), projects = path.join(work, 'projects'), music = path.join(work, 'Music');
  const folder = path.join(music, 'SoundFonts', 'Strings');
  fs.mkdirSync(folder, { recursive: true });
  fs.mkdirSync(projects);
  fs.writeFileSync(path.join(folder, 'low.wav'), makeWav({ chs: [tone(4410, 0.5)] }));
  fs.writeFileSync(path.join(folder, 'high.wav'), makeWav({ chs: [tone(2205, 0.25)] }));
  fs.writeFileSync(path.join(folder, 'Violin.sfz'), '<region> sample=low.wav lokey=0 hikey=59 pitch_keycenter=48\n<region> sample=high.wav lokey=60 hikey=127 pitch_keycenter=72\n');
  const { app, page, errors } = await launch({ settings: { projectsRoot: projects } });
  t.after(async () => { await app.close(); fs.rmSync(work, { recursive: true, force: true }); });
  page.setDefaultTimeout(5000);
  // The folder dialog answers the test's folder; Music is the test's own.
  await app.evaluate(({ app: electron, dialog }, [dir, home]) => {
    electron.setPath('music', home);
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
  }, [folder, music]);
  await page.click('#open-wave');
  await page.waitForURL('**/editors/wave/index.html');
  await page.evaluate(() => window.AudioEditor.ready);
  await sizePage(app, page);
  const { open, now, track } = soundPage(page), { row, said } = presetPage(page);
  const tabs = () => page.$$eval('#tabs .sound-tab [role="tab"]', (all) => all.map((one) => one.textContent));
  const names = () => page.evaluate(() => window.AudioEditor.state.work.sounds.map(({ name }) => name));
  const shown = () => page.evaluate(() => [window.AudioEditor.state.mode, document.getElementById('file-name').textContent]);
  // The ids the song plays, and whether each is among the page's sounds.
  const played = () => page.evaluate(() => [...window.WaveParts.needed(window.WaveApp.song())].map((id) => window.AudioEditor.state.work.sounds.some((one) => one.id === id)));
  const json = () => JSON.parse(fs.readFileSync(path.join(projects, 'Strings song', 'audio', 'project.json'), 'utf8'));
  const status = () => page.textContent('#status');
  const ready = async (project) => {
    await page.goto('kajiba://app/editors/wave/index.html?project=' + encodeURIComponent(project));
    await page.waitForFunction(() => window.AudioEditor && !window.AudioEditor.state.busy);
    await page.evaluate(() => window.AudioEditor.ready);
    await page.waitForFunction(() => /^Opened the project/.test(document.getElementById('status').textContent));
  };
  const saved = () => page.waitForFunction(() => !window.AudioEditor.state.busy && /^Saved the project/.test(document.getElementById('status').textContent));
  const editSound = async () => {
    await page.focus('#zone-edit');
    await page.keyboard.press('Enter');
    await now();
  };
  const focused = () => page.evaluate(() => [document.activeElement.getAttribute('role'), document.activeElement.textContent]);
  const unsaved = () => page.evaluate(() => window.AudioEditor.unsaved());

  await t.test('loading an instrument gives its recordings no tab, and Sound stays where it is', async () => {
    await open('sampler');
    await page.keyboard.press('Alt+r');
    await page.click('#btn-sfz-open');
    await said('Strings has 1 SFZ instrument');
    await row('Violin').click();
    await said('Loaded Violin: 2 recordings, in Source. Edit sound there opens one in Edit');
    assert.deepEqual([await names(), await tabs(), (await now()).mode], [['low.wav', 'high.wav'], [], 'sound']);
    assert.equal((await track()).instrument.sampler.zones.length, 2);
  });

  await t.test('Edit sound gives one a tab, and the cross on it closes only the tab while the song plays it', async () => {
    await page.click('#zone-edit');
    assert.deepEqual([await shown(), await tabs()], [['edit', 'low.wav'], ['low.wav']]);
    await page.click('.sound-tab.shown .close');
    await now();
    assert.match(await status(), /^low\.wav is still played by .+, in Sound \(F4\)\. Edit sound there opens it again$/);
    assert.deepEqual([await names(), await tabs(), await shown(), await played()], [['low.wav', 'high.wav'], [], ['edit', 'No sound shown'], [true, true]]);
    // Edit says where the song's sounds are (UX review 2026-12-06-6, M1).
    assert.match(await page.textContent('#drop-hint'), /^The song has 2 sounds that have no tab\. Edit sound in Sound \(F4\) opens one here\. Or drop sounds or videos here/);
    await page.keyboard.press('F4');
    await now();
    // From the keyboard the tab has it afterwards, since the button is gone with Sound (L5).
    await editSound();
    assert.deepEqual([await shown(), await tabs()], [['edit', 'low.wav'], ['low.wav']]);
    assert.deepEqual(await focused(), ['tab', 'low.wav']);
    // Its cross and tab say that only the tab goes (L2).
    assert.match(await page.getAttribute('.sound-tab.shown .close', 'title'), /^Close the tab\. .+ still plays the sound, and no file is removed \(Ctrl\+W\)$/);
    assert.match(await page.getAttribute('.sound-tab.shown [role="tab"]', 'title'), /Delete to close its tab$/);
  });

  await t.test('a project keeps which have a tab, and the song plays the others', async () => {
    await page.keyboard.press('Control+s');
    await page.waitForSelector('dialog.kajiba-dialog form:not([hidden]) input');
    await page.type('dialog.kajiba-dialog form input', 'Strings song');
    await page.press('dialog.kajiba-dialog form input', 'Enter');
    await saved();
    const { sounds, shown: id } = json();
    assert.deepEqual(sounds.map(({ name, tab }) => [name, tab]), [['low.wav', undefined], ['high.wav', false]], 'only one with no tab says so');
    assert.equal(id, sounds[0].id);
    await ready('Strings song');
    await page.keyboard.press('F2'); // a project with a song opens in Compose
    assert.deepEqual([await names(), await tabs(), await shown(), await played()], [['low.wav', 'high.wav'], ['low.wav'], ['edit', 'low.wav'], [true, true]]);
  });

  await t.test('with no tab left, the project opens with none, and its sounds go with the track that plays them', async () => {
    assert.equal(await unsaved(), false);
    await page.keyboard.press('Control+w');
    await now();
    assert.deepEqual([await tabs(), await names()], [[], ['low.wav', 'high.wav']]);
    assert.equal(await unsaved(), false, 'a tab is a view, as which sound is shown: nothing is lost');
    await page.keyboard.press('Control+s');
    await saved();
    assert.deepEqual(json().sounds.map(({ tab }) => tab), [false, false]);
    await ready('Strings song');
    await page.keyboard.press('F2');
    assert.deepEqual([await names(), await tabs(), await shown(), await played()], [['low.wav', 'high.wav'], [], ['edit', 'No sound shown'], [true, true]]);
    // They are the song's: when no track plays them any more, they are not in the project.
    await page.keyboard.press('F3');
    await page.evaluate(() => { const { WaveApp: W } = window, kit = W.song().tracks.find((one) => one.kind === 'sampler'); W.visit({ track: kit.id }); W.deleteTrack(); });
    await now();
    assert.deepEqual(await names(), []);
    await page.keyboard.press('Control+z');
    await now();
    assert.deepEqual([await names(), await tabs()], [['low.wav', 'high.wav'], []]);
  });

  // Without a tab a sound goes when the song no longer plays it, and changes that are not saved with it (code review 2026-12-06-6,
  // finding 1).
  await t.test('the tab of a changed sound that the song plays closes after the box, and Don\'t save leaves the changes with the song', async () => {
    const low = (what) => page.evaluate((how) => {
      const one = window.AudioEditor.state.work.sounds.find((sound) => sound.name === 'low.wav');
      return how === 'length' ? one.doc.chs[0].length : window.WaveSounds.unkept(one);
    }, what);
    const length = () => low('length');
    const cross = async () => {
      await page.click('.sound-tab.shown .close');
      await page.waitForSelector('#leave-box[open]');
      return page.textContent('#leave-box h2');
    };
    await page.keyboard.press('F4');
    await now();
    await editSound();
    assert.deepEqual([await shown(), await tabs(), await low('unkept')], [['edit', 'low.wav'], ['low.wav'], false]);
    // As it was opened, its tab closes with no box (the second test); changed, it asks.
    await page.evaluate(() => window.AudioEditor.select(0, 410));
    await page.click('#btn-delete');
    await page.waitForFunction(() => !window.AudioEditor.state.busy); // an edit runs on its own
    assert.deepEqual([await length(), await low('unkept')], [4000, true]);
    assert.equal(await cross(), 'Save changes to low.wav before closing its tab?');
    await page.keyboard.press('Escape');
    await page.waitForSelector('#leave-box', { state: 'detached' });
    assert.deepEqual(await tabs(), ['low.wav'], 'Cancel keeps the tab');
    await cross();
    await page.click('#btn-leave-discard');
    await page.waitForFunction(() => /still played by/.test(document.getElementById('status').textContent));
    assert.match(await status(), /^low\.wav is still played by .+, in Sound \(F4\)\. Edit sound there opens it again$/);
    assert.deepEqual([await tabs(), await length(), await low('unkept'), await unsaved()], [[], 4000, true, true], 'the song plays the changes, and they are not saved');
    // Save saves the project, and then the tab closes.
    await page.keyboard.press('F4');
    await now();
    await editSound();
    await cross();
    await page.click('#btn-leave-save');
    await page.waitForFunction(() => !window.AudioEditor.state.busy && /still played by/.test(document.getElementById('status').textContent));
    assert.deepEqual([await tabs(), await unsaved()], [[], false], 'a tab is a view: closing it after the save loses nothing');
    assert.deepEqual(json().sounds.map(({ name, tab, samples }) => [name, tab, samples]), [['low.wav', undefined, 4000], ['high.wav', false, 2205]], 'saved with its changes, while it still had its tab');
  });

  // A copy for one zone alone is the song's too (code review 2026-12-06-6, finding 4).
  await t.test('Duplicate in Sound makes a copy with no tab, and Edit sound gives it one', async () => {
    await page.keyboard.press('F4');
    await now();
    assert.deepEqual([await names(), await tabs()], [['low.wav', 'high.wav'], []]);
    await page.click('#zone-copy');
    await now();
    // The zone plays the copy, and nothing plays low.wav, which has no tab either: it goes, and undo brings it back.
    assert.deepEqual([await names(), await tabs()], [['high.wav', 'low_2.wav'], []]);
    await editSound();
    assert.deepEqual([await tabs(), await focused()], [['low_2.wav'], ['tab', 'low_2.wav']]);
  });

  await t.test('no page reported an error', () => {
    assert.deepEqual(errors, []);
  });
});
