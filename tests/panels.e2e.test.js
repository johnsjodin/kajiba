'use strict';
// The suite's rule (John, 2026-11-17): no panel or tool column may need scrolling in John's window
// (the page in his maximized window, 1707 × 889; main/fit.js), and the header is one row. Measured in the real app with material and names of 80
// characters, with each folding group open in turn, in height and in width. Until 2026-11-23 this
// was measured by hand at each review only, and an icon on Bloom's Layers heading made the panel
// 13 px too wide with no test to say so.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch, sizePage, answerDialogs } = require('./helpers/app.js');
const { EVERY } = require('./helpers/sizes.js');
const { ROOM } = require('../main/fit.js');
const { makeFont } = require('../editors/wave/tests/sf2.js');
const { writeLibrary } = require('./helpers/characters.js');

const LONG = 'wan2_1-i2v-480p_' + 'a'.repeat(20) + '-portrait_smile_' + 'b'.repeat(20) + '_00042';
const FIXTURES = path.join(__dirname, '..', 'editors', 'cut', 'tests', 'fixtures');

const load = {
  bloom: (page) => page.evaluate(async (name) => {
    const c = document.createElement('canvas');
    c.width = 640;
    c.height = 800;
    c.getContext('2d').fillRect(0, 0, 640, 800);
    await window.ImageEditor.openUrl(c.toDataURL());
    for (let i = 0; i < 9; i++) document.getElementById('btn-layer-add').click();
    const box = document.getElementById('layer-name');
    box.value = name;
    box.dispatchEvent(new Event('change'));
  }, LONG),
  cut: async (page) => {
    for (const [file, name] of [['testsrc-12f-16fps.mp4', LONG + '.mp4'], ['described-3f.mp4', 'b.mp4']]) {
      const bytes = Array.from(fs.readFileSync(path.join(FIXTURES, file)));
      await page.evaluate(async ({ bytes, name }) => {
        await window.VideoEditor.addUrl(URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'video/mp4' })), name);
      }, { bytes, name });
    }
  },
  wave: (page) => page.evaluate((name) => {
    const n = 44100 * 2;
    const l = new Float32Array(n);
    for (let i = 0; i < n; i++) l[i] = Math.sin(i / 20) * 0.5;
    window.AudioEditor.setDoc([l, l], 44100, name + '.wav');
  }, LONG),
};
// Compose, or Sound with each kind of instrument, with as many tracks, patterns and places as a song often has, and more, all with long names.
// Bloom's Characters (src/characters.js): a part in every place, all with the longest names there can be, and the last error too long for its line.
const NAMED = 'Robe_' + 'w'.repeat(55);
function library(folder) {
  writeLibrary(folder);
  const parts = path.join(folder, 'parts', 'doll');
  // The places the doll has nothing for wear its robe.
  for (const slot of ['hair', 'feet', 'hands']) {
    fs.cpSync(path.join(parts, 'robe'), path.join(parts, slot), { recursive: true });
    const file = path.join(parts, slot, 'part.json');
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), id: slot, slot }));
  }
  for (const part of fs.readdirSync(parts)) {
    const file = path.join(parts, part, 'part.json'), json = JSON.parse(fs.readFileSync(file, 'utf8'));
    fs.writeFileSync(file, JSON.stringify({ ...json, name: NAMED, materials: json.materials.map((m) => ({ ...m, name: NAMED })) }));
  }
}
const characters = async (page) => {
  await page.click('#mode-char');
  await page.waitForFunction(() => window.BloomCharacters.settled());
  for (const place of await page.$$eval('#ch-places li', (l) => l.map((e) => e.dataset.place))) {
    await page.click(`#ch-places [data-place="${place}"] .ch-pick`);
    const part = '#ch-cards .ch-card:nth-child(2)';
    if (place !== 'left') await page.click(part); // the doll has nothing for its left hand
  }
  await page.click('#ch-places [data-place="head"] .ch-pick');
  await page.keyboard.press('Control+s');
  await page.fill('#ch-save-name', 'N'.repeat(60));
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.getElementById('char-name').textContent === 'N'.repeat(60));
};
// Bloom's Generate mode (src/generate.js) after a picture with a long name is open in Edit: a long prompt, LoRA rows past the room
// (their list scrolls, the panel does not) and a long name in the header.
const generate = async (page) => {
  await load.bloom(page);
  await page.evaluate((name) => {
    document.getElementById('mode-gen').click();
    document.getElementById('gen-prompt').value = 'A quiet evening over rolling purple hills. '.repeat(20);
    for (let i = 0; i < 8; i++) document.getElementById('gen-lora-add').click();
    document.getElementById('gen-file-name').textContent = name + '.png, 1024 × 1024, seed 3495800397';
  }, LONG);
};

