// Fingerprints of what Wave's song engine plays, to prove that a change which should not be heard changes no
// sample at all:
//   node tools/engine-prints.js save     before the change
//   node tools/engine-prints.js check    after it
// They are kept with this computer's temporary files. The math of another computer may differ.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { render } = require('../editors/wave/src/engine/render.js');
const { Synth, DEFAULTS } = require('../editors/wave/src/engine/synth.js');
const { bigSong, worstSong, worstRecordedSong, recordedSong } = require('../editors/wave/tests/engine/songs.js');
const { play } = require('../editors/wave/tests/engine/listen.js');

const FILE = path.join(os.tmpdir(), 'kajiba-engine-prints.json');

function print({ left, right }) {
  const hash = crypto.createHash('sha256');
  for (const x of [left, right]) hash.update(Buffer.from(x.buffer, x.byteOffset, x.byteLength));
  return hash.digest('hex').slice(0, 16);
}

const worst = worstSong(), recorded = recordedSong(), worstRecorded = worstRecordedSong();
const prints = {
  'a full song': print(render(bigSong())),
  'a full song, as a loop': print(render(bigSong(), { end: 'loop' })),
  'the worst song': print(render({ ...worst, order: worst.order.slice(0, 1) })),
  'a sampler and a drum kit': print(render(recorded.song, { sounds: recorded.sounds })),
  'the worst samplers and drum kits': print(render(worstRecorded.song, { sounds: worstRecorded.sounds })),
};
// The synth alone: more notes than it can play, notes that are cut off, and settings that change meanwhile.
for (const type of ['low', 'high', 'band']) {
  const synth = new Synth(44100, { ...DEFAULTS, unison: 3, noise: 0.2, filter: { type, cutoff: 900, resonance: 0.6, envelope: 3, keyTrack: 1 } });
  const events = Array.from({ length: 24 }, (_, i) => [i * 0.011, () => synth.noteOn(i, 40 + i, 0.8, i * 77, i % 3 ? 9000 : Infinity, i % 5 ? 0 : 7)]);
  events.push([0.4, () => synth.set({ ...DEFAULTS, filter: { ...DEFAULTS.filter, type: 'band', cutoff: 3000 } })], [0.6, () => synth.releaseAll()]);
  prints['the synth, ' + type] = print(play(synth, 1.2, events));
}

if (process.argv[2] === 'save') {
  fs.writeFileSync(FILE, JSON.stringify(prints));
  console.log(prints);
} else if (process.argv[2] === 'check') {
  const before = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  for (const name of Object.keys(before)) {
    const same = before[name] === prints[name];
    console.log(same ? 'the same' : 'CHANGED ', name);
    if (!same) process.exitCode = 1;
  }
} else {
  console.log('node tools/engine-prints.js save | check');
  process.exitCode = 1;
}
