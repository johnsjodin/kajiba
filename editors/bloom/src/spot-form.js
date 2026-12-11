// The rules of Spots in Edit (Kajiba's docs/bloom-spots.md, etapp 4e): a click on a thing in the picture, a line of what it should
// be, and SAM 3's mask of it (main/derive.js spot); then each spot made again as the Detailer makes a part (src/detailer.js redo).
// Pure: no browser APIs. Runs in the page and in node tests (tests/spot-form.test.js). The page is src/spots.js.
(function (root) {
  'use strict';

  const MAX_SPOTS = 16;  // spots on one picture: each is a mask of the picture's size in the page
  const MAX_CLICKS = 32; // on one spot, plus and minus each: as main/workflow.js takes them
  const GROW = 4;        // the mask grown, and its edge blurred, as the Detailer's defaults
  const BLUR = 4;
  const BADGE = 12;      // a badge's radius, in screen pixels: 24 across, WCAG 2.5.8's least (UX review 2026-12-11, L13)

  // A click, in the picture's pixels: whole, and on the picture.
  const point = (p, w, h) => ({ x: Math.min(w - 1, Math.max(0, Math.floor(p.x))), y: Math.min(h - 1, Math.max(0, Math.floor(p.y))) });
  const inside = (p, w, h) => p.x >= 0 && p.y >= 0 && p.x < w && p.y < h;

  // A new spot, clicked at p on a w × h picture. state: finding (SAM 3 is asked), found (mask is the picture's mask, bounds its
  // white), none (SAM 3 found nothing there), error (the asking failed: why says why).
  const spot = (p, w, h) => ({ plus: [point(p, w, h)], minus: [], line: '', state: 'finding', mask: null, bounds: null, why: '' });

  // The spot with one more click on the thing (minus false) or off it, to be found again; or { error } when it has as many as it takes.
  function click(s, p, minus, w, h) {
    const list = minus ? s.minus : s.plus;
    if (list.length >= MAX_CLICKS) return { error: 'A spot takes at most ' + MAX_CLICKS + ' clicks ' + (minus ? 'off' : 'on') + ' the thing' };
    const at = point(p, w, h);
    const more = list.concat([at]);
    return { spot: { ...s, plus: minus ? s.plus : more, minus: minus ? more : s.minus, state: 'finding', why: '' } };
  }

  // What the job that finds a spot sends (main/runner.js kind 'spot').
  const values = (s, model) => ({ detect_model: model, spot_plus: s.plus, spot_minus: s.minus });

  // Where a spot's badge is, in the picture's pixels: the middle of its mask, or its first click while there is none.
  function badge(s) {
    const b = s.bounds;
    return b ? { x: b.x + b.width / 2, y: b.y + b.height / 2 } : { x: s.plus[0].x + 0.5, y: s.plus[0].y + 0.5 };
  }

  // The spot whose badge is under p (picture pixels) at `zoom`: the one drawn last (the highest number) first. -1 for none.
  function hit(spots, p, zoom) {
    const reach = BADGE / zoom;
    for (let i = spots.length - 1; i >= 0; i--) {
      const b = badge(spots[i]);
      if ((b.x - p.x) ** 2 + (b.y - p.y) ** 2 <= reach * reach) return i;
    }
    return -1;
  }

  // What a click with the Spots tool does: a new spot ('new'), a click on the thing of the spot chosen ('plus', Shift), off it
  // ('minus', Alt), or its line opened again ('open', a click on its badge). { error } when it can do nothing.
  function act(spots, chosen, p, zoom, mods, w, h) {
    if (!inside(p, w, h)) return { error: 'Click on the picture' };
    const has = chosen >= 0 && chosen < spots.length;
    if (mods.shift || mods.alt) {
      if (!has) return { error: 'Click on a thing first: Shift+click and Alt+click change the spot chosen' };
      return { does: mods.alt ? 'minus' : 'plus', at: chosen };
    }
    const on = hit(spots, p, zoom);
    if (on >= 0) return { does: 'open', at: on };
    if (spots.length >= MAX_SPOTS) return { error: 'A picture takes at most ' + MAX_SPOTS + ' spots: Inpaint them, or delete one' };
    return { does: 'new', at: spots.length };
  }

  // The button's name with spots: Inpaint 1 spot, Inpaint 3 spots.
  const name = (n) => 'Inpaint ' + n + (n === 1 ? ' spot' : ' spots');

  // Why the spots cannot be made again now, or null: one still being found, or one without a mask.
  function blocked(spots) {
    for (const [i, s] of spots.entries()) {
      if (s.state === 'finding') return 'Spot ' + (i + 1) + ' is still being found: wait for its mask';
      if (s.state === 'none') return 'SAM 3 found nothing at spot ' + (i + 1) + ': click on the thing again with Shift, or delete the spot';
      if (s.state === 'error') return 'Spot ' + (i + 1) + ' has no mask: ' + s.why;
    }
    return null;
  }

  // The prompt a spot is made with: its line, or Refine's Prompt for an empty one.
  const prompt = (s, refine) => (s.line.trim() ? s.line.trim() : String(refine || ''));

  // The seed of version k (Count): the workflow's seed, or for -1 (a new one each time) one drawn now; the next for each version, as
  // Forge's batch. random gives [0, 1).
  function seed(given, k, random = Math.random) {
    const s = Number.isInteger(given) && given >= 0 ? given : Math.floor(random() * 2 ** 32);
    return s + k;
  }

  // What the Detailer's redo takes for a spot (src/detailer.js): Refine's Strength, Padding, Start from and Soft inpainting, the
  // Detailer's Grow and Mask blur, and the size, steps, CFG, sampler and model of the workflow.
  const part = (s, form) => ({
    prompt: prompt(s, form.prompt), negative: '', denoise: form.strength, padding: form.padding, grow: GROW, blur: BLUR, size: null,
    steps: null, cfg: null, sampler: '', checkpoint: '', start: form.start, softOn: form.softOn, soft: form.soft,
  });

  const api = { MAX_SPOTS, MAX_CLICKS, GROW, BLUR, BADGE, point, spot, click, values, badge, hit, act, name, blocked, prompt, seed, part };
  root.BloomSpotForm = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
