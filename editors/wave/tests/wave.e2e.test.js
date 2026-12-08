'use strict';
// Wave in the real app under Playwright: the shortcuts from src/keys.js, the
// focus rules around them, and the wiring of the rules moved out of app.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const { launch, sizePage, answerDialogs } = require('../../../tests/helpers/app.js');
const { EVERY } = require('../../../tests/helpers/sizes.js');

const SR = 44100;
const N = SR * 4; // four seconds

test('Wave: shortcuts and the view in the real app', async (t) => {
  const { app, page, errors } = await launch();
  t.after(() => app.close());
  await answerDialogs(app, {}); // a file dialog (Ctrl+O, Ctrl+Shift+E with no project) is cancelled, never shown

  await page.click('#open-wave');
  await page.waitForURL('**/editors/wave/index.html');
  await page.evaluate(([n, sr]) => {
    const ch = new Float32Array(n);
    for (let i = 0; i < n; i++) ch[i] = Math.sin(i / 20) * 0.5;
    window.AudioEditor.setDoc([ch], sr, 'tone.wav');
  }, [N, SR]);

  const now = () => page.evaluate(() => {
    const s = window.AudioEditor.state;
    return {
      cursor: s.cursor, sel: s.sel, start: s.view.start, spp: s.view.spp, length: s.doc.chs[0].length,
      width: document.getElementById('wave').clientWidth, focus: document.activeElement.id || document.activeElement.tagName,
    };
  });
  // A click in the wave puts the cursor there and gives the keys to the sound.
  const clickWave = (x) => page.click('#wave', { position: { x, y: 120 } });

  await t.test('the whole sound is in view, and a click places the cursor', async () => {
    const s = await now();
    assert.equal(s.start, 0);
    assert.equal(s.spp, N / s.width);
    await clickWave(200);
    const after = await now();
    assert.ok(Math.abs(after.cursor - 200 * s.spp) <= s.spp, after.cursor + ' is not at pixel 200');
    assert.equal(after.sel, null);
    assert.equal(after.focus, 'BODY');
  });

  await t.test('Delete on a focused button or tick box leaves the sound alone', async () => {
    await page.evaluate(() => window.AudioEditor.select(1000, 5000));
    for (const id of ['loop', 'btn-play']) {
      await page.focus('#' + id);
      await page.keyboard.press('Delete');
      assert.equal((await now()).length, N, 'Delete on ' + id);
    }
    await clickWave(200);
  });

  // (A menu of commands: one that begins with a box has it ready, also for the mouse, as the menu test says.)
  await t.test('a menu heading clicked with the mouse gives the focus up, so Space plays', async () => {
    await page.click('#menu-channels > summary');
    await page.waitForTimeout(50);
    assert.equal((await now()).focus, 'BODY');
    await page.keyboard.press('Escape');
    await page.click('#menu-split > summary');
    await page.waitForFunction(() => document.activeElement.id === 'split-db');
    await page.keyboard.press('Escape');
    await clickWave(200);
  });

  // A menu one is done with leaves the keys where they were, so Space plays: after a command and after Escape, by keyboard
  // and by mouse (UX review 2026-12-06, second round, L2: Channels and Generate left them on the heading).
  await t.test('after a command or Escape in a menu the keys are where they were, and Space plays', async () => {
    const plays = async (how) => {
      assert.deepEqual([(await now()).focus, await page.evaluate(() => !!document.querySelector('details.menu[open]'))], ['BODY', false], how);
      await page.keyboard.press('Space');
      await page.waitForFunction(() => !!window.AudioEditor.state.playing);
      await page.keyboard.press('Space');
      await page.waitForFunction(() => !window.AudioEditor.state.playing);
    };
    // An edit is busy for a moment after its click, and gives the focus back to its button when it is done (if it can have it).
    const steps = () => page.evaluate(() => window.AudioEditor.state.history.undo.length);
    const edited = async (step, channels) => {
      await page.waitForFunction(() => !window.AudioEditor.state.busy);
      assert.deepEqual([await steps(), await page.evaluate(() => window.AudioEditor.state.doc.chs.length)], [step, channels]);
    };
    await clickWave(200);
    const before = await steps();
    await page.keyboard.press('Alt+C');
    assert.equal((await now()).focus, 'btn-stereo', 'the first that can be used on a mono sound');
    await page.keyboard.press('Enter');
    await edited(before + 1, 2);
    await plays('Channels, Enter');
    await page.keyboard.press('Alt+C');
    await page.focus('#btn-swap'); // a command that can still be used after it
    await page.keyboard.press('Enter');
    await edited(before + 2, 2);
    await plays('Channels, Swap with Enter');
    await page.keyboard.press('Alt+G');
    await page.keyboard.press('Escape');
    await plays('Generate, Escape');
    await page.keyboard.press('Alt+F');
    await page.keyboard.press('Escape');
    await plays('File, Escape');
    await page.click('#menu-channels > summary');
    await page.click('#btn-swap');
    await edited(before + 3, 2);
    await plays('Channels, Swap with the mouse');
    // Generate's own buttons close it in the same way.
    await page.keyboard.press('Alt+G');
    await page.focus('#btn-generate');
    await page.keyboard.press('Enter');
    await edited(before + 4, 2);
    await plays('Generate, Insert at cursor');
    for (let i = 0; i < 4; i++) await page.keyboard.press('Control+Z');
    await edited(before, 1);
    assert.equal((await now()).length, N);
    await clickWave(200);
  });

  await t.test('Down and End go to the end, Up and Home to the start', async () => {
    await page.keyboard.press('ArrowDown');
    assert.equal((await now()).cursor, N);
    await page.keyboard.press('ArrowUp');
    assert.equal((await now()).cursor, 0);
    await page.keyboard.press('End');
    assert.equal((await now()).cursor, N);
    await page.keyboard.press('Home');
    assert.equal((await now()).cursor, 0);
  });

  await t.test('Shift with Up and Down selects to the start and the end', async () => {
    await clickWave(300);
    const c = (await now()).cursor;
    await page.keyboard.press('Shift+ArrowDown');
    assert.deepEqual((await now()).sel, { s: c, e: N });
    await page.keyboard.press('Shift+ArrowUp');
    assert.deepEqual((await now()).sel, { s: 0, e: c }, 'the end that moved goes to the start; the cursor end stays');
    await page.keyboard.press('Shift+End');
    assert.deepEqual((await now()).sel, { s: c, e: N });
    await page.keyboard.press('Shift+Home');
    assert.deepEqual((await now()).sel, { s: 0, e: c });
  });

  await t.test('Left and Right step eight pixels, with Ctrl one, with Shift they select', async () => {
    // Not at 300: that is the edge of the selection left from before, and pressing there drags it.
    await clickWave(400);
    assert.equal((await now()).sel, null);
    const s = await now();
    const step = Math.round(s.spp * 8);
    const fine = Math.round(s.spp);
    await page.keyboard.press('ArrowRight');
    assert.equal((await now()).cursor, s.cursor + step);
    await page.keyboard.press('Control+ArrowRight');
    assert.equal((await now()).cursor, s.cursor + step + fine);
    await page.keyboard.press('Control+ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    assert.equal((await now()).cursor, s.cursor);
    await page.keyboard.press('Shift+ArrowRight');
    assert.deepEqual((await now()).sel, { s: s.cursor, e: s.cursor + step });
    await page.keyboard.press('Control+Shift+ArrowRight');
    assert.deepEqual((await now()).sel, { s: s.cursor, e: s.cursor + step + fine });
  });

  await t.test('+ and - zoom by 1.25 around the cursor, Ctrl+0 shows all', async () => {
    await clickWave(250);
    const s = await now();
    const xOfCursor = (v) => (v.cursor - v.start) / v.spp;
    await page.keyboard.press('+');
    let z = await now();
    assert.equal(Math.round(z.spp * 1e6), Math.round((s.spp / 1.25) * 1e6));
    assert.equal(Math.round(xOfCursor(z)), Math.round(xOfCursor(s)), 'the cursor stays where it was on the screen');
    await page.keyboard.press('+');
    await page.keyboard.press('=');
    z = await now();
    assert.equal(Math.round(z.spp * 1e6), Math.round((s.spp / 1.25 ** 3) * 1e6));
    await page.keyboard.press('-');
    z = await now();
    assert.equal(Math.round(z.spp * 1e6), Math.round((s.spp / 1.25 ** 2) * 1e6));
    await page.keyboard.press('Control+0');
    z = await now();
    assert.equal(z.start, 0);
    assert.equal(z.spp, N / z.width);
    await page.keyboard.press('-');
    assert.equal((await now()).spp, N / z.width, 'no further out than the whole sound');
  });

  // While it plays only the playhead moves, so the wave is drawn once and copied on each frame (review 2026-12-06, 3.1:
  // all of it was drawn again on each one). It is drawn anew when the sound or the view changes, and is then as it was.
  await t.test('while it plays the wave is copied on each frame, not drawn, and it is drawn anew when the sound or the view changes', async () => {
    await clickWave(100);
    const played = await page.evaluate(async () => {
      const P = CanvasRenderingContext2D.prototype, fill = P.fillRect, style = window.getComputedStyle, counts = { rects: 0, frames: 0, styles: 0 };
      P.fillRect = function (...args) { counts.rects++; return fill.apply(this, args); };
      // The theme's colours are read once for each drawing (code review 2026-12-06-3: it was seven times).
      window.getComputedStyle = (el, ...more) => { if (el === document.documentElement) counts.styles++; return style(el, ...more); };
      window.WaveApp.play();
      while (counts.frames < 20) {
        await new Promise((r) => requestAnimationFrame(r));
        counts.frames++;
      }
      counts.playing = !!window.AudioEditor.state.playing;
      window.WaveApp.stop();
      P.fillRect = fill;
      window.getComputedStyle = style;
      return counts;
    });
    assert.ok(played.playing && played.rects < played.frames, 'drawn while it played: ' + JSON.stringify(played) + ' (the wave is ' + (await now()).width + ' rectangles)');
    assert.ok(played.styles <= played.frames + 2, 'the colours read while it played: ' + JSON.stringify(played));
    const image = () => page.evaluate(() => {
      const c = document.getElementById('wave'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let h = 0;
      for (let i = 0; i < d.length; i++) h = (Math.imul(h, 31) + d[i]) | 0;
      return h;
    });
    // Reading the canvas moves it from the graphics card to the processor, which smooths edges a little otherwise
    // (measured 2026-12-06: 127 pixels told them apart). At the page a test app starts with one reading was enough; at
    // 1700 x 875 it took two (2026-12-08), so the image to compare with is the one two drawings agree on.
    let shown = await image(), settled = false;
    for (let tries = 0; tries < 5 && !settled; tries++) {
      await page.evaluate(() => window.WaveApp.draw());
      const again = await image();
      settled = again === shown;
      shown = again;
    }
    assert.ok(settled, 'two drawings of the same view agree');
    await page.keyboard.press('+');
    assert.notEqual(await image(), shown, 'zoomed in');
    await page.keyboard.press('Control+0');
    assert.equal(await image(), shown, 'the whole sound again');
    await page.evaluate(() => window.WaveApp.edit('Halve', () => ({ chs: window.AudioEditor.state.doc.chs.map((ch) => ch.map((v) => v / 2)) })));
    assert.notEqual(await image(), shown, 'edited');
    await page.keyboard.press('Control+Z');
    assert.equal(await image(), shown, 'undone');
    // Another colour of the wave (a theme) draws it anew.
    const colour = (value) => page.evaluate((v) => {
      if (v) document.documentElement.style.setProperty('--wave', v);
      else document.documentElement.style.removeProperty('--wave');
      window.WaveApp.draw();
    }, value);
    await colour('rgb(255, 0, 0)');
    assert.notEqual(await image(), shown, 'in another colour');
    await colour(null);
    assert.equal(await image(), shown, 'in its own colour again');
  });

  await t.test('Ctrl+Z undoes, Ctrl+Y and Ctrl+Shift+Z redo', async () => {
    await page.evaluate(() => window.AudioEditor.select(0, 44100));
    await page.keyboard.press('Delete');
    await page.waitForFunction(() => !window.AudioEditor.state.busy);
    const deleted = await now();
    assert.equal(deleted.length, N - SR);
    assert.equal(deleted.sel, null);
    assert.equal(deleted.cursor, 0);
    await page.keyboard.press('Control+Z');
    assert.equal((await now()).length, N);
    await page.keyboard.press('Control+Shift+Z');
    assert.equal((await now()).length, N - SR);
    await page.keyboard.press('Control+Z');
    await page.keyboard.press('Control+Y');
    assert.equal((await now()).length, N - SR);
    await page.keyboard.press('Control+Z');
    assert.equal((await now()).length, N);
  });

  await t.test('a number box keeps its keys: - is typed, Up changes the number, not the cursor', async () => {
    await clickWave(300);
    const s = await now();
    await page.click('#gain-db');
    await page.keyboard.press('Control+A');
    await page.keyboard.type('-3');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Control+Y'); // there is a step to redo, but the box keeps Ctrl+Y
    const after = await now();
    assert.equal(await page.inputValue('#gain-db'), '-2.5', 'the box steps by 0.5');
    assert.equal(after.cursor, s.cursor);
    assert.equal(after.spp, s.spp);
    assert.equal(after.length, N, 'nothing was redone');
    await clickWave(300);
    assert.equal((await now()).focus, 'BODY', 'a click in the wave gives the keys back');
  });

  await t.test('a view of the whole sound still shows all of it when an edit makes it longer', async () => {
    await page.keyboard.press('Control+0');
    await page.click('#btn-insert-silence');
    await page.waitForFunction(() => !window.AudioEditor.state.busy && window.AudioEditor.state.doc.chs[0].length > 4 * 44100);
    const s = await now();
    assert.equal(s.length, N + SR / 2, 'half a second of silence');
    assert.equal(s.start, 0);
    assert.equal(s.spp, s.length / s.width);
    await clickWave(100);
    await page.keyboard.press('Control+Z');
    assert.equal((await now()).length, N);
  });

  await t.test('a redraw does not overwrite seconds that are being typed', async () => {
    // Space in a number box plays, and playing redraws the panels: "0" on the
    // way to "0.5" used to become the selection's length (review 2026-11-22, 7).
    await page.evaluate(() => window.AudioEditor.select(0, 4410));
    await page.click('#len-seconds');
    await page.keyboard.press('Control+A');
    await page.keyboard.type('0');
    await page.keyboard.press('Space');
    assert.equal(await page.evaluate(() => !!window.AudioEditor.state.playing), true);
    assert.equal(await page.inputValue('#len-seconds'), '0');
    await page.keyboard.type('.5');
    await page.keyboard.press('Space');
    assert.equal(await page.inputValue('#len-seconds'), '0.5');
    assert.equal(await page.inputValue('#len-percent'), '500', 'what was typed still counts');
    // Another selection does write the box: Percent stays 500, and Seconds follows it.
    await page.evaluate(() => window.AudioEditor.select(0, 8820));
    assert.equal(await page.inputValue('#len-seconds'), '1.000');
    assert.equal(await page.inputValue('#len-percent'), '500');
    await page.evaluate(() => window.AudioEditor.stop());
  });

  await t.test('MP3 export goes through lamejs, also at a rate an MP3 cannot have', async () => {
    const sizes = await page.evaluate(async () => {
      const mono = window.AudioEditor.build('mp3').size;
      const ch = new Float32Array(96000);
      for (let i = 0; i < ch.length; i++) ch[i] = Math.sin(i / 30) * 0.5;
      window.AudioEditor.setDoc([ch, ch.slice(), ch.slice()], 96000, 'odd.wav');
      return { mono, odd: window.AudioEditor.build('mp3').size };
    });
    assert.ok(sizes.mono > 1000, 'mono: ' + sizes.mono);
    assert.ok(sizes.odd > 1000, 'three channels at 96 kHz: ' + sizes.odd);
    await page.click('.sound-tab [role="tab"] >> text=/tone\\.wav/');
    assert.equal((await now()).length, N, 'the sound before is still open');
  });

  const status = () => page.textContent('#status');
  const doc = () => page.evaluate(() => { const { doc: d, sel } = window.AudioEditor.state; return { sel, chs: d.chs.map((ch) => Array.from(ch)), sr: d.sr }; });

  await t.test('copy and paste go between sounds, at the other one\'s rate and channels; Paste as mix lays it on top', async () => {
    await clickWave(100);
    await page.keyboard.press('Control+V');
    assert.match(await status(), /^Nothing has been copied yet/);
    assert.equal(await page.isDisabled('#btn-paste'), true);
    await page.keyboard.press('Control+C');
    assert.match(await status(), /^Select a part of the sound first/);
    await page.evaluate(() => window.AudioEditor.select(0, 4410));
    await page.keyboard.press('Control+C');
    assert.equal(await status(), 'Copied 0.100 s of tone.wav. Ctrl+V puts it in.');
    assert.deepEqual([(await now()).length, await page.isDisabled('#btn-paste')], [N, false], 'Copy changes nothing');
    // Into a stereo sound at half the rate, at the cursor: half as many samples, in both channels.
    await page.evaluate(() => { const ch = new Float32Array(22050); window.AudioEditor.setDoc([ch, ch.slice()], 22050, 'quiet.wav'); });
    await clickWave(100);
    await page.evaluate(() => window.AudioEditor.select(1000, 1000));
    await page.keyboard.press('Control+V');
    await page.waitForFunction(() => window.AudioEditor.state.doc.chs[0].length === 22050 + 2205);
    let d = await doc();
    assert.deepEqual(d.sel, { s: 1000, e: 3205 }, 'what was pasted is selected');
    assert.deepEqual([d.chs.length, d.chs[0][999], d.chs[0][3205]], [2, 0, 0], 'nothing moved over what was there');
    for (const c of [0, 1]) assert.ok(Math.abs(d.chs[c][1000 + 1100] - Math.sin(2200 / 20) * 0.5) < 0.02, 'channel ' + c + ': ' + d.chs[c][2100]);
    assert.equal(await status(), 'Paste done');
    // Over a selection: it takes the selection's place.
    await page.evaluate(() => window.AudioEditor.select(0, 22050 + 2205));
    await page.keyboard.press('Control+V');
    await page.waitForFunction(() => window.AudioEditor.state.doc.chs[0].length === 2205);
    const pasted = (await doc()).chs[0];
    // As a mix at a Level of 50: on top of it, and nothing moves.
    await page.fill('#mix-level', '50');
    await clickWave(100);
    await page.evaluate(() => window.AudioEditor.select(0, 0));
    await page.keyboard.press('Control+Shift+V');
    await page.waitForFunction(() => /^Paste as mix done/.test(document.getElementById('status').textContent));
    d = await doc();
    assert.equal(d.chs[0].length, 2205);
    assert.ok(d.chs[0].every((v, i) => Math.abs(v - 1.5 * pasted[i]) < 1e-6), 'one and a half times what was there');
    await page.keyboard.press('Control+Z');
    assert.deepEqual((await doc()).chs[0], pasted, 'one undo step');
    // Cut takes it out and keeps it.
    await page.evaluate(() => window.AudioEditor.select(0, 1000));
    await page.keyboard.press('Control+X');
    await page.waitForFunction(() => window.AudioEditor.state.doc.chs[0].length === 1205);
    assert.equal(await status(), 'Cut done');
    await page.fill('#mix-level', '100');
  });

  await t.test('Normalize to a peak or a loudness, Enter in its box, and Loudness under the wave', async () => {
    const level = () => page.textContent('#ro-loudness');
    const peak = () => page.evaluate(() => window.AudioEditor.state.doc.chs[0].reduce((top, v) => Math.max(top, Math.abs(v)), 0));
    // 1 kHz at 0.1 in mono is -23.0 LUFS, as FFmpeg measures it (tests/loudness.test.js).
    await page.evaluate(() => window.AudioEditor.setDoc([Float32Array.from({ length: 5 * 44100 }, (_, i) => 0.1 * Math.sin((2 * Math.PI * 1000 * i) / 44100))], 44100, 'norm.wav'));
    assert.equal(await level(), '-23.0 LUFS');
    const top = await peak();
    await page.click('#btn-normalize');
    await page.waitForFunction(() => /^Normalize to -1 dB peak done$/.test(document.getElementById('status').textContent));
    assert.ok(Math.abs(20 * Math.log10(await peak()) + 1) < 1e-4, 'its peak at -1 dB');
    assert.equal(await level(), (-23 + 20 * Math.log10(10 ** (-1 / 20) / top)).toFixed(1) + ' LUFS', 'as much louder as the peak');
    // Enter in the box is Normalize, not Apply gain beside it.
    await page.fill('#norm-target', '-6');
    await page.press('#norm-target', 'Enter');
    await page.waitForFunction(() => /^Normalize to -6 dB peak done$/.test(document.getElementById('status').textContent));
    assert.ok(Math.abs(20 * Math.log10(await peak()) + 6) < 1e-4, 'its peak at -6 dB, and no gain after it');
    // LUFS: its own number in the box, -23 at first.
    await page.selectOption('#norm-unit', 'lufs');
    assert.equal(await page.inputValue('#norm-target'), '-23');
    await page.fill('#norm-target', '-14');
    await page.click('#btn-normalize');
    await page.waitForFunction(() => /^Normalize to -14 LUFS done$/.test(document.getElementById('status').textContent));
    assert.equal(await level(), '-14.0 LUFS');
    // So loud that its peak would go over full: refused, and nothing is changed.
    const before = await peak();
    await page.fill('#norm-target', '-1');
    await page.click('#btn-normalize');
    await page.waitForFunction(() => /failed/.test(document.getElementById('status').textContent));
    const [, fits] = /^Normalize to -1 LUFS failed: -1 LUFS would clip by \d+\.\d\d dB\. (-\d+\.\d) LUFS or lower fits\.$/.exec(await status()) || [];
    assert.ok(fits, await status());
    assert.equal(await peak(), before);
    // What it says fits does (UX review 2026-12-06-4, L2).
    await page.fill('#norm-target', fits);
    await page.click('#btn-normalize');
    await page.waitForFunction((n) => document.getElementById('status').textContent === 'Normalize to ' + n + ' LUFS done', Number(fits));
    assert.ok(await peak() <= 1, 'no sample over full level');
    // Each unit keeps its number.
    await page.fill('#norm-target', '-16');
    await page.selectOption('#norm-unit', 'peak');
    assert.equal(await page.inputValue('#norm-target'), '-6');
    await page.selectOption('#norm-unit', 'lufs');
    assert.equal(await page.inputValue('#norm-target'), '-16');
    await page.fill('#norm-target', '-70');
    await page.click('#btn-normalize');
    assert.equal(await status(), 'Normalize to must be between -60 and 0.');
    assert.equal(await page.getAttribute('#norm-target', 'aria-invalid'), 'true');
    await page.selectOption('#norm-unit', 'peak');
    // A number it cannot take is not kept: the last that it can comes back, with no mark (L9).
    for (const wrong of ['', '-70']) {
      await page.selectOption('#norm-unit', 'lufs');
      await page.fill('#norm-target', wrong);
      await page.selectOption('#norm-unit', 'peak');
      await page.selectOption('#norm-unit', 'lufs');
      assert.deepEqual([await page.inputValue('#norm-target'), await page.getAttribute('#norm-target', 'aria-invalid')], ['-16', null], JSON.stringify(wrong));
      await page.selectOption('#norm-unit', 'peak');
    }
    // Silence, and a long sound that is measured after the page is drawn.
    await page.evaluate(() => window.AudioEditor.setDoc([new Float32Array(1000)], 44100, 'nothing.wav'));
    assert.equal(await level(), 'silent');
    await page.click('#btn-normalize');
    await page.waitForFunction(() => /failed/.test(document.getElementById('status').textContent));
    assert.equal(await status(), 'Normalize to -6 dB peak failed: there is nothing but silence here.');
    // A long one is measured a piece at a time after the page is drawn, and only while it is shown: one that is left
    // at once is not measured at all (code review 2026-12-06), so the page does not stand still for it.
    const shown = await page.evaluate(async () => {
      const { AudioEditor, WaveApp: App, WaveLoudness } = window;
      const real = (window.realMeasuring = WaveLoudness.measuring);
      window.steps = {}; // for each length, the pieces each measurement of it went through
      WaveLoudness.measuring = (chs, sr) => {
        const work = real(chs, sr), key = chs[0].length, mine = (window.steps[key] = window.steps[key] || []).push(0) - 1;
        return { step: (count) => { window.steps[key][mine]++; return work.step(count); }, result: work.result };
      };
      const tone = (n) => Float32Array.from({ length: n }, (_, i) => 0.1 * Math.sin(i / 7));
      // Left for a short one: not measured, also after its first piece was due (a later timer comes after it).
      AudioEditor.setDoc([tone(3e6)], 44100, 'left.wav');
      AudioEditor.setDoc([tone(1000)], 44100, 'brief.wav');
      await new Promise((done) => setTimeout(done, 100));
      // Left for another long one and shown again: measured once, by the measurement begun last.
      const { id } = AudioEditor.setDoc([tone(3e6 + 2)], 44100, 'other.wav');
      AudioEditor.setDoc([tone(3e6 + 1)], 44100, 'long.wav');
      App.showSound(App.soundById(id));
      return document.getElementById('ro-loudness').textContent;
    });
    assert.equal(shown, 'measuring...');
    await page.waitForFunction(() => /LUFS$/.test(document.getElementById('ro-loudness').textContent));
    const measured = await page.evaluate(() => {
      const { AudioEditor, WaveLoudness } = window;
      WaveLoudness.measuring = window.realMeasuring;
      return { steps: window.steps, shown: document.getElementById('ro-loudness').textContent, whole: WaveLoudness.say(WaveLoudness.integrated(AudioEditor.state.doc.chs, 44100)) };
    });
    const [first, again, ...more] = measured.steps[3e6 + 2];
    assert.deepEqual([measured.steps[3e6], measured.steps[3e6 + 1], first, more], [[0], [0], 0, []], 'the ones left are not measured');
    assert.ok(again > 1, again + ' pieces');
    assert.equal(measured.shown, measured.whole);
    // Under 8000 Hz there is none (tests/loudness.test.js), and Normalize to LUFS says why.
    await page.evaluate(() => window.AudioEditor.setDoc([Float32Array.from({ length: 6000 }, (_, i) => 0.3 * Math.sin(i / 3))], 6000, 'phone.wav'));
    assert.equal(await level(), 'not measured');
    assert.match(await page.getAttribute('#ro-loudness', 'title'), /Not measured under 8000 Hz/);
    await page.selectOption('#norm-unit', 'lufs');
    await page.fill('#norm-target', '-16');
    await page.click('#btn-normalize');
    await page.waitForFunction(() => /LUFS failed/.test(document.getElementById('status').textContent));
    assert.equal(await status(), 'Normalize to -16 LUFS failed: how loud it sounds is not measured under 8000 Hz, and this sound is 6000 Hz. Normalize it in dB peak instead.');
    await page.selectOption('#norm-unit', 'peak');
    await page.click('.sound-tab [role="tab"] >> text=/tone\\.wav/');
  });

  // Each value under the wave has room from the start for the longest it can say, so that a selection, the cursor or a
  // loudness being measured moves nothing in the line, and never the wave under the pointer (UX review 2026-12-06-4, M2:
  // in 1366 to 1536 px a selection put the line on two rows, and the wave shrank by 25 px in the middle of a drag). Since a
  // smaller window draws the page smaller (Kajiba's main/fit.js), the usual sizes all give the page John's room: they show
  // that the zoom keeps it so, and the larger window that more room moves nothing either.
  // One row, as it is with no sound: the row Loop put it on two in John's window, and the wave shrank by 25 px when the
  // first sound was opened (UX review 2026-12-07-2, M1).
  await t.test('the readout is one row, nothing in it moves, and the wave keeps its size, whatever it says, in the usual window sizes', async () => {
    const n = 70 * SR;
    await page.evaluate((n) => { const a = Float32Array.from({ length: n }, (_, i) => 0.3 * Math.sin(i / 9)); window.AudioEditor.setDoc([a, a.slice()], 44100, 'seventy.wav'); }, n);
    await page.waitForFunction(() => /LUFS$/.test(document.getElementById('ro-loudness').textContent));
    const where = () => page.evaluate(() => [...document.querySelectorAll('#readout > *'), document.getElementById('wave')]
      .map((el) => { const r = el.getBoundingClientRect(); return (el.id || el.textContent) + ' ' + [r.left, r.top, r.width, r.height].map(Math.round).join(' '); }));
    const says = (what) => page.evaluate(([s, e, cursor, loudness]) => {
      const { AudioEditor, WaveApp } = window;
      AudioEditor.select(s, e);
      if (cursor !== null) { AudioEditor.state.cursor = cursor; WaveApp.updateUi(); }
      if (loudness !== null) document.getElementById('ro-loudness').textContent = loudness;
      return [...document.querySelectorAll('#readout dd')].map((dd) => dd.textContent).join(' | ');
    }, what);
    for (const [w, h] of EVERY) {
      await sizePage(app, page, w, h);
      await says([0, 0, null, null]);
      const before = await where();
      const tops = await page.evaluate(() => [...new Set([...document.querySelectorAll('#readout > *')].map((el) => Math.round(el.getBoundingClientRect().top)))]);
      assert.equal(tops.length, 1, w + ' x ' + h + ': the readout is on ' + tops.length + ' rows');
      for (const what of [[1, n, null, null], [n - SR, n, null, null], [0, 0, n, null], ...['measuring...', 'not measured', 'silent', '-70.0 LUFS', '-'].map((text) => [0, 0, null, text])]) {
        const said = await says(what);
        assert.deepEqual(await where(), before, w + ' x ' + h + ': ' + said);
      }
    }
    await says([0, 0, null, null]);
    await sizePage(app, page);
  });

  await t.test('nothing went wrong in the page', async () => {
    assert.deepEqual(errors, []);
  });
});
