'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Seq = require('../src/seq.js');

const clip = (frames, extra = {}) => ({ frames, first: 0, last: frames - 1, reverse: false, ...extra });

test('total and starts add up the used frames', () => {
  const clips = [clip(81), clip(81, { first: 10, last: 19 }), clip(5)];
  assert.strictEqual(Seq.total(clips), 96);
  assert.deepStrictEqual(Seq.starts(clips), [0, 81, 91]);
  assert.strictEqual(Seq.total([]), 0);
});

test('locate walks forwards through a trimmed clip', () => {
  const clips = [clip(4), clip(10, { first: 3, last: 5 })];
  assert.deepStrictEqual(Seq.locate(clips, 0), { clip: 0, frame: 0 });
  assert.deepStrictEqual(Seq.locate(clips, 3), { clip: 0, frame: 3 });
  assert.deepStrictEqual(Seq.locate(clips, 4), { clip: 1, frame: 3 });
  assert.deepStrictEqual(Seq.locate(clips, 6), { clip: 1, frame: 5 });
});

test('locate walks a reversed clip from its last frame down', () => {
  const clips = [clip(10, { first: 3, last: 5, reverse: true })];
  assert.deepStrictEqual([0, 1, 2].map((p) => Seq.locate(clips, p).frame), [5, 4, 3]);
});

test('locate returns null outside the sequence', () => {
  const clips = [clip(4)];
  for (const pos of [-1, 4, 1.5, NaN, undefined]) assert.strictEqual(Seq.locate(clips, pos), null);
  assert.strictEqual(Seq.locate([], 0), null);
});

test('positionOf is the inverse of locate, also for reversed clips', () => {
  const clips = [clip(7), clip(9, { first: 2, last: 6, reverse: true }), clip(3)];
  for (let pos = 0; pos < Seq.total(clips); pos++) {
    const at = Seq.locate(clips, pos);
    assert.strictEqual(Seq.positionOf(clips, at.clip, at.frame), pos);
  }
});

test('positionOf clamps a frame that is no longer used', () => {
  const clips = [clip(4), clip(10, { first: 3, last: 5 })];
  assert.strictEqual(Seq.positionOf(clips, 1, 0), 4);
  assert.strictEqual(Seq.positionOf(clips, 1, 9), 6);
});

test('trim clamps to the source and keeps first at or below last', () => {
  const c = clip(10, { first: 2, last: 7 });
  assert.deepStrictEqual(Seq.trim(c, -5, 99), { ...c, first: 0, last: 9 });
  assert.deepStrictEqual(Seq.trim(c, 9, 7), { ...c, first: 9, last: 9 }, 'a moved first end pushes last');
  assert.deepStrictEqual(Seq.trim(c, 2, 0), { ...c, first: 0, last: 0 }, 'a moved last end pulls first');
  assert.deepStrictEqual(Seq.trim(c, 'x', null), { ...c, first: 0, last: 0 });
});

test('trim does not change its input', () => {
  const c = clip(10);
  Seq.trim(c, 3, 4);
  assert.deepStrictEqual(c, clip(10));
});

test('startAt and endAt follow what is shown, not the source order', () => {
  const forward = clip(10);
  assert.deepStrictEqual(Seq.startAt(forward, 4), { ...forward, first: 4 });
  assert.deepStrictEqual(Seq.endAt(forward, 4), { ...forward, last: 4 });
  const backward = clip(10, { reverse: true });
  assert.deepStrictEqual(Seq.startAt(backward, 4), { ...backward, last: 4 });
  assert.deepStrictEqual(Seq.endAt(backward, 4), { ...backward, first: 4 });
  // the frame the playhead was on is now the first, or the last, frame shown
  assert.strictEqual(Seq.locate([Seq.startAt(backward, 4)], 0).frame, 4);
  const ended = Seq.endAt(backward, 4);
  assert.strictEqual(Seq.locate([ended], Seq.used(ended) - 1).frame, 4);
});

test('grid lays frames out row by row, as square as it gets', () => {
  assert.deepStrictEqual(Seq.grid(81, 480, 480, 16384), { cols: 9, rows: 9, width: 4320, height: 4320 });
  assert.deepStrictEqual(Seq.grid(49, 100, 50, 16384), { cols: 7, rows: 7, width: 700, height: 350 });
  assert.deepStrictEqual(Seq.grid(10, 8, 8, 16384), { cols: 4, rows: 3, width: 32, height: 24 });
  assert.deepStrictEqual(Seq.grid(1, 8, 8, 16384), { cols: 1, rows: 1, width: 8, height: 8 });
  for (let n = 1; n < 300; n++) {
    const g = Seq.grid(n, 1, 1, 16384);
    assert.ok(g.cols * g.rows >= n && g.cols * (g.rows - 1) < n, 'no empty row for ' + n);
  }
});

test('grid refuses a sheet that is too large, and nonsense input', () => {
  assert.strictEqual(Seq.grid(81, 2048, 2048, 16384), null);
  assert.strictEqual(Seq.grid(0, 8, 8, 16384), null);
  assert.strictEqual(Seq.grid(4, 0, 8, 16384), null);
  assert.strictEqual(Seq.grid(NaN, 8, 8, 16384), null);
});

test('move, remove and duplicate return new lists', () => {
  const a = clip(1);
  const b = clip(2);
  const c = clip(3);
  const clips = [a, b, c];
  assert.deepStrictEqual(Seq.move(clips, 0, 2), [b, c, a]);
  assert.deepStrictEqual(Seq.move(clips, 2, 0), [c, a, b]);
  assert.deepStrictEqual(Seq.move(clips, 0, -1), clips);
  assert.deepStrictEqual(Seq.move(clips, 5, 0), clips);
  assert.deepStrictEqual(Seq.remove(clips, 1), [a, c]);
  const doubled = Seq.duplicate(clips, 1);
  assert.strictEqual(doubled.length, 4);
  assert.deepStrictEqual(doubled[2], b);
  assert.notStrictEqual(doubled[2], b, 'the copy is its own object');
  assert.deepStrictEqual(clips, [a, b, c]);
});

// The frames a list of clips shows, as [clip index, source frame] pairs.
const shown = (clips) => Array.from({ length: Seq.total(clips) }, (_, pos) => {
  const at = Seq.locate(clips, pos);
  return [at.clip, at.frame];
});

