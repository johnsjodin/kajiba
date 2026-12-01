// SoundFonts (.sf2), as rules: which instruments a file has, and one of them as a preset for a sampler (presets.js) with the
// sounds it needs. The file can be very large, so it is read in parts: `read(from, length)` gives some of its bytes.
// Only the tables are read to open it, and then only the sounds of the instrument one chooses. No browser APIs.
//
// The format: the file has presets (what one chooses), which are made of instruments, which are made of samples. Each
// step has zones with settings, and the first zone can have what the others begin with. A preset's settings are added
// to its instruments'.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const { MOST, RANGES } = need('EngineSong', './engine/song.js');
  const { readInstrument, LONGEST_NAME } = need('WaveSong', './song.js');
  const { ofBytes } = need('WaveFingerprint', './fingerprint.js');

  const MOST_TABLES = 32 * 1024 * 1024; // bytes
  const MOST_PRESETS = 2000, MOST_CHUNKS = 100, MOST_SETTINGS = 200; // of a file, of a list, and of a zone
  const MOST_ZONES = 20000; // that one preset is made of
  const MOST_WORK = 1000000; // zones and settings that are read for a preset, and pairs of them that are tried, also those that nothing plays
  const FEW = 20000000; // samples that the sounds of an instrument may always have. With more, they are at most twice as many as in the file
  const PIECE = 16 * 1024 * 1024; // bytes that are read at a time
  const RATES = [4000, 192000]; // of a sample

  // Which setting is which, by its number in the file, and what it is when there is none.
  const PAN = 17, INSTRUMENT = 41, KEYS = 43, STRENGTHS = 44, LOOPS = 54, SAMPLE = 53, ROOT = 58;
  const START = [0, 4], END = [1, 12], LOOP_START = [2, 45], LOOP_END = [3, 50]; // samples, and 32768 of them
  const COARSE = 51, FINE = 52, SCALE = 56, QUIETER = 48; // semitones, cents, cents for each key, and tenths of a dB
  const CUTOFF = 8, RESONANCE = 9, TO_CUTOFF = 11, TO_PITCH = 7; // the last two: how much the other envelope moves them (cents)
  const VOLUME = { attack: 34, hold: 35, decay: 36, sustain: 37, release: 38 }, OTHER = { attack: 26, hold: 27, decay: 28, sustain: 29, release: 30 };
  const USUALLY = { [SCALE]: 100, [CUTOFF]: 13500 };
  for (const { attack, hold, decay, release } of [VOLUME, OTHER]) for (const id of [attack, hold, decay, release]) USUALLY[id] = -12000;
  const ONCE = new Set([INSTRUMENT, KEYS, STRENGTHS, LOOPS, SAMPLE, ROOT, ...START, ...END, ...LOOP_START, ...LOOP_END]); // those a preset does not add to

  const USUAL_STRENGTH = 100; // of 127: the zones for this are used, since a sampler here has one sound for each key
  const NEARLY = 10 ** (-6 / 20); // how loud one must be, beside the loudest, to be used before it
  const HELD = 400; // tenths of a dB: what falls further than this while a key is held is only a beginning
  const DRUMS = 128; // the bank that drum kits are in

  const PACKED = 16; // the types of samples that are compressed
  const COMPRESSED = 'its sounds are compressed (.sf3), which Wave cannot read.';

  const clamp = (x, [lowest, highest]) => Math.min(highest, Math.max(lowest, x));

  // ---------- opening a file

  // Some of the file, as a DataView.
  async function look(read, size, from, length) {
    if (!length) return new DataView(new ArrayBuffer(0));
    if (from + length > size) throw new Error('it is not whole.');
    const bytes = await read(from, length);
    if (bytes.length !== length) throw new Error('it is not whole.');
    return new DataView(bytes.buffer, bytes.byteOffset, length);
  }

  const idAt = (view, at) => String.fromCharCode(...[0, 1, 2, 3].map((i) => view.getUint8(at + i)));
  // A name of at most so many bytes, as it can be shown.
  function nameAt(view, at, length) {
    let out = '';
    for (let i = 0; i < length; i++) {
      const code = view.getUint8(at + i);
      if (!code) break;
      out += code < 32 || (code >= 127 && code < 160) ? ' ' : String.fromCharCode(code);
    }
    return out.replace(/\s+/g, ' ').trim().slice(0, LONGEST_NAME);
  }

  // The chunks in a part of the file, without what is in them: [{ id, at, length }].
  async function chunksIn(read, size, from, to) {
    const out = [];
    for (let at = from; at + 8 <= to && out.length < MOST_CHUNKS;) {
      const view = await look(read, size, at, 8), length = view.getUint32(4, true);
      out.push({ id: idAt(view, 0), at: at + 8, length: Math.min(length, to - at - 8) });
      at += 8 + length + (length % 2);
    }
    return out;
  }

  // The tables, by their names, and how many bytes there are in a row.
  const ROWS = { phdr: 38, pbag: 4, pgen: 4, inst: 22, ibag: 4, igen: 4, shdr: 46 };

  // Opens a SoundFont of `size` bytes. Gives { name, total (how many presets it has), print (what tells it from
  // others, whatever its file is called), presets: [{ index, name, bank,
  // program }] (those there is room for), and what instrument() needs }.
  // Throws a sentence when it cannot be used.
  async function open(read, size) {
    const head = size >= 12 ? await look(read, size, 0, 12) : null;
    if (!head || idAt(head, 0) !== 'RIFF' || idAt(head, 8) !== 'sfbk') throw new Error('it is not a SoundFont (.sf2).');
    const found = {};
    for (const { id, at, length } of await chunksIn(read, size, 12, size)) if (id === 'LIST' && length >= 4) found[idAt(await look(read, size, at, 4), 0)] = { at: at + 4, length: length - 4 };
    const inside = async (id) => (Object.hasOwn(found, id) ? chunksIn(read, size, found[id].at, found[id].at + found[id].length) : []);
    const smpl = (await inside('sdta')).find(({ id }) => id === 'smpl'), called = (await inside('INFO')).find(({ id }) => id === 'INAM');
    if (!smpl || !found.pdta) throw new Error('it has no sounds in it.');
    if (found.pdta.length > MOST_TABLES) throw new Error('it has too much in it.');
    const tables = {}, all = await look(read, size, found.pdta.at, found.pdta.length);
    for (const { id, at, length } of await chunksIn(async (from, count) => new Uint8Array(all.buffer, all.byteOffset + from, count), all.byteLength, 0, all.byteLength)) {
      if (Object.hasOwn(ROWS, id)) tables[id] = { view: new DataView(all.buffer, all.byteOffset + at, length), count: Math.floor(length / ROWS[id]) };
    }
    for (const id of Object.keys(ROWS)) if (!tables[id]) throw new Error('its table "' + id + '" is missing.');
    const font = { name: called ? nameAt(await look(read, size, called.at, Math.min(called.length, 256)), 0, Math.min(called.length, 256)) : '', tables, smpl, samples: Math.floor(smpl.length / 2) };
    // The last row of a table only says where the one before it ends.
    const { view, count } = tables.phdr, presets = [];
    for (let index = 0; index + 1 < count && presets.length < MOST_PRESETS; index++) {
      const at = index * ROWS.phdr, name = nameAt(view, at, 20), program = view.getUint16(at + 20, true), bank = view.getUint16(at + 22, true);
      presets.push({ index, name: name || 'Preset ' + (index + 1), bank, program });
    }
    if (!presets.length) throw new Error('there are no instruments in it.');
    const types = Array.from({ length: Math.max(0, tables.shdr.count - 1) }, (_, i) => tables.shdr.view.getUint16(i * ROWS.shdr + 44, true));
    if (types.length && types.every(isPacked)) throw new Error(COMPRESSED);
    return { ...font, total: count - 1, print: ofBytes(new Uint8Array(all.buffer, all.byteOffset, all.byteLength)), presets: presets.sort((a, b) => a.bank - b.bank || a.program - b.program || a.index - b.index) };
  }

  // ---------- what an instrument is made of

  // Counts what is done for one preset, so that no file can take long or use much.
  function counter() {
    let left = MOST_WORK;
    return (count) => {
      left -= count;
      if (left < 0) throw new Error('it has too many parts.');
    };
  }

  const isPacked = (type) => type < 0x8000 && (type & PACKED) > 0;
  const signed = (amount) => (amount > 32767 ? amount - 65536 : amount);

  // The settings of a zone: a Map from their numbers to their amounts, as they are in the file. The last one counts.
  function settingsOf({ tables }, bags, gens, bag) {
    const out = new Map(), { view, count } = tables[gens], from = tables[bags].view.getUint16(bag * ROWS[bags], true), to = tables[bags].view.getUint16((bag + 1) * ROWS[bags], true);
    for (let i = from; i < Math.min(to, count, from + MOST_SETTINGS); i++) out.set(view.getUint16(i * 4, true), view.getUint16(i * 4 + 2, true));
    return out;
  }

  // The zones of a preset or an instrument (a row of `heads`, where `at` is where it says its first zone): [{ target, set }].
  // In `set` the zone's own settings come before those that all of them share.
  function zonesIn(font, [heads, at, bags, gens], row, what, work) {
    const { view, count } = font.tables[heads], last = font.tables[bags].count - 1, out = [];
    if (row + 1 >= count) return out;
    const from = view.getUint16(row * ROWS[heads] + at, true), to = Math.min(last, view.getUint16((row + 1) * ROWS[heads] + at, true));
    if (to - from > MOST_ZONES) throw new Error('it has too many parts.');
    let shared = new Map();
    for (let bag = from; bag < to; bag++) {
      const set = settingsOf(font, bags, gens, bag), all = shared;
      work(1 + set.size);
      if (set.has(what)) out.push({ target: set.get(what), set: { has: (id) => set.has(id) || all.has(id), get: (id) => (set.has(id) ? set.get(id) : all.get(id)) } });
      else if (bag === from) shared = set;
    }
    return out;
  }
  const PRESET = ['phdr', 24, 'pbag', 'pgen'], INSTRUMENTS = ['inst', 20, 'ibag', 'igen'];

  // A sample: { name, start, end, loopStart, loopEnd, rate, root, cents, link, type }, or null when it cannot be used.
  function sampleAt({ tables, samples }, index) {
    const { view, count } = tables.shdr, at = index * ROWS.shdr, number = (n) => view.getUint32(at + 20 + 4 * n, true);
    if (index + 1 >= count) return null;
    const root1 = view.getUint8(at + 40), type = view.getUint16(at + 44, true), rate = number(4), end = Math.min(samples, number(1)), start = number(0);
    // Some are in the memory of a sound card, and others are compressed (.sf3).
    if (type >= 16 || start >= end || rate < RATES[0] || rate > RATES[1]) return null;
    return { index, name: nameAt(view, at, 20), start, end, loopStart: number(2), loopEnd: number(3), rate, root: root1 > 127 ? 60 : root1, cents: view.getInt8(at + 41), link: view.getUint16(at + 42, true), type };
  }

  const between = (set, id) => (set.has(id) ? [set.get(id) % 256, Math.floor(set.get(id) / 256)] : [0, 127]);
  const both = ([a, b], [c, d]) => [Math.max(a, c), Math.min(b, d)];

  const loudness = (quieter) => 10 ** ((-0.4 * clamp(quieter, [-1000, 1440])) / 200); // as the sound cards did

  // One part of a preset: a sample, for some keys and strengths. Or null when nothing plays it.
  function partOf(font, outer, inner, sample) {
    const keys = both(between(outer, KEYS), between(inner, KEYS)), strengths = both(between(outer, STRENGTHS), between(inner, STRENGTHS));
    if (keys[0] > keys[1] || strengths[0] > strengths[1]) return null;
    const value = (id) => (inner.has(id) ? signed(inner.get(id)) : USUALLY[id] || 0) + (outer.has(id) && !ONCE.has(id) ? signed(outer.get(id)) : 0);
    const moved = (place, [by, byMany]) => place + value(by) + 32768 * value(byMany);
    const start = clamp(moved(sample.start, START), [0, font.samples]), end = clamp(moved(sample.end, END), [0, font.samples]);
    if (start >= end) return null;
    const loop = [moved(sample.loopStart, LOOP_START) - start, moved(sample.loopEnd, LOOP_END) - start];
    const loops = value(LOOPS) % 2 === 1 && loop[0] >= 0 && loop[1] > loop[0] && loop[1] <= end - start;
    const given = value(ROOT), root1 = inner.has(ROOT) && given >= 0 && given <= 127 ? given : sample.root;
    // The other envelope can also move the pitch. There is none for that here, so it is where the envelope stays: some
    // fonts tune a sound down and let the envelope lift it up again.
    const stays = value(TO_PITCH) * (1 - clamp(value(OTHER.sustain), [0, 1000]) / 1000);
    const by = value(COARSE) * 100 + value(FINE) + stays; // cents from its own tuning
    return { keys, strengths, sample, start, end, loop: loops ? loop : null, root: root1, by, cents: by + sample.cents, scale: value(SCALE), pan: value(PAN), loudness: loudness(value(QUIETER)), isHeld: loops && value(VOLUME.sustain) < HELD, value };
  }

  function partsOf(font, index) {
    const out = [], known = new Map(), work = counter();
    for (const { target, set } of zonesIn(font, PRESET, index, INSTRUMENT, work)) {
      // Those without a sound that can be used are left out at once.
      if (!known.has(target)) known.set(target, zonesIn(font, INSTRUMENTS, target, SAMPLE, work).map((zone) => ({ set: zone.set, sample: sampleAt(font, zone.target) })).filter(({ sample }) => sample));
      const zones = known.get(target);
      work(zones.length);
      if (out.length + zones.length > MOST_ZONES) throw new Error('it has too many parts.');
      for (const zone of zones) {
        const part = partOf(font, set, zone.set, zone.sample);
        if (part) out.push(part);
      }
    }
    return out;
  }

  // Whether something in a preset is compressed.
  function hasPacked(font, index) {
    const work = counter(), { view, count } = font.tables.shdr, seen = new Set();
    for (const { target } of zonesIn(font, PRESET, index, INSTRUMENT, work)) {
      if (seen.has(target)) continue;
      seen.add(target);
      for (const zone of zonesIn(font, INSTRUMENTS, target, SAMPLE, work)) if (zone.target + 1 < count && isPacked(view.getUint16(zone.target * ROWS.shdr + 44, true))) return true;
    }
    return false;
  }

  // ---------- an instrument as a preset for a sampler

  const LEFT = 4, RIGHT = 2, FAR = 400; // the types of samples that belong together, and how far to a side others are (of 500)
  // Whether two parts are the two sides of one recording.
  const isPair = (a, b) => a !== b && a.sample.rate === b.sample.rate && a.root === b.root && a.cents === b.cents && a.scale === b.scale && !a.loop === !b.loop
    && ((a.sample.link === b.sample.index && b.sample.link === a.sample.index && a.sample.type + b.sample.type === LEFT + RIGHT && a.sample.type !== b.sample.type)
      || (Math.abs(a.pan) >= FAR && Math.abs(b.pan) >= FAR && a.pan * b.pan < 0));
  const isRight = ({ sample, pan }) => (sample.type === LEFT || sample.type === RIGHT ? sample.type === RIGHT : pan > 0);

  // How a part is in tune with its key, as far as the file says: 0, or 1 when it is octaves from it, or else 2.
  function outOfTune({ sample, root: root1, by, scale }, key) {
    const off = Math.abs(100 * (sample.root - root1) + by + (scale - 100) * (key - root1)), over = off % 1200;
    return off < 60 ? 0 : Math.min(over, 1200 - over) < 60 ? 1 : 2;
  }
  // The one to use of several that play at once. Of drums, which are tuned to anything, it is the loudest. Of an instrument it
  // is one of those that are nearly as loud as that: one in tune, since what is at another pitch is there to colour it. Then
  // one that goes on as long as the key is held, since a short one is there to begin it. And then the loudest of them.
  function best(parts, key, isKit) {
    const loudest = parts.reduce((most, part) => Math.max(most, part.loudness), 0);
    if (isKit) return parts.find((part) => part.loudness === loudest);
    const off = (part) => 2 * outOfTune(part, key) + (part.isHeld ? 0 : 1);
    return parts.filter((part) => part.loudness >= NEARLY * loudest).reduce((a, b) => (off(b) < off(a) || (off(b) === off(a) && b.loudness > a.loudness) ? b : a));
  }

  // What plays a key: one part, or two that are left and right, as a list. They are for a note of usual strength, or else
  // for the nearest one. (A sampler here plays one sound at a time for each key.)
  function playedBy(parts, key, isKit) {
    const there = parts.filter(({ keys }) => key >= keys[0] && key <= keys[1]), off = ({ strengths: [low, high] }) => Math.max(0, low - USUAL_STRENGTH, USUAL_STRENGTH - high);
    if (!there.length) return [];
    const nearest = there.reduce((least, part) => Math.min(least, off(part)), Infinity), here = there.filter((part) => off(part) === nearest);
    const first = best(here, key, isKit), second = here.find((part) => isPair(first, part));
    return !second ? [first] : isRight(first) ? [second, first] : [first, second];
  }

  // Which note a key's sound is played as it is: { root, tune }. With another scale than 100 each key has its own.
  function tuned({ root: root1, cents, scale }, key) {
    const exact = scale === 100 ? root1 - cents / 100 : key - ((key - root1) * scale + cents) / 100;
    const whole = clamp(Math.round(exact), RANGES.zone.root);
    return { root: whole, tune: clamp((whole - exact) * 100, RANGES.zone.tune) };
  }

  const seconds = (timecents) => 2 ** (timecents / 1200);
  // An envelope as Wave has it. A fall is 100 dB in the time it says there, and 40 dB here. Its sustain is how far it falls
  // (tenths of a dB, or of a percent in the other envelope). There is no hold here, so it is a part of the decay.
  function envelope(value, ids, { attack, decay, release }, isVolume) {
    const time = (id) => seconds(value(id)), far = clamp(value(ids.sustain), [0, 1000]), sustain = isVolume ? (far >= 1000 ? 0 : 10 ** (-far / 200)) : 1 - far / 1000;
    const fall = isVolume ? (sustain ? far / 1000 : 0.4) : 1 - sustain, quick = (x, range) => (x < 0.002 ? 0 : clamp(x, range));
    return {
      attack: quick(time(ids.attack), attack), sustain, release: quick(time(ids.release) * (isVolume ? 0.4 : 1), release),
      decay: quick((value(ids.hold) > -12000 ? time(ids.hold) : 0) + time(ids.decay) * fall, decay),
    };
  }

  // A filter's cutoff (Hz, from cents above 8.176 Hz), and its resonance from dB above none.
  // Each drum of a kit has its own, and a sampler has one for all keys, so a kit has none.
  function filterOf(value, isKit) {
    const { cutoff, resonance, envelope: reach } = RANGES.sampler.filter, hz = 8.176 * seconds(value(CUTOFF)), by = value(TO_CUTOFF) / 1200;
    const isOpen = isKit || (hz >= 0.95 * cutoff[1] && by >= 0);
    return {
      type: 'low', cutoff: isOpen ? cutoff[1] : clamp(hz, cutoff), keyTrack: 0, envelope: isOpen ? 0 : clamp(by, reach),
      resonance: isOpen ? 0 : clamp((2 - Math.SQRT2 / 10 ** (clamp(value(RESONANCE), [0, 960]) / 200)) / 1.96, resonance),
    };
  }

  const plain = (name) => name.replace(/[ _-]*(\((L|R)\)|[ _-](L|R))$/, '').trim();

  // One of the font's presets as a preset for a sampler, whose sounds are numbered from 1, and the sounds: { instrument,
  // sounds: [{ name, rate, length (samples), sides: where they start (samples in the file), one or two }] }.
  function instrument(font, index) {
    const preset = font.presets.find((one) => one.index === index), isKit = !!preset && preset.bank === DRUMS, parts = preset ? partsOf(font, index) : [], runs = [];
    for (let key = 0; key <= 127; key++) {
      const played = playedBy(parts, key, isKit), last = runs[runs.length - 1];
      if (last && last.high === key - 1 && played.length && played[0].scale === 100 && last.played.length === played.length && played.every((part, i) => part === last.played[i])) last.high = key;
      else if (played.length) runs.push({ low: key, high: key, played });
    }
    if (!runs.length) throw new Error(preset && hasPacked(font, index) ? COMPRESSED : 'there is nothing in it that Wave can play.');
    if (runs.length > MOST.zones) throw new Error('it has ' + runs.length + ' parts, and a sampler can have ' + MOST.zones + ' sounds.');
    const sounds = [], numbers = new Map(), loudest = Math.max(...runs.map(({ played }) => played[0].loudness));
    const zones = runs.map(({ low, high, played }) => {
      const [first] = played, which = JSON.stringify(played.map(({ start, end }) => [start, end])), length = Math.min(...played.map(({ start, end }) => end - start));
      if (!numbers.has(which)) {
        numbers.set(which, sounds.length + 1);
        const name = played.length > 1 ? plain(first.sample.name) : first.sample.name;
        sounds.push({ name: (name || preset.name + ' ' + (sounds.length + 1)) + '.wav', rate: first.sample.rate, length, sides: played.map(({ start }) => start) });
      }
      const loop = first.loop && first.loop[1] <= length ? first.loop : null;
      return { sound: numbers.get(which), low, high, ...tuned(first, low), level: first.loudness / loudest, loop: loop ? { on: true, start: loop[0], end: loop[1], fade: 0 } : { on: false } };
    });
    // Many sounds can be the same part of the file, begun at other places, and each is one of its own here.
    if (sounds.reduce((sum, one) => sum + one.length * one.sides.length, 0) > Math.max(FEW, 2 * font.samples)) throw new Error('its sounds overlap too much.');
    // The rest is the same for all the keys in a sampler: as it is at the middle C, or at the key nearest to it.
    const near = runs.reduce((best, run) => (Math.max(0, run.low - 60, 60 - run.high) < Math.max(0, best.low - 60, 60 - best.high) ? run : best)), { value } = near.played[0];
    const ranges = RANGES.sampler, whole = isKit && zones.every(({ loop }) => !loop.on);
    const sampler = { whole, zones, filter: filterOf(value, isKit), volumeEnvelope: envelope(value, VOLUME, ranges.volumeEnvelope, true), filterEnvelope: envelope(value, OTHER, ranges.filterEnvelope, false) };
    return { instrument: { ...readInstrument('sampler', { sampler }), effects: [] }, sounds };
  }

  // One of its sounds, as { sr, chs }.
  async function soundOf(font, read, { rate, length, sides }) {
    const chs = [];
    for (const side of sides) {
      const ch = new Float32Array(length);
      for (let at = 0; at < length; at += PIECE / 2) {
        const count = Math.min(PIECE / 2, length - at), view = await look(read, font.smpl.at + font.smpl.length, font.smpl.at + 2 * (side + at), 2 * count);
        for (let i = 0; i < count; i++) {
          const sample = view.getInt16(2 * i, true);
          ch[at + i] = sample / (sample < 0 ? 32768 : 32767); // as a WAV is read, so that each one stays as it is (wav.js)
        }
      }
      chs.push(ch);
    }
    return { sr: rate, chs };
  }

  const bytesOf = ({ length, sides }) => 4 * length * sides.length; // that a sound needs when it is open

  const api = { DRUMS, PIECE, MOST_TABLES, open, instrument, soundOf, bytesOf };
  root.WaveSoundFont = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
