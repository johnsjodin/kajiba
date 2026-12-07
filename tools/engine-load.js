// Measures how much of the computer Wave's song engine needs, in the real app, out of sight and silent:
//   node tools/engine-load.js
// The worst songs there may be (worstSong, with synths, and worstRecordedSong, with samplers and drum kits,
// in editors/wave/tests/engine/songs.js) are rendered in the Worker and then played live for a while. Each also with as
// many automation curves as there can be, which all move all the time. Last they are played while a knob is turned,
// which sends the song and the score 20 times a second.
// Rendering must take at most half of real time (docs/wave-compose.md), and
// live must have no breaks. Run it when nothing else is working, or it measures that too.
'use strict';
const { launch } = require('../tests/helpers/app.js');
const { openWave } = require('../editors/wave/tests/engine/page.js');
const { worstSong, worstRecordedSong, largeKits, largeSamplers, bigSong, withCurves } = require('../editors/wave/tests/engine/songs.js');
const { MOST } = require('../editors/wave/src/engine/song.js');

const SECONDS = 20, TURNED = 5;
const LIMIT = 50; // % of real time

(async () => {
  const { app, page, errors } = await launch();
  try {
    await openWave(page);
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
    const recorded = worstRecordedSong(), curved = withCurves(worstSong()), curvedToo = withCurves(recorded.song), kits = withCurves(largeKits()), layered = withCurves(largeSamplers());
    // Too much to send each time: the page makes them.
    await page.evaluate((list) => {
      window.sounds = list.map(({ id, sr, length }) => ({ id, doc: { sr, chs: [0, 1].map((side) => Float32Array.from({ length }, (_, i) => 0.3 * Math.sin(i / (11 + side)))) } }));
    }, recorded.sounds.map(({ id, sr, chs }) => ({ id, sr, length: chs[0].length })));
    const songs = [['a full song', bigSong()], ['the worst song', worstSong(), LIMIT], ['the worst song, samplers and drums', recorded.song, LIMIT],
      ['the worst song with ' + curved.count + ' curves', curved.song, LIMIT], ['samplers and drums with ' + curvedToo.count + ' curves', curvedToo.song, LIMIT], ['eight kits of 64 drums with ' + kits.count + ' curves', kits.song, LIMIT],
      [`samplers with ${MOST.allZones} sounds in layers and ${layered.count} curves`, layered.song, LIMIT], ['the worst song, 7 unison copies', worstSong({ unison: 7 })]];
    for (const [name, song, limit] of songs) {
      const result = await page.evaluate(async ([s, seconds, turned]) => {
        const { live, EngineHost, sounds } = window, rendered = [];
        for (let i = 0; i < 3; i++) {
          const t = performance.now(), { left } = await EngineHost.render(s, { end: 'loop', sounds: sounds.map(({ id, doc }) => ({ id, ...doc })) }).done;
          rendered.push((100 * (performance.now() - t)) / ((2 * left.length * 1000) / EngineHost.RATE)); // it plays two turns
        }
        live.setSong(s);
        live.setScore(s);
        await live.setSounds(sounds);
        live.play(0, [0, s.patterns[0].bars * s.beatsPerBar * 960]);
        await new Promise((r) => setTimeout(r, 500));
        const before = live.context.playbackStats.toJSON(), clock = live.context.currentTime, t = performance.now();
        await new Promise((r) => setTimeout(r, seconds * 1000));
        const after = live.context.playbackStats.toJSON();
        const late = (performance.now() - t) / 1000 - (live.context.currentTime - clock);
        for (let i = 0; i < turned * 20; i++) {
          const changed = { ...s, tracks: s.tracks.map((track, k) => (k ? track : { ...track, mix: { ...track.mix, pan: (i % 10) / 10 } })) };
          live.setSong(changed);
          live.setScore(changed);
          await new Promise((r) => setTimeout(r, 50));
        }
        const last = live.context.playbackStats.toJSON();
        live.stop();
        await new Promise((r) => setTimeout(r, 300));
        return { rendered, breaks: after.underrunEvents - before.underrunEvents, turning: last.underrunEvents - after.underrunEvents, late };
      }, [song, SECONDS, TURNED]);
      const slowest = Math.max(...result.rendered);
      if (limit && (slowest > limit || result.breaks || result.turning)) over = true;
      console.log(`${name}: rendered in ${result.rendered.map((x) => x.toFixed(1)).join(', ')} % of real time${limit ? ` (at most ${limit} %)` : ''}; ` +
        `live for ${SECONDS} s: ${result.breaks} breaks, ${(result.late * 1000).toFixed(0)} ms behind the clock; with a knob turned for ${TURNED} s: ${result.turning} breaks`);
    }
    if (errors.length) console.log('errors:', errors);
    process.exitCode = over || errors.length ? 1 : 0;
  } finally {
    await app.close();
  }
})();