test('outAndBack adds the way back without repeating the turning frame or the first', () => {
  const clips = Seq.outAndBack([clip(5)], 0);
  assert.deepStrictEqual(shown(clips).map((s) => s[1]), [0, 1, 2, 3, 4, 3, 2, 1]);
  // Looped, the next frame is 0 again: no frame is shown twice in a row.
  const frames = shown(clips).map((s) => s[1]);
  assert.notStrictEqual(frames[frames.length - 1], frames[0]);
});

test('outAndBack follows a trimmed and a reversed clip', () => {
  const trimmed = Seq.outAndBack([clip(20, { first: 5, last: 9 })], 0);
  assert.deepStrictEqual(shown(trimmed).map((s) => s[1]), [5, 6, 7, 8, 9, 8, 7, 6]);
  const reversed = Seq.outAndBack([clip(20, { first: 5, last: 9, reverse: true })], 0);
  assert.deepStrictEqual(shown(reversed).map((s) => s[1]), [9, 8, 7, 6, 5, 6, 7, 8]);
});

test('outAndBack puts the copy right after its clip and leaves the others alone', () => {
  const a = clip(4);
  const b = clip(6);
  const c = clip(3);
  const clips = [a, b, c];
  const out = Seq.outAndBack(clips, 1);
  assert.strictEqual(out.length, 4);
  assert.strictEqual(out[0], a);
  assert.strictEqual(out[1], b);
  assert.deepStrictEqual(out[2], clip(6, { first: 1, last: 4, reverse: true }));
  assert.strictEqual(out[3], c);
  assert.deepStrictEqual(clips, [a, b, c], 'the input list is unchanged');
});

test('outAndBack needs three frames to have a way back', () => {
  assert.strictEqual(Seq.outAndBack([clip(2)], 0), null);
  assert.strictEqual(Seq.outAndBack([clip(10, { first: 4, last: 5 })], 0), null);
  assert.strictEqual(Seq.outAndBack([clip(10)], 3), null);
  assert.deepStrictEqual(shown(Seq.outAndBack([clip(3)], 0)).map((s) => s[1]), [0, 1, 2, 1]);
});

const framesOf = (clips) => shown(clips).map((s) => s[1]);

test('half speed shows every frame twice, quarter speed four times', () => {
  const half = Seq.withSpeed(clip(4), 0.5);
  assert.strictEqual(Seq.used(half), 8);
  assert.deepStrictEqual(framesOf([half]), [0, 0, 1, 1, 2, 2, 3, 3]);
  assert.deepStrictEqual(framesOf([Seq.withSpeed(clip(2), 0.25)]), [0, 0, 0, 0, 1, 1, 1, 1]);
});

test('double speed takes every other frame, and keeps the first', () => {
  assert.deepStrictEqual(framesOf([Seq.withSpeed(clip(6), 2)]), [0, 2, 4]);
  assert.deepStrictEqual(framesOf([Seq.withSpeed(clip(7), 2)]), [0, 2, 4, 6]);
  assert.deepStrictEqual(framesOf([Seq.withSpeed(clip(9), 4)]), [0, 4, 8]);
  assert.deepStrictEqual(framesOf([Seq.withSpeed(clip(3), 4)]), [0]);
});

test('speed follows the trim and the direction', () => {
  assert.deepStrictEqual(framesOf([Seq.withSpeed(clip(20, { first: 5, last: 10 }), 2)]), [5, 7, 9]);
  assert.deepStrictEqual(framesOf([Seq.withSpeed(clip(20, { first: 5, last: 10, reverse: true }), 2)]), [10, 8, 6]);
  assert.deepStrictEqual(framesOf([Seq.withSpeed(clip(3, { reverse: true }), 0.5)]), [2, 2, 1, 1, 0, 0]);
});

test('speedOf reads back what withSpeed set, and normal speed is the default', () => {
  for (const speed of Seq.SPEEDS) assert.strictEqual(Seq.speedOf(Seq.withSpeed(clip(10), speed)), speed);
  assert.strictEqual(Seq.speedOf(clip(10)), 1);
  assert.strictEqual(Seq.speedOf(Seq.withSpeed(clip(10), 3)), 1, 'a speed that is not offered');
  assert.deepStrictEqual(Seq.withSpeed(Seq.withSpeed(clip(10), 4), 0.5), clip(10, { hold: false, step: 1, times: 2 }));
});

test('total, starts and locate count a clip by the frames it shows', () => {
  const clips = [Seq.withSpeed(clip(4), 0.5), Seq.withSpeed(clip(6), 2), clip(2)];
  assert.strictEqual(Seq.total(clips), 13);
  assert.deepStrictEqual(Seq.starts(clips), [0, 8, 11]);
  assert.deepStrictEqual(Seq.locate(clips, 7), { clip: 0, frame: 3 });
  assert.deepStrictEqual(Seq.locate(clips, 8), { clip: 1, frame: 0 });
  assert.deepStrictEqual(Seq.locate(clips, 10), { clip: 1, frame: 4 });
  assert.deepStrictEqual(Seq.locate(clips, 12), { clip: 2, frame: 1 });
  assert.strictEqual(Seq.locate(clips, 13), null);
});

test('positionOf finds a frame in a slowed or sped-up clip', () => {
  const slow = [clip(3), Seq.withSpeed(clip(4), 0.5)];
  assert.strictEqual(Seq.positionOf(slow, 1, 2), 3 + 4);
  assert.deepStrictEqual(Seq.locate(slow, Seq.positionOf(slow, 1, 2)), { clip: 1, frame: 2 });
  const fast = [Seq.withSpeed(clip(9), 2)];
  assert.strictEqual(Seq.positionOf(fast, 0, 4), 2);
  assert.strictEqual(Seq.positionOf(fast, 0, 5), 2, 'a skipped frame counts as the one before it');
  const back = [Seq.withSpeed(clip(9, { reverse: true }), 2)];
  assert.strictEqual(Seq.positionOf(back, 0, 8), 0);
  assert.strictEqual(Seq.positionOf(back, 0, 4), 2);
});

test('a change of speed counts as a change', () => {
  assert.strictEqual(Seq.sameUse(clip(10), Seq.withSpeed(clip(10), 1)), true);
  assert.strictEqual(Seq.sameUse(clip(10), Seq.withSpeed(clip(10), 2)), false);
  assert.strictEqual(Seq.sameUse(clip(10), Seq.withSpeed(clip(10), 0.5)), false);
});

