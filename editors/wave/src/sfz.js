// SFZ instruments, as rules: what a .sfz file says, and one as a preset for a sampler (presets.js) with the WAV files it needs,
// as a SoundFont's instrument is (soundfont.js). A folder of them is opened as a SoundFont is: each .sfz is an instrument. No
// browser APIs.
//
// The format: text with headers (<control>, <global>, <master>, <group>, <region>) and settings after them (name=value). A
// region is a recording for some keys and strengths, and has what the headers above it say, unless it says otherwise.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const { RANGES, MOST } = need('EngineSong', './engine/song.js');
  const { readInstrument, LONGEST_NAME } = need('WaveSong', './song.js');
  const { ofText } = need('WaveFingerprint', './fingerprint.js');
  const { tuned, offFrom, layered, nearMiddleC } = need('WaveSoundFont', './soundfont.js');
  const { withLayers } = need('EngineSampler', './engine/sampler.js');

  const MOST_TEXT = 4 * 1024 * 1024; // bytes of a .sfz that are read
  const MOST_READ = 64 * 1024 * 1024; // bytes of all the .sfz in a folder that are read, also those that are left out
  const MOST_FILES = 2000; // .sfz in a folder that are read
  const MOST_REGIONS = 20000; // of a file
  const MOST_SETTINGS = 200; // of a header or a region, of its own
  const LEVELS = ['control', 'global', 'master', 'group']; // the headers that what comes after has, in order
  const NOTES = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };

  const clamp = (x, [lowest, highest]) => Math.min(highest, Math.max(lowest, x));
  const isSfz = (name) => /\.sfz$/i.test(name);

  // ---------- reading a file

  // A key, as a number or a note (c4 is 60, c#4 and db4 are 61), or NaN.
  function keyOf(value) {
    if (/^\d+$/.test(value)) return Number(value);
    const note = /^([a-g])(#|b)?(-?\d+)$/i.exec(value);
    return note ? NOTES[note[1].toLowerCase()] + (note[2] === '#' ? 1 : note[2] ? -1 : 0) + 12 * (Number(note[3]) + 1) : NaN;
  }

  // A region's settings, read as a Map is (get, has, and its entries): its own, and then what the headers above it say, the
  // nearest first. What the headers say is not copied into each region, so a file costs what its text is, however many it has.
  class Settings {
    constructor(own, above) {
      this.own = own;
      this.above = above;
    }

    has(name) {
      return this.own.has(name) || this.above.some((head) => head.has(name));
    }

    get(name) {
      if (this.own.has(name)) return this.own.get(name);
      const head = this.above.find((one) => one.has(name));
      return head && head.get(name);
    }

    * [Symbol.iterator]() {
      yield* new Map([...[...this.above].reverse().flatMap((head) => [...head]), ...this.own]);
    }
  }

  // What a .sfz says, in order: [header] or [null, name, value], without its comments. A value goes on to the next header or
  // setting, or to the end of the line (a file name can have spaces). Each character is looked at a few times at most, however
  // the text is made: expressions that looked ahead from each character took hours for 4 MB (security review 2026-12-05).
  function* tokens(text) {
    const plain = text.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, ' ').replace(/\/\/[^\r\n]*/g, '').replace(/^[ \t]*#[^\r\n]*/gm, '');
    const start = /<(\w+)>|(?<=^|\s|<\w+>)([A-Za-z0-9_]+)=/gm, newline = /[\r\n]/g;
    let setting = null, lineEnd = -1;
    const value = (to) => plain.slice(setting.from, Math.min(to, lineEnd)).trim();
    for (const found of plain.matchAll(start)) {
      if (setting) yield [null, setting.name, value(found.index)];
      setting = null;
      if (found[1]) {
        yield [found[1]];
        continue;
      }
      const from = found.index + found[0].length;
      if (from > lineEnd) {
        newline.lastIndex = from;
        lineEnd = newline.exec(plain) ? newline.lastIndex - 1 : plain.length;
      }
      setting = { name: found[2], from };
    }
    if (setting) yield [null, setting.name, value(plain.length)];
  }

  // A file's regions, each its settings (a Settings), and whether it has key switches (one key changes what the others play).
  // Throws a sentence when there are too many.
  function parse(text) {
    const heads = Object.fromEntries(LEVELS.map((level) => [level, new Map()])), regions = [];
    let now = null, switches = false;
    for (const [header, name, value] of tokens(text)) {
      if (header) {
        const level = header.toLowerCase();
        if (level === 'region') {
          if (regions.length >= MOST_REGIONS) throw new Error('it has too many parts.');
          now = new Map();
          regions.push(new Settings(now, LEVELS.map((one) => heads[one]).reverse()));
        } else if (LEVELS.includes(level)) {
          // A header begins again what it says, and what the headers under it say (<control> is beside the others).
          for (const one of level === 'control' ? [level] : LEVELS.slice(LEVELS.indexOf(level))) heads[one] = new Map();
          now = heads[level];
        } else now = null; // one that Wave does not use, as <curve> and <effect>
        continue;
      }
      if (/^sw_/i.test(name)) switches = true;
      const setting = name.toLowerCase();
      if (now && (now.has(setting) || now.size < MOST_SETTINGS)) now.set(setting, value);
    }
    return { regions, switches };
  }

  // Where a region's recording is in the folder, as parts of a path ('Strings/Violin/a.wav' is ['Strings', 'Violin', 'a.wav']),
  // or null when it is outside it or is none (*sine and the like are made by other samplers).
  function pathOf(settings) {
    const sample = settings.get('sample');
    if (!sample || sample.startsWith('*')) return null;
    const whole = (settings.get('default_path') || '') + sample;
    if (/^([a-z]:|[\\/])/i.test(whole)) return null;
    const parts = [];
    for (const part of whole.split(/[\\/]+/)) {
      if (part.includes(':')) return null; // a drive, or a stream in a file: never a name in a folder
      if (part === '..') {
        if (!parts.length) return null;
        parts.pop();
      } else if (part && part !== '.') parts.push(part);
    }
    return parts.length ? parts : null;
  }

  // ---------- an instrument as a preset for a sampler

  // A region as what plays a key: { keys, strengths, path, root, cents, scale, loudness, value (a setting as a number, or what it
  // is when there is none), take }, or null when it is not played by a key (a release). `take` is where it is among the takes of a
  // round robin, [its place in the round, the lowest chance it is picked for], and [0, 0] for the first one or when there are none.
  function partOf(settings) {
    const number = (name, usual) => (settings.has(name) && Number.isFinite(Number(settings.get(name))) ? Number(settings.get(name)) : usual);
    const offset = number('note_offset', 0) + 12 * number('octave_offset', 0);
    const key = (name, usual) => (settings.has(name) ? keyOf(settings.get(name)) + offset : usual);
    const one = key('key', NaN), keys = [key('lokey', Number.isNaN(one) ? 0 : one), key('hikey', Number.isNaN(one) ? 127 : one)];
    const strengths = [number('lovel', 0), number('hivel', 127)], path = pathOf(settings), trigger = (settings.get('trigger') || 'attack').toLowerCase();
    if (!path || (settings.has('key') && Number.isNaN(one)) || keys.some(Number.isNaN) || keys[0] > keys[1] || keys[0] > 127 || keys[1] < 0 || strengths[0] > strengths[1] || (trigger !== 'attack' && trigger !== 'first')) return null;
    // One that would never be picked is never played.
    if (number('hirand', 1) <= 0 || number('lorand', 0) >= 1) return null;
    const root1 = key('pitch_keycenter', Number.isNaN(one) ? 60 : one);
    return {
      keys: [clamp(keys[0], [0, 127]), clamp(keys[1], [0, 127])], strengths, path, root: Number.isNaN(root1) ? 60 : root1,
      cents: number('tune', 0) + 100 * number('transpose', 0), scale: number('pitch_keytrack', 100), loudness: 10 ** (clamp(number('volume', 0), [-144, 48]) / 20), value: number,
      take: [number('seq_length', 1) > 1 ? Math.max(0, number('seq_position', 1) - 1) : 0, Math.max(0, number('lorand', 0))],
    };
  }
  const isFirst = ({ take }) => take[0] === 0 && take[1] === 0;

  // The other takes of what a zone plays (`played`, the first of them) are regions for the same keys and strengths, which follow
  // the keys as it does. In Wave a note picks one at random and never the one before (engine/sampler.js): a round robin in an SFZ
  // goes in turn, which is the same with two, and with more it is as varied. What they are takes of, as a key, and the regions
  // that are not first takes by it, each list in order: made once for a file, so that a zone does not look through all of them
  // (security review 2026-12-08: that was about 9 times the work of a file without takes).
  const takeKey = ({ keys, strengths, scale }) => [...keys, ...strengths, scale].join(' ');
  function takesBy(others) {
    const all = new Map();
    for (const one of others) {
      const key = takeKey(one);
      if (!all.has(key)) all.set(key, []);
      all.get(key).push(one);
    }
    for (const list of all.values()) list.sort((a, b) => a.take[0] - b.take[0] || a.take[1] - b.take[1]);
    return all;
  }
  const MOST_TAKE_LOOKS = 4 * MOST_REGIONS; // of all zones together, at takes that may be theirs

  // What plays a key: of the regions for it, those for a note of this velocity (or else the nearest one), and of them the loudest.
  function playedBy(parts, key, velocity) {
    const there = parts.filter(({ keys }) => key >= keys[0] && key <= keys[1]), off = offFrom(velocity);
    if (!there.length) return null;
    const nearest = Math.min(...there.map(off));
    return there.filter((part) => off(part) === nearest).reduce((a, b) => (b.loudness > a.loudness ? b : a));
  }
  // As the layers of strength in a SoundFont (soundfont.js).
  const IN_AN_SFZ = { play: playedBy, same: (a, b) => a === b, even: (played) => played.scale === 100 };

  // The volume's envelope (seconds, and the sustain in percent there). There is no hold here, so it is a part of the decay.
  function envelope(number, { attack, decay, release }) {
    return {
      attack: clamp(number('ampeg_attack', 0), attack), decay: clamp(number('ampeg_hold', 0) + number('ampeg_decay', 0), decay),
      sustain: clamp(number('ampeg_sustain', 100) / 100, [0, 1]), release: clamp(number('ampeg_release', 0), release),
    };
  }

  const nameOf = (path) => path[path.length - 1].slice(0, LONGEST_NAME);
  // What is said when some takes had no room (instrument's `takesLeft`), or ''.
  const takesSaid = (left) => (left ? 'A sampler has room for ' + MOST.zones + ' sounds and ' + (MOST.takes + 1) + ' takes of each, so ' + (left === 1 ? 'one take of a round robin was' : left + ' takes of its round robins were') + ' left out' : '');

  // One .sfz ({ text, or why it could not be read }, as folder() keeps it) as a preset for a sampler, whose sounds are numbered
  // from 1, the sounds, how many of its layers had no room, and how many takes: { instrument, sounds: [{ name, path }], layersLeft,
  // takesLeft }. Throws a sentence when it cannot be played.
  function instrument({ text, why }) {
    if (why) throw new Error(why);
    const parts = parse(text).regions.map(partOf).filter(Boolean), others = parts.filter((one) => !isFirst(one));
    const { layers, usual, left } = layered(parts.filter(isFirst), IN_AN_SFZ);
    if (!usual.runs.length) throw new Error('there is nothing in it that Wave can play.');
    const sounds = [], numbers = new Map(), loudest = Math.max(...usual.runs.map(({ played }) => played.loudness));
    const number = ({ path }) => {
      const which = path.join('/');
      if (!numbers.has(which)) {
        sounds.push({ name: nameOf(path), path });
        numbers.set(which, sounds.length);
      }
      return numbers.get(which);
    };
    // Each as loud as the file says, beside the loudest that a usual note plays (as in a SoundFont). Its takes are as loud as they
    // are, and tuned to play as it would at its root, where there is room for them: each counts as a zone does.
    // Each look at a take counts, also at one of another note, and when there is no room or no looks left the rest are left out. Those
    // that no zone took are counted once each, whatever looked at them.
    let room = MOST.zones - layers.reduce((sum, { runs }) => sum + runs.length, 0), looks = 0;
    const takesOfAll = takesBy(others), placed = new Set(), apart = new Set(), sought = new Set();
    const takesFor = (played, root, low) => {
      const takes = [], all = takesOfAll.get(takeKey(played)) || [];
      if (all.length) sought.add(all);
      for (const other of all) {
        if (takes.length >= MOST.takes || room <= 0 || looks >= MOST_TAKE_LOOKS) break;
        looks++;
        const own = tuned(other, low), tune = 100 * (root - own.root) + own.tune;
        if (Math.abs(tune) > RANGES.zone.tune[1]) {
          apart.add(other); // a recording of another note
          continue;
        }
        room--;
        placed.add(other);
        takes.push({ sound: number(other), tune, level: other.loudness / loudest });
      }
      return takes.length ? { takes } : {};
    };
    const zonesOf = (runs) => runs.map(({ low, high, played }) => {
      const own = tuned(played, low);
      return { sound: number(played), low, high, ...own, level: played.loudness / loudest, loop: { on: false }, ...takesFor(played, own.root, low) };
    });
    const made = layers.map(({ to, runs }) => ({ to, zones: zonesOf(runs) }));
    const takesLeft = [...sought].reduce((sum, list) => sum + list.filter((one) => !placed.has(one) && !apart.has(one)).length, 0);
    const ranges = RANGES.sampler, open = { type: 'low', cutoff: ranges.filter.cutoff[1], keyTrack: 0, envelope: 0, resonance: 0 };
    const sampler = withLayers({ filter: open, volumeEnvelope: envelope(nearMiddleC(usual.runs).played.value, ranges.volumeEnvelope), filterEnvelope: { attack: 0, decay: 0, sustain: 1, release: 0 } }, made);
    return { instrument: { ...readInstrument('sampler', { sampler }), effects: [] }, sounds, layersLeft: left, takesLeft };
  }

  // ---------- a folder

  // The .sfz files of a folder that are read, by their names: those there is room for, in order.
  function toRead(names) {
    return names.filter(isSfz).sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base', numeric: true })).slice(0, MOST_FILES);
  }

  // The instruments in a folder, from [{ name (of its .sfz), text, or null and why it could not be read }]: { name, print
  // (what tells it from others, whatever it is called), presets: [{ index, name, bank, program }] as a SoundFont has them, files
  // (what instrument() needs: the text, which is read again when one is loaded, so that an open folder costs no more than its text),
  // switches (how many have key switches and are left out: a sampler here cannot switch), read (how many were read), total (.sfz
  // files there are) }. Throws a sentence when there is nothing to use.
  function folder(name, files, total = files.length) {
    if (!total) throw new Error('there is no .sfz file in it. Choose the folder that they are in.');
    const kept = [];
    let switches = 0;
    for (const { name: file, text, why } of files) {
      let one = { text, why };
      try {
        if (text !== null && parse(text).switches) {
          switches++;
          continue;
        }
      } catch (err) {
        one = { text: null, why: err.message }; // it is said when one loads it
      }
      kept.push({ name: file.replace(/\.sfz$/i, '').slice(0, LONGEST_NAME) || file, one });
    }
    if (!kept.length) throw new Error('all its .sfz files have key switches, and a sampler in Wave cannot switch between sounds.');
    const presets = kept.map((one, index) => ({ index, name: one.name, bank: 0, program: index }));
    return { name, print: ofText(files.map((one) => one.name + '\n' + one.text).join('\n')), presets, files: kept.map(({ one }) => one), switches, read: files.length, total };
  }

  // The same from what is in the folder (`names`), whose .sfz are read with `read(name, length)` (at most so many of its bytes),
  // as many as there is room for.
  async function readFolder(name, names, read) {
    const all = names.filter(isSfz), files = [];
    let bytes = 0;
    for (const file of toRead(all)) {
      if (bytes > MOST_READ) break;
      try {
        const got = await read(file, MOST_TEXT + 1);
        bytes += got.length;
        files.push(got.length > MOST_TEXT ? { name: file, text: null, why: 'it is too long.' } : { name: file, text: new TextDecoder().decode(got) });
      } catch (err) {
        files.push({ name: file, text: null, why: 'it cannot be read: ' + err.message });
      }
    }
    return folder(name, files, all.length);
  }

  const api = { MOST_TEXT, MOST_READ, MOST_FILES, keyOf, parse, pathOf, instrument, takesSaid, toRead, folder, readFolder };
  root.WaveSfz = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
