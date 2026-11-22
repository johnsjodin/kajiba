// Pure sequence logic: a list of clips, each using a range of its source frames,
// forwards or backwards. No browser APIs, so the same file runs in the page
// (classic script) and in node tests. Functions never change their input.
//
// A clip is { frames, first, last, reverse, step, times }: `frames` is the
// source length, `first` and `last` are source frame indexes (0-based,
// inclusive). `step` takes every step-th frame of that range (2 is double
// speed) and `times` shows each taken frame that many times (2 is half speed;
// a single frame with times 8 is that frame held for 8 frames). Both are 1
// when left out.
(function (root) {
  'use strict';

  const clampInt = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.round(Number(v)) || 0));

  const stepOf = (clip) => clip.step || 1;
  const timesOf = (clip) => clip.times || 1;

  // How many frames of the sequence the clip fills.
  function used(clip) {
    return Math.ceil((clip.last - clip.first + 1) / stepOf(clip)) * timesOf(clip);
  }

  const MAX_HOLD = 600; // the longest hold; the Hold box and a project file take no more
  const MIN_HOLD = 2;
  const MAX_FADE = 600; // as long as the longest hold; a project file takes no more

  // A hold length from what was typed: a whole number of frames from MIN_HOLD to
  // MAX_HOLD, or null.
  function holdCount(text) {
    const typed = text === null || text === undefined || String(text).trim() === '' ? NaN : Math.round(Number(text));
    return typed >= MIN_HOLD && typed <= MAX_HOLD ? typed : null;
  }

  // A clip can fade in over the end of the clip before it: `fade` is how many
  // frames the two share. The frames are shown mixed, and the sequence is that
  // much shorter. The fade in use is at most half of each of the two clips, so
  // a clip's fade in and the next clip's fade over its end never meet; the
  // first clip has nothing to fade from.
  function fadeOf(clips, index) {
    const asked = index > 0 && index < clips.length ? Math.max(0, Math.round(Number(clips[index].fade)) || 0) : 0;
    return asked ? Math.min(asked, maxFade(clips, index)) : 0;
  }

  // The longest fade clip `index` can have where it stands.
  function maxFade(clips, index) {
    if (!(index > 0 && index < clips.length)) return 0;
    return Math.min(Math.floor(used(clips[index - 1]) / 2), Math.floor(used(clips[index]) / 2));
  }

  // Sequence position of each clip's first frame. A clip that fades in starts
  // before the clip ahead of it has ended.
  function starts(clips) {
    const out = [];
    let at = 0;
    clips.forEach((clip, i) => {
      at -= fadeOf(clips, i);
      out.push(at);
      at += used(clip);
    });
    return out;
  }

  function total(clips) {
    return clips.reduce((sum, clip, i) => sum + used(clip) - fadeOf(clips, i), 0);
  }

  // The source frame clip `index` shows `k` frames into itself.
  function frameAt(clip, k) {
    const taken = Math.floor(k / timesOf(clip)) * stepOf(clip);
    return clip.reverse ? clip.last - taken : clip.first + taken;
  }

  // Which clip and which source frame a sequence position shows, or null. Where
  // a clip fades in, the result also has `under` (the clip before and its frame)
  // and `mix`, how much of the picture is the clip fading in (between 0 and 1).
  function locate(clips, pos) {
    if (!Number.isInteger(pos) || pos < 0 || pos >= total(clips)) return null;
    const from = starts(clips);
    let i = clips.length - 1;
    while (i > 0 && from[i] > pos) i--;
    const k = pos - from[i];
    const at = { clip: i, frame: frameAt(clips[i], k) };
    const fade = fadeOf(clips, i);
    if (k < fade) {
      at.under = { clip: i - 1, frame: frameAt(clips[i - 1], pos - from[i - 1]) };
      at.mix = (k + 1) / (fade + 1);
    }
    return at;
  }

  // Sequence position of a source frame inside clip `index`, clamped to the used range.
  function positionOf(clips, index, frame) {
    const clip = clips[index];
    const f = clampInt(frame, clip.first, clip.last);
    // A frame that the step skips counts as the taken frame just before it.
    const taken = Math.floor((clip.reverse ? clip.last - f : f - clip.first) / stepOf(clip));
    return starts(clips)[index] + taken * timesOf(clip);
  }

  // Trim with either end; the other end gives way so that first <= last always holds.
  function trim(clip, first, last) {
    let f = clampInt(first, 0, clip.frames - 1);
    let l = clampInt(last, 0, clip.frames - 1);
    if (f > l) {
      if (f !== clip.first) l = f;
      else f = l;
    }
    // A held frame that is given more frames is an ordinary clip again: its
    // count was a length for one frame, not a speed for many.
    if (clip.hold && f !== l) return { ...clip, first: f, last: l, hold: false, times: 1 };
    return { ...clip, first: f, last: l };
  }

  // Make the frame shown now the first (or last) one shown from this clip. For a
  // reversed clip the first frame shown is the highest source frame.
  function startAt(clip, frame) {
    return clip.reverse ? trim(clip, clip.first, frame) : trim(clip, frame, clip.last);
  }

  function endAt(clip, frame) {
    return clip.reverse ? trim(clip, frame, clip.last) : trim(clip, clip.first, frame);
  }

  function move(clips, from, to) {
    if (from < 0 || from >= clips.length || to < 0 || to >= clips.length) return clips.slice();
    const out = clips.slice();
    const [clip] = out.splice(from, 1);
    out.splice(to, 0, clip);
    return out;
  }

  function remove(clips, index) {
    return clips.filter((_, i) => i !== index);
  }

  // A copy right after the clip. Its fade and colour correction go with it, as
  // they do when a clip is moved (John, 2026-11-22).
  function duplicate(clips, index) {
    if (index < 0 || index >= clips.length) return clips.slice();
    const out = clips.slice();
    out.splice(index + 1, 0, { ...clips[index] });
    return out;
  }

  // A clip cut from another (a hold, the way back of out and back) does not
  // take over its fade: that belongs to where the clip starts playing.
  function noFade(clip) {
    if (clip.fade) clip.fade = 0;
    return clip;
  }

  // The clip with a fade in of `frames` from the clip before it (0 for none).
  function withFade(clip, frames) {
    return { ...clip, fade: Math.min(MAX_FADE, Math.max(0, Math.round(Number(frames)) || 0)) };
  }

  // Out and back: a copy of clip `index` right after it that plays the same
  // frames the other way, without the two end frames. The turning frame is then
  // not shown twice, and neither is the first frame when the pair loops. Null
  // when the clip uses fewer than three frames (there is no way back to show).
  function outAndBack(clips, index) {
    const clip = clips[index];
    if (!clip) return null;
    // The frames the clip takes, lowest to highest: a sped-up clip takes every
    // step-th frame, counted from the end it starts playing at.
    const step = stepOf(clip);
    const count = Math.ceil((clip.last - clip.first + 1) / step);
    if (count < 3) return null;
    const lowest = clip.reverse ? clip.last - (count - 1) * step : clip.first;
    const highest = lowest + (count - 1) * step;
    const out = clips.slice();
    out.splice(index + 1, 0, noFade({ ...clip, first: lowest + step, last: highest - step, reverse: !clip.reverse }));
    return out;
  }

  // Layout of a sprite sheet: `count` frames of the given size in a grid that is
  // as square as it gets, filled row by row. Null when a side would pass `maxSide`.
  function grid(count, frameWidth, frameHeight, maxSide) {
    if (!(count > 0) || !(frameWidth > 0) || !(frameHeight > 0)) return null;
    const cols = Math.ceil(Math.sqrt(count));
    const rows = Math.ceil(count / cols);
    const width = cols * frameWidth;
    const height = rows * frameHeight;
    if (width > maxSide || height > maxSide) return null;
    return { cols, rows, width, height };
  }

  // Trim from what was typed in the two frame boxes (numbers from 1). Null when a
  // box is empty or not a number: that is not a frame, and the trim must stay.
  function trimTyped(clip, firstText, lastText) {
    const texts = [String(firstText).trim(), String(lastText).trim()];
    if (texts.some((t) => t === '' || !Number.isFinite(Number(t)))) return null;
    return trim(clip, Number(texts[0]) - 1, Number(texts[1]) - 1);
  }

  // A fade from what was typed in its box. Null when the box is empty or not a
  // number: that is no fade, and the fade must stay as it was.
  function fadeTyped(clip, text) {
    const typed = String(text).trim();
    if (typed === '' || !Number.isFinite(Number(typed))) return null;
    return withFade(clip, Number(typed));
  }

  // The position Up or Down arrow goes to from `pos` (dir -1 for Up, +1 for
  // Down). Up goes to the first frame of the clip the position is in (the clip
  // on top, as Seq.locate has it), and from there to the first frame of the
  // clip before; Down goes to the last frame of the clip, and from there to the
  // last frame of the next. A clip that fades in starts where its fade starts.
  // At the ends of the sequence the position stays. Null when pos is no frame.
  function clipEdge(clips, pos, dir) {
    const at = locate(clips, pos);
    if (!at) return null;
    const from = starts(clips);
    const endOf = (i) => from[i] + used(clips[i]) - 1;
    const i = at.clip;
    if (dir < 0) return pos > from[i] ? from[i] : i > 0 ? from[i - 1] : pos;
    return pos < endOf(i) ? endOf(i) : i + 1 < clips.length ? endOf(i + 1) : pos;
  }

  // What the clip list says about clip `index`: which frames it uses, and how.
  function describe(clips, index) {
    const clip = clips[index];
    const fade = fadeOf(clips, index);
    if (isHold(clip)) {
      return 'frame ' + (clip.first + 1) + ' of ' + clip.frames + ', held for ' + used(clip) + ' frames' + (fade ? ', fades in over ' + fade : '');
    }
    const whole = clip.first === 0 && clip.last === clip.frames - 1;
    const range = whole ? clip.frames + ' frames' : 'frames ' + (clip.first + 1) + ' to ' + (clip.last + 1) + ' of ' + clip.frames;
    const speed = speedOf(clip) === 1 ? '' : ', ' + speedOf(clip) * 100 + '% speed';
    return range + speed + (clip.reverse ? ', backwards' : '') + (fade ? ', fades in over ' + fade + (fade === 1 ? ' frame' : ' frames') : '')
      + (clip.colour ? ', colour matched' : '');
  }

  // The line under the fade box for clip `index` (or for no clip when index is
  // out of range): what the fade does, or why it cannot be had. At most two
  // lines on screen: with the colour box under it, a third makes the column scroll.
  function fadeNote(clips, index) {
    const clip = clips[index];
    if (!clip) return 'Mixes the end of the clip before into the start of this one.';
    if (index === 0) return 'The first clip has no clip before it to fade from.';
    const most = maxFade(clips, index);
    if (most === 0) return 'One of the two clips is too short to share a frame.';
    const fade = fadeOf(clips, index);
    if (fade < (clip.fade || 0)) return 'Only ' + fade + ' fit: a fade is at most half of each of the two clips.';
    if (fade) return 'Fades in from the clip before over ' + fade + (fade === 1 ? ' frame' : ' frames') + '. The sequence is ' + fade + ' shorter.';
    return 'Mixes the end of the clip before into the start of this one. Up to ' + most + ' frames here.';
  }

  // The two frames a colour match compares for clip `index`: the first frame
  // this clip shows (from its file) and the last frame the clip before shows.
  // Null for the first clip, which has nothing before it to match.
  function matchFrames(clips, index) {
    if (!(index > 0 && index < clips.length)) return null;
    return { frame: ends(clips[index]).first, before: index - 1, beforeFrame: ends(clips[index - 1]).last };
  }

  // True when two clips show the same frames the same way.
  function sameUse(a, b) {
    return a.first === b.first && a.last === b.last && a.reverse === b.reverse
      && stepOf(a) === stepOf(b) && timesOf(a) === timesOf(b) && (a.fade || 0) === (b.fade || 0)
      && colourKey(a) === colourKey(b);
  }

  // A clip's colour correction (see colour.js) as text, to tell two apart.
  const colourKey = (clip) => (clip.colour ? clip.colour.gain.concat(clip.colour.offset).join() : '');

  // The source frames a clip shows first and last.
  function ends(clip) {
    return { first: frameAt(clip, 0), last: frameAt(clip, used(clip) - 1) };
  }

  const SPEEDS = [0.25, 0.5, 1, 2, 4];
  // The steps those speeds give a clip (withSpeed): 1, and every speed above 1.
  const STEPS = SPEEDS.filter((speed) => speed >= 1);

  // The clip's speed as a factor: 2 is double speed (every other frame), 0.5 is
  // half speed (every frame twice).
  const speedOf = (clip) => stepOf(clip) / timesOf(clip);

  // The clip at one of SPEEDS. Slower shows frames more than once, faster skips
  // frames; anything else is taken as normal speed.
  function withSpeed(clip, factor) {
    const speed = SPEEDS.includes(factor) ? factor : 1;
    return { ...clip, hold: false, step: speed > 1 ? speed : 1, times: speed < 1 ? 1 / speed : 1 };
  }

  // A clip that is one frame shown several times.
  // Made by holdAt, and marked as one: a slowed clip trimmed down to a single
  // frame is still a slowed clip.
  const isHold = (clip) => !!clip.hold;

  // Holds source frame `frame` of clip `index` for `count` frames: the clip is
  // cut in up to three (what plays before the frame, the frame held, what plays
  // after), so the rest of it keeps its speed and direction. On a clip that is
  // already a single frame this just sets how long it is held. Returns
  // { clips, index } with the index of the held frame's clip.
  function holdAt(clips, index, frame, count) {
    const clip = clips[index];
    const step = stepOf(clip);
    const f = clampInt(frame, clip.first, clip.last);
    const hold = { ...clip, first: f, last: f, step: 1, times: clampInt(count, 1, MAX_HOLD) || 1, hold: true };
    // The frames the clip takes on each side of the held one, in source order.
    // (A clip that is already a hold is one frame, so there is nothing on either side.)
    const low = f - step >= clip.first ? { ...clip, last: f - step } : null;
    const high = f + step <= clip.last ? { ...clip, first: f + step } : null;
    const parts = (clip.reverse ? [high, hold, low] : [low, hold, high]).filter(Boolean);
    // The clip's fade in stays with whatever now plays first.
    parts.slice(1).forEach(noFade);
    const out = clips.slice();
    out.splice(index, 1, ...parts);
    return { clips: out, index: index + parts.indexOf(hold) };
  }

  const MIN_RATE = 1;
  const MAX_RATE = 120;

  // The frame rate to use for a value from anywhere (a typed box, a file's
  // header): always within 1 to 120, two decimals. `adjusted` says what was done:
  // 'kept' (not a number, so `current` stays), 'limited' (brought into range) or
  // null (taken as it was, rounding aside).
  function rate(value, current) {
    const text = typeof value === 'string' ? value.trim() : value;
    const typed = Number(text);
    if (text === '' || text === null || !Number.isFinite(typed)) return { value: current, adjusted: 'kept' };
    const inRange = Math.min(MAX_RATE, Math.max(MIN_RATE, typed));
    return { value: Math.round(inRange * 100) / 100, adjusted: inRange !== typed ? 'limited' : null };
  }

  // The sources that no clip in any of the lists uses any more. `live` is every
  // source held in memory; `lists` is the sequence plus every undo step's clips.
  function unusedSources(live, lists) {
    const inUse = new Set();
    for (const clips of lists) for (const clip of clips) inUse.add(clip.source);
    return Array.from(live).filter((source) => !inUse.has(source));
  }

  // Bytes of `count` decoded frames of width x height: four bytes a pixel (RGBA).
  const frameBytes = (count, width, height) => count * width * height * 4;

  // Bytes of decoded frames held by the sources in `lists` (clip lists, such as
  // the undo steps) that no list in `inUse` has. Each source counts once.
  function sourceBytes(lists, inUse) {
    const used = new Set();
    for (const clips of inUse) for (const clip of clips) used.add(clip.source);
    const counted = new Set();
    let bytes = 0;
    for (const clips of lists) {
      for (const { source } of clips) {
        if (used.has(source) || counted.has(source)) continue;
        counted.add(source);
        bytes += frameBytes(source.frames.length, source.width, source.height);
      }
    }
    return bytes;
  }

  // Bytes of decoded frames the sources hold, each source counted once.
  function heldBytes(sources) {
    let bytes = 0;
    for (const s of new Set(sources)) bytes += frameBytes(s.frames.length, s.width, s.height);
    return bytes;
  }

  // The longest clip that is read: a minute at the highest frame rate. Every
  // frame is kept in memory, and reading one takes a seek, so a file that claims
  // more would hold the page for minutes. The editor is for clips of seconds.
  const MAX_FRAMES = 7200;

  // How a video file is read: { count, rate, guessed }. `header` is what the
  // MP4 header says ({ frames, fps }, or null when there is none), `seconds` how
  // long the player says the video plays, `boxRate` the frame rate box. The
  // header is believed only when its rate is one the editor takes (1 to 120) and
  // its frame count fits the playing time (with a tenth and two frames of slack,
  // since the player's length is not exact); otherwise the count is worked out
  // from the playing time at the box's rate. Throws, with a sentence for the
  // user, when the video has no length to go by or more than MAX_FRAMES frames.
  function readPlan(header, seconds, boxRate) {
    const timed = Number.isFinite(seconds) && seconds > 0;
    const believed = !!header && Number.isInteger(header.frames) && header.frames > 0
      && Number.isFinite(header.fps) && header.fps >= MIN_RATE && header.fps <= MAX_RATE
      && (!timed || header.frames <= seconds * header.fps * 1.1 + 2);
    if (!believed && !timed) throw new Error('The browser cannot tell how long this video is');
    const plan = believed
      ? { count: header.frames, rate: header.fps, guessed: false }
      : { count: Math.max(1, Math.round(seconds * boxRate)), rate: boxRate, guessed: true };
    if (plan.count > MAX_FRAMES) {
      throw new Error('Too long: ' + plan.count + ' frames. The editor takes clips of up to ' + MAX_FRAMES + ' frames (a minute at 120 fps)');
    }
    return plan;
  }

  // Whether a new clip of `incoming` bytes fits in memory. `held` is everything
  // in memory, `needed` the part the sequence itself uses (the rest is only kept
  // for undo). 'fits', 'drop-history' (fits once the undo steps are let go) or
  // 'too-large' (does not fit either way, so the undo steps are left alone).
  function room(held, needed, incoming, limit) {
    if (held + incoming <= limit) return 'fits';
    return needed + incoming <= limit ? 'drop-history' : 'too-large';
  }

  const api = {
    used, total, starts, locate, positionOf, trim, startAt, endAt, move, remove, duplicate, outAndBack, grid,
    trimTyped, sameUse, rate, unusedSources, room, SPEEDS, STEPS, speedOf, withSpeed, isHold, holdAt,
    fadeOf, maxFade, withFade, MAX_FADE, ends, MAX_HOLD, MIN_HOLD, holdCount, MAX_FRAMES, readPlan, sourceBytes,
    frameBytes, heldBytes, fadeTyped, clipEdge, describe, fadeNote, matchFrames,
  };
  root.Seq = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