test('holdAt cuts the clip in three around the held frame', () => {
  const a = clip(3);
  const b = clip(10);
  const held = Seq.holdAt([a, b], 1, 4, 5);
  assert.strictEqual(held.index, 2);
  assert.strictEqual(held.clips.length, 4);
  assert.strictEqual(held.clips[0], a);
  assert.deepStrictEqual(framesOf(held.clips.slice(1)), [0, 1, 2, 3, 4, 4, 4, 4, 4, 5, 6, 7, 8, 9]);
  assert.strictEqual(Seq.isHold(held.clips[2]), true);
  assert.strictEqual(Seq.isHold(held.clips[1]), false);
});

test('holding the first or the last frame leaves no empty clip', () => {
  const first = Seq.holdAt([clip(4)], 0, 0, 3);
  assert.strictEqual(first.clips.length, 2);
  assert.strictEqual(first.index, 0);
  assert.deepStrictEqual(framesOf(first.clips), [0, 0, 0, 1, 2, 3]);
  const last = Seq.holdAt([clip(4)], 0, 3, 3);
  assert.strictEqual(last.clips.length, 2);
  assert.strictEqual(last.index, 1);
  assert.deepStrictEqual(framesOf(last.clips), [0, 1, 2, 3, 3, 3]);
});

test('holdAt on a reversed clip keeps the order it plays in', () => {
  const held = Seq.holdAt([clip(6, { reverse: true })], 0, 2, 3);
  assert.strictEqual(held.index, 1);
  assert.deepStrictEqual(framesOf(held.clips), [5, 4, 3, 2, 2, 2, 1, 0]);
});

test('holdAt keeps the speed of the rest of the clip', () => {
  const fast = Seq.holdAt([Seq.withSpeed(clip(9), 2)], 0, 4, 3);
  assert.deepStrictEqual(framesOf(fast.clips), [0, 2, 4, 4, 4, 6, 8]);
  const fastBack = Seq.holdAt([Seq.withSpeed(clip(9, { reverse: true }), 2)], 0, 4, 3);
  assert.deepStrictEqual(framesOf(fastBack.clips), [8, 6, 4, 4, 4, 2, 0]);
  const slow = Seq.holdAt([Seq.withSpeed(clip(3), 0.5)], 0, 1, 5);
  assert.deepStrictEqual(framesOf(slow.clips), [0, 0, 1, 1, 1, 1, 1, 2, 2]);
});

test('holdAt on a held frame only changes how long it is held', () => {
  const once = Seq.holdAt([clip(10)], 0, 4, 5);
  const again = Seq.holdAt(once.clips, once.index, 4, 12);
  assert.strictEqual(again.clips.length, 3);
  assert.strictEqual(again.index, 1);
  assert.strictEqual(Seq.used(again.clips[1]), 12);
  assert.deepStrictEqual(framesOf(again.clips).filter((f) => f !== 4), [0, 1, 2, 3, 5, 6, 7, 8, 9]);
});

test('a held frame that is trimmed out to more frames is an ordinary clip again', () => {
  const held = Seq.holdAt([clip(49)], 0, 20, 7);
  const hold = held.clips[held.index];
  const wider = Seq.trim(hold, 20, 29);
  assert.strictEqual(Seq.isHold(wider), false);
  assert.strictEqual(Seq.speedOf(wider), 1);
  assert.strictEqual(Seq.used(wider), 10);
  assert.deepStrictEqual(framesOf([wider]), [20, 21, 22, 23, 24, 25, 26, 27, 28, 29]);
  const all = Seq.trim(hold, 0, 48);
  assert.strictEqual(Seq.used(all), 49, 'Use all on a held frame');
  assert.ok(Seq.SPEEDS.includes(Seq.speedOf(all)));
});

test('moving a held frame to another frame keeps it held', () => {
  const held = Seq.holdAt([clip(49)], 0, 20, 7);
  const moved = Seq.trimTyped(held.clips[held.index], '25', '25');
  assert.strictEqual(Seq.isHold(moved), true);
  assert.deepStrictEqual(framesOf([moved]), [24, 24, 24, 24, 24, 24, 24]);
});

test('a slowed clip trimmed to one frame is not a hold, and keeps its speed when widened', () => {
  const one = Seq.trim(Seq.withSpeed(clip(10), 0.5), 4, 4);
  assert.strictEqual(Seq.isHold(one), false);
  assert.strictEqual(Seq.speedOf(Seq.trim(one, 2, 6)), 0.5);
});

test('every speed a clip can get is one of the speeds offered', () => {
  const held = Seq.holdAt([Seq.withSpeed(clip(49), 2)], 0, 20, 7);
  for (const c of held.clips) {
    if (Seq.isHold(c)) continue;
    assert.ok(Seq.SPEEDS.includes(Seq.speedOf(c)), String(Seq.speedOf(c)));
  }
  assert.strictEqual(Seq.isHold(Seq.withSpeed(held.clips[held.index], 0.5)), false, 'a speed makes it a clip, not a hold');
});

test('holdAt does not change its input', () => {
  const original = clip(10);
  const clips = [original];
  Seq.holdAt(clips, 0, 4, 5);
  assert.deepStrictEqual(clips, [clip(10)]);
  assert.strictEqual(clips[0], original);
});

test('outAndBack is not offered when the frames between the ends are none', () => {
  assert.strictEqual(Seq.outAndBack([Seq.withSpeed(clip(2), 0.25)], 0), null, 'two frames, however slowly');
});

test('trim keeps the speed of a clip', () => {
  assert.deepStrictEqual(framesOf([Seq.trim(Seq.withSpeed(clip(10), 0.5), 2, 3)]), [2, 2, 3, 3]);
});

// What a list shows, frame by frame: "clip:frame", and for a mixed frame
// "under>clip:frame@percent of the clip fading in".
const mixed = (clips) => Array.from({ length: Seq.total(clips) }, (_, pos) => {
  const at = Seq.locate(clips, pos);
  const top = at.clip + ':' + at.frame;
  return at.under ? at.under.clip + ':' + at.under.frame + '>' + top + '@' + Math.round(at.mix * 100) : top;
});