const compose = (page, name, mode, kind) => page.evaluate(([long, shown, instrument]) => {
  const { WaveApp: App, WaveSong: Song } = window;
  window.AudioEditor.setMode(shown);
  App.changeSong('a long song', (song) => {
    let s = song;
    while (s.tracks.length < 32) s = Song.addTrack(s, ['synth', 'sampler', 'drums'][s.tracks.length % 3]).song;
    while (s.patterns.length < 40) s = Song.addPattern(s).song;
    // As many effects as there can be, where the names are the longest.
    for (const id of [...s.tracks.slice(0, 3).map((t) => t.id), 'reverb', 'master']) {
      for (let n = window.WaveEffects.effectsOf(s, id).length; n < 8; n++) s = window.WaveEffects.add(s, id, 'compressor').song;
    }
    s = { ...s, tracks: s.tracks.map((t) => ({ ...t, name: long })), patterns: s.patterns.map((p) => ({ ...p, name: long })) };
    return Song.setOrder(s, Array.from({ length: 200 }, (_, i) => s.patterns[i % 40].id));
  });
  if (instrument) App.visit({ track: App.song().tracks.find((t) => t.kind === instrument).id });
}, [name, mode, kind]);
// What is opened in them.
const OPENED = {
  merge: (page) => page.click('#btn-merge'),
  // A SoundFont with a long name, and instruments and drum kits with long names (a sampler lists the instruments, and a drum
  // track's Kit the kits).
  async font(page, app) {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-panels-')), 'W'.repeat(80) + '.sf2'), zones = [{ to: 0 }];
    fs.writeFileSync(file, makeFont({ name: 'W'.repeat(80), presets: Array.from({ length: 400 }, (_, i) => ({ name: 'W'.repeat(20), program: i % 128, bank: i < 300 ? 0 : 128, zones })), instruments: [{ name: 'I', zones }], samples: [{ name: 'a', data: new Float32Array(100) }] }));
    await answerDialogs(app, { paths: [file] });
    await page.keyboard.press('Alt+r');
    await page.click('#btn-font-open');
    await page.waitForFunction(() => !window.AudioEditor.state.busy && /^W+\.sf2 has/.test(document.getElementById('status').textContent)
      && (document.querySelectorAll('#preset-list .pick').length > 300 || [...document.querySelectorAll('#kit-preset option')].filter((one) => one.value.startsWith('font:')).length === 100));
    fs.rmSync(path.dirname(file), { recursive: true });
  },
  // As many slices as there can be, of a sound with a long name.
  async chop(page) {
    await load.wave(page);
    await page.keyboard.press('F4');
    await page.click('#btn-chop');
    await page.click('#chop-parts');
    await page.fill('#chop-count', '64');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#chop-slots .slice:nth-child(64)');
  },
};
const READY = { bloom: 'ImageEditor', cut: 'VideoEditor', wave: 'AudioEditor' };

