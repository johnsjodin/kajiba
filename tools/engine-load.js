// Measures how much of the computer Wave's song engine needs, in the real app, out of sight and silent:
//   node tools/engine-load.js
// The worst song there may be (worstSong in editors/wave/tests/engine/songs.js) is rendered in the Worker and
// then played live for a while. Rendering must take at most half of real time (docs/wave-compose.md), and
// live must have no breaks. Run it when nothing else is working, or it measures that too.
'use strict';
const { launch } = require('../tests/helpers/app.js');
const { worstSong, bigSong } = require('../editors/wave/tests/engine/songs.js');

const SECONDS = 20;
const LIMIT = 50; // % of real time

(async () => {
  const { app, page, errors } = await launch();
  try {
    await page.click('#open-wave');
    await page.waitForURL('**/editors/wave/index.html');
    for (const file of ['files.js', 'score.js', 'host.js']) await page.addScriptTag({ url: `kajiba://app/editors/wave/src/engine/${file}` });
    await page.click('#wave', { position: { x: 5, y: 5 } });
    const opened = await page.evaluate(async () => {
      const t = performance.now();
      window.live = new window.EngineHost.Live();
      await window.live.open();
      window.live.volume.gain.value = 0;
      return { ms: Math.round(performance.now() - t), state: window.live.context.state, stats: !!window.live.context.playbackStats };
    });
    console.log(`opened in ${opened.ms} ms (${opened.state})`);
    if (!opened.stats) throw new Error('there is nothing here that counts the breaks (playbackStats)');
    let over = false;
    for (const [name, song] of [['a full song', bigSong()], ['the worst song', worstSong()], ['the worst song, 7 unison copies', worstSong({ unison: 7 })]]) {
      const result = await page.evaluate(async ([s, seconds]) => {
        const { live, EngineHost } = window, rendered = [];
        for (let i = 0; i < 3; i++) {
          const t = performance.now(), { left } = await EngineHost.render(s, { end: 'loop' }).done;
          rendered.push((100 * (performance.now() - t)) / ((2 * left.length * 1000) / EngineHost.RATE)); // it plays two turns
        }
        live.setSong(s);
        live.setScore(s);
        live.play(0, [0, s.patterns[0].bars * s.beatsPerBar * 960]);
        await new Promise((r) => setTimeout(r, 500));
        const before = live.context.playbackStats.toJSON(), clock = live.context.currentTime, t = performance.now();
        await new Promise((r) => setTimeout(r, seconds * 1000));
        const after = live.context.playbackStats.toJSON();
        const late = (performance.now() - t) / 1000 - (live.context.currentTime - clock);
        live.stop();
        await new Promise((r) => setTimeout(r, 300));
        return { rendered, breaks: after.underrunEvents - before.underrunEvents, late };
      }, [song, SECONDS]);
      const slowest = Math.max(...result.rendered), limited = name === 'the worst song';
      if (limited && (slowest > LIMIT || result.breaks)) over = true;
      console.log(`${name}: rendered in ${result.rendered.map((x) => x.toFixed(1)).join(', ')} % of real time${limited ? ` (at most ${LIMIT} %)` : ''}; ` +
        `live for ${SECONDS} s: ${result.breaks} breaks, ${(result.late * 1000).toFixed(0)} ms behind the clock`);
    }
    if (errors.length) console.log('errors:', errors);
    process.exitCode = over || errors.length ? 1 : 0;
  } finally {
    await app.close();
  }
})();