test('a fade makes two clips share frames, and the sequence that much shorter', () => {
  const clips = [clip(6), Seq.withFade(clip(6), 2)];
  assert.strictEqual(Seq.total(clips), 10);
  assert.deepStrictEqual(Seq.starts(clips), [0, 4]);
  assert.deepStrictEqual(mixed(clips), ['0:0', '0:1', '0:2', '0:3', '0:4>1:0@33', '0:5>1:1@67', '1:2', '1:3', '1:4', '1:5']);
});

test('the mix never starts at nothing or ends at everything', () => {
  const clips = [clip(20), Seq.withFade(clip(20), 4)];
  const mixes = Array.from({ length: Seq.total(clips) }, (_, pos) => Seq.locate(clips, pos).mix).filter((m) => m !== undefined);
  assert.deepStrictEqual(mixes, [0.2, 0.4, 0.6, 0.8]);
});

test('without a fade a position is a clip and a frame, nothing more', () => {
  assert.deepStrictEqual(Seq.locate([clip(4), clip(4)], 4), { clip: 1, frame: 0 });
  assert.deepStrictEqual(Seq.locate([clip(4), Seq.withFade(clip(4), 0)], 4), { clip: 1, frame: 0 });
});

test('the first clip has nothing to fade from', () => {
  const clips = [Seq.withFade(clip(6), 3), clip(6)];
  assert.strictEqual(Seq.fadeOf(clips, 0), 0);
  assert.strictEqual(Seq.maxFade(clips, 0), 0);
  assert.strictEqual(Seq.total(clips), 12);
  assert.deepStrictEqual(Seq.locate(clips, 0), { clip: 0, frame: 0 });
});

test('a fade is at most half of each of the two clips', () => {
  assert.strictEqual(Seq.maxFade([clip(10), clip(6)], 1), 3);
  assert.strictEqual(Seq.maxFade([clip(5), clip(40)], 1), 2);
  assert.strictEqual(Seq.maxFade([clip(1), clip(40)], 1), 0);
  const clips = [clip(10), Seq.withFade(clip(6), 99)];
  assert.strictEqual(Seq.fadeOf(clips, 1), 3);
  assert.strictEqual(Seq.total(clips), 13);
});

test('a clip that fades in and is faded over at its end keeps frames of its own in between', () => {
  const clips = [clip(4), Seq.withFade(clip(4), 2), Seq.withFade(clip(4), 2)];
  assert.deepStrictEqual(Seq.starts(clips), [0, 2, 4]);
  assert.strictEqual(Seq.total(clips), 8);
  assert.deepStrictEqual(mixed(clips), ['0:0', '0:1', '0:2>1:0@33', '0:3>1:1@67', '1:2>2:0@33', '1:3>2:1@67', '2:2', '2:3']);
  const longer = [clip(6), Seq.withFade(clip(6), 3), Seq.withFade(clip(6), 3)];
  assert.ok(mixed(longer).every((s) => s.split('>').length <= 2), 'never three clips in one frame');
});

test('a fade follows trimming: a shortened clip shortens its fade', () => {
  const clips = [clip(20), Seq.withFade(clip(20), 8)];
  assert.strictEqual(Seq.fadeOf(clips, 1), 8);
  const trimmed = [Seq.trim(clips[0], 0, 5), clips[1]];
  assert.strictEqual(Seq.fadeOf(trimmed, 1), 3);
  assert.strictEqual(Seq.total(trimmed), 6 + 20 - 3);
  assert.strictEqual(trimmed[1].fade, 8, 'what was asked for is kept, and comes back when there is room');
});

test('fades count frames as shown, so they follow speed, direction and holds', () => {
  const slow = [Seq.withSpeed(clip(4), 0.5), Seq.withFade(clip(8, { reverse: true }), 2)];
  assert.deepStrictEqual(mixed(slow).slice(4, 9), ['0:2', '0:2', '0:3>1:7@33', '0:3>1:6@67', '1:5']);
  const held = Seq.holdAt([clip(10), Seq.withFade(clip(10), 4)], 1, 0, 6);
  assert.strictEqual(Seq.fadeOf(held.clips, 1), 3, 'the hold is six frames long, so three can be shared');
});

test('positionOf and starts agree with locate across a fade', () => {
  const clips = [clip(10), Seq.withFade(clip(10), 4), clip(5)];
  assert.strictEqual(Seq.positionOf(clips, 1, 0), 6);
  assert.strictEqual(Seq.positionOf(clips, 1, 9), 15);
  assert.strictEqual(Seq.positionOf(clips, 2, 0), 16);
  for (let f = 0; f < 10; f++) {
    const at = Seq.locate(clips, Seq.positionOf(clips, 1, f));
    assert.deepStrictEqual([at.clip, at.frame], [1, f]);
  }
  assert.strictEqual(Seq.locate(clips, Seq.total(clips)), null);
});

test('a fade follows its clip when the clip is moved or copied', () => {
  const faded = Seq.withFade(clip(10), 4);
  assert.strictEqual(Seq.duplicate([clip(10), faded], 1)[2].fade, 4);
  assert.strictEqual(Seq.duplicate([clip(10), faded], 1)[1].fade, 4);
  assert.strictEqual(Seq.move([clip(10), faded, clip(10)], 1, 2)[2].fade, 4);
  assert.strictEqual(Seq.move([clip(10), faded, clip(10)], 1, 0)[0].fade, 4, 'kept, and unused while it is first');
});

test('a clip cut from another does not take over its fade', () => {
  const faded = Seq.withFade(clip(10), 4);
  assert.strictEqual(Seq.outAndBack([clip(10), faded], 1)[2].fade, 0);
  const held = Seq.holdAt([clip(10), faded], 1, 5, 4).clips;
  assert.deepStrictEqual(held.slice(1).map((c) => c.fade), [4, 0, 0], 'the fade stays with what plays first');
  const heldBack = Seq.holdAt([clip(10), Seq.withFade(clip(10, { reverse: true }), 4)], 1, 5, 4).clips;
  assert.deepStrictEqual(heldBack.slice(1).map((c) => c.fade), [4, 0, 0]);
  assert.strictEqual(faded.fade, 4, 'the input is unchanged');
});

test('a change of fade counts as a change, and withFade takes whole frames from zero up', () => {
  assert.strictEqual(Seq.sameUse(clip(10), Seq.withFade(clip(10), 0)), true);
  assert.strictEqual(Seq.sameUse(clip(10), Seq.withFade(clip(10), 3)), false);
  assert.strictEqual(Seq.withFade(clip(10), -4).fade, 0);
  assert.strictEqual(Seq.withFade(clip(10), 2.6).fade, 3);
  assert.strictEqual(Seq.withFade(clip(10), 'abc').fade, 0);
});

