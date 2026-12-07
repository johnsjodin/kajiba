// Chop: a recorded beat is cut into slices, each becomes a drum in a kit, and the beat can be written as it was. Where its
// hits are, the cuts between the slices, and what the song becomes, as rules. The slices are parts of the same
// sound, so nothing is copied. Nothing is changed in place. No browser APIs.
//
// `cuts` are where the slices start (samples, in order), and `end` is where the last one ends. What comes before the first
// cut and after `end` is in none. From the first cut to `end` the sound is so many `bars` of the song.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const Song = need('WaveSong', './song.js');
  const { MOST, RANGES } = need('EngineSong', './engine/song.js');
  const { PPQ } = need('EngineScore', './engine/score.js');

  const SHORTEST = 0.02; // seconds, of a slice
  const MOST_SLICES = MOST.pads;

  // ---------- where the hits are

  const HOP = 0.004, BACK = 4; // seconds from one look to the next, and how many looks before one it is compared with
  const APART = 0.045; // seconds between two hits, at least
  const FLOOR = 1e-4; // how loud something must be to be heard beside the rest, of the loudest (power)
  const BEFORE = 0.002; // seconds before a hit its slice starts, since it fades in over a moment (engine/recorded.js)

  // The hits in a sound ({ sr, chs }), as [{ at (samples), strength (0 to 1, beside the strongest) }]. A hit is where the sound
  // suddenly gets louder: all of it, or only the bright part (a hat over a ringing bass drum).
  const known = new WeakMap();
  function hits(doc) {
    if (!known.has(doc)) known.set(doc, findHits(doc));
    return known.get(doc);
  }

  function findHits({ sr, chs }) {
    const length = chs[0].length, hop = Math.max(1, Math.round(sr * HOP)), looks = Math.floor(length / hop);
    // How loud each look is, as it is and with only what is bright.
    const whole = new Float64Array(looks), bright = new Float64Array(looks);
    for (const ch of chs) {
      let last = 0;
      for (let n = 0, i = 0; n < looks; n++) {
        let all = 0, high = 0;
        for (const to = (n + 1) * hop; i < to; i++) {
          const x = ch[i], step = x - last;
          all += x * x;
          high += step * step;
          last = x;
        }
        whole[n] += all;
        bright[n] += high;
      }
    }
    const rises = [whole, bright].map((power) => {
      const floor = FLOOR * power.reduce((most, x) => Math.max(most, x), 1e-12);
      return Float64Array.from(power, (x, n) => {
        let before = 0;
        for (let k = 1; k <= BACK; k++) before = Math.max(before, n >= k ? power[n - k] : 0);
        return Math.max(0, Math.log((x + floor) / (before + floor)));
      });
    });
    const rise = rises[0].map((x, n) => Math.max(x, rises[1][n])), strongest = rise.reduce((most, x) => Math.max(most, x), 0);
    if (strongest < 0.3) return []; // nothing in it begins
    const out = [], apart = Math.round(APART / HOP);
    for (let n = 0; n < looks; n++) {
      let isTop = rise[n] > 0.05 * strongest;
      for (let k = Math.max(0, n - apart); isTop && k <= Math.min(looks - 1, n + apart); k++) isTop = rise[k] < rise[n] || (rise[k] === rise[n] && k >= n);
      if (isTop) out.push({ at: startOf(chs, n * hop, hop, sr), strength: rise[n] / strongest });
    }
    return out;
  }

  // Where what is loud from a look on begins, and a little before that.
  function startOf(chs, at, hop, sr) {
    const length = chs[0].length, from = Math.max(0, at - hop), to = Math.min(length, at + 2 * hop);
    const loud = (i) => chs.reduce((most, ch) => Math.max(most, Math.abs(ch[i] - (i ? ch[i - 1] : 0))), 0);
    let most = 0, quiet = 0;
    for (let i = from; i < to; i++) most = Math.max(most, loud(i));
    for (let i = Math.max(0, from - hop); i < from; i++) quiet = Math.max(quiet, loud(i));
    let i = from;
    while (i < to && loud(i) < Math.max(quiet * 1.2, most * 0.25)) i++;
    return Math.max(0, (i < to ? i : at) - Math.round(BEFORE * sr));
  }

  // ---------- the cuts

  const shortest = (sr) => Math.max(16, Math.round(SHORTEST * sr));
  // Cuts that are far enough apart, in a part that ends at `end`. There is always one.
  function spaced(cuts, end, sr) {
    const out = [];
    for (const cut of cuts) if (cut <= end - shortest(sr) && (!out.length || cut >= out[out.length - 1] + shortest(sr))) out.push(cut);
    return out.length ? out : [Math.max(0, Math.min(cuts.length ? cuts[0] : 0, end - shortest(sr)))];
  }

  // Cuts where the hits are, up to `end`. A higher `sensitivity` (0 to 1) finds weaker ones too. The first one is always there,
  // or else there is one at `from` and those after it.
  function atHits(doc, sensitivity, end = doc.chs[0].length, from = null) { return placesOf(doc, sensitivity, end, from).slice(0, MOST_SLICES); }
  function placesOf(doc, sensitivity, end, from) {
    const all = hits(doc), first = from === null ? all.slice(0, 1).map(({ at }) => at) : [from];
    const rest = all.filter(({ at, strength }) => strength >= 1 - sensitivity && (!first.length || at > first[0])).map(({ at }) => at);
    return spaced([...first, ...rest], end, doc.sr);
  }

  // Whether there are more hits there than there can be slices. (Those that are too near another do not count.)
  function isMore(doc, sensitivity, end = doc.chs[0].length, from = null) { return placesOf(doc, sensitivity, end, from).length > MOST_SLICES; }
  // Where it ends when it is first cut: before the first hit that there is no slice for.
  function endFor(doc, sensitivity) {
    const end = doc.chs[0].length, places = placesOf(doc, sensitivity, end, null);
    return places.length > MOST_SLICES ? places[MOST_SLICES] : end;
  }

  // Cuts in so many equal parts.
  const inParts = (count, start, end) => Array.from({ length: count }, (_, i) => Math.round(start + (i * (end - start)) / count));
  // How many there can be.
  const mostParts = (start, end, sr) => Math.max(1, Math.min(MOST_SLICES, Math.floor((end - start) / shortest(sr))));

  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
  // Moves a cut (its place), or the end when that is as many as there are cuts. The first one and the end go past others, which
  // are left out then, since they say which part it is. Any other stops at those beside it. Gives { cuts, end }.
  function move({ cuts, end }, which, to, { sr, chs }) {
    const gap = shortest(sr), low = which ? cuts[which - 1] + gap : 0, length = chs[0].length;
    if (which === cuts.length) {
      const last = Math.round(clamp(to, Math.min(cuts[0] + gap, length), length));
      return { cuts: cuts.filter((cut, i) => !i || cut <= last - gap), end: last };
    }
    if (which === 0) {
      const first = Math.round(clamp(to, 0, Math.max(0, end - gap)));
      return { cuts: [first, ...cuts.slice(1).filter((cut) => cut >= first + gap)], end };
    }
    const high = (which + 1 < cuts.length ? cuts[which + 1] : end) - gap;
    return { cuts: cuts.map((cut, i) => (i === which ? Math.round(clamp(to, low, Math.max(low, high))) : cut)), end };
  }

  // With one more cut, or null when there is no room for it there. Gives { cuts, end, at (its place) }.
  function add({ cuts, end }, to, { sr }) {
    const gap = shortest(sr), at = cuts.filter((cut) => cut < to).length, place = Math.round(to);
    if (cuts.length >= MOST_SLICES || (at > 0 && place < cuts[at - 1] + gap) || (at < cuts.length && place > cuts[at] - gap) || place > end - gap || place < 0) return null;
    return { cuts: [...cuts.slice(0, at), place, ...cuts.slice(at)], end, at };
  }

  // Without one: its slice becomes a part of the one before. (Without the first, what is before the next is in none.)
  const remove = ({ cuts, end }, which) => (cuts.length > 1 ? { cuts: cuts.filter((_, i) => i !== which), end } : { cuts, end });

  // The slices, as [{ start, end }].
  const slices = ({ cuts, end }) => cuts.map((start, i) => ({ start, end: i + 1 < cuts.length ? cuts[i + 1] : end }));
  // The slice a place is in, or -1.
  const sliceAt = ({ cuts, end }, at) => (at < cuts[0] || at >= end ? -1 : cuts.filter((cut) => cut <= at).length - 1);

  // ---------- how long it is in the song

  const BARS = [0.25, 16], USUAL = 125; // BPM
  // The tempo it was played in, when it is so many bars.
  const tempoOf = ({ cuts, end }, bars, beatsPerBar, sr) => (bars * beatsPerBar * 60 * sr) / (end - cuts[0]);
  // How many bars it is, most likely: the half, the double and so on that has the most usual tempo.
  function barsOf(part, beatsPerBar, sr) {
    const off = (bars) => Math.abs(Math.log2(tempoOf(part, bars, beatsPerBar, sr) / USUAL));
    return [0.25, 0.5, 1, 2, 4, 8, 16].reduce((best, bars) => (off(bars) < off(best) ? bars : best));
  }

  // Where each slice starts (ticks) the first time the beat is played, or another time (from 0), and where it is over. Swing moves
  // every other sixteenth of the song later, and the beat has its own already, so they are put where they end up where they were.
  function ticksOf({ cuts, end }, bars, { beatsPerBar, swing }, time = 0) {
    const whole = bars * beatsPerBar * PPQ;
    return [...cuts, end].map((cut) => Math.round(unswung((time + (cut - cuts[0]) / (end - cuts[0])) * whole, swing)));
  }
  function unswung(tick, swing) {
    if (!(swing > 0)) return tick;
    const pair = PPQ / 2, middle = 0.5 + Math.min(1, swing) * 0.25, whole = Math.floor(tick / pair), part = tick / pair - whole;
    return (whole + (part < middle ? (part / middle) * 0.5 : 0.5 + ((part - middle) / (1 - middle)) * 0.5)) * pair;
  }

  // ---------- the song

  // The first group of drums that stop each other with none in it, or the last one.
  const freeChoke = (pads) => {
    const [, most] = RANGES.pad.choke, used = new Set(pads.map(({ choke }) => choke));
    for (let group = 1; group < most; group++) if (!used.has(group)) return group;
    return most;
  };

  // The song where a kit has a drum for each slice, last, in a group where they stop each other. `sound` is { id, doc }.
  // Gives { song, ids }.
  function makePads(song, track, part, { id: sound, doc: { sr, chs } }) {
    const pads = Song.padsOf(Song.trackOf(song, track)), list = slices(part), left = MOST.pads - pads.length;
    if (list.length > left) throw new Error('a drum kit can have ' + MOST.pads + ' drums, and there is room for ' + left + ' more in this one. Remove some lines, or use another kit.');
    Song.roomForPads(song, list.length);
    Song.roomInKit(song, track, list.length); // (its drums may have layers, each with a sound)
    const first = Song.newId(song, list.length), choke = freeChoke(pads), [, longest] = RANGES.pad.envelope.hold;
    // Short names, since the columns in Compose are narrow. The kit's list says which sound it is.
    const had = Math.max(0, ...pads.map(({ name }) => Number((/^Slice (\d{1,3})$/.exec(name) || [0, 0])[1])));
    const made = list.map(({ start, end }, i) => ({
      ...Song.newPad(first + i, 'Slice ' + (had + i + 1)), source: 'sound', choke,
      clip: { sound, start, end: end === chs[0].length ? 0 : end, reverse: false },
      envelope: { attack: 0, hold: Math.min(longest, (end - start) / sr), decay: 0.01, release: 0.05 },
    }));
    return { song: { ...Song.changePads(song, track, (all) => [...all, ...made]), nextId: first + list.length }, ids: made.map(({ id }) => id) };
  }

  // The same, with the beat in a pattern: as many times as there is room for. A pattern that is too short for it becomes
  // longer. Gives { song, ids, times }.
  function writeBeat(song, track, pattern, part, bars, sound) {
    const made = makePads(song, track, part, sound), { bars: had } = Song.patternOf(song, pattern), long = Math.max(had, Math.ceil(bars));
    const longer = long === had ? made.song : Song.changePattern(made.song, pattern, () => ({ bars: long }));
    const times = Math.max(1, Math.floor(long / bars + 1e-9));
    const places = new Map(Song.padsOf(Song.trackOf(longer, track)).map(({ id }, i) => [id, i]));
    const hitsOf = (time) => {
      const ticks = ticksOf(part, bars, song, time);
      return made.ids.map((id, i) => ({ start: ticks[i], length: Math.max(1, ticks[i + 1] - ticks[i]), key: places.get(id), strength: 1 }));
    };
    const beat = Array.from({ length: times }, (_, time) => hitsOf(time)).flat();
    return { song: Song.setNotes(longer, pattern, track, [...Song.notesOf(longer, pattern, track), ...beat]), ids: made.ids, times };
  }

  const api = { MOST_SLICES, BARS, hits, atHits, isMore, endFor, inParts, mostParts, move, add, remove, slices, sliceAt, tempoOf, barsOf, ticksOf, makePads, writeBeat };
  root.WaveChop = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
