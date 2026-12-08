'use strict';
// What the app's tests of Mix do to the page, with a real mouse: one place for it all.
const soundPage = require('./sound-page.js');

module.exports = function mixPage(page) {
  const shared = soundPage(page), { now, settled, fresh } = shared;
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
  // With so many tracks.
  const grow = async (count) => {
    await page.evaluate((many) => window.WaveApp.changeSong('test', (s) => {
      let next = s;
      while (next.tracks.length < many) next = window.WaveSong.addTrack(next, 'synth').song;
      return next;
    }), count);
    await now();
  };
  // Space plays once what was clicked last has let go of the keyboard; on a tick box it would tick it.
  const play = async () => {
    await settled();
    await page.keyboard.press('Space');
    await page.waitForFunction(() => window.WaveApp.isPlaying());
  };
  return { ...shared, status, song, effects, types, strip, rowOf, steps, mix, grow, play };
};