test('outAndBack on a sped-up clip plays the frames it took, the other way', () => {
  // 0..8 at double speed takes 0, 2, 4, 6, 8: the way back is 6, 4, 2.
  assert.deepStrictEqual(framesOf(Seq.outAndBack([Seq.withSpeed(clip(9), 2)], 0)), [0, 2, 4, 6, 8, 6, 4, 2]);
  // 0..7 takes 0, 2, 4, 6: the turning frame 6 is not shown twice.
  assert.deepStrictEqual(framesOf(Seq.outAndBack([Seq.withSpeed(clip(8), 2)], 0)), [0, 2, 4, 6, 4, 2]);
  // Reversed: 7, 5, 3, 1 and back up through 3, 5.
  assert.deepStrictEqual(framesOf(Seq.outAndBack([Seq.withSpeed(clip(8, { reverse: true }), 2)], 0)), [7, 5, 3, 1, 3, 5]);
  assert.deepStrictEqual(framesOf(Seq.outAndBack([Seq.withSpeed(clip(13), 4)], 0)), [0, 4, 8, 12, 8, 4]);
  // Slowed: every frame twice, both ways.
  assert.deepStrictEqual(framesOf(Seq.outAndBack([Seq.withSpeed(clip(4), 0.5)], 0)), [0, 0, 1, 1, 2, 2, 3, 3, 2, 2, 1, 1]);
});

test('outAndBack needs three taken frames, whatever the range', () => {
  assert.strictEqual(Seq.outAndBack([Seq.withSpeed(clip(8), 4)], 0), null, '0..7 at step 4 takes only 0 and 4');
  assert.notStrictEqual(Seq.outAndBack([Seq.withSpeed(clip(9), 4)], 0), null);
});

test('a fade is never asked for beyond what a project file may hold', () => {
  assert.strictEqual(Seq.withFade(clip(10), 1000).fade, Seq.MAX_FADE);
  assert.strictEqual(Seq.withFade(clip(10), Seq.MAX_FADE).fade, Seq.MAX_FADE);
});

test('grid refuses a sheet that is too wide even when it is short enough', () => {
  // 4 frames of 600 x 10 make a 2 x 2 grid, 1200 wide and 20 high.
  assert.strictEqual(Seq.grid(4, 600, 10, 1000), null);
  assert.strictEqual(Seq.grid(4, 10, 600, 1000), null);
  assert.deepStrictEqual(Seq.grid(4, 500, 10, 1000), { cols: 2, rows: 2, width: 1000, height: 20 });
});

test('trimTyped reads frame numbers from 1', () => {
  assert.deepStrictEqual(Seq.trimTyped(clip(49), '11', '40'), clip(49, { first: 10, last: 39 }));
  assert.deepStrictEqual(Seq.trimTyped(clip(49), ' 2.6 ', '30'), clip(49, { first: 2, last: 29 }));
});

test('an emptied or non-numeric trim box leaves the trim alone', () => {
  const trimmed = clip(49, { first: 10, last: 39 });
  assert.strictEqual(Seq.trimTyped(trimmed, '11', ''), null);
  assert.strictEqual(Seq.trimTyped(trimmed, '', '40'), null);
  assert.strictEqual(Seq.trimTyped(trimmed, '   ', '40'), null);
  assert.strictEqual(Seq.trimTyped(trimmed, 'abc', '40'), null);
});

test('trimTyped keeps numbers outside the clip inside it', () => {
  assert.deepStrictEqual(Seq.trimTyped(clip(49), '0', '9999'), clip(49));
  assert.deepStrictEqual(Seq.trimTyped(clip(49), '-5', '49'), clip(49));
});

test('sameUse compares the frames a clip shows, not the object', () => {
  assert.strictEqual(Seq.sameUse(clip(10), clip(10)), true);
  assert.strictEqual(Seq.sameUse(clip(10), clip(10, { last: 8 })), false);
  assert.strictEqual(Seq.sameUse(clip(10), clip(10, { first: 1 })), false);
  assert.strictEqual(Seq.sameUse(clip(10), clip(10, { reverse: true })), false);
});

test('rate takes a value in range as it is, to two decimals', () => {
  assert.deepStrictEqual(Seq.rate('24', 16), { value: 24, adjusted: null });
  assert.deepStrictEqual(Seq.rate('12.5', 16), { value: 12.5, adjusted: null });
  assert.deepStrictEqual(Seq.rate('16.004', 16), { value: 16, adjusted: null });
  assert.deepStrictEqual(Seq.rate(23.976023976, 16), { value: 23.98, adjusted: null });
  assert.deepStrictEqual(Seq.rate('1', 16), { value: 1, adjusted: null });
  assert.deepStrictEqual(Seq.rate('120', 16), { value: 120, adjusted: null });
});

test('rate brings a value outside 1 to 120 into range', () => {
  assert.deepStrictEqual(Seq.rate('0', 16), { value: 1, adjusted: 'limited' });
  assert.deepStrictEqual(Seq.rate('-3', 16), { value: 1, adjusted: 'limited' });
  assert.deepStrictEqual(Seq.rate('999', 16), { value: 120, adjusted: 'limited' });
  // What a crafted file header can claim: far below one, or absurdly high.
  assert.deepStrictEqual(Seq.rate(0.001, 16), { value: 1, adjusted: 'limited' });
  assert.deepStrictEqual(Seq.rate(1.6e19, 16), { value: 120, adjusted: 'limited' });
});

test('rate keeps the current value when there is no number', () => {
  for (const nothing of ['', '   ', 'abc', NaN, Infinity, null, undefined]) {
    assert.deepStrictEqual(Seq.rate(nothing, 24), { value: 24, adjusted: 'kept' }, String(nothing));
  }
});

test('unusedSources lists what no clip in any list uses', () => {
  const a = { name: 'a' };
  const b = { name: 'b' };
  const c = { name: 'c' };
  const lists = [[{ source: a }], [{ source: a }, { source: b }]];
  assert.deepStrictEqual(Seq.unusedSources(new Set([a, b, c]), lists), [c]);
  assert.deepStrictEqual(Seq.unusedSources(new Set([a, b, c]), []), [a, b, c]);
});