test('no panel needs scrolling and the header is one row, with each group open in turn', async (t) => {
  const { app, page, errors, home, close } = await launch();
  t.after(close);
  library(path.join(home, 'characters'));
  await sizePage(app, page);

  for (const what of ['bloom', 'bloom generate', 'bloom characters', 'cut', 'wave', 'wave compose', 'wave compose drums', 'wave sound synth', 'wave sound sampler', 'wave sound drums', 'wave sound drums chop', 'wave sound sampler font', 'wave sound drums font','wave compose synth merge', 'wave mix']) {
    const [editor, mode, kind, more] = what.split(' ');
    await t.test(what, async () => {
      await page.goto('kajiba://app/editors/' + editor + '/index.html');
      await page.waitForFunction((name) => window[name], READY[editor]);
      await (editor === 'bloom' && mode ? { generate, characters }[mode](page) : mode ? compose(page, LONG, mode, kind) : load[editor](page));
      if (more) await OPENED[more](page, app);
      await page.waitForTimeout(300);
      const seen = await page.evaluate(() => {
        const problems = [];
        const check = (when) => {
          for (const el of document.querySelectorAll('main > aside, main > .panel, #ch-stage, .ch-bar, #ch-figure, #ch-steps, #ch-left .fold, .ch-foot, .ch .ch-line, #ch-colours, #tools, #clips, #edit, .lane-head, .band, .card, .card-body, .strip, .chain, #mix-side section, #chop, #chop-tools, #chop-foot, #chop-foot p, #sound-play, .tile, #merge-box')) {
            if (el.scrollHeight > el.clientHeight + 1) problems.push(`${when}: #${el.id} scrolls, ${el.scrollHeight} in ${el.clientHeight}`);
            if (el.scrollWidth > el.clientWidth + 1) problems.push(`${when}: #${el.id} too wide, ${el.scrollWidth} in ${el.clientWidth}`);
          }
          for (const el of document.querySelectorAll('header, #toolbar, #viewbar, #transport, #modebar, #preset-list, #pad-list, #track-list, #pattern-list')) {
            if (el.scrollWidth > el.clientWidth + 1) problems.push(`${when}: #${el.id || el.tagName} too wide`);
          }
          // Wave's mode bar: where the playhead is comes first in its text, so that only the pattern's name is cut (fields.js). The longest there is.
          const place = document.getElementById('song-place');
          if (place && place.checkVisibility()) {
            const was = place.textContent;
            place.textContent = '16.7 of 16 bars';
            if (place.scrollWidth > place.clientWidth) problems.push(`${when}: the playhead's place is cut, ${place.scrollWidth} in ${place.clientWidth}`);
            place.textContent = was;
          }
          // Text that goes on two lines does not make a row of a fixed height any higher, so its lines are counted.
          for (const part of document.querySelectorAll('#modebar, #modebar ~ main .card, #presets, #pads, .strip, #mix-side, #chop')) {
            const texts = document.createTreeWalker(part, NodeFilter.SHOW_TEXT);
            while (texts.nextNode()) {
              const range = document.createRange(), { parentElement: el } = texts.currentNode;
              range.selectNodeContents(texts.currentNode);
              if (el.closest('select, .unseen, p') || !el.checkVisibility()) continue;
              if (new Set([...range.getClientRects()].map((box) => Math.round(box.top))).size > 1) problems.push(`${when}: "${texts.currentNode.data.trim()}" is on more than one line`);
            }
          }
        };
        const folds = [...document.querySelectorAll('main details')].filter((d) => !d.closest('#menus') && !d.classList.contains('tool-more'));
        for (const d of folds) d.open = false;
        check('all closed');
        // The menus are over everything, so what is wider than one of them makes nothing scroll.
        for (const menu of document.querySelectorAll('#menus > details')) {
          if (!menu.checkVisibility()) continue;
          menu.open = true;
          const panel = menu.querySelector('.menu-panel'), { right, bottom } = panel.getBoundingClientRect();
          if (bottom > innerHeight) problems.push(menu.id + ' is too high');
          for (const el of panel.querySelectorAll('*')) {
            if (el.checkVisibility() && !el.closest('select > *') && el.getBoundingClientRect().right > right + 1) problems.push(menu.id + ': #' + (el.id || el.className || el.tagName) + ' is outside it');
          }
          menu.open = false;
        }
        for (const d of folds) {
          d.open = true;
          check((d.id || d.querySelector('summary').textContent.trim()) + ' open');
          d.open = false;
        }
        return { problems, header: Math.round(document.querySelector('header').getBoundingClientRect().height), folds: folds.length };
      });
      assert.deepEqual(seen.problems, []);
      assert.ok(seen.header <= 46, 'the header is one row: ' + seen.header + ' px');
      // Create's groups are few, and Size and Sampling are open from the start: all of them open at once, Hires fix's More too,
      // fit in each workflow (UX review 2026-12-10, L10: 3 px were left, and one at a time never saw it).
      if (editor === 'bloom' && mode === 'generate') {
        const names = await page.$$eval('#gen-workflow option', (os) => os.map((o) => o.value));
        assert.ok(names.length >= 7, 'the workflows Bloom comes with: ' + names.length);
        for (const name of names) {
          await page.evaluate((n) => {
            const box = document.getElementById('gen-workflow');
            box.value = n;
            box.dispatchEvent(new Event('change'));
          }, name);
          await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
          // Hires fix and the Detailer share a group, a tab each (John, 2026-12-11: "Delad grupp"); the Detailer's More shows its
          // other boxes in place of the first. Each way the group can stand is measured, with both On, as they are widest and their
          // heading longest then (2026-12-11: the Detailer's tab was 43 px too wide, and the heading went to two lines, with both on).
          const all = await page.evaluate(() => {
            const ids = ['gen-size', 'gen-sampling', 'gen-second', 'gen-hires-more'];
            for (const id of ids) document.getElementById(id).open = true;
            // ControlNet (etapp 5c) is a third tab, for the SDXL families; its tick only where its tab is.
            const ticks = ['gen-hr-on', 'gen-ad-on', 'gen-cn-on'].map((id) => document.getElementById(id))
              .filter((box) => !box.checked && !box.closest('.tab').hidden);
            for (const box of ticks) box.click();
            const panel = document.getElementById('gen-size').closest('aside, .panel');
            const heading = (id) => document.querySelector('#' + id + ' > summary').getBoundingClientRect().height;
            const out = [];
            const more = (on) => { if ((document.getElementById('gen-ad-more').getAttribute('aria-pressed') === 'true') !== on) document.getElementById('gen-ad-more').click(); };
            for (const [tab, extra] of [['hires', false], ['detail', false], ['detail', true], ['control', false]]) {
              document.getElementById('gen-tab-' + tab).click();
              if (tab === 'detail') more(extra);
              if (!document.getElementById('gen-' + tab).hidden) { // gen-hires, gen-detail, gen-control
                out.push([tab + (extra ? ' More' : ''), panel.scrollHeight, panel.clientHeight, panel.scrollWidth, panel.clientWidth, heading('gen-second'), heading('gen-size')]);
              }
            }
            more(false);
            for (const box of ticks) box.click(); // a tick shows its tab, so they go back first
            document.getElementById('gen-tab-hires').click();
            for (const id of ids) document.getElementById(id).open = false;
            return out;
          });
          assert.ok(all.length >= 2, name + ': the Detailer\'s tab is measured');
          if (/SDXL|Illustrious/.test(name)) assert.ok(all.some(([way]) => way === 'control'), name + ': ControlNet\'s tab is measured');
          for (const [way, scroll, client, scrollWide, clientWide, heading, size] of all) {
            assert.ok(scroll <= client + 1, name + ': Create with every group open, ' + way + ', scrolls, ' + scroll + ' in ' + client);
            assert.ok(scrollWide <= clientWide + 1, name + ': Create, ' + way + ', scrolls sideways, ' + scrollWide + ' in ' + clientWide);
            assert.ok(heading <= size + 1, name + ': Hires fix, Detailer\'s heading is on one line, ' + way + ', ' + heading + ' against ' + size);
          }
        }
      }
      if (editor !== 'wave' && !mode) assert.ok(seen.folds >= 4, editor + ' has its folding groups: ' + seen.folds);
    });
  }

  await t.test('no page reported an error', () => {
    assert.deepEqual(errors, []);
  });
});

