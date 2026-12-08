'use strict';
// Generate in the real app (Kajiba's docs/wave-sfxr.md): Tone or Game sound. A game sound plays as soon as its button is
// clicked, and Preview, New sound and Insert at cursor use exactly what was heard; Mutate changes it a little. A tone's
// noise is the same until a box is changed. (Test apps are silent: main/main.js.)
const test = require('node:test');
const assert = require('node:assert/strict');
const { launch, sizePage } = require('../../../tests/helpers/app.js');

test('Generate in the real app', async (t) => {
  const { app, page, errors } = await launch();
  t.after(() => app.close());
  await sizePage(app, page);
  await page.goto('kajiba://app/editors/wave/index.html');
  await page.waitForFunction(() => window.AudioEditor && !window.AudioEditor.state.busy);
  await page.evaluate(() => window.AudioEditor.ready);
  // What is played is kept, as the page hands it to the browser: its rate and its first channel.
  await page.evaluate(() => {
    const { start } = AudioBufferSourceNode.prototype;
    window.played = [];
    AudioBufferSourceNode.prototype.start = function begin(...how) {
      window.played.push({ sr: this.buffer.sampleRate, channels: this.buffer.numberOfChannels, samples: this.buffer.getChannelData(0).slice() });
      return start.apply(this, how);
    };
  });

  const status = () => page.textContent('#status');
  const playedCount = () => page.evaluate(() => window.played.length);
  // The last sound played, in short: its rate, length and a sum that differs when any sample does.
  const lastPlayed = () => page.evaluate(() => {
    const { sr, channels, samples } = window.played[window.played.length - 1];
    let print = 0;
    samples.forEach((v, i) => { print += v * ((i % 97) + 1); });
    return { sr, channels, length: samples.length, print };
  });
  // Whether the shown sound is, sample for sample, the last sound played (`channel`), made into its channels at its rate.
  const docIsLastPlayed = (from = 0) => page.evaluate((at) => {
    const { samples, sr } = window.played[window.played.length - 1], { doc } = window.AudioEditor.state;
    const [want] = window.FX.conform([samples], sr, 1, doc.sr);
    return doc.chs.every((ch) => want.every((v, i) => ch[at + i] === v));
  }, from);
  const doc = () => page.evaluate(() => {
    const s = window.AudioEditor.state;
    return s.doc && { name: s.name, sr: s.doc.sr, channels: s.doc.chs.length, length: s.doc.chs[0].length, sel: s.sel };
  });
  const open = async () => {
    if (!await page.evaluate(() => document.getElementById('menu-generate').open)) await page.click('#menu-generate > summary');
  };
  const disabled = (ids) => Promise.all(ids.map((id) => page.isDisabled('#' + id)));
  const idle = () => page.waitForFunction(() => !window.AudioEditor.state.busy);

  await t.test('Game sound shows the nine buttons, and Preview, New sound, Insert and Mutate wait for a sound', async () => {
    await open();
    assert.deepEqual([await page.getAttribute('#gen-tone', 'aria-pressed'), await page.isVisible('#gen-tone-part'), await page.isVisible('#gen-game-part')], ['true', true, false]);
    await page.click('#gen-game');
    assert.deepEqual([await page.getAttribute('#gen-game', 'aria-pressed'), await page.getAttribute('#gen-tone', 'aria-pressed')], ['true', 'false']);
    assert.deepEqual([await page.isVisible('#gen-tone-part'), await page.isVisible('#gen-game-part')], [false, true]);
    const sorts = await page.$$eval('#gen-game-part button', (all) => all.map((b) => b.textContent.trim()));
    assert.deepEqual(sorts, ['Coin', 'Jump', 'Laser', 'Explosion', 'Power-up', 'Hit', 'Blip', 'Random', 'Mutate']);
    assert.deepEqual(await disabled(['btn-gen-preview', 'btn-generate-new', 'btn-generate', 'gen-mutate', 'gen-coin', 'gen-random']), [true, true, true, true, false, false]);
    assert.equal(await page.getAttribute('#menu-generate', 'data-focus'), 'gen-game', 'Alt+G goes to the pressed one');
    // The line under the pressed one is Wave's colour, as on Wave's other choices (UX review 2026-12-07, L1).
    const [line, accent] = await page.evaluate(() => [getComputedStyle(document.getElementById('gen-game')).borderBottomColor,
      getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()]);
    assert.equal(line, 'rgb(' + [1, 3, 5].map((at) => parseInt(accent.slice(at, at + 2), 16)).join(', ') + ')', accent);
    // The arrows pass over the grey Mutate: Down from Hit stays, End is Random, and there is nothing after it.
    await page.focus('#gen-hit');
    const focused = async (key) => { await page.keyboard.press(key); return page.evaluate(() => document.activeElement.id); };
    assert.deepEqual([await focused('ArrowDown'), await focused('End'), await focused('ArrowRight'), await focused('ArrowUp')], ['gen-hit', 'gen-random', 'gen-random', 'gen-powerup']);
  });

  await t.test('a sort plays a new sound at once, and New sound puts in a tab exactly what was heard', async () => {
    await page.click('#gen-coin');
    assert.equal(await playedCount(), 1);
    const coin = await lastPlayed();
    assert.deepEqual([coin.sr, coin.channels], [44100, 1]);
    assert.ok(coin.length > 0.02 * 44100 && coin.length < 0.6 * 44100, String(coin.length));
    assert.match(await status(), /^Coin: \d+\.\d\d s\. Preview plays it again, New sound keeps it\.$/);
    assert.deepEqual(await disabled(['btn-gen-preview', 'btn-generate-new', 'btn-generate', 'gen-mutate']), [false, false, true, false], 'Insert waits for a sound to put it in');
    // Another click is another coin; Preview plays the last one again.
    await page.click('#gen-coin');
    const second = await lastPlayed();
    assert.notDeepEqual(second, coin);
    await page.click('#btn-gen-preview');
    assert.deepEqual(await lastPlayed(), second);
    assert.match(await status(), /^Preview: Coin, \d+\.\d\d s\.$/);
    await page.click('#btn-generate-new');
    assert.equal(await page.evaluate(() => document.getElementById('menu-generate').open), false, 'done in the menu');
    const made = await doc();
    assert.deepEqual([made.name, made.sr, made.channels, made.length], ['coin.wav', 44100, 1, second.length]);
    assert.equal(await docIsLastPlayed(), true);
    assert.match(await status(), /^Made a new sound: Coin, \d+\.\d\d s\.$/);
  });

  // Steps 4 and 5 of the help's "A coin sound, and two more like it" (steps 1 to 3 are the test before).
  await t.test('the menu stays on Game sound with the last sound, Mutate changes it a little, and the next New sounds have numbers', async () => {
    await open();
    assert.deepEqual([await page.isVisible('#gen-game-part'), await page.isDisabled('#btn-gen-preview')], [true, false]);
    const was = await lastPlayed();
    await page.click('#gen-mutate');
    assert.notDeepEqual(await lastPlayed(), was); // how little it changes is tests/sfxr.test.js's
    assert.match(await status(), /^Coin, a little changed: \d+\.\d\d s\. Preview plays it again, New sound keeps it\.$/);
    await page.click('#btn-generate-new');
    assert.equal((await doc()).name, 'coin_2.wav');
    assert.equal(await docIsLastPlayed(), true);
    await open();
    const second = await lastPlayed();
    await page.click('#gen-mutate');
    assert.notDeepEqual(await lastPlayed(), second);
    await page.click('#btn-generate-new');
    assert.equal((await doc()).name, 'coin_3.wav');
    assert.equal(await docIsLastPlayed(), true);
    const tabs = await page.evaluate(() => window.AudioEditor.state.work.sounds.filter((s) => s.tab).map((s) => s.name));
    assert.deepEqual(tabs.filter((name) => name.startsWith('coin')), ['coin.wav', 'coin_2.wav', 'coin_3.wav']);
  });

  await t.test('Insert at cursor puts the game sound in at the shown sound\'s rate, in all its channels, as one undo step', async () => {
    await page.evaluate(() => {
      const left = new Float32Array(24000).fill(0.1), right = new Float32Array(24000).fill(-0.1);
      window.AudioEditor.setDoc([left, right], 48000, 'stereo.wav');
    });
    await page.evaluate(() => window.AudioEditor.select(6000, 6000));
    await open();
    await page.click('#gen-blip');
    const blip = await lastPlayed();
    await page.click('#btn-generate');
    await idle();
    const made = await doc();
    const length = Math.round(blip.length * 48000 / 44100);
    assert.ok(Math.abs(made.length - 24000 - length) <= 1, made.length + ' for ' + blip.length + ' samples at 44100');
    assert.deepEqual([made.name, made.sr, made.channels], ['stereo.wav', 48000, 2]);
    assert.equal(await docIsLastPlayed(6000), true, 'from the cursor, in both channels');
    assert.equal(made.sel.s, 6000);
    assert.ok(Math.abs(made.sel.e - 6000 - length) <= 1, 'the new part is chosen');
    assert.match(await status(), /Insert Blip/);
    await page.keyboard.press('Control+z');
    await idle();
    assert.equal((await doc()).length, 24000);
  });

  await t.test('back to Tone with the arrows: Alt+G goes to Tone, Tab to Wave, and the noise is the same until a box is changed', async () => {
    await open();
    await page.focus('#gen-game');
    await page.keyboard.press('ArrowLeft');
    assert.deepEqual([await page.getAttribute('#gen-tone', 'aria-pressed'), await page.evaluate(() => document.activeElement.id)], ['true', 'gen-tone']);
    assert.deepEqual([await page.isVisible('#gen-tone-part'), await page.isVisible('#gen-game-part')], [true, false]);
    assert.deepEqual(await disabled(['btn-gen-preview', 'btn-generate-new', 'btn-generate']), [false, false, false]);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Alt+g');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'gen-tone');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'gen-wave');
    await page.selectOption('#gen-wave', 'noise');
    assert.deepEqual(await disabled(['gen-freq', 'gen-freq-end']), [true, true]);
    await page.click('#btn-gen-preview');
    const heard = await lastPlayed();
    assert.equal(heard.sr, 48000, 'a tone at the shown sound\'s rate');
    await page.click('#btn-generate-new');
    assert.equal((await doc()).name, 'generated.wav');
    assert.equal(await docIsLastPlayed(), true, 'New sound is the noise Preview played');
    // Again with nothing changed: the same noise. After a box is changed (even to what it was), another.
    await open();
    await page.click('#btn-gen-preview');
    assert.deepEqual(await lastPlayed(), heard);
    await page.fill('#gen-seconds', '0.2');
    await page.click('#btn-gen-preview');
    const other = await lastPlayed();
    assert.equal(other.length, heard.length);
    assert.notEqual(other.print, heard.print);
  });

  await t.test('Alt+G in Game sound goes to Game sound, Tab to Coin, and Enter there makes a coin', async () => {
    await open();
    await page.click('#gen-game');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Alt+g');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'gen-game');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'gen-coin');
    const count = await playedCount();
    await page.keyboard.press('Enter');
    assert.equal(await playedCount(), count + 1);
    assert.match(await status(), /^Coin: /);
  });

  // UX review 2026-12-07, M1: the arrows on Coin moved the cursor of the sound behind the menu, and Up played all of it.
  await t.test('the arrows go between the nine as they stand, and no key on a control in the menu reaches the sound behind it', async () => {
    await page.keyboard.press('Escape');
    await page.evaluate(() => {
      window.AudioEditor.setDoc([new Float32Array(4 * 48000).fill(0.1)], 48000, 'long.wav');
      window.AudioEditor.select(48000, 48000);
    });
    const behind = () => page.evaluate(() => { const s = window.AudioEditor.state; return JSON.stringify([s.cursor, s.sel, s.view]); });
    const before = await behind();
    await page.keyboard.press('Alt+g');
    await page.keyboard.press('Tab');
    const focused = async (key) => { await page.keyboard.press(key); return page.evaluate(() => document.activeElement.id); };
    const steps = [];
    for (const key of ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'ArrowUp', 'ArrowLeft', 'End', 'Home', 'ArrowDown', 'ArrowDown', 'ArrowRight', 'ArrowRight']) steps.push(await focused(key));
    assert.deepEqual(steps, ['gen-jump', 'gen-powerup', 'gen-explosion', 'gen-coin', 'gen-coin', 'gen-coin', 'gen-mutate', 'gen-coin', 'gen-explosion', 'gen-blip', 'gen-random', 'gen-mutate']);
    assert.equal(await behind(), before, 'the arrows only moved the focus');
    // Keys the nine do not take, on one of them and on Preview, while a sound plays.
    await focused('Home');
    await page.keyboard.press('Enter');
    const count = await playedCount();
    for (const key of ['Shift+ArrowRight', 'Control+a', '+', 'Control+0']) await page.keyboard.press(key);
    await page.focus('#btn-gen-preview');
    for (const key of ['ArrowUp', 'Home', 'Shift+End', 'ArrowRight']) await page.keyboard.press(key);
    assert.equal(await behind(), before);
    assert.equal(await playedCount(), count, 'no other sound was started');
    assert.equal(await page.evaluate(() => document.getElementById('menu-generate').open), true);
  });

  await t.test('a game sound that cannot be heard is not kept: it says so, plays nothing, and the last one stays', async () => {
    const before = await lastPlayed(), count = await playedCount();
    await page.evaluate(() => {
      window.realRender = window.WaveSfxr.render;
      window.WaveSfxr.render = () => new Float32Array(4410).fill(0.0009); // under -60 dBFS
    });
    await page.click('#gen-random');
    await page.evaluate(() => { window.WaveSfxr.render = window.realRender; });
    assert.equal(await status(), 'That made no sound at all. Try again.');
    assert.equal(await page.evaluate(() => document.getElementById('status').classList.contains('error')), true);
    assert.equal(await playedCount(), count);
    await page.click('#btn-gen-preview');
    assert.deepEqual(await lastPlayed(), before, 'Preview plays the last one still');
    await page.keyboard.press('Escape');
  });

  await t.test('no page reported an error', () => {
    assert.deepEqual(errors, []);
  });
});