test('ends gives the source frames a clip shows first and last', () => {
  assert.deepStrictEqual(Seq.ends(clip(81)), { first: 0, last: 80 });
  assert.deepStrictEqual(Seq.ends(clip(81, { first: 10, last: 19 })), { first: 10, last: 19 });
  assert.deepStrictEqual(Seq.ends(clip(81, { first: 10, last: 19, reverse: true })), { first: 19, last: 10 });
  // double speed takes every other frame, counted from where the clip starts playing
  assert.deepStrictEqual(Seq.ends(Seq.withSpeed(clip(10), 2)), { first: 0, last: 8 });
  assert.deepStrictEqual(Seq.ends(Seq.withSpeed(clip(10, { reverse: true }), 2)), { first: 9, last: 1 });
  assert.deepStrictEqual(Seq.ends(Seq.withSpeed(clip(10), 0.5)), { first: 0, last: 9 });
  // and agrees with what locate shows at the clip's two ends
  for (const c of [clip(7), clip(9, { first: 2, last: 6, reverse: true }), Seq.withSpeed(clip(11), 4), Seq.withSpeed(clip(5), 0.25)]) {
    assert.strictEqual(Seq.locate([c], 0).frame, Seq.ends(c).first);
    assert.strictEqual(Seq.locate([c], Seq.total([c]) - 1).frame, Seq.ends(c).last);
  }
});

test('a colour correction counts as a change to the clip, and follows its copies', () => {
  const colour = { gain: [1.1, 1, 0.9], offset: [2, 0, -2] };
  const plain = clip(10);
  const tinted = { ...plain, colour };
  assert.strictEqual(Seq.sameUse(plain, tinted), false);
  assert.strictEqual(Seq.sameUse(tinted, { ...plain, colour: { gain: [1.1, 1, 0.9], offset: [2, 0, -2] } }), true);
  assert.strictEqual(Seq.sameUse(tinted, { ...plain, colour: { gain: [1.1, 1, 0.9], offset: [2, 0, -3] } }), false);
  assert.strictEqual(Seq.sameUse(plain, { ...plain, colour: null }), true);
  // trimming, speed, fades, copies and holds all keep it
  assert.deepStrictEqual(Seq.trim(tinted, 2, 5).colour, colour);
  assert.deepStrictEqual(Seq.withSpeed(tinted, 2).colour, colour);
  assert.deepStrictEqual(Seq.withFade(tinted, 3).colour, colour);
  assert.deepStrictEqual(Seq.duplicate([tinted], 0)[1].colour, colour);
  assert.deepStrictEqual(Seq.outAndBack([tinted], 0)[1].colour, colour);
  assert.ok(Seq.holdAt([tinted], 0, 4, 8).clips.every((c) => c.colour === colour));
});

test('room drops the undo steps only when that lets the new clip in', () => {
  assert.strictEqual(Seq.room(600, 300, 400, 1000), 'fits');
  assert.strictEqual(Seq.room(600, 600, 400, 1000), 'fits');
  // 800 held, of which 300 is the sequence: without undo the 500 fit.
  assert.strictEqual(Seq.room(800, 300, 500, 1000), 'drop-history');
  // Too large even with the undo steps gone: they are left alone.
  assert.strictEqual(Seq.room(800, 300, 800, 1000), 'too-large');
  assert.strictEqual(Seq.room(0, 0, 1001, 1000), 'too-large');
});

test('a hold is from 2 to MAX_HOLD frames, and holdAt keeps to the top of it', () => {
  assert.strictEqual(Seq.MAX_HOLD, 600);
  assert.strictEqual(Seq.holdCount('8'), 8);
  assert.strictEqual(Seq.holdCount(' 2 '), 2);
  assert.strictEqual(Seq.holdCount('600'), 600);
  assert.strictEqual(Seq.holdCount('7.6'), 8);
  for (const bad of ['', ' ', '1', '601', 'x', 'Infinity', '1e9', null]) assert.strictEqual(Seq.holdCount(bad), null, String(bad));
  const held = Seq.holdAt([clip(10)], 0, 5, 1e9).clips.find(Seq.isHold);
  assert.strictEqual(held.times, Seq.MAX_HOLD);
  // The Hold box on the page says the same.
  const page = require('fs').readFileSync(require('path').join(__dirname, '..', 'index.html'), 'utf8');
  const box = page.match(/<input id="hold-frames"[^>]*>/)[0];
  assert.match(box, new RegExp('min="' + Seq.MIN_HOLD + '"'));
  assert.match(box, new RegExp('max="' + Seq.MAX_HOLD + '"'));
});

test('a file is read as its header says when the header can be believed', () => {
  assert.deepStrictEqual(Seq.readPlan({ frames: 81, fps: 16 }, 5.06, 24), { count: 81, rate: 16, guessed: false });
  // Forge clips: 49 frames at 16 fps play for 3.0625 s; a little slack, as the player's length is not exact.
  assert.deepStrictEqual(Seq.readPlan({ frames: 49, fps: 16 }, 3.0625, 24), { count: 49, rate: 16, guessed: false });
  assert.deepStrictEqual(Seq.readPlan({ frames: 49, fps: 16 }, 3.0, 24), { count: 49, rate: 16, guessed: false });
  assert.deepStrictEqual(Seq.readPlan({ frames: 1, fps: 16 }, 0.0625, 24), { count: 1, rate: 16, guessed: false });
  // The player gives no length: the header is all there is.
  assert.deepStrictEqual(Seq.readPlan({ frames: 81, fps: 16 }, Infinity, 24), { count: 81, rate: 16, guessed: false });
  assert.deepStrictEqual(Seq.readPlan({ frames: 81, fps: 16 }, NaN, 24), { count: 81, rate: 16, guessed: false });
});

test('a header that claims more frames than the video plays is not believed', () => {
  assert.deepStrictEqual(Seq.readPlan({ frames: 3000000, fps: 16 }, 3.0625, 16), { count: 49, rate: 16, guessed: true });
  assert.deepStrictEqual(Seq.readPlan({ frames: 200, fps: 16 }, 3.0625, 16), { count: 49, rate: 16, guessed: true });
});