// In the usual laptop sizes Kajiba is drawn smaller (main/fit.js; John, 2026-12-06: "Ja, rita mindre"), so that each page has
// John's room and looks as it does there. Before, Normalize's box and list put Wave's header in Edit on two rows at 1536 and
// 1600 px (UX review 2026-12-06-4, M1). The file name's width is the window's, never the name's, so that what follows it
// stays put, and with John's room it has all of it.
test('in the usual window sizes the page has John\'s room, Wave\'s header in Edit is one row, and the file name has all its room', async (t) => {
  const { app, page, errors, close } = await launch();
  t.after(close);
  for (const [w, h] of EVERY) {
    await page.goto('kajiba://app/editors/wave/index.html');
    await page.waitForFunction(() => window.AudioEditor);
    const drawn = await sizePage(app, page, w, h);
    assert.ok(drawn.width >= ROOM.width - 1 && drawn.height >= ROOM.height - 1, w + ' x ' + h + ': the page is ' + drawn.width + ' x ' + drawn.height);
    const seen = [];
    for (const name of [LONG + '.wav', 'a.wav']) {
      await page.evaluate((name) => window.AudioEditor.setDoc([new Float32Array(4410)], 44100, name), name);
      seen.push(await page.evaluate(() => {
        const file = document.getElementById('file-name'), box = (el) => el.getBoundingClientRect();
        return { header: Math.round(box(document.querySelector('header')).height), file: Math.round(box(file).width), most: Math.round(parseFloat(getComputedStyle(file).maxWidth)), gain: Math.round(box(document.getElementById('btn-gain')).left) };
      }));
    }
    assert.ok(seen[0].header <= 46, w + ' px: the header is one row, ' + seen[0].header + ' px');
    assert.deepEqual(seen[1], seen[0], w + ' px: nothing moves with the name');
    assert.equal(seen[0].file, seen[0].most, w + ' px: the name has all its room');
  }
  assert.deepEqual(errors, []);
});
