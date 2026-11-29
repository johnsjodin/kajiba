'use strict';
// Mix in the real app, with a real mouse and real keys: the strips, the effects, how loud it all is, and Render. (Test apps
// are silent: main/main.js.)
const test = require('node:test');
const assert = require('node:assert/strict');
const { launch, sizePage } = require('../../../tests/helpers/app.js');
const soundPage = require('./sound-page.js');

test('Mix in the real app', async (t) => {
  const { app, page, errors } = await launch();
  t.after(() => app.close());
  page.setDefaultTimeout(5000);
  await page.click('#open-wave');
  await page.waitForURL('**/editors/wave/index.html');
  await page.waitForFunction(() => window.AudioEditor);
  await page.evaluate(() => window.AudioEditor.ready);
  await sizePage(app, page);
  const { now, at, fresh, middle, undoSteps, grab } = soundPage(page);

  const status = () => page.textContent('#status');
  const song = () => page.evaluate(() => window.WaveApp.song());
  const effects = (strip) => page.evaluate((one) => window.WaveEffects.effectsOf(window.WaveApp.song(), one), strip);
  const types = async (strip) => (await effects(strip)).map(({ type }) => type);
  // The strips by their names, and a strip's own parts.
  const strip = (name) => page.locator(`.strip[aria-label="${name}"]`);
  const rowOf = (name, effect) => strip(name).locator('.chain li', { has: page.locator(`[role=img][aria-label="${effect}"]`) });
  const steps = (n) => page.waitForFunction((want) => window.AudioEditor.state.work.songHistory.undo.length === want, n);

  // A song with a synth (1), another one and a kit, with notes in all of them, in Mix.
  const mix = async () => {
    await fresh();
    await page.evaluate(() => {
      const { WaveApp: App, WaveSong } = window;
      window.AudioEditor.setMode('mix');
      App.changeSong('test', (s) => {
        let next = WaveSong.addTrack(WaveSong.addTrack(s, 'synth').song, 'drums').song;
        const [one, two, kit] = next.tracks.map(({ id }) => id), note = (start, key) => ({ start, length: 900, key, strength: 0.9 });
        for (const [id, keys] of [[one, [60, 64]], [two, [48, 43]], [kit, [0, 1]]]) next = WaveSong.setNotes(next, 2, id, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15].map((n) => note(n * 960, keys[n % 2])));
        return next;
      });
      App.visit({ track: App.song().tracks[0].id });
    });
    await now();
  };
  const play = async () => {
    await page.keyboard.press('Space');
    await page.waitForFunction(() => window.WaveApp.isPlaying());
  };
  const height = (name, side) => page.evaluate(([called, i]) => {
    const el = document.querySelector(`.strip[aria-label="${called}"]`).querySelectorAll('.levels i')[i];
    const m = /scaleY\(([\d.]+)\)/.exec(el.style.transform);
    return m ? Number(m[1]) : 0;
  }, [name, side]);

  // ---------- the strips ----------

  await t.test('F5 shows a strip for each track, the returns and Master, with the same values as in Compose and Sound', async () => {
    await mix();
    const s = await now();
    assert.deepEqual([s.mode, await page.getAttribute('#mode-mix', 'aria-current')], ['mix', 'true']);
    assert.deepEqual(await page.locator('.strip').evaluateAll((all) => all.map((el) => el.getAttribute('aria-label'))), ['Synth', 'Synth 2', 'Drums', 'Reverb', 'Delay', 'Master']);
    assert.deepEqual(await page.locator('.strip .level-text').allTextContents(), ['-6 dB', '-6 dB', '-6 dB', '0 dB', '0 dB', '0 dB']);
    // The volume is dragged, which is one undo step, and is heard in the other modes.
    const fader = `#mix-${s.at.track}-mix-volume`, before = await undoSteps();
    await grab(fader, 0, -40);
    const volume = (await song()).tracks[0].mix.volume;
    assert.ok(volume > -3 && volume < 6, String(volume));
    assert.equal(await undoSteps(), before + 1);
    await page.keyboard.press('F4');
    await now();
    assert.match(await page.getAttribute('#set-track-mix-volume', 'title'), new RegExp('^Volume: \\+?' + String(volume).replace('.', '\\.') + ' dB'));
    await page.keyboard.press('F5');
    // The wheel, the keys, a double-click, and typing.
    await page.focus(fader);
    await page.keyboard.press('Home');
    await now();
    assert.equal(await strip('Synth').locator('.level-text').textContent(), 'silent');
    const { x, y } = await middle(fader);
    await page.mouse.dblclick(x, y);
    await now();
    assert.equal((await song()).tracks[0].mix.volume, 0);
    await strip('Master').locator('.level-text .value').click();
    assert.equal((await now()).focus, 'typed-value');
    await page.keyboard.type('-2.5');
    await page.keyboard.press('Enter');
    assert.equal((await song()).master.mix.volume, -2.5);
    await page.mouse.dblclick(...Object.values(await middle('#mix-master-mix-volume')));
    await now();
    assert.equal((await song()).master.mix.volume, 0);
  });

  await t.test('sends, pan, mute and solo are the strip\'s, and what is turned stays with it', async () => {
    await mix();
    const [one, two] = (await song()).tracks;
    await grab(`#mix-${two.id}-sends-reverb`, 0, -60);
    await grab('#mix-delay-mix-pan', 0, -30);
    const after = await song();
    assert.ok(after.tracks[1].sends.reverb > 0.2 && after.tracks[0].sends.reverb === 0);
    assert.ok(after.returns.delay.mix.pan > 0.1);
    assert.equal((await at()).track, one.id, 'turning it does not choose its strip');
    await page.getByRole('button', { name: 'Solo Synth 2', exact: true }).click();
    await page.getByRole('button', { name: 'Mute Reverb', exact: true }).click();
    await now();
    const muted = await song();
    assert.deepEqual([muted.tracks[1].mix.solo, muted.returns.reverb.mix.mute, await page.getByRole('button', { name: 'Mute Reverb', exact: true }).getAttribute('aria-pressed')], [true, true, 'true']);
    assert.match(await page.textContent('#render-note'), /Not heard \(mute and solo\): Synth, Drums\.$/);
    // What is held is about the strip where it began, whatever happens meanwhile.
    await grab(`#mix-${one.id}-mix-pan`, 0, -40, { drop: false });
    await page.keyboard.press('Control+Tab');
    await now();
    const pan = (await song()).tracks.map((track) => track.mix.pan);
    assert.ok(pan[0] > 0.1 && pan[1] === 0);
    await page.mouse.move(400, 300);
    await page.mouse.up();
    await now();
    assert.deepEqual((await song()).tracks.map((track) => track.mix.pan), pan);
  });

  await t.test('a strip is chosen with its name or with Ctrl+Tab, and a track that is chosen is the one that is played', async () => {
    await mix();
    const ids = (await song()).tracks.map(({ id }) => id), chosen = () => page.locator('.strip.chosen').getAttribute('aria-label');
    await strip('Drums').locator('.strip-name').click();
    await now();
    assert.deepEqual([await chosen(), (await at()).track], ['Drums', ids[2]]);
    for (const [name, track] of [['Reverb', ids[2]], ['Delay', ids[2]], ['Master', ids[2]], ['Synth', ids[0]]]) {
      await page.keyboard.press('Control+Tab');
      await now();
      assert.deepEqual([await chosen(), (await at()).track], [name, track]);
    }
    await page.keyboard.press('Control+Shift+Tab');
    await now();
    assert.equal(await chosen(), 'Master');
    const { x, y } = await page.evaluate(() => { const b = document.querySelector('.strip[aria-label="Synth 2"] .strip-name').getBoundingClientRect(); return { x: b.x + 60, y: b.y + 20 }; });
    for (let i = 1; i <= 2; i++) await page.mouse.click(x, y, { clickCount: i });
    assert.deepEqual([(await now()).mode, (await at()).track], ['sound', ids[1]]);
  });

  // ---------- the effects ----------

  await t.test('effects are added, chosen, turned, moved, turned off and removed, in the strip and in Sound alike', async () => {
    await mix();
    const [{ id }] = (await song()).tracks, before = await undoSteps();
    assert.equal(await page.isVisible('#effect-none'), true);
    for (const type of ['compressor', 'eq', 'delay']) {
      await strip('Synth').locator('.add-effect').selectOption(type);
      await now();
    }
    assert.deepEqual([await types(id), await status(), await page.textContent('#effect-on'), await undoSteps()], [['compressor', 'eq', 'delay'], 'Added Delay to Synth', 'on Synth', before + 3]);
    // Delay shows beats, or seconds when it does not go by the song.
    assert.deepEqual([await page.isVisible('#fx-delay-beats'), await page.isVisible('#fx-delay-seconds')], [true, false]);
    await page.uncheck('#fx-delay-sync');
    await now();
    assert.deepEqual([await page.isVisible('#fx-delay-beats'), await page.isVisible('#fx-delay-seconds'), (await effects(id))[2].settings.sync], [false, true, false]);
    await rowOf('Synth', 'Compressor').locator('.pick').click();
    await now();
    assert.deepEqual([await page.isVisible('#effect-down'), await page.getAttribute('#fx-compressor-threshold', 'aria-label')], [true, 'Threshold of Compressor on Synth']);
    await page.focus('#fx-compressor-ratio');
    await page.keyboard.press('Enter');
    await page.fill('#typed-value', '8:1');
    await page.keyboard.press('Enter');
    assert.equal((await effects(id))[0].settings.ratio, 8);
    // With the keys in the list: the arrows choose, Shift moves, the tick turns off, and Delete removes.
    await rowOf('Synth', 'Compressor').locator('.pick').focus();
    await page.keyboard.press('ArrowDown');
    await now();
    assert.equal((await at()).effect, (await effects(id))[1].id);
    await page.keyboard.press('Shift+ArrowUp');
    await now();
    assert.deepEqual([await types(id), await status()], [['eq', 'compressor', 'delay'], 'Moved EQ to place 1 on Synth']);
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Space');
    await now();
    assert.deepEqual([(await effects(id)).map(({ on }) => on), await page.evaluate(() => window.WaveApp.isPlaying())], [[false, true, true], false]);
    await page.keyboard.press('Tab');
    await page.keyboard.press('Delete');
    await now();
    assert.deepEqual([await types(id), await page.evaluate(() => document.activeElement.textContent.startsWith('Compressor'))], [['compressor', 'delay'], true]);
    await page.keyboard.press('Control+Z');
    assert.deepEqual(await types(id), ['eq', 'compressor', 'delay']);
    // The buttons of the one that is chosen.
    await rowOf('Synth', 'Delay').locator('.pick').click();
    await page.click('#btn-effect-earlier');
    await now();
    assert.deepEqual([await types(id), await page.isDisabled('#btn-effect-later'), (await at()).effect], [['eq', 'delay', 'compressor'], false, (await effects(id))[1].id]);
    await page.click('#btn-effect-remove');
    await now();
    assert.deepEqual([await types(id), await page.isVisible('#effect-none'), await page.isDisabled('#btn-effect-remove')], [['eq', 'compressor'], true, true]);
    // In Sound they are the same ones, and one that is clicked is opened in Mix.
    await page.keyboard.press('F4');
    await now();
    assert.deepEqual(await page.locator('.card .chain small').allTextContents(), ['Low 0 dB, Mid 0 dB, High 0 dB', 'Threshold -18 dB, Ratio 8:1']);
    await page.locator('.card .chain .add-effect >> visible=true').selectOption('reverb');
    await now();
    assert.deepEqual([await types(id), await status(), (await now()).mode], [['eq', 'compressor', 'reverb'], 'Added Reverb to Synth. Click it to change it in Mix', 'sound']);
    await page.locator('.card .chain .pick >> visible=true').nth(1).click();
    const s = await now();
    assert.deepEqual([s.mode, await page.textContent('#effect-on'), s.at.effect], ['mix', 'on Synth', (await effects(id))[1].id]);
  });

  await t.test('Master has its limiter last, which can be turned off but not moved or removed, and the returns have theirs', async () => {
    await mix();
    const names = (name) => strip(name).locator('.chain .name').evaluateAll((all) => all.map((el) => el.getAttribute('aria-label')));
    assert.deepEqual([await names('Reverb'), await names('Delay'), await names('Master')], [['Reverb'], ['Delay'], ['Limiter']]);
    await strip('Master').locator('.add-effect').selectOption('eq');
    await now();
    assert.deepEqual(await names('Master'), ['EQ', 'Limiter']);
    await rowOf('Master', 'Limiter').locator('.pick').click();
    await now();
    assert.deepEqual([await page.textContent('#effect-on'), await page.isDisabled('#btn-effect-remove'), await page.isDisabled('#btn-effect-earlier')], ['on Master', true, true]);
    await rowOf('Master', 'Limiter').locator('.pick').focus();
    await page.keyboard.press('Delete');
    await page.keyboard.press('Shift+ArrowUp');
    await now();
    assert.deepEqual([await names('Master'), await status()], [['EQ', 'Limiter'], 'The limiter is Master\'s own. It can be turned off, but not removed.']);
    await page.focus('#fx-limiter-ceiling');
    await page.keyboard.press('ArrowDown');
    await rowOf('Master', 'Limiter').locator('input').click();
    await now();
    assert.deepEqual((await song()).master.limiter, { on: false, ceiling: -1.5 });
    // What comes back to what it was is no undo step, for a return and Master too.
    const before = await undoSteps(), { x, y } = await middle('#mix-master-mix-volume');
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y - 30);
    await page.mouse.move(x, y);
    await page.mouse.up();
    await now();
    assert.equal(await undoSteps(), before);
  });

  await t.test('the handles in the effects\' pictures follow the pointer, in the strip they are of', async () => {
    await mix();
    const [, { id }] = (await song()).tracks;
    const last = async () => (await effects(id)).slice(-1)[0].settings;
    const handle = (title) => page.evaluate((text) => {
      const el = [...document.querySelectorAll('#effect-body .handle')].find((one) => one.textContent.startsWith(text)), box = el.getBoundingClientRect(), frame = el.closest('svg').getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2, frame: [frame.width, frame.height] };
    }, title);
    for (const [type, title, dx, dy, ids] of [['eq', 'Mid', 40, -30, ['midHz', 'mid']], ['eq', 'Low', 0, 25, ['low']], ['eq', 'High', 0, -25, ['high']], ['compressor', 'Threshold', -60, 0, ['threshold']],
      ['filter', 'Drag', -50, -30, ['cutoff', 'resonance']]]) {
      await strip('Synth 2').locator('.add-effect').selectOption(type);
      await now();
      const usual = await last(), from = await handle(title), before = await undoSteps();
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(from.x + dx / 2, from.y + dy / 2);
      await page.mouse.move(from.x + dx, from.y + dy);
      await page.mouse.up();
      await now();
      const to = await handle(title), settings = await last();
      if (dx) assert.ok(Math.abs(to.x - from.x - dx) < 2.5, `${type} ${title}: ${to.x - from.x} across, and not ${dx}`);
      if (type !== 'compressor' && dy) assert.ok(Math.abs(to.y - from.y - dy) < 3, `${type} ${title}: ${to.y - from.y} down, and not ${dy}`);
      for (const [name, value] of Object.entries(settings)) assert.equal(value !== usual[name], ids.includes(name), type + ' ' + name);
      assert.equal(await undoSteps(), before + 1);
    }
  });

  await t.test('an effect\'s knob has a curve, which goes with the effect', async () => {
    await mix();
    const [{ id }] = (await song()).tracks;
    await strip('Synth').locator('.add-effect').selectOption('filter');
    await now();
    const [{ id: filter }] = await effects(id);
    await page.click('#fx-filter-cutoff', { button: 'right' });
    let s = await now();
    assert.deepEqual([s.mode, await page.inputValue('#curve-control')], ['compose', `effects.${filter}.cutoff`]);
    await page.evaluate((which) => {
      const { WaveApp: App, WaveAutomation } = window;
      App.changeSong('test', (one) => WaveAutomation.setPoints(one, App.at().pattern, App.at().track, which, [{ tick: 0, value: 500 }]));
    }, `effects.${filter}.cutoff`);
    await page.keyboard.press('F5');
    await page.evaluate((effect) => window.WaveApp.visit({ effect }), filter);
    await now();
    assert.equal(await page.evaluate(() => document.getElementById('fx-filter-cutoff').classList.contains('curved')), true);
    await page.click('#btn-effect-remove');
    assert.deepEqual(await page.evaluate((track) => window.WaveAutomation.idsOf(window.WaveApp.song(), track), id), []);
    await page.keyboard.press('Control+Z');
    assert.equal((await page.evaluate((track) => window.WaveAutomation.idsOf(window.WaveApp.song(), track), id)).length, 1);
    // The returns and Master have none.
    await page.click('#mix-master-mix-volume', { button: 'right' });
    s = await now();
    assert.deepEqual([s.mode, s.status], ['mix', 'Volume cannot be automated.']);
  });

  // ---------- how loud it is ----------

  await t.test('the meters show each side of each strip, what is silent shows nothing, and the peak is after the limiter', async () => {
    await mix();
    const [one, two, kit] = (await song()).tracks;
    await page.evaluate(([a, c]) => {
      const { WaveApp: App, WaveSong } = window;
      App.changeSong('test', (s) => {
        let next = WaveSong.changeTrack(s, a, (track) => ({ mix: { ...track.mix, pan: -1 }, sends: { reverb: 0.5, delay: 0 } }));
        next = WaveSong.changeTrack(next, c, (track) => ({ mix: { ...track.mix, mute: true } }));
        return next;
      });
    }, [one.id, kit.id]);
    assert.equal(await page.textContent('.peak'), 'Peak none');
    await play();
    await page.waitForFunction(() => /-\d/.test(document.querySelector('.peak').textContent));
    await page.waitForTimeout(700);
    const [left, right] = [await height('Synth', 0), await height('Synth', 1)];
    assert.ok(left > 0.2 && right < 0.05, left + ' ' + right);
    assert.ok((await height('Synth 2', 0)) > 0.2 && (await height('Reverb', 0)) > 0.02 && (await height('Master', 1)) > 0.2);
    assert.deepEqual([await height('Drums', 0), await height('Delay', 0)], [0, 0]);
    assert.ok((await page.evaluate(() => [...document.querySelectorAll('.levels b')].filter((el) => !el.hidden).length)) >= 5);
    await page.uncheck('#hold-peaks');
    await page.waitForFunction(() => [...document.querySelectorAll('.levels b')].every((el) => el.hidden));
    // It is remembered on this computer.
    assert.equal(await page.evaluate(() => localStorage.getItem('wave-hold-peaks')), 'no');
    await page.check('#hold-peaks');
    // A peak never goes over the limiter's ceiling, and a click starts over.
    await page.evaluate((id) => window.WaveApp.changeSong('test', (s) => ({ ...window.WaveSong.changeTrack(s, id, (track) => ({ mix: { ...track.mix, volume: 12 } })), master: { ...s.master, mix: { ...s.master.mix, volume: 12 } } })), two.id);
    await page.waitForFunction(() => document.querySelector('.peak').textContent === 'Peak -1.0 dB');
    await page.click('.peak');
    await page.keyboard.press('Space');
    await page.waitForFunction(() => !window.WaveApp.isPlaying());
    await page.waitForFunction(() => [...document.querySelectorAll('.levels i')].every((el) => !el.style.transform || /scaleY\(0(\.0+)?\)/.test(el.style.transform)), null, { timeout: 15000 });
  });

  await t.test('a compressor says how much it turns down, and so does the limiter, but not another effect', async () => {
    await mix();
    const down = () => page.textContent('#effect-down .value');
    await strip('Drums').locator('.add-effect').selectOption('compressor');
    await page.focus('#fx-compressor-threshold');
    await page.keyboard.press('Home');
    await play();
    await page.waitForFunction(() => Number(/-([\d.]+)/.exec(document.querySelector('#effect-down .value').textContent)?.[1]) > 5);
    await strip('Drums').locator('.add-effect').selectOption('eq');
    await now();
    assert.equal(await page.isVisible('#effect-down'), false);
    await rowOf('Master', 'Limiter').locator('.pick').click();
    await now();
    assert.equal(await down(), '0 dB', 'nothing is that loud');
    await page.focus('#fx-limiter-ceiling');
    await page.keyboard.press('Home');
    await page.waitForFunction(() => /^-\d/.test(document.querySelector('#effect-down .value').textContent));
    await page.keyboard.press('Space');
  });

  // ---------- Render ----------

  await t.test('Render makes one sound of it all, or one for each track that is heard, all as long', async () => {
    await mix();
    const sounds = () => page.evaluate(() => window.AudioEditor.state.work.sounds.map(({ name, doc }) => [name, doc.chs[0].length]));
    const [, two] = (await song()).tracks;
    assert.equal(await page.textContent('#render-note'), '0:08.000 before it rings out. All tracks are heard.');
    await page.click('#render-loop');
    await page.click('#render-tracks');
    await page.evaluate((id) => window.WaveApp.changeSong('test', (s) => window.WaveSong.changeTrack(s, id, (track) => ({ mix: { ...track.mix, mute: true } }))), two.id);
    await now();
    assert.equal(await page.textContent('#render-note'), '0:08.000, 2 sounds without Master. Not heard (mute and solo): Synth 2.');
    assert.deepEqual(await page.locator('#render-choices [aria-pressed="true"]').allTextContents(), ['Song', 'Loop', 'A sound per track']);
    await page.click('#btn-render');
    await page.waitForFunction(() => window.AudioEditor.state.mode === 'edit', null, { timeout: 30000 });
    assert.deepEqual([await status(), await sounds()], ['Rendered Song - Synth.wav, Song - Drums.wav', [['Song - Synth.wav', 8 * 44100], ['Song - Drums.wav', 8 * 44100]]]);
    // With the keys, and from the pattern.
    await page.keyboard.press('F5');
    await page.focus('#render-tracks');
    await page.keyboard.press('ArrowLeft');
    await page.focus('#render-song');
    await page.focus('#render-what [tabindex="0"]');
    await page.keyboard.press('ArrowRight');
    await now();
    assert.deepEqual(await page.locator('#render-choices [aria-pressed="true"]').allTextContents(), ['Pattern', 'Loop', 'One mix']);
    await page.keyboard.press('Control+Shift+E');
    await page.waitForFunction(() => document.getElementById('status').textContent === 'Rendered Pattern.wav', null, { timeout: 30000 });
    assert.equal((await sounds()).length, 3);
    // With no track that is heard there is nothing to make. And one can stop in the middle of many.
    await page.keyboard.press('F5');
    await page.click('#render-tracks');
    await page.evaluate(() => window.WaveApp.changeSong('test', (s) => ({ ...s, tracks: s.tracks.map((track) => ({ ...track, mix: { ...track.mix, mute: true } })) })));
    await page.click('#btn-render');
    assert.equal(await status(), 'Render failed: no track is heard.');
    await page.keyboard.press('Control+Z');
    await page.evaluate(() => window.WaveApp.changeSong('test', (s) => ({ ...s, order: Array(30).fill(2) })));
    await page.click('#render-song');
    await page.click('#btn-render');
    await page.waitForFunction(() => /\(2 of 2\)/.test(document.getElementById('status').textContent), null, { timeout: 60000 });
    assert.equal(await page.textContent('#btn-render'), 'Cancel');
    await page.click('#btn-render');
    await page.waitForFunction(() => document.getElementById('status').textContent === 'Render cancelled');
    assert.deepEqual([(await sounds()).length, (await now()).mode], [3, 'mix']);
    await page.click('#render-mix');
    await page.click('#render-ring');
  });

  await t.test('the values in the help\'s examples can be typed, and are what it says', async () => {
    await mix();
    for (const [name, type, values] of [
      ['Synth', 'eq', { lowCut: ['150 Hz', 150] }],
      ['Drums', 'compressor', { threshold: ['-24 dB', -24], attack: ['20 ms', 0.02], makeUp: ['4 dB', 4] }],
      ['Synth 2', 'drive', { drive: ['40 %', 0.4], mix: ['50 %', 0.5] }],
      ['Synth', 'delay', { beats: ['0.75', 0.75], feedback: ['35 %', 0.35], mix: ['20 %', 0.2] }],
      ['Reverb', 'reverb', { decay: ['6 s', 6], size: ['90 %', 0.9], preDelay: ['40 ms', 0.04] }],
    ]) {
      await strip(name).locator('.add-effect').selectOption(type);
      await now();
      for (const [id, [text, value]] of Object.entries(values)) {
        await page.focus(`#fx-${type}-${id}`);
        await page.keyboard.press('Enter');
        await page.fill('#typed-value', text);
        await page.keyboard.press('Enter');
        const { strip: where, effect } = await page.evaluate(() => window.WaveApp.chosen());
        assert.equal((await effects(where)).find((one) => one.id === effect).settings[id], value, type + ' ' + id);
      }
    }
  });

  await t.test('the help\'s flow: a song that is ready for a game', async () => {
    await mix();
    const [one, two, kit] = (await song()).tracks;
    await play();
    for (const { id } of [one, two, kit]) {
      await page.focus(`#mix-${id}-mix-volume`);
      await page.keyboard.press('Home');
      for (let i = 0; i < 4; i++) await page.keyboard.press('PageUp');
    }
    await strip('Synth').locator('.add-effect').selectOption('eq');
    await now();
    await page.focus('#fx-eq-lowCut');
    await page.keyboard.press('Enter');
    await page.keyboard.type('150 Hz');
    await page.keyboard.press('Enter');
    for (let i = 0; i < 2; i++) await rowOf('Synth', 'EQ').locator('input').click();
    await grab(`#mix-${one.id}-sends-reverb`, 0, -30);
    await rowOf('Reverb', 'Reverb').locator('.pick').click();
    await now();
    assert.equal(await page.isVisible('#fx-reverb-decay'), true);
    await grab(`#mix-${one.id}-mix-pan`, 0, 15);
    await page.waitForFunction(() => /-\d/.test(document.querySelector('.peak').textContent));
    await rowOf('Master', 'Limiter').locator('.pick').click();
    await now();
    assert.equal(await page.isVisible('#effect-down'), true);
    await page.click(`#mix-${one.id}-sends-reverb`, { button: 'right' });
    await now();
    assert.equal(await page.inputValue('#curve-control'), 'sends.reverb');
    await page.keyboard.press('F5');
    await page.click('#render-song');
    await page.click('#render-loop');
    await page.click('#render-mix');
    await page.click('#btn-render');
    await page.waitForFunction(() => /^Rendered Song/.test(document.getElementById('status').textContent), null, { timeout: 30000 });
    const s = await page.evaluate(() => { const { mode, doc } = window.AudioEditor.state; return [mode, doc.chs[0].length]; });
    assert.deepEqual(s, ['edit', 8 * 44100]);
    const now1 = (await song()).tracks[0];
    assert.ok(now1.effects[0].settings.lowCut === 150 && now1.effects[0].on && now1.sends.reverb > 0.1 && now1.mix.pan < 0);
  });

  await t.test('what is far above full level as a sound of its own is told, and Edit does not play it any louder than that', async () => {
    await mix();
    await page.evaluate(() => {
      const { WaveApp: App, WaveEffects } = window, [{ id }] = App.song().tracks;
      App.changeSong('test', (s) => {
        const { song: next, id: effect } = WaveEffects.add(s, id, 'eq');
        return window.WaveSong.changeTrack(next, id, (track) => ({ mix: { ...track.mix, volume: 12 }, effects: track.effects.map((one) => (one.id === effect ? { ...one, settings: { ...one.settings, low: 24, mid: 24, high: 24 } } : one)) }));
      });
      App.visit({ track: id });
    });
    await page.click('#render-pattern');
    await page.click('#render-tracks');
    await page.click('#btn-render');
    await page.waitForFunction(() => /^Rendered/.test(document.getElementById('status').textContent), null, { timeout: 30000 });
    assert.match(await status(), / above full level, which a file cuts off\. Normalize /);
    const heard = await page.evaluate(async () => {
      const { AudioBuffer, AudioEditor: { state } } = window, loud = state.work.sounds.find(({ doc }) => doc.chs[0].some((x) => Math.abs(x) > 1));
      const copied = [], usual = AudioBuffer.prototype.copyToChannel;
      AudioBuffer.prototype.copyToChannel = function copy(ch, c) { copied.push(ch); usual.call(this, ch, c); };
      window.WaveApp.showSound(loud);
      window.WaveApp.play();
      const whole = copied.length;
      window.WaveApp.playSound(loud.doc.chs, 44100, 0);
      window.WaveApp.stop();
      AudioBuffer.prototype.copyToChannel = usual;
      return [whole, copied.length, copied.every((ch) => ch.every((x) => Math.abs(x) <= 1)), loud.doc.chs[0].some((x) => Math.abs(x) > 1)];
    });
    assert.deepEqual(heard, [2, 4, true, true]);
  });

  await t.test('with many tracks the strips roll sideways, and the returns, Master and the rest stay where they are', async () => {
    await mix();
    const where = () => page.evaluate(() => ['mix-ends', 'mix-side', 'render-panel', 'btn-render'].map((id) => { const { x, y, width } = document.getElementById(id).getBoundingClientRect(); return [x, y, width]; }));
    const before = await where();
    await page.evaluate(() => window.WaveApp.changeSong('test', (s) => { let next = s; while (next.tracks.length < 32) next = window.WaveSong.addTrack(next, 'synth').song; return next; }));
    await now();
    assert.deepEqual(await where(), before);
    assert.equal(await page.locator('.strip').count(), 35);
    const inView = () => page.evaluate(() => { const box = document.getElementById('mix-tracks').getBoundingClientRect(), one = document.querySelector('.strip.chosen').getBoundingClientRect(); return one.left >= box.left - 1 && one.right <= box.right + 1; });
    for (let i = 0; i < 12; i++) await page.keyboard.press('Control+Tab');
    await now();
    assert.equal(await inView(), true);
    // No strip is any narrower, and every effect's panel is in its place.
    assert.deepEqual(await page.evaluate(() => [...new Set([...document.querySelectorAll('.strip')].map((el) => el.getBoundingClientRect().width))]), [128]);
    for (const type of await page.evaluate(() => window.WaveEffects.TYPES)) {
      await page.evaluate((what) => {
        const { WaveApp: App, WaveEffects } = window;
        let made;
        App.changeSong('test', (s) => (made = WaveEffects.add({ ...s, returns: { ...s.returns, delay: { ...s.returns.delay, effects: [] } } }, 'delay', what)).song);
        App.visit({ strip: 'delay', effect: made.id });
      }, type);
      await now();
      assert.deepEqual(await where(), before, type);
      assert.equal(await page.evaluate(() => { const el = document.getElementById('effect-panel'); return el.scrollHeight <= el.clientHeight + 1; }), true, type);
    }
  });

  await t.test('no page error', () => assert.deepEqual(errors, []));
});