test('a header rate outside 1 to 120 fps is not believed, so it cannot vouch for its own frame count', () => {
  // 12288 frames in 0.75 s is 16384 fps: the count fits that rate, but no clip has it.
  assert.deepStrictEqual(Seq.readPlan({ frames: 12288, fps: 16384 }, 0.75, 16), { count: 12, rate: 16, guessed: true });
  assert.strictEqual(Seq.readPlan({ frames: 10, fps: 0.5 }, 20, 16).guessed, true);
  assert.strictEqual(Seq.readPlan({ frames: 10, fps: NaN }, 1, 16).guessed, true);
  assert.strictEqual(Seq.readPlan({ frames: 2.5, fps: 16 }, 1, 16).guessed, true);
});

test('more than MAX_FRAMES frames are refused, from the header and from the length', () => {
  assert.strictEqual(Seq.MAX_FRAMES, 7200);
  assert.strictEqual(Seq.readPlan({ frames: 7200, fps: 120 }, 60, 16).count, 7200);
  assert.throws(() => Seq.readPlan({ frames: 7201, fps: 120 }, 60.01, 16), /7201 frames.*7200/);
  assert.throws(() => Seq.readPlan({ frames: 7201, fps: 120 }, NaN, 16), /7201 frames/);
  assert.throws(() => Seq.readPlan(null, 3600, 16), /57600 frames/);
  assert.strictEqual(Seq.readPlan(null, 450, 16).count, 7200);
});

test('a video with no length the browser can read is refused with its own message', () => {
  for (const seconds of [Infinity, NaN, 0, -1]) assert.throws(() => Seq.readPlan(null, seconds, 16), /how long/);
  assert.deepStrictEqual(Seq.readPlan(null, 0.01, 16), { count: 1, rate: 16, guessed: true });
});

test('sourceBytes counts each source once, and leaves out the ones still in use', () => {
  const a = { frames: new Array(10), width: 2, height: 2 }; // 160 bytes
  const b = { frames: new Array(5), width: 4, height: 1 };  // 80 bytes
  const use = (source) => ({ source, frames: source.frames.length, first: 0, last: source.frames.length - 1, reverse: false });
  const lists = [[use(a), use(a)], [use(b), use(a)]];
  assert.strictEqual(Seq.sourceBytes(lists, []), 240);
  assert.strictEqual(Seq.sourceBytes(lists, [[use(a)]]), 80);
  assert.strictEqual(Seq.sourceBytes(lists, [[use(a)], [use(b)]]), 0);
  assert.strictEqual(Seq.sourceBytes([], []), 0);
});

test('frameBytes is four bytes a pixel, and heldBytes counts each source once', () => {
  assert.strictEqual(Seq.frameBytes(3, 4, 5), 240);
  assert.strictEqual(Seq.frameBytes(81, 832, 480), 129392640);
  const a = { frames: new Array(2), width: 10, height: 20 }; // 1600 bytes
  const b = { frames: new Array(1), width: 3, height: 3 };   // 36 bytes
  assert.strictEqual(Seq.heldBytes([a, a, b]), 1636);
  assert.strictEqual(Seq.heldBytes(new Set([a])), 1600);
  assert.strictEqual(Seq.heldBytes([]), 0);
});

test('fadeTyped reads a fade from its box, and an empty or non-numeric box is no fade', () => {
  const c = clip(10);
  assert.strictEqual(Seq.fadeTyped(c, '4').fade, 4);
  assert.strictEqual(Seq.fadeTyped(c, ' 3 ').fade, 3);
  assert.strictEqual(Seq.fadeTyped(c, '2.6').fade, 3);
  assert.strictEqual(Seq.fadeTyped(c, '-3').fade, 0);
  assert.strictEqual(Seq.fadeTyped(c, '0').fade, 0);
  assert.strictEqual(Seq.fadeTyped(c, '1e5').fade, Seq.MAX_FADE);
  for (const text of ['', '   ', 'abc', '4 frames', 'NaN', 'Infinity']) assert.strictEqual(Seq.fadeTyped(c, text), null, JSON.stringify(text));
  assert.strictEqual(c.fade, undefined, 'the clip itself is not changed');
});

test('clipEdge: Up goes to the start of the clip, then the start of the one before', () => {
  const clips = [clip(10), clip(6), clip(8)]; // starts 0, 10, 16; ends 9, 15, 23
  assert.strictEqual(Seq.clipEdge(clips, 12, -1), 10);
  assert.strictEqual(Seq.clipEdge(clips, 10, -1), 0);
  assert.strictEqual(Seq.clipEdge(clips, 20, -1), 16);
  assert.strictEqual(Seq.clipEdge(clips, 16, -1), 10);
  assert.strictEqual(Seq.clipEdge(clips, 5, -1), 0);
  assert.strictEqual(Seq.clipEdge(clips, 0, -1), 0, 'the first frame of the first clip stays');
});

test('clipEdge: Down goes to the end of the clip, then the end of the next', () => {
  const clips = [clip(10), clip(6), clip(8)];
  assert.strictEqual(Seq.clipEdge(clips, 0, 1), 9);
  assert.strictEqual(Seq.clipEdge(clips, 9, 1), 15);
  assert.strictEqual(Seq.clipEdge(clips, 12, 1), 15);
  assert.strictEqual(Seq.clipEdge(clips, 15, 1), 23);
  assert.strictEqual(Seq.clipEdge(clips, 23, 1), 23, 'the last frame of the last clip stays');
});

test('clipEdge: a clip that fades in starts where its fade starts', () => {
  // The second clip fades in over 4 frames: starts 0, 6, 16; ends 9, 15, 25.
  const clips = [clip(10), Seq.withFade(clip(10), 4), clip(10)];
  assert.deepStrictEqual(Seq.starts(clips), [0, 6, 16]);
  assert.strictEqual(Seq.clipEdge(clips, 7, -1), 6, 'inside the fade the clip fading in is the clip');
  assert.strictEqual(Seq.clipEdge(clips, 6, -1), 0);
  assert.strictEqual(Seq.clipEdge(clips, 3, -1), 0);
  assert.strictEqual(Seq.clipEdge(clips, 0, 1), 9, 'the first clip ends inside the fade');
  assert.strictEqual(Seq.clipEdge(clips, 9, 1), 15, 'and from there Down goes on to the end of the next');
  assert.strictEqual(Seq.clipEdge(clips, 6, 1), 15);
  assert.strictEqual(Seq.clipEdge(clips, 15, 1), 25);
  assert.strictEqual(Seq.clipEdge(clips, 20, -1), 16);
  assert.strictEqual(Seq.clipEdge(clips, 16, -1), 6);
});

