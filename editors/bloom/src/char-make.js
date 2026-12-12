// Make part: a new part from words. Which drawings a part needs, the words each is asked for with, and what is built from them. The drawings are made on
// the body's own colour-coded ones (char-library.js dollOf) by a model that changes a picture; the new thing is painted in colours nobody else has, so
// that char-wear.js can tell it from the body. Whether a drawing can be used is char-check.js. No browser APIs, nothing is changed in place.
//
// A plan is what the page's boxes say: { body: an id, slot, kind (KINDS), name, words, colours: [1 to 3 names], sleeves, back (it has one of its own),
// tall: a held thing's height in pixels, animations: [ids] }.
(function (root) {
  'use strict';

  const Library = root.CharLibrary || require('./char-library.js');
  const Wear = root.CharWear || require('./char-wear.js');
  const { HELD } = root.CharStack || require('./char-stack.js');

  // The colours a new thing is painted in, as the model is told them and as they come out. Its first, second and third colour, and its sleeves or
  // trouser legs, which are the first colour in the sprite but have to be told from the rest.
  const CODES = {
    main: { said: 'one flat magenta pink colour', rgb: [[232, 18, 145], [190, 10, 120]] },
    second: { said: 'one flat brown colour', rgb: [[125, 70, 30], [95, 50, 20]] },
    third: { said: 'one flat dark green colour', rgb: [[12, 95, 45], [8, 66, 30]] },
    limb: { said: 'one flat purple colour', rgb: [[135, 55, 180], [100, 35, 145]] },
  };
  const COLOUR_CODES = ['main', 'second', 'third'];
  const MOST = { words: 400, colour: 30, colours: COLOUR_CODES.length, tall: { least: 4, most: HELD } };

  // What can be made for each place. wear: how it becomes pixels (char-build.js part). cover: what of the body it covers, in the drawing's colours.
  // limbs: what is painted in CODES.limb. turns: it is drawn once from each side on the standing figure, and follows the head.
  const BARE_LEGS = { front: 'the orange leg and the cyan leg stay bare, orange and cyan', side: 'the near leg stays bare and orange and the far leg bare and cyan' };
  const REST = { front: 'the green chest, the grey shorts, the red arm, the blue arm, the orange leg and the cyan leg', side: 'the green chest, the grey shorts, the red near arm, the orange near leg and the cyan far leg' };
  const KINDS = {
    clothes: [
      { id: 'top', name: 'Top', title: 'Ends at the waist: a shirt, a jacket, a breastplate', wear: 'clothes', sleeves: true, cover: (view) => `It ends at the waist: only the green chest is covered by it. The grey shorts stay grey, and ${BARE_LEGS[view]}` },
      { id: 'long', name: 'Dress or robe', title: 'Goes on below the waist without trouser legs: a dress, a robe, a long coat', wear: 'clothes', sleeves: true, cover: (view) => `The green chest and the grey shorts are covered by it. What is seen of the legs below its hem stays bare: ${BARE_LEGS[view]}` },
      { id: 'suit', name: 'Whole suit', title: 'Covers the legs and the feet too: armour, overalls, a costume', wear: 'clothes', sleeves: true, limbs: 'both legs and feet', cover: () => 'The green chest and the grey shorts are covered by it' },
    ],
    legs: [
      { id: 'trousers', name: 'Trousers', title: 'Two legs: trousers, shorts, tights', wear: 'clothes', split: true, cover: () => 'The grey shorts and the legs are covered by it. The feet stay bare, orange and cyan, and so does everything of the legs that it does not reach' },
      { id: 'skirt', name: 'Skirt', title: 'One piece round both legs: a skirt, a kilt', wear: 'clothes', cover: (view) => `The grey shorts are covered by it. What is seen of the legs below its hem stays bare: ${BARE_LEGS[view]}` },
    ],
    feet: [{ id: 'shoes', name: 'Shoes', title: 'Shoes, boots or socks', wear: 'clothes', split: true, cover: () => 'Both feet are covered by it. The grey shorts stay grey, and what it does not reach of the legs stays orange and cyan' }],
    hands: [{ id: 'gloves', name: 'Gloves', title: 'Gloves or bracers', wear: 'clothes', cover: (view) => `${view === 'side' ? 'The near hand is' : 'Both hands are'} covered by it. The arms above it stay bare, red and blue` }],
    hair: [{ id: 'hair', name: 'Hair', title: 'It follows the head, and a hat hides what is under it', wear: 'hair', turns: true, cover: (view) => ({ front: 'The top and the sides of the head are covered by it, and the face under it stays empty and yellow', side: 'The top and the back of the head are covered by it, and the face stays empty and yellow', back: 'The whole back of the head is covered by it' })[view] }],
    beard: [{ id: 'beard', name: 'Beard', title: 'A beard or a moustache', wear: 'beard', turns: true, cover: () => 'Only the chin, the cheeks and the upper lip are covered by it. The top of the head stays bald, and the rest of the face stays empty and yellow' }],
    head: [
      { id: 'hat', name: 'Hat', title: 'Sits on the head: what is above its brim is hidden, and hair shows under it', wear: 'hat', turns: true, cover: (view) => `It sits on the top of the head. ${view === 'back' ? 'What is seen of the head under it stays yellow' : 'The face under it stays empty and yellow'}` },
      { id: 'helmet', name: 'Helmet', title: 'Goes round the head: the skull and the ears are hidden, and the hair with them', wear: 'helmet', turns: true, cover: (view) => ({ front: 'It covers the top, the sides and the ears of the head, and is open in front: the face in the opening stays empty and yellow', side: 'It covers the top, the back and the ear of the head, and is open in front: the face stays empty and yellow', back: 'It covers the whole back of the head and the ears' })[view] },
    ],
    back: [
      { id: 'cape', name: 'Cape', title: 'Hangs round the shoulders, and lies over the clothes at the neck: a cape, a cloak, a scarf', wear: 'hanging', back: true, cover: (view) => ({ front: 'It hangs behind the body: only a narrow collar round the neck and a thin strip at each side of the body are seen', side: 'It hangs down behind the back, at the left of the body. The chest and the near arm stay uncovered', back: 'It hangs from the shoulders and covers the back and the shorts' })[view] },
      { id: 'pack', name: 'Carried on the back', title: 'Sits on the back, with or without straps: a backpack, a quiver, wings', wear: 'hanging', back: true, cover: (view) => ({ front: 'It is behind the body: only what is wider than the body, and its straps over the shoulders, are seen', side: 'It is on the back, at the left of the body. The chest and the near arm stay uncovered', back: 'It is seen whole, on the back' })[view] },
    ],
    right: [{ id: 'thing', name: 'Held in the hand', title: 'Drawn once, upright, and held the same way in every step: a sword, a staff, a torch, a shield', wear: 'held' }],
  };
  KINDS.left = KINDS.right;
  const kindOf = (plan) => (KINDS[plan.slot] || []).find((k) => k.id === plan.kind) || null;
  const WORN_ON = { hair: 'head', beard: 'face', head: 'head', back: 'back' };

  const VIEWS = {
    front: { still: 'Exact front view, standing still.', moving: 'Exact front view, walking.' },
    side: { still: 'Exact side profile facing right, standing still.', moving: 'Exact side profile facing right, in the middle of a step.' },
    back: { still: 'Seen exactly from behind, standing still.', moving: 'Seen exactly from behind, walking away from the camera.' },
  };
  const FLAT = 'Flat colours without shading, thick dark outline. Plain white background.';
  const KEEP = 'The figure keeps the very big yellow head, the small body and the very short legs of image 1: the top of the head, the chin, the shoulders, the hands and the feet are at exactly the same places in the picture, and the pose is the same.';

  const listed = (all) => (all.length < 2 ? all.join('') : all.slice(0, -1).join(', ') + ' and ' + all.at(-1));
  const tidy = (text) => text.trim().replace(/\s+/g, ' ').replace(/[.,;:]+$/, '');
  // Which of its colours is painted in what.
  const painted = (names) => names.map((name, i) => `the ${name} ${CODES[COLOUR_CODES[i]].said}`);

  // The words for one drawing of the plan.
  function promptFor(plan, view, moving) {
    const kind = kindOf(plan), words = tidy(plan.words), names = plan.colours.map(tidy);
    if (kind.wear === 'held') {
      return `A simple flat drawing of one single object: ${words}. It stands upright, with its top at the top of the picture and its lower end at the bottom, centered, seen straight from its broad side. It is painted in ${names.length > 1 ? 'only these flat colours' : 'only one flat colour'}: ${listed(painted(names))}. Simple toy-like shapes with few details, thick dark outline, no shading. Plain white background, no hand, no text, no shadow.`;
    }
    const onHead = ['hair', 'beard', 'head'].includes(plan.slot), limbs = [];
    if (kind.sleeves) limbs.push(plan.sleeves ? (view === 'side' ? 'the near arm' : 'both arms') : null);
    if (kind.limbs) limbs.push(kind.limbs);
    const covered = limbs.filter(Boolean), said = [`Repaint the colour-coded mannequin in image 1 so that it wears ${words}${WORN_ON[plan.slot] ? ' on its ' + WORN_ON[plan.slot] : ''}.`, kind.cover(view) + '.'];
    if (covered.length) said.push(`Its pieces on ${listed(covered)} are painted in ${CODES.limb.said}.`);
    if (kind.sleeves) said.push(plan.sleeves ? 'The hands stay bare, red and blue.' : view === 'side' ? 'The near arm stays bare and red.' : 'The arms stay bare, red and blue.');
    said.push(`Paint ${listed(painted(names))}.`, VIEWS[view][moving ? 'moving' : 'still'], KEEP);
    if (!onHead) said.push('The head stays bald, empty and yellow.');
    if (onHead || ['feet', 'hands', 'legs', 'back'].includes(plan.slot)) said.push(`It wears nothing else: ${onHead ? REST[view === 'side' ? 'side' : 'front'] + ' stay' : 'what is not covered of the body stays'} exactly as in image 1.`);
    return said.join(' ') + ' ' + FLAT;
  }

  // The drawings a plan needs, in the order they are drawn: [{ id, view, animation, step, doll: the body's drawing it is drawn on or null, prompt }].
  // The standing ones first: if the thing is wrong there, the rest need not be drawn. doll: char-library.js dollOf.
  function drawings(plan, doll) {
    const kind = kindOf(plan), one = (animation, view, step, file) => ({ id: `${animation}-${view}-${step}`, animation, view, step, doll: file, prompt: promptFor(plan, view, animation !== 'stand') });
    if (kind.wear === 'held') return [{ id: 'held', animation: null, view: 'front', step: 0, doll: null, prompt: promptFor(plan, 'front', false) }];
    if (kind.turns) return ['front', 'side', 'back'].map((view) => one('stand', view, 0, doll.standing[view]));
    const backs = kind.back || plan.back, out = [];
    for (const id of ['stand', ...Object.keys(doll.animations).filter((a) => a !== 'stand')]) {
      if (!plan.animations.includes(id)) continue;
      const a = doll.animations[id];
      for (const view of ['front', 'side', ...(backs ? ['back'] : [])]) {
        // From behind a figure has the outline it has from the front, with left and right exchanged; only the standing one is drawn from behind.
        (view === 'side' ? a.side : view === 'back' && id === 'stand' ? [doll.standing.back] : a.front).forEach((file, s) => out.push(one(id, view, s, file)));
      }
    }
    return out;
  }

  // What is wrong with a plan, as [field, sentence], or null.
  function wrong(plan, taken = []) {
    const kind = kindOf(plan), names = plan.colours.map(tidy);
    if (!kind) return ['kind', 'Choose what it is'];
    if (!tidy(plan.words)) return ['words', 'Say what it is'];
    if (plan.words.length > MOST.words) return ['words', `At most ${MOST.words} letters`];
    if (!names.length || names.some((n) => !n)) return ['colours', 'Name at least one thing that has a colour, as cloth'];
    if (names.length > MOST.colours) return ['colours', `At most ${MOST.colours} colours`];
    if (names.some((n) => n.length > MOST.colour)) return ['colours', `At most ${MOST.colour} letters in each name`];
    if (new Set(names.map((n) => n.toLowerCase())).size < names.length) return ['colours', 'Two of its colours have the same name'];
    if (!plan.name.trim()) return ['name', 'Give it a name'];
    if (!idOf(plan.name)) return ['name', 'The name needs a letter from a to z, or a digit'];
    if (taken.includes(idOf(plan.name))) return ['name', `There is a part called ${plan.name.trim()} already`];
    if (kind.wear !== 'held' && !kind.turns && !plan.animations.length) return ['animations', 'Choose an animation to draw it for'];
    return null;
  }
  // A name as an id, which is also the name of the part's folder: "Wizard robe" is wizard-robe. '' when nothing is left of it.
  function idOf(name) {
    const id = name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
    return !id ? '' : Library.isId(id) ? id : Library.isId(id + '-part') ? id + '-part' : '';
  }

  // Four tones for each colour, all different, also when two of them were given the same: a pixel's colour says which colour it is of.
  function apart(ramps) {
    const used = new Set();
    return ramps.map((ramp) => ramp.map((hex) => {
      let value = parseInt(hex, 16);
      while (used.has(value)) value += (value & 255) < 255 ? 1 : -255; // a step of blue, which nobody sees
      used.add(value);
      return value.toString(16).padStart(6, '0');
    }));
  }

  // The part as char-build.js takes it. ramps: four tones for each of its colours; grip: where a held thing is held, [x, y]. Its pictures are named by
  // the drawings' ids.
  function partOf(plan, doll, ramps, grip) {
    const kind = kindOf(plan), names = plan.colours.map(tidy), all = drawings(plan, doll), part = { id: idOf(plan.name), name: plan.name.trim(), slot: plan.slot, kind: kind.wear };
    part.materials = apart(ramps).map((ramp, i) => ({ name: names[i][0].toUpperCase() + names[i].slice(1), ramp }));
    if (kind.wear === 'held') return { ...part, grip, pictures: 'held' };
    part.colours = { ...doll.colours, ...Object.fromEntries(Object.entries(CODES).map(([name, { rgb }]) => [name, rgb])) };
    part.of = { second: 1, third: 2 };
    part.made = true;
    if (kind.split || kind.limbs) part.legs = true;
    if (kind.turns) return { ...part, parts: COLOUR_CODES.slice(0, names.length), pictures: Object.fromEntries(all.map((d) => [d.view, d.id])) };
    part.pictures = {};
    for (const d of all) ((part.pictures[d.animation] = part.pictures[d.animation] || {})[d.view] = part.pictures[d.animation][d.view] || []).push(d.id);
    return part;
  }

  const api = { CODES, COLOUR_CODES, KINDS, MOST, kindOf, promptFor, drawings, wrong, idOf, apart, partOf, tidy };
  root.CharMake = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
