'use strict';
// The rules of Spots in Edit (src/spot-form.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../src/spot-form.js');

const found = (s, bounds) => ({ ...s, state: 'found', bounds });

test('a spot is a whole click on the picture, being found; more clicks on and off the thing make it found again', () => {
  const s = S.spot({ x: 12.7, y: 3.2 }, 100, 50);
  assert.deepEqual([s.plus, s.minus, s.line, s.state], [[{ x: 12, y: 3 }], [], '', 'finding']);
  // A click at the very edge stays on the picture.
  assert.deepEqual(S.spot({ x: 100, y: -0.5 }, 100, 50).plus, [{ x: 99, y: 0 }]);
  const done = found(s, { x: 0, y: 0, width: 10, height: 10 });
  const more = S.click(done, { x: 40, y: 20 }, false, 100, 50).spot;
  assert.deepEqual([more.plus, more.minus, more.state], [[{ x: 12, y: 3 }, { x: 40, y: 20 }], [], 'finding']);
  const less = S.click(more, { x: 5, y: 6 }, true, 100, 50).spot;
  assert.deepEqual([less.plus.length, less.minus], [2, [{ x: 5, y: 6 }]]);
  assert.deepEqual(done.plus, [{ x: 12, y: 3 }], 'the spot given is not changed');
  // As many as main/workflow.js takes, and no more.
  let full = s;
  for (let i = 1; i < S.MAX_CLICKS; i++) full = S.click(full, { x: i, y: 1 }, false, 100, 50).spot;
  assert.equal(full.plus.length, S.MAX_CLICKS);
  assert.match(S.click(full, { x: 1, y: 1 }, false, 100, 50).error, /at most 32 clicks on the thing/);
  assert.ok(S.click(full, { x: 1, y: 1 }, true, 100, 50).spot, 'a click off it still goes');
});

test('what finds a spot is its clicks and the model; a badge sits in the middle of its mask, or on its click before', () => {
  const s = S.spot({ x: 10, y: 20 }, 100, 100);
  assert.deepEqual(S.values(s, 'sam3.safetensors'), { detect_model: 'sam3.safetensors', spot_plus: [{ x: 10, y: 20 }], spot_minus: [] });
  assert.deepEqual(S.badge(s), { x: 10.5, y: 20.5 });
  assert.deepEqual(S.badge(found(s, { x: 0, y: 10, width: 40, height: 20 })), { x: 20, y: 20 });
});

test('a click opens the spot whose badge it is on (the last drawn first), at any zoom; Shift and Alt need a spot chosen', () => {
  const a = found(S.spot({ x: 10, y: 10 }, 200, 200), { x: 0, y: 0, width: 20, height: 20 }); // badge at 10, 10
  const b = found(S.spot({ x: 14, y: 10 }, 200, 200), { x: 4, y: 0, width: 20, height: 20 }); // badge at 14, 10
  const spots = [a, b];
  const mods = { shift: false, alt: false };
  assert.deepEqual(S.act(spots, -1, { x: 15, y: 10 }, 1, mods, 200, 200), { does: 'open', at: 1 });
  assert.deepEqual(S.act(spots, -1, { x: 1, y: 10 }, 1, mods, 200, 200), { does: 'open', at: 0 });
  // The reach is in screen pixels: at 400 % the badge is a quarter as far in the picture.
  assert.deepEqual(S.act(spots, -1, { x: 1, y: 10 }, 4, mods, 200, 200), { does: 'new', at: 2 });
  assert.deepEqual(S.act(spots, -1, { x: 100, y: 100 }, 1, mods, 200, 200), { does: 'new', at: 2 });
  assert.match(S.act(spots, -1, { x: 200, y: 5 }, 1, mods, 200, 200).error, /Click on the picture/);
  // Shift and Alt change the spot chosen, also on a badge.
  assert.deepEqual(S.act(spots, 0, { x: 14, y: 10 }, 1, { shift: true, alt: false }, 200, 200), { does: 'plus', at: 0 });
  assert.deepEqual(S.act(spots, 1, { x: 90, y: 90 }, 1, { shift: false, alt: true }, 200, 200), { does: 'minus', at: 1 });
  assert.match(S.act(spots, -1, { x: 90, y: 90 }, 1, { shift: true, alt: false }, 200, 200).error, /Click on a thing first/);
  // A new one past the most there can be.
  const many = Array.from({ length: S.MAX_SPOTS }, (_, i) => S.spot({ x: (i % 8) * 25, y: Math.floor(i / 8) * 25 }, 200, 200));
  assert.match(S.act(many, -1, { x: 150, y: 150 }, 1, mods, 200, 200).error, /at most 16 spots/);
  assert.deepEqual(S.act(many, -1, { x: 0, y: 0 }, 1, mods, 200, 200), { does: 'open', at: 0 }, 'a badge still opens');
});

test('the button counts the spots; they cannot be made while one is found or has no mask, and it says which', () => {
  assert.equal(S.name(1), 'Inpaint 1 spot');
  assert.equal(S.name(3), 'Inpaint 3 spots');
  const ok = found(S.spot({ x: 1, y: 1 }, 10, 10), { x: 0, y: 0, width: 2, height: 2 });
  assert.equal(S.blocked([ok, ok]), null);
  assert.match(S.blocked([ok, S.spot({ x: 1, y: 1 }, 10, 10)]), /^Spot 2 is still being found/);
  assert.match(S.blocked([ok, { ...ok, state: 'none' }]), /^SAM 3 found nothing at spot 2/);
  assert.equal(S.blocked([{ ...ok, state: 'error', why: 'ComfyUI is not ready' }]), 'Spot 1 has no mask: ComfyUI is not ready');
});

test('a spot is made with its line, or Refine\'s Prompt for an empty one, and Refine\'s boxes; versions take the seeds after', () => {
  const s = { ...S.spot({ x: 1, y: 1 }, 10, 10), line: '  remove the cup ' };
  const form = { prompt: 'a cafe', strength: '0.5', padding: 32, start: 'fill', softOn: true, soft: '0.5' };
  const p = S.part(s, form);
  assert.equal(p.prompt, 'remove the cup');
  assert.deepEqual([p.denoise, p.padding, p.grow, p.blur, p.size, p.start, p.softOn, p.soft], ['0.5', 32, 4, 4, null, 'fill', true, '0.5']);
  assert.equal(S.part({ ...s, line: '   ' }, form).prompt, 'a cafe');
  assert.equal(S.seed(1849, 0), 1849);
  assert.equal(S.seed(1849, 2), 1851);
  assert.equal(S.seed(-1, 1, () => 0.5), 2 ** 31 + 1);
  assert.equal(S.seed(undefined, 0, () => 0), 0);
});
