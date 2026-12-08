// SoundFonts (.sf2), as rules: which instruments a file has, and one of them as a preset for a sampler (presets.js) with the
// sounds it needs, or a drum kit as a kit for a drum track. The file can be very large, so it is read in parts: `read(from, length)` gives some of its bytes.
// Only the tables are read to open it, and then only the sounds of the instrument one chooses. No browser APIs.
//
// The format: the file has presets (what one chooses), which are made of instruments, which are made of samples. Each
// step has zones with settings, and the first zone can have what the others begin with. A preset's settings are added
// to its instruments'.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const { MOST, RANGES } = need('EngineSong', './engine/song.js');
  const { withLayers, percents } = need('EngineSampler', './engine/sampler.js');
  const { readInstrument, LONGEST_NAME } = need('WaveSong', './song.js');
  const { ofBytes } = need('WaveFingerprint', './fingerprint.js');
  const { drumName } = need('WaveKit', './kit.js');
  const { USUAL } = need('WaveNotes', './notes.js');

  const MOST_TABLES = 32 * 1024 * 1024; // bytes
  const MOST_PRESETS = 2000, MOST_CHUNKS = 100, MOST_SETTINGS = 200; // of a file, of a list, and of a zone
  const MOST_ZONES = 20000; // that one preset is made of
  const MOST_WORK = 1000000; // zones and settings that are read for a preset, and pairs of them that are tried, also those that nothing plays
  const FEW = 20000000; // samples that the sounds of an instrument may always have. With more, they are at most twice as many as in the file
  const PIECE = 16 * 1024 * 1024; // bytes that are read at a time
  const RATES = [4000, 192000]; // of a sample

  // Which setting is which, by its number in the file, and what it is when there is none.
  const PAN = 17, INSTRUMENT = 41, KEYS = 43, STRENGTHS = 44, LOOPS = 54, SAMPLE = 53, ROOT = 58, EXCLUSIVE = 57; // the last: drums that stop each other
  const START = [0, 4], END = [1, 12], LOOP_START = [2, 45], LOOP_END = [3, 50]; // samples, and 32768 of them
  const COARSE = 51, FINE = 52, SCALE = 56, QUIETER = 48; // semitones, cents, cents for each key, and tenths of a dB
  const CUTOFF = 8, RESONANCE = 9, TO_CUTOFF = 11, TO_PITCH = 7; // the last two: how much the other envelope moves them (cents)
  const VOLUME = { attack: 34, hold: 35, decay: 36, sustain: 37, release: 38 }, OTHER = { attack: 26, hold: 27, decay: 28, sustain: 29, release: 30 };
  const USUALLY = { [SCALE]: 100, [CUTOFF]: 13500 };
  for (const { attack, hold, decay, release } of [VOLUME, OTHER]) for (const id of [attack, hold, decay, release]) USUALLY[id] = -12000;
  const ONCE = new Set([INSTRUMENT, KEYS, STRENGTHS, LOOPS, SAMPLE, ROOT, EXCLUSIVE, ...START, ...END, ...LOOP_START, ...LOOP_END]); // those a preset does not add to

  const USUAL_STRENGTH = 100; // of 127: the velocity of a usual note (USUAL), whose zones a drum kit uses
  const NEARLY = 10 ** (-6 / 20); // how loud one must be, beside the loudest, to be used before it
  const HELD = 400; // tenths of a dB: what falls further than this while a key is held is only a beginning
  const DRUMS = 128; // the bank that drum kits are in
  const NOT_GM = [48, 56]; // the kits whose keys are not General MIDI's drums, as in GS: the orchestra's (timpani) and the effects'
  // A drum is not let go when its note ends, as in the GS kits, so it rings as long as its volume lets it.
  const FADES = 400; // tenths of a dB: a drum whose volume falls this far fades by itself
  const HOLDS = 1; // s that a drum which never fades, and goes round, is held before it is let go
  const LONGEST = 10; // s that a sound which goes round is played out to, at most
  const SHORTEST = LONGEST / 8; // when a kit's drums are too long together, half as long, and so on to this
  const TAIL = 1.5; // times the time that a fall of 40 dB takes: then it has fallen 60 dB, and its sound can end
  const SOFT = 0.01; // s at the end of a sound that is played out, where it falls to nothing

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
    const work = (count) => {
      left -= count;
      if (left < 0) throw new Error('it has too many parts.');
    };
    work.fits = (count) => count <= left; // whether that much more can be done
    return work;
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
    const by = value(COARSE) * 100 + value(FINE) + stays; // cents from its own tuning, to which the sample's own correction is added
    return { keys, strengths, sample, start, end, loop: loops ? loop : null, root: root1, cents: by + sample.cents, scale: value(SCALE), pan: value(PAN), loudness: loudness(value(QUIETER)), isHeld: loops && value(VOLUME.sustain) < HELD, value };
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

  // ---------- an instrument as a preset for a sampler, and what a drum kit has in common with one

  const LEFT = 4, RIGHT = 2, FAR = 400; // the types of samples that belong together, and how far to a side others are (of 500)
  // Whether two parts are the two sides of one recording.
  const isPair = (a, b) => a !== b && a.sample.rate === b.sample.rate && a.root === b.root && a.cents === b.cents && a.scale === b.scale && !a.loop === !b.loop
    && ((a.sample.link === b.sample.index && b.sample.link === a.sample.index && a.sample.type + b.sample.type === LEFT + RIGHT && a.sample.type !== b.sample.type)
      || (Math.abs(a.pan) >= FAR && Math.abs(b.pan) >= FAR && a.pan * b.pan < 0));
  const isRight = ({ sample, pan }) => (sample.type === LEFT || sample.type === RIGHT ? sample.type === RIGHT : pan > 0);

  // How a part is in tune with its key, as far as the file says: 0, or 1 when it is octaves from it, or else 2.
  function outOfTune({ sample, root: root1, cents, scale }, key) {
    const off = Math.abs(100 * (sample.root - root1) + cents + (scale - 100) * (key - root1)), over = off % 1200;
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

  // What plays a key: one part, or two that are left and right, as a list. They are for a note of this velocity (a usual one's
  // when none is given), or else for the nearest one. (A sampler here plays one sound at a time for each key and strength.)
  function playedBy(parts, key, isKit, velocity = USUAL_STRENGTH) {
    const there = parts.filter(({ keys }) => key >= keys[0] && key <= keys[1]), off = offFrom(velocity);
    if (!there.length) return [];
    const nearest = there.reduce((least, part) => Math.min(least, off(part)), Infinity), here = there.filter((part) => off(part) === nearest);
    const first = best(here, key, isKit), second = here.find((part) => isPair(first, part));
    return !second ? [first] : isRight(first) ? [second, first] : [first, second];
  }
  // How far a part's velocities are from one: 0 when it plays it.
  const offFrom = (velocity) => ({ strengths: [low, high] }) => Math.max(0, low - velocity, velocity - high);

  // ---------- layers of strength (Kajiba's docs/wave-layers.md), of a SoundFont's instrument and of an SFZ (sfz.js)

  // A file's velocity (0 to 127) as a note's strength (0 to 1): a usual note (USUAL, 80 %) has the usual velocity, and it is even
  // on each side of that. So an instrument plays a usual note as it did before it had layers.
  const strengthOf = (velocity) => (velocity <= USUAL_STRENGTH ? (USUAL * velocity) / USUAL_STRENGTH : USUAL + ((1 - USUAL) * (velocity - USUAL_STRENGTH)) / (127 - USUAL_STRENGTH));

  // The ranges of velocities that parts play, each once, as [[low, high]]. (A velocity in a file is a byte.)
  const rangesOf = (parts) => [...new Map(parts.map(({ strengths: [low, high] }) => [low * 256 + high, [low, high]])).values()];

  // The velocities where what plays a key can change, of its parts' ranges (rangesOf): where the velocities of a part begin and end,
  // and half way between two that do not meet, where the nearer of them changes (playedBy). From 1: a velocity of 0 is no note.
  function velocitiesOf(ranges, work) {
    const out = new Set([1]);
    work(ranges.length * ranges.length);
    for (const [low, high] of ranges) {
      out.add(low).add(high + 1);
      for (const [other] of ranges) if (other > high) out.add(Math.ceil((high + other) / 2)).add(Math.floor((high + other) / 2) + 1);
    }
    return [...out].filter((velocity) => velocity >= 1 && velocity <= 127).sort((a, b) => a - b);
  }

  // Keys next to each other that play the same (`same`), when it plays them at their own pitch (`even`): [{ low, high, played }].
  function runsOf(played, { same, even }) {
    const runs = [];
    played.forEach((one, key) => {
      const last = runs[runs.length - 1];
      if (last && one && last.high === key - 1 && even(one) && same(one, last.played)) last.high = key;
      else if (one) runs.push({ low: key, high: key, played: one });
    });
    return runs;
  }

  // An instrument's layers: from each velocity where what some key plays changes, a layer, as the runs of keys it has (runsOf),
  // and the strength it goes up to (`to`), from the softest. `play(there, key, velocity)` gives what plays a key, of the parts that
  // are on it (`there`), or null. Gives { layers, usual (the one a usual note plays), left: { soft, hard } (how many had no room, of
  // the softest and of the hardest) }.
  // - A layer that no strength would play, once its top is a whole percent, is left out; the one a usual note plays never is.
  // - When they have more zones together than a sampler has room for, the one farthest from the usual one goes, and the one beside
  //   it plays its strength, until there is room. (One has at most one for each key.)
  // - Each velocity after the first looks at every part on every key. One that has more of them than can be looked at is read as
  //   a usual note plays it, as it was before there were layers, and not refused (`left.all`).
  function layered(parts, rule) {
    const work = counter(), there = Array.from({ length: 128 }, (_, key) => parts.filter(({ keys }) => key >= keys[0] && key <= keys[1]));
    const all = there.reduce((sum, on) => sum + on.length, 0), found = [], velocities = velocitiesOf(rangesOf(parts), work);
    const left = { soft: 0, hard: 0, all: !work.fits((velocities.length - 1) * all) };
    for (const [i, velocity] of (left.all ? [USUAL_STRENGTH] : velocities).entries()) {
      if (i) work(all); // the first is what every instrument costs, as it did with one layer (at most MOST_ZONES for each key)
      const played = there.map((on, key) => (on.length ? rule.play(on, key, velocity) : null)), last = found[found.length - 1];
      if (last && played.every((one, key) => one === last.played[key] || (one && last.played[key] && rule.same(one, last.played[key])))) continue;
      if (last) last.top = velocity - 1;
      found.push({ top: 127, played });
    }
    let layers = byStrength(found, (played) => ({ runs: runsOf(played, rule) }));
    const usualOf = () => layers.findIndex(({ to }) => to >= USUAL);
    while (layers.reduce((sum, { runs }) => sum + runs.length, 0) > MOST.zones) {
      const far = farthest(layers);
      left[far ? 'hard' : 'soft']++;
      layers = lastIsAll(layers.filter((_, i) => i !== far));
    }
    return { layers, usual: layers[usualOf()], left };
  }

  // Layers from what plays from each velocity where that changes ([{ top (velocity), played }], from the softest), each as
  // { to, ...made(played) }. One that no strength would play, once its top is a whole percent, is left out; the one a usual note
  // plays never is. The hardest goes up to 100 %. (Of an instrument above, and of a drum in a kit.)
  function byStrength(found, made) {
    const layers = [];
    for (const { top, played } of found) {
      const to = Math.min(percents(top < USUAL_STRENGTH ? USUAL - 0.01 : 0.99), percents(strengthOf(top + 0.5)));
      if (!layers.length || to > layers[layers.length - 1].to) layers.push({ to, ...made(played) });
    }
    return lastIsAll(layers);
  }
  const lastIsAll = (list) => list.map((one, i) => (i === list.length - 1 ? { ...one, to: 1 } : one));
  // Of layers that have no room, the one farthest from the one a usual note plays: the softest or the hardest.
  function farthest(layers) {
    const usual = layers.findIndex(({ to }) => to >= USUAL);
    return usual >= layers.length - 1 - usual ? 0 : layers.length - 1;
  }

  // What is said when some of an instrument's layers had no room (`left` from layered(), or from kit() when `isKit`), or ''.
  function leftSaid({ soft, hard, all }, isKit = false) {
    if (all) return isKit ? 'It has more layers than Wave can read, so some of its drums play the sound of a usual hit at every strength' : 'It has more layers than Wave can read, so every note plays the sounds of a usual one';
    const its = isKit
      ? (n, which) => (n === 1 ? 'the ' + which + ' layer of a drum' : n + ' of the ' + which + ' layers of its drums')
      : (n, which) => (n === 1 ? 'its ' + which + ' layer' : 'its ' + n + ' ' + which + ' layers');
    const said = [soft && its(soft, 'softest'), hard && its(hard, 'hardest')].filter(Boolean);
    return said.length ? (isKit ? 'A kit' : 'A sampler') + ' has room for ' + MOST.zones + ' sounds, so ' + said.join(' and ') + (soft + hard === 1 ? ' was' : ' were') + ' left out' : '';
  }

  // Which note a key's sound is played as it is: { root, tune }. With another scale than 100 each key has its own. (Also for
  // the regions of an SFZ instrument, sfz.js.)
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
  const cutoffOf = (value) => 8.176 * seconds(value(CUTOFF));
  const resonanceOf = (value, range) => clamp((2 - Math.SQRT2 / 10 ** (clamp(value(RESONANCE), [0, 960]) / 200)) / 1.96, range);
  // A sampler's, which is the same for all its keys, and has the other envelope.
  function filterOf(value) {
    const { cutoff, resonance, envelope: reach } = RANGES.sampler.filter, hz = cutoffOf(value), by = value(TO_CUTOFF) / 1200, isOpen = hz >= 0.95 * cutoff[1] && by >= 0;
    return { type: 'low', cutoff: isOpen ? cutoff[1] : clamp(hz, cutoff), keyTrack: 0, envelope: isOpen ? 0 : clamp(by, reach), resonance: isOpen ? 0 : resonanceOf(value, resonance) };
  }
  // A drum's own, which has no envelope.
  function drumFilter(value) {
    const { cutoff, resonance } = RANGES.pad.filter, hz = cutoffOf(value), isOpen = hz >= 0.95 * cutoff[1];
    return { type: 'low', cutoff: isOpen ? cutoff[1] : clamp(hz, cutoff), resonance: isOpen ? 0 : resonanceOf(value, resonance) };
  }

  const plain = (name) => name.replace(/[ _-]*(\((L|R)\)|[ _-](L|R))$/, '').trim();
  const nameOf = (played) => (played.length > 1 ? plain(played[0].sample.name) : played[0].sample.name);
  const lengthOf = (played) => Math.min(...played.map(({ start, end }) => end - start));

  // The sounds of a preset, numbered from 1 as they are first asked for: number(played, length, loop) gives the one that plays
  // these parts, as long as the longest that has been asked for, and `sounds` has them (instrument() says how they are).
  function soundList(preset) {
    const sounds = [], numbers = new Map();
    function number(played, length, loop = null) {
      const which = JSON.stringify([played.map(({ start, end }) => [start, end]), loop]);
      if (!numbers.has(which)) {
        numbers.set(which, sounds.length + 1);
        const [first] = played;
        sounds.push({ name: (nameOf(played) || preset.name + ' ' + (sounds.length + 1)) + '.wav', rate: first.sample.rate, length, sides: played.map(({ start }) => start), ...(loop ? { loop } : {}) });
      }
      const sound = sounds[numbers.get(which) - 1];
      sound.length = Math.max(sound.length, length);
      return numbers.get(which);
    }
    return { sounds, number };
  }

  // Many sounds can be the same part of the file, begun at other places, and each is one of its own here.
  const fits = (font, sounds) => sounds.reduce((sum, one) => sum + one.length * one.sides.length, 0) <= Math.max(FEW, 2 * font.samples);
  function checked(font, sounds, why) {
    if (!fits(font, sounds)) throw new Error(why);
    return sounds;
  }

  // One of the font's instruments as a preset for a sampler, whose sounds are numbered from 1, and the sounds: { instrument,
  // sounds: [{ name, rate, length (samples), sides: where they start (samples in the file), one or two, and in a drum kit's
  // `loop`: [start, end], when it goes round and is played out to its length }] }.
  // Parts that play the same recording, as Wave keeps it: from the same places in the file, at the same rate, and going round at the
  // same place (soundList() numbers a sound by them).
  const sameRecording = (a, b) => a.length === b.length && a.every((part, i) => part.start === b[i].start && part.end === b[i].end && part.sample.rate === b[i].sample.rate && String(part.loop) === String(b[i].loop));
  // In a sampler, parts play the same when they play the same recording at the same pitch and level: the rest of a sampler (its
  // filter, envelopes and pan) is the same for all its zones, so parts that differ only in that are one zone, and one layer (UX
  // review 2026-12-07-4, M3).
  const IN_A_SOUNDFONT = {
    play: (there, key, velocity) => { const played = playedBy(there, key, false, velocity); return played.length ? played : null; },
    same: (a, b) => sameRecording(a, b) && ['root', 'cents', 'scale', 'loudness'].every((what) => a[0][what] === b[0][what]),
    even: (played) => played[0].scale === 100,
  };

  // The rest of a sampler is the same for all its keys and layers: as it is in the layer a usual note plays, at the middle C or
  // the key nearest to it. Gives that run of keys. (Also for an SFZ, sfz.js.)
  const nearMiddleC = (runs) => runs.reduce((best, run) => (Math.max(0, run.low - 60, 60 - run.high) < Math.max(0, best.low - 60, 60 - best.high) ? run : best));

  function instrument(font, index) {
    const preset = font.presets.find((one) => one.index === index), parts = preset ? partsOf(font, index) : [];
    const { layers, usual, left } = layered(parts, IN_A_SOUNDFONT);
    if (!usual.runs.length) throw new Error(preset && hasPacked(font, index) ? COMPRESSED : 'there is nothing in it that Wave can play.');
    // Each as loud as the file says, beside the loudest that a usual note plays. (A zone's level is at most 1, readInstrument, so
    // one in a harder layer that is louder still is as loud as that.)
    const { sounds, number } = soundList(preset), loudest = Math.max(...usual.runs.map(({ played }) => played[0].loudness));
    const zonesOf = (runs) => runs.map(({ low, high, played }) => {
      const [first] = played, length = lengthOf(played), loop = first.loop && first.loop[1] <= length ? first.loop : null;
      return { sound: number(played, length), low, high, ...tuned(first, low), level: first.loudness / loudest, loop: loop ? { on: true, start: loop[0], end: loop[1], fade: 0 } : { on: false } };
    });
    const made = layers.map(({ to, runs }) => ({ to, zones: zonesOf(runs) }));
    checked(font, sounds, 'its sounds overlap too much.');
    const { value } = nearMiddleC(usual.runs).played[0], ranges = RANGES.sampler;
    const sampler = withLayers({ filter: filterOf(value), volumeEnvelope: envelope(value, VOLUME, ranges.volumeEnvelope, true), filterEnvelope: envelope(value, OTHER, ranges.filterEnvelope, false) }, made);
    return { instrument: { ...readInstrument('sampler', { sampler }), effects: [] }, sounds, layersLeft: left };
  }

  // ---------- a drum kit as a kit for a drum track

  // How a drum's volume goes, as a drum has it: { attack, hold, decay }. One that fades by itself falls as fast as the file
  // says (100 dB there is 40 dB here). One that does not plays to its end, as loud as it is for as long as a drum can hold, or
  // when it goes round, is held for a while and let go.
  function shapeOf({ value, loop }) {
    const ranges = RANGES.pad.envelope, time = (id) => seconds(value(id)), quick = (x, range) => (x < 0.002 ? 0 : clamp(x, range));
    const attack = quick(time(VOLUME.attack), ranges.attack), hold = value(VOLUME.hold) > -12000 ? time(VOLUME.hold) : 0;
    if (clamp(value(VOLUME.sustain), [0, 1000]) >= FADES) return { attack, hold: quick(hold, ranges.hold), decay: quick(0.4 * time(VOLUME.decay), ranges.decay) };
    if (!loop) return { attack, hold: ranges.hold[1], decay: ranges.decay[1] };
    return { attack, hold: quick(hold + HOLDS, ranges.hold), decay: quick(0.4 * time(VOLUME.release), ranges.decay) };
  }

  // The names, each once: the second with a name gets 2 after it, and so on.
  function unique(names) {
    const taken = new Set();
    return names.map((name) => {
      let out = name;
      for (let n = 2; taken.has(out.toLowerCase()); n++) out = name + ' ' + n;
      taken.add(out.toLowerCase());
      return out;
    });
  }

  // One of the font's drum kits as a kit for a drum track, with a drum for each key that plays something, in their order, and
  // its sounds numbered from 1: { instrument, sounds (as instrument() has them), left (the names of the drums there is no room for),
  // layersLeft (as instrument() has it) }.
  // - Where the file has other recordings for soft and hard hits, they are the drum's layers (Kajiba's docs/wave-layers.md). The rest of
  //   the drum (its pitch, level, pan, filter, envelope and group) is as a usual hit (100 of 127) has it, in every layer.
  // - A kit has room for 512 sounds in all its drums' layers: while they are more, the drum with the most loses the one farthest from
  //   the one a usual hit plays.
  function kit(font, index) {
    const preset = font.presets.find((one) => one.index === index), parts = preset ? partsOf(font, index) : [], drums = [], work = counter();
    const left = { soft: 0, hard: 0, all: false };
    for (let key = 0; key <= 127; key++) {
      const there = parts.filter(({ keys }) => key >= keys[0] && key <= keys[1]);
      if (there.length) drums.push({ key, there, played: playedBy(there, key, true) });
    }
    if (!drums.length) throw new Error(preset && hasPacked(font, index) ? COMPRESSED : 'there is nothing in it that Wave can play.');
    // Only the drums there is room for are looked at for layers (code review 2026-12-07-5, note 1).
    const kept = drums.slice(0, MOST.pads).map((drum) => ({ ...drum, layers: drumLayers(drum, work, left) }));
    while (kept.reduce((sum, { layers }) => sum + layers.length, 0) > MOST.zones) {
      const most = kept.reduce((a, b) => (b.layers.length > a.layers.length ? b : a)), far = farthest(most.layers);
      left[far ? 'hard' : 'soft']++;
      most.layers = most.layers.filter((_, i) => i !== far); // (when it is the hardest, the one below it goes up to 100 % once it is read)
    }
    const gm = !NOT_GM.includes(preset.program);
    const names = unique(drums.map(({ key, played }) => { const name = nameOf(played) || preset.name; return gm ? drumName(name, key) : name; }));
    const loudest = Math.max(...drums.map(({ played }) => played[0].loudness)), { pad } = RANGES;
    const loopOf = (played) => { const [first] = played; return first.loop && first.loop[1] <= lengthOf(played) ? first.loop : null; };
    // The drums and their sounds, when what goes round is played out to at most `longest` seconds.
    function padsOf(longest) {
      const { sounds, number } = soundList(preset), groups = new Map();
      const pads = kept.map(({ key, played, layers }, i) => {
        const [first] = played, envelope = shapeOf({ value: first.value, loop: loopOf(played) });
        // What goes round is played out until it has fallen 60 dB.
        const clipOf = (one) => {
          const loop = loopOf(one), rate = one[0].sample.rate, out = loop ? Math.max(loop[1], Math.min(Math.round((envelope.attack + envelope.hold + TAIL * envelope.decay) * rate), Math.round(longest * rate))) : lengthOf(one);
          return { sound: number(one, out, loop), start: 0, end: 0, reverse: false };
        };
        const group = first.value(EXCLUSIVE);
        if (group && !groups.has(group) && groups.size < pad.choke[1]) groups.set(group, groups.size + 1);
        return {
          name: names[i], source: 'sound', ...(layers.length > 1 ? { layers: layers.map(({ to, played: one }) => ({ to, clip: clipOf(one) })) } : { clip: clipOf(played) }), choke: groups.get(group) || 0,
          tune: clamp(((key - first.root) * first.scale + first.cents) / 100, pad.tune), volume: clamp(20 * Math.log10(first.loudness / loudest), pad.volume),
          pan: played.length > 1 ? 0 : clamp(first.pan / 500, pad.pan), filter: drumFilter(first.value), envelope,
        };
      });
      return { pads, sounds };
    }
    let made = padsOf(LONGEST);
    for (let longest = LONGEST / 2; !fits(font, made.sounds) && longest >= SHORTEST; longest /= 2) made = padsOf(longest);
    const { pads, sounds } = made;
    checked(font, sounds, 'its drums are too long together.');
    return { instrument: { ...readInstrument('drums', { drums: { tune: 0, pads } }), effects: [] }, sounds, left: names.slice(MOST.pads), layersLeft: left };
  }

  // A drum's layers: what its key plays (of the parts that are on it, `there`) from each velocity where that changes, as an instrument's
  // are found (layered()), as [{ to, played }]. With more than can be looked at, there is one, of what a usual hit plays (`played`, as
  // the kit has it without layers; `left.all`). Each look at its parts is counted, the first too (security review 2026-12-07-5, note 2).
  function drumLayers({ there, key, played: usually }, work, left) {
    const usual = () => { left.all = true; return [{ to: 1, played: usually }]; };
    if (!work.fits(there.length)) return usual();
    work(there.length);
    const ranges = rangesOf(there);
    if (!work.fits(ranges.length * ranges.length)) return usual(); // velocitiesOf() would refuse what opened before there were layers
    const velocities = velocitiesOf(ranges, work);
    if (!work.fits(velocities.length * there.length)) return usual();
    const found = [];
    for (const velocity of velocities) {
      work(there.length);
      const played = playedBy(there, key, true, velocity), last = found[found.length - 1];
      if (last && sameRecording(played, last.played)) continue; // a drum's layer keeps only its recording: the rest is a usual hit's (M3)
      if (last) last.top = velocity - 1;
      found.push({ top: 127, played });
    }
    return byStrength(found, (played) => ({ played }));
  }

  // One of its sounds, as { sr, chs }. One that goes round is played out, and falls to nothing at its end.
  async function soundOf(font, read, { rate, length, sides, loop }) {
    const chs = [], have = loop ? Math.min(length, loop[1]) : length, soft = loop ? Math.min(length, Math.round(SOFT * rate)) : 0;
    for (const side of sides) {
      const ch = new Float32Array(length);
      for (let at = 0; at < have; at += PIECE / 2) {
        const count = Math.min(PIECE / 2, have - at), view = await look(read, font.smpl.at + font.smpl.length, font.smpl.at + 2 * (side + at), 2 * count);
        for (let i = 0; i < count; i++) {
          const sample = view.getInt16(2 * i, true);
          ch[at + i] = sample / (sample < 0 ? 32768 : 32767); // as a WAV is read, so that each one stays as it is (wav.js)
        }
      }
      if (loop) {
        for (let i = have; i < length; i++) ch[i] = ch[loop[0] + ((i - loop[0]) % (loop[1] - loop[0]))];
        for (let i = 0; i < soft; i++) ch[length - 1 - i] *= i / soft;
      }
      chs.push(ch);
    }
    return { sr: rate, chs };
  }

  const bytesOf = ({ length, sides }) => 4 * length * sides.length; // that a sound needs when it is open

  const api = { DRUMS, PIECE, MOST_TABLES, open, instrument, kit, soundOf, bytesOf, tuned, strengthOf, offFrom, layered, leftSaid, nearMiddleC };
  root.WaveSoundFont = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