test('clipEdge with one clip goes to its ends, and gives null outside the sequence', () => {
  const one = [clip(5)];
  assert.strictEqual(Seq.clipEdge(one, 3, -1), 0);
  assert.strictEqual(Seq.clipEdge(one, 3, 1), 4);
  assert.strictEqual(Seq.clipEdge(one, 0, -1), 0);
  assert.strictEqual(Seq.clipEdge(one, 4, 1), 4);
  assert.strictEqual(Seq.clipEdge([], 0, 1), null);
  assert.strictEqual(Seq.clipEdge(one, 5, -1), null);
  assert.strictEqual(Seq.clipEdge(one, -1, 1), null);
});

test('clipEdge follows speed, holds and a reversed clip', () => {
  // Half speed doubles the clip: 4 frames shown 8 long; a hold is 6 frames.
  const clips = [Seq.withSpeed(clip(4), 0.5), clip(10, { first: 2, last: 4, reverse: true })];
  const held = Seq.holdAt(clips, 1, 3, 6).clips; // [slowed 8], [4], [3 held 6], [2]
  assert.deepStrictEqual(Seq.starts(held), [0, 8, 9, 15]);
  assert.strictEqual(Seq.clipEdge(held, 0, 1), 7);
  assert.strictEqual(Seq.clipEdge(held, 7, 1), 8);
  assert.strictEqual(Seq.clipEdge(held, 8, 1), 14);
  assert.strictEqual(Seq.clipEdge(held, 12, -1), 9);
  assert.strictEqual(Seq.clipEdge(held, 15, -1), 9);
});

test('describe says which frames a clip uses, and how', () => {
  assert.strictEqual(Seq.describe([clip(81)], 0), '81 frames');
  assert.strictEqual(Seq.describe([clip(81, { first: 10, last: 59, reverse: true })], 0), 'frames 11 to 60 of 81, backwards');
  assert.strictEqual(Seq.describe([Seq.withSpeed(clip(20), 2)], 0), '20 frames, 200% speed');
  assert.strictEqual(Seq.describe([Seq.withSpeed(clip(20, { first: 1 }), 0.25)], 0), 'frames 2 to 20 of 20, 25% speed');
  assert.strictEqual(Seq.describe([clip(10), Seq.withFade(clip(10), 1)], 1), '10 frames, fades in over 1 frame');
  assert.strictEqual(Seq.describe([clip(10), Seq.withFade(clip(10, { reverse: true }), 3)], 1), '10 frames, backwards, fades in over 3 frames');
  assert.strictEqual(Seq.describe([clip(10), Seq.withFade(clip(10), 30)], 1), '10 frames, fades in over 5 frames', 'the fade that fits, not the one asked for');
  assert.strictEqual(Seq.describe([clip(10, { colour: { gain: [1, 1, 1], offset: [4, 0, 0] } })], 0), '10 frames, colour matched');
  assert.strictEqual(Seq.describe([clip(10, { fade: 4 })], 0), '10 frames', 'the first clip has nothing to fade from');
});

test('describe says which frame a hold holds, and for how long', () => {
  const held = Seq.holdAt([clip(49)], 0, 20, 8).clips;
  assert.strictEqual(Seq.describe(held, 0), 'frames 1 to 20 of 49');
  assert.strictEqual(Seq.describe(held, 1), 'frame 21 of 49, held for 8 frames');
  assert.strictEqual(Seq.describe(held, 2), 'frames 22 to 49 of 49');
  const faded = [clip(10), Seq.withFade(held[1], 2)];
  assert.strictEqual(Seq.describe(faded, 1), 'frame 21 of 49, held for 8 frames, fades in over 2');
});

test('fadeNote says what the fade does, or why there is none', () => {
  const mixes = 'Mixes the end of the clip before into the start of this one.';
  assert.strictEqual(Seq.fadeNote([], -1), mixes);
  assert.strictEqual(Seq.fadeNote([clip(10)], 3), mixes);
  assert.strictEqual(Seq.fadeNote([clip(10), clip(10)], 0), 'The first clip has no clip before it to fade from.');
  assert.strictEqual(Seq.fadeNote([clip(1), clip(10)], 1), 'One of the two clips is too short to share a frame.');
  assert.strictEqual(Seq.fadeNote([clip(10), Seq.withFade(clip(4), 3)], 1), 'Only 2 fit: a fade is at most half of each of the two clips.');
  assert.strictEqual(Seq.fadeNote([clip(10), Seq.withFade(clip(4), 2)], 1), 'Fades in from the clip before over 2 frames. The sequence is 2 shorter.');
  assert.strictEqual(Seq.fadeNote([clip(10), Seq.withFade(clip(4), 1)], 1), 'Fades in from the clip before over 1 frame. The sequence is 1 shorter.');
  assert.strictEqual(Seq.fadeNote([clip(10), clip(12)], 1), mixes.slice(0, -1) + '. Up to 5 frames here.');
});

test('matchFrames: the first frame this clip shows against the last the clip before shows', () => {
  assert.deepStrictEqual(Seq.matchFrames([clip(10), clip(10, { first: 2, last: 7 })], 1), { frame: 2, before: 0, beforeFrame: 9 });
  assert.deepStrictEqual(Seq.matchFrames([clip(10, { reverse: true }), clip(10, { first: 2, last: 7, reverse: true })], 1), { frame: 7, before: 0, beforeFrame: 0 });
  assert.deepStrictEqual(Seq.matchFrames([Seq.withSpeed(clip(10), 2), clip(5), clip(6, { first: 1 })], 2), { frame: 1, before: 1, beforeFrame: 4 });
  assert.deepStrictEqual(Seq.matchFrames([Seq.withSpeed(clip(10), 2), clip(5)], 1), { frame: 0, before: 0, beforeFrame: 8 });
  assert.strictEqual(Seq.matchFrames([clip(10), clip(10)], 0), null, 'the first clip has nothing to match');
  assert.strictEqual(Seq.matchFrames([clip(10), clip(10)], 2), null);
});

test('STEPS are the steps the speeds give, and nothing else', () => {
  assert.deepStrictEqual(Seq.STEPS, [1, 2, 4]);
  for (const speed of Seq.SPEEDS) assert.ok(Seq.STEPS.includes(Seq.withSpeed(clip(10), speed).step), String(speed));
});
