// Bloom's Characters (Kajiba's docs/character-generator.md, Assemble): a character is put together from the bodies and parts in the Characters folder,
// seen as it moves, saved, and exported as a sprite sheet. Only the interface: the rules are in char-form.js, char-stack.js and char-export.js, the
// files in the main process (main/characters.js). Nothing is drawn by a model here, so every change shows at once.
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const Form = window.CharForm, Stack = window.CharStack, Export = window.CharExport, Library = window.CharLibrary, { CELL } = window.CharMap;
  const { kajiba, Undo, Values, NumberBox, KajibaProject, Keys, BLOOM_KEYS } = window;
  const SIDES = [['ch-down', 'Down'], ['ch-side-left', 'Left'], ['ch-side-right', 'Right'], ['ch-up', 'Up']]; // as CharStack.DIRECTIONS
  const PLACE = Object.fromEntries(Form.PLACES.map((p) => [p.id, p.name]));
  const KEPT = 'bloom-characters', STEPS = 200, SEEN = 48; // SEEN: the pixels a side of a cell that show, unless something sticks out
  const el = (tag, props, ...children) => { const node = Object.assign(document.createElement(tag), props || {}); node.append(...children); return node; };

  // --- What it remembers ----------------------------------------------------------------------------------------------------

  let library = { bodies: [], parts: [], broken: [], folder: '' }, read = false, shown = false;
  // A step of the undo history is a character and the work it belongs to: New, Open and the first one begin a work, which knows what it is called,
  // where it was saved (project: a name, null for the Characters folder, undefined for nowhere) and what was in it then.
  let history = Undo.create(0, STEPS);
  const works = new Map();
  const view = { animation: 'walk', direction: 0, ground: 'grass', place: 'clothes', play: !window.matchMedia('(prefers-reduced-motion: reduce)').matches };
  const textOf = (character) => JSON.stringify({ ...character, name: '' });
  const now = () => { const entry = Undo.current(history); return entry && entry.state; };
  const character = () => now().character, work = () => works.get(now().work);
  const changed = () => work().saved !== textOf(character());
  const place = () => KajibaProject.current() || null;

  function begin(label, next, about) {
    const id = works.size;
    works.set(id, { name: next.name, project: undefined, saved: textOf(next), ...about });
    history = Undo.push(history, { label, state: { character: next, work: id } });
  }
  function keep() {
    try { localStorage.setItem(KEPT, JSON.stringify({ character: character(), work: work(), view })); } catch { /* not kept */ }
  }
  function restore() {
    let kept = null;
    try { kept = JSON.parse(localStorage.getItem(KEPT)); } catch { /* none */ }
    if (!kept || typeof kept !== 'object') return;
    const from = kept.view && typeof kept.view === 'object' ? kept.view : {};
    if ([0, 1, 2, 3].includes(from.direction)) view.direction = from.direction;
    for (const [key, ok] of [['animation', Library.isId], ['ground', (v) => Object.hasOwn(GROUNDS, v)], ['place', (v) => Object.hasOwn(PLACE, v)]]) if (ok(from[key])) view[key] = from[key];
    if (from.play === false) view.play = false;
    try {
      const was = kept.work || {}, one = Library.character(kept.character);
      begin('', one, { name: typeof was.name === 'string' ? was.name : one.name, project: was.project === null || typeof was.project === 'string' ? was.project : undefined, saved: String(was.saved) });
    } catch { /* a new one */ }
  }

  // The status line is this mode's own while it shows, as the others' (src/app.js setStatus, src/generate.js say).
  let line = { text: '', error: false };
  function showLine() {
    $('status').textContent = line.text;
    $('status').classList.toggle('error', line.error);
  }
  function say(text, error) {
    line = { text: (error ? 'Error: ' : '') + text, error: !!error };
    if (shown) showLine();
    if (error && window.KajibaErrorLog) window.KajibaErrorLog.report('Characters: ' + text);
  }

  // --- Pictures -------------------------------------------------------------------------------------------------------------

  // The pictures of the body and of each part, read when they are first needed: key → { pictures } once they are here, { error } when they cannot be.
  let store = new Map();
  async function unpack(bytes) {
    const picture = await createImageBitmap(new Blob([bytes], { type: 'image/png' }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    const canvas = el('canvas', { width: picture.width, height: picture.height }), g = canvas.getContext('2d', { willReadFrequently: true });
    g.drawImage(picture, 0, 0);
    picture.close();
    const { data, width, height } = g.getImageData(0, 0, canvas.width, canvas.height);
    return { data, width, height }; // a plain object, as the rules make and copy them: { ...ImageData } is empty
  }
  function load(body, part) {
    const key = body + '/' + (part || ''), from = store;
    if (from.has(key)) return from.get(key);
    const one = {};
    from.set(key, one);
    kajiba.characters.pictures(body, part).then(async (files) => {
      const pictures = {};
      for (const { animation, kind, bytes } of files) {
        const picture = await unpack(bytes);
        if (animation) (pictures[animation] = pictures[animation] || {})[kind] = picture;
        else pictures.held = picture;
      }
      one.pictures = pictures;
    }).catch((err) => {
      one.error = String(err && err.message);
      say('Could not read ' + one.error, true);
    }).finally(() => { if (from === store) soon(); });
    return one;
  }
  // The pictures of `one`'s parts, and whether any is still on its way: then what is drawn stays until it has come.
  function ask(one) {
    const asked = { waiting: false, of: (id) => { const got = load(one.body, id); if (!got.pictures && !got.error) asked.waiting = true; return got.pictures || null; } };
    return asked;
  }
  const loading = (one) => { const asked = ask(one); asked.of(null); for (const slot of Stack.SLOTS) { const part = Form.partOf(library, one, slot); if (part) asked.of(part.id); } return asked.waiting; };
  // A character as one sheet, or null when its pictures are not here (yet).
  function sheetOf(one, animation) {
    const asked = ask(one), figure = Form.dress(library, one, animation, asked.of);
    return figure && !asked.waiting ? Stack.stack(figure.body, figure.worn) : null;
  }
  const canvasOf = (sheet) => { const canvas = el('canvas', { width: sheet.width, height: sheet.height }); canvas.getContext('2d').putImageData(new ImageData(sheet.data, sheet.width, sheet.height), 0, 0); return canvas; };

  let due = 0;
  function soon() { if (!due) due = requestAnimationFrame(() => { due = 0; if (shown && read) draw(); }); }

  const GROUNDS = { grass: ['#628c5c', '#567f52', '#74a06a'], stone: ['#77777d', '#6a6a71', '#85858b'], squares: ['#3a3a3a', '#303030'] };
  const grounds = new Map();
  // The ground as large as a picture of `size` pixels, each of the ground's own z of them.
  function ground(kind, size, z) {
    const key = [kind, size, z].join();
    if (grounds.has(key)) return grounds.get(key);
    if (grounds.size > 40) grounds.clear();
    const canvas = el('canvas', { width: size, height: size }), g = canvas.getContext('2d'), [base, dark, light] = GROUNDS[kind], n = 8 * z;
    const box = (colour, x, y, w, h) => { g.fillStyle = colour; g.fillRect(x, y, w, h); };
    box(base, 0, 0, size, size);
    for (let y = 0, j = 0; y < size; y += n, j++) for (let x = 0, i = 0; x < size; x += n, i++) {
      const q = (i * 7 + j * 13 + i * j * 3) % 11; // scattered, and the same each time
      if (kind === 'squares') { if ((i + j) % 2) box(dark, x, y, n, n); }
      else if (kind === 'stone') { box(dark, x, y, n, Math.ceil(z / 2)); box(dark, x + (j % 2 ? n / 2 : 0), y, Math.ceil(z / 2), n); if (q === 3) box(light, x + z * 2, y + z * 3, z * 2, z); }
      else if (q < 4) { const tuft = q % 2 ? dark : light; box(tuft, x + z * (q + 1), y + z * 3, z, z * 2); box(tuft, x + z * (q + 3), y + z * 4, z, z); }
    }
    grounds.set(key, canvas);
    return canvas;
  }
  // A canvas in the screen's own pixels, `side` CSS pixels a side, cleared.
  function pen(canvas, side) {
    const size = Math.round(side * devicePixelRatio);
    if (canvas.width !== size || canvas.height !== size) { canvas.width = size; canvas.height = size; }
    const g = canvas.getContext('2d');
    g.clearRect(0, 0, size, size);
    g.imageSmoothingEnabled = false;
    return { g, size };
  }
  // One cell of a sheet in the middle of a canvas, each of its pixels a whole number of the screen's. seen: how much of the cell there is to be room for.
  function show(canvas, side, sheet, direction, step, seen, kind) {
    const { g, size } = pen(canvas, side), z = Math.max(1, Math.floor(size / seen)), at = Math.round(size / 2 - (CELL.size / 2) * z);
    if (kind) g.drawImage(ground(kind, size, z), 0, 0);
    if (sheet) g.drawImage(sheet, step * CELL.size, direction * CELL.size, CELL.size, CELL.size, at, at, CELL.size * z, CELL.size * z);
  }

  // --- The page -------------------------------------------------------------------------------------------------------------

  const body = () => Form.bodyOf(library, character());
  // The animation shown, which the body has.
  const animation = () => { const own = body(); return own && Object.hasOwn(own.animations, view.animation) ? view.animation : own && Form.still(own); };

  // A change to the character, as a step that can be undone.
  function commit(label, next) {
    if (Form.same(next, character())) return;
    history = Undo.push(history, { label, state: { character: next, work: now().work } });
    render();
  }
  function step(to, word) {
    const entry = word === 'Undo' ? Undo.current(history) : null, before = history;
    history = to(history);
    if (history === before) return;
    render();
    say(word + ': ' + (entry || Undo.current(history)).label);
  }
  const undo = () => step(Undo.undo, 'Undo'), redo = () => step(Undo.redo, 'Redo');

  // A row of buttons where the arrows go from one to the next, and Tab past them all; the one that is chosen has the tab stop.
  function walk(row, across) {
    const buttons = () => [...row.querySelectorAll('button')];
    row.addEventListener('keydown', (ev) => {
      const all = buttons(), at = all.indexOf(ev.target), down = across ? across() : 1;
      const to = { ArrowRight: at + 1, ArrowLeft: at - 1, ArrowDown: at + down, ArrowUp: at - down, Home: 0, End: all.length - 1 }[ev.key];
      if (at < 0 || to === undefined || ev.ctrlKey || ev.altKey || ev.metaKey) return;
      ev.preventDefault();
      if (all[to]) { all[at].tabIndex = -1; all[to].tabIndex = 0; all[to].focus(); }
    });
    return () => { const all = buttons(), on = all.find((b) => b === document.activeElement) || all.find((b) => b.getAttribute('aria-pressed') === 'true') || all[0]; for (const b of all) b.tabIndex = b === on ? 0 : -1; };
  }
  // What is in a row replaced by new nodes; the one with the focus gives it to the new one in its place.
  function refill(row, nodes) {
    const key = row.contains(document.activeElement) ? document.activeElement.dataset.key : null;
    row.replaceChildren(...nodes);
    const again = key && [...row.querySelectorAll('[data-key]')].find((n) => n.dataset.key === key);
    if (again) again.focus();
  }
  const press = (button, on) => button.setAttribute('aria-pressed', String(on));

  const css = (hex) => '#' + hex, stripes = (ramp) => `linear-gradient(${[3, 2, 1].map((t, i) => `${css(ramp[t])} ${(i * 100) / 3}% ${((i + 1) * 100) / 3}%`).join(', ')})`;
  // A row of colours for one material: as it was drawn, the ones there are, and one of one's own.
  //   key: what tells it from the other rows; chosen: the ramp it has, or null; pick(ramp or null, only looking)
  function colourRow(key, name, material, list, chosen, pick) {
    const drawn = Form.same(chosen, material.ramp) ? null : chosen, row = el('div', { className: 'ch-swatches' }), known = list.filter((c) => !Form.same(c.ramp, material.ramp));
    const swatch = (said, id, ramp, on, value) => {
      const b = el('button', { className: 'ch-swatch', title: said }, el('i'));
      b.dataset.key = key + id;
      b.firstChild.style.background = stripes(ramp);
      b.setAttribute('aria-label', said);
      press(b, on);
      b.addEventListener('click', () => pick(value));
      return b;
    };
    row.append(swatch('As it was drawn', 'drawn', material.ramp, !drawn, null), ...known.map((c) => swatch(c.name, c.name, c.ramp, Form.same(c.ramp, drawn), c.ramp)));
    const own = el('input', { type: 'color', className: 'ch-own', value: css((drawn || material.ramp)[2]), title: 'A colour of your own for ' + name + '. Its darker and lighter tones are worked out from it' });
    own.setAttribute('aria-label', own.title);
    own.dataset.key = key + 'own';
    own.classList.toggle('on', !!drawn && !known.some((c) => Form.same(c.ramp, drawn)));
    const ramp = () => Form.rampOf(own.value.slice(1).toLowerCase());
    own.addEventListener('input', () => pick(ramp(), true));
    own.addEventListener('change', () => pick(ramp()));
    row.append(own);
    walk(row)();
    const said = el('span', { textContent: name, title: name });
    return el('div', { className: 'ch-line' }, said, row);
  }
  // While a colour is being looked for only the figure follows it; it is a step of the history when it is chosen.
  const pickColour = (slot, i, name) => (ramp, looking) => { const next = Form.colour(character(), slot, i, ramp); if (looking) drawFigure(next); else commit('Colour of ' + name, next); };

  // Left: the body, its colours, and the places.
  const rows = Form.PLACES.map(({ id, name }) => {
    const canvas = el('canvas'), worn = el('span', { className: 'ch-worn' }), dots = el('span', { className: 'ch-dots' });
    const pick = el('button', { className: 'ch-pick' }, canvas, el('span', { className: 'ch-names' }, el('small', { textContent: name }), worn), dots);
    const eye = el('button', { className: 'ch-eye ic-only ic-eye' });
    canvas.setAttribute('aria-hidden', 'true');
    pick.addEventListener('click', () => { view.place = id; $('ch-find').value = ''; render(); });
    eye.addEventListener('click', () => { const hidden = !character().wear[id].hidden; commit((hidden ? 'Hide ' : 'Show ') + eye.dataset.part, Form.hide(character(), id, hidden)); });
    const row = el('li', {}, pick, eye);
    row.dataset.place = id;
    $('ch-places').append(row);
    return { id, name, row, canvas, worn, dots, pick, eye };
  });

  function renderLeft() {
    const one = character(), own = body(), eyes = Form.partOf(library, one, 'eyes'), list = $('ch-body');
    list.replaceChildren(...library.bodies.map((b) => new Option(`${b.name}, ${b.tall} pixels`, b.id)));
    if (!own) list.prepend(new Option(one.body + ' (not in the library)', one.body));
    list.value = one.body;
    const skins = own ? own.materials.slice(0, 2).map((m, i) => colourRow('body' + i, m.name, m, i ? Form.COLOURS : Form.SKINS, one.colours[i], pickColour('body', i, m.name.toLowerCase()))) : [];
    if (eyes) skins.push(...eyes.materials.slice(0, 1).map((m) => colourRow('eyes', 'Eyes', m, Form.EYES, one.wear.eyes.colours[0], pickColour('eyes', 0, 'the eyes'))));
    refill($('ch-skins'), skins);
    const lacking = own ? Form.lacking(library, one, animation()) : [];
    for (const r of rows) {
      const worn = one.wear[r.id], part = Form.partOf(library, one, r.id), name = part ? part.name : worn ? worn.part : 'None', late = lacking.includes(r.id);
      r.row.classList.toggle('on', r.id === view.place);
      press(r.pick, r.id === view.place);
      r.worn.textContent = name;
      r.worn.className = 'ch-worn' + (!worn ? ' none' : late || !part ? ' ch-warn' : '');
      r.pick.title = `${r.name}: ${!worn ? 'nothing here' : !part ? name + ' is not in the library' : late ? `${name}, not drawn for ${own.animations[animation()].name} yet` : name}. Click to see the parts for it`;
      r.eye.hidden = !worn;
      r.eye.dataset.part = name;
      r.eye.classList.toggle('ic-eye', !(worn && worn.hidden));
      r.eye.classList.toggle('ic-eye-slash', !!(worn && worn.hidden));
      r.eye.textContent = worn && worn.hidden ? 'Show' : 'Hide';
      r.eye.title = worn && worn.hidden ? `Show ${name} again` : `Hide ${name} without taking it off. What is hidden is not exported`;
      r.dots.replaceChildren(...(part ? part.materials.slice(0, 4).map((m, i) => { const dot = el('i'); dot.style.background = css((worn.colours[i] || m.ramp)[2]); return dot; }) : []));
    }
    $('ch-random').disabled = !own;
    $('ch-bare').disabled = !rows.some((r) => one.wear[r.id]);
  }

  // The middle: the animations, the figure large and in four directions, and its steps.
  const large = $('ch-large');
  const directions = SIDES.map(([id, name], r) => {
    const button = $(id), canvas = el('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    button.replaceChildren(canvas, el('span', { textContent: name }));
    button.addEventListener('click', () => { view.direction = r; keep(); renderStage(); drawFigure(character()); });
    return { button, canvas };
  });
  for (const b of $('ch-grounds').children) b.addEventListener('click', () => { view.ground = b.dataset.ground; keep(); renderStage(); draw(); });
  const settleAnimations = walk($('ch-animations'));
  let steps = []; // of the animation shown: { item, canvas, box }

  function renderStage() {
    const own = body(), id = animation();
    for (const part of ['ch-figure', 'ch-steps', 'ch-say']) $(part).hidden = !own;
    $('ch-empty').hidden = !!own;
    if (!own) $('ch-empty-text').textContent = library.bodies.length ? 'The body ' + character().body + ' is not in the library: choose another.' : 'There are no bodies in ' + library.folder + '. Put a library of bodies and parts there, or choose the folder it is in.';
    for (const b of $('ch-grounds').children) press(b, b.dataset.ground === view.ground);
    directions.forEach((d, r) => press(d.button, r === view.direction));
    refill($('ch-animations'), Object.entries(own ? own.animations : {}).map(([key, a]) => {
      const b = el('button', { textContent: a.name, title: `${a.name}: ${a.ms.length} ${a.ms.length === 1 ? 'step' : 'steps'} in four directions` });
      b.dataset.key = key;
      press(b, key === id);
      b.addEventListener('click', () => { view.animation = key; at = 0; render(); });
      return b;
    }));
    settleAnimations();
    if (!own) return;
    const times = Form.times(character(), own, id);
    if (steps.length !== times.length) {
      at = 0;
      steps = times.map((_, s) => {
        const canvas = el('canvas'), look = el('button', { className: 'ch-step', title: `Step ${s + 1}: stop here and look` }, canvas);
        const box = el('input', { type: 'text', inputMode: 'decimal', autocomplete: 'off', spellcheck: false, title: `How long step ${s + 1} is shown, in milliseconds` });
        look.setAttribute('aria-label', look.title);
        box.setAttribute('aria-label', box.title);
        for (const [name, value] of [['inputmode', 'decimal'], ['min', Form.LEAST_MS], ['max', Library.MOST.ms], ['step', 10]]) box.setAttribute(name, value);
        look.addEventListener('click', () => { view.play = false; at = s; keep(); renderPlay(); drawStep(); });
        box.addEventListener('change', () => {
          const was = Form.times(character(), body(), animation())[s], ms = Math.round(Values.number(box.value, Form.LEAST_MS, Library.MOST.ms, was));
          box.value = ms;
          commit(`Time of step ${s + 1}`, Form.setTime(character(), body(), animation(), s, ms));
        });
        const item = el('li', {}, look, box);
        NumberBox.arrows(item);
        return { item, canvas, box };
      });
      $('ch-times').replaceChildren(...steps.map((s) => s.item));
    }
    steps.forEach((s, i) => { s.box.value = times[i]; });
    $('ch-lap').textContent = times.reduce((a, b) => a + b, 0) + ' ms a lap';
    $('ch-play').disabled = times.length < 2;
    renderPlay();
    const gone = Form.gone(library, character()), late = Form.lacking(library, character(), id), name = (slot) => { const part = Form.partOf(library, character(), slot); return part ? part.name : character().wear[slot].part; };
    $('ch-say').textContent = gone.length ? 'Not in the library: ' + gone.map(name).join(', ') : late.length ? `Not drawn for ${own.animations[id].name} yet: ${late.map(name).join(', ')}` : 'Everything it wears is drawn for ' + own.animations[id].name;
    $('ch-say').classList.toggle('ch-warn', gone.length + late.length > 0);
  }
  function renderPlay() {
    const button = $('ch-play');
    button.textContent = view.play ? 'Pause' : 'Play';
    button.title = view.play ? 'Stop the movement' : 'Go on with the movement';
    button.classList.toggle('ic-pause', view.play);
    button.classList.toggle('ic-play', !view.play);
    beat();
  }
  $('ch-play').addEventListener('click', () => { view.play = !view.play; keep(); renderPlay(); });

  // Right: the parts for the place, each shown on the character, and the colours of the one it wears.
  let cards = [], cardsOf = '';
  const inSight = new Set(), sight = new IntersectionObserver((items) => {
    for (const { target, isIntersecting } of items) { if (isIntersecting) inSight.add(target); else inSight.delete(target); }
    soon();
  }, { root: $('ch-cards'), rootMargin: '130px' });
  const settleCards = walk($('ch-cards'), () => getComputedStyle($('ch-cards')).gridTemplateColumns.split(' ').length);
  const lastColours = new Map(); // a part taken off and put on again has the colours it had

  function renderRight() {
    const one = character(), id = view.place, all = Form.partsFor(library, one.body, id), find = $('ch-find').value.trim().toLowerCase(), list = all.filter((p) => p.name.toLowerCase().includes(find)), key = JSON.stringify([one.body, id, find, list.map((p) => p.id)]);
    $('ch-place-title').textContent = PLACE[id];
    if (key !== cardsOf) {
      cardsOf = key;
      sight.disconnect();
      inSight.clear();
      cards = (find ? list : [null, ...list]).map((part) => {
        const canvas = el('canvas'), mark = el('mark', { hidden: true }), button = el('button', { className: 'ch-card', title: part ? part.name : 'Nothing in this place' }, canvas, el('span', { textContent: part ? part.name : 'None' }), mark);
        button.dataset.key = part ? part.id : ' ';
        button.addEventListener('click', () => {
          const worn = character().wear[id];
          if (worn) lastColours.set(id + '/' + worn.part, worn.colours);
          commit(part ? part.name : 'Take off ' + PLACE[id].toLowerCase(), Form.wear(character(), id, part && part.id, part ? (worn && worn.part === part.id ? worn.colours : lastColours.get(id + '/' + part.id)) : undefined));
        });
        return { part, canvas, mark, button };
      });
      const none = !all.length ? `No ${PLACE[id].toLowerCase()} for this body yet` : !list.length ? `Nothing called “${$('ch-find').value.trim()}”` : '';
      $('ch-cards').replaceChildren(...cards.map((c) => c.button), ...(none ? [el('p', { className: 'ch-none', textContent: none })] : []));
      $('ch-cards').scrollTop = 0;
      for (const c of cards) sight.observe(c.button);
    }
    const own = body(), worn = one.wear[id], part = Form.partOf(library, one, id), shownNow = animation();
    for (const c of cards) {
      press(c.button, (worn ? worn.part : null) === (c.part ? c.part.id : null));
      const late = !!(c.part && own && !Form.draws(c.part, shownNow));
      c.mark.hidden = !late;
      if (late) c.mark.textContent = 'No ' + own.animations[shownNow].name;
    }
    settleCards();
    $('ch-colours').hidden = !part || !part.materials.length;
    $('ch-colours-title').textContent = part ? part.name : '';
    refill($('ch-colour-rows'), part ? part.materials.map((m, i) => colourRow(id + i, m.name, m, Form.COLOURS, worn.colours[i], pickColour(id, i, part.name))) : []);
  }
  $('ch-find').addEventListener('input', () => { renderRight(); soon(); });

  function render() {
    if (!read) return;
    const own = work();
    $('char-name').textContent = own.name + (changed() ? ', not saved' : '');
    $('char-name').title = $('char-name').textContent;
    $('btn-char-undo').disabled = !Undo.canUndo(history);
    $('btn-char-redo').disabled = !Undo.canRedo(history);
    $('btn-char-new').disabled = $('btn-char-save').disabled = $('btn-char-save-as').disabled = $('btn-char-export').disabled = !body();
    renderLeft();
    renderStage();
    renderRight();
    draw();
    keep();
  }

  // --- Drawing --------------------------------------------------------------------------------------------------------------

  let figure = null, at = 0, timer = 0, next = 0; // figure: the animation shown, { canvas, seen }; at: the step shown
  function drawFigure(one) {
    const id = animation(), sheet = id && sheetOf(one, id);
    if (!sheet) return;
    figure = { canvas: canvasOf(sheet), seen: Math.min(CELL.size, Form.reach(sheet, SEEN)) };
    steps.forEach((s, i) => show(s.canvas, 64, figure.canvas, view.direction, i, SEEN));
    drawStep();
  }
  function drawStep() {
    if (!figure) return;
    show(large, 512, figure.canvas, view.direction, at, figure.seen, view.ground);
    directions.forEach((d, r) => show(d.canvas, 128, figure.canvas, r, at, SEEN, view.ground));
    steps.forEach((s, i) => s.item.classList.toggle('now', i === at));
  }
  // The next step when the one shown has had its time.
  function beat() {
    clearTimeout(timer);
    const own = body();
    if (!shown || !view.play || !own || steps.length < 2) return;
    const ms = Form.times(character(), own, animation())[at], time = performance.now();
    next = Math.max(time, Math.min(next, time) + ms); // a late step does not make the next one late
    timer = setTimeout(() => { at = (at + 1) % steps.length; drawStep(); beat(); }, next - time);
  }
  // A small picture of a character, standing: of the part in `slot` if one is named, else the whole.
  function portrait(canvas, side, one, part, kind) {
    const own = Form.bodyOf(library, one), id = own && Form.still(own, part);
    if (!id) return show(canvas, side, null, 0, 0, SEEN, kind);
    const sheet = sheetOf(one, id);
    return sheet && show(canvas, side, canvasOf(sheet), part && part.slot === 'back' ? 3 : 0, 0, SEEN, kind);
  }
  // A part on its own, as large as it can be in its row.
  function thumb(r, one) {
    const own = body(), part = Form.partOf(library, one, r.id), got = own && part ? load(one.body, part.id) : null;
    if (got && !got.pictures && !got.error) return;
    const { g, size } = pen(r.canvas, 36), id = got && got.pictures && Form.still(own, part);
    if (!id) return;
    const from = part.held ? got.pictures.held : got.pictures[id].sheet, sheet = { ...from, data: window.CharPaint.recolour(from.data, part.materials, one.wear[r.id].colours) };
    const box = part.held ? Form.boxOf(sheet, 0, 0, sheet.width, sheet.height) : Form.boxOf(sheet, 0, 0, CELL.size, CELL.size) || Form.boxOf(sheet, 0, 3 * CELL.size, CELL.size, CELL.size);
    if (!box) return;
    const z = Math.max(1, Math.floor((size - 4) / Math.max(box.w, box.h))), w = box.w * z, h = box.h * z;
    g.drawImage(canvasOf(sheet), box.x, box.y, box.w, box.h, Math.round((size - w) / 2), Math.round((size - h) / 2), w, h);
  }
  function draw() {
    const one = character();
    drawFigure(one);
    for (const r of rows) thumb(r, one);
    for (const c of cards) {
      if (!inSight.has(c.button)) continue;
      const worn = one.wear[view.place], colours = worn && c.part && worn.part === c.part.id ? worn.colours : (c.part && lastColours.get(view.place + '/' + c.part.id)) || [];
      portrait(c.canvas, 96, Form.wear(one, view.place, c.part && c.part.id, colours), c.part, view.ground);
    }
    if ($('ch-open').open) for (const o of opened) portrait(o.canvas, 96, o.character, null, view.ground);
    if ($('ch-export').open) renderExport();
  }
  window.addEventListener('resize', soon);

  // --- Commands -------------------------------------------------------------------------------------------------------------

  $('ch-body').addEventListener('change', () => commit('Body', Form.onBody(library, character(), $('ch-body').value)));
  $('ch-random').addEventListener('click', () => commit('Random', Form.randomly(library, character(), Math.random)));
  $('ch-bare').addEventListener('click', () => commit('Take all off', Form.bare(character())));
  $('ch-empty-settings').addEventListener('click', () => window.KajibaSettings.revealFolder('charactersRoot'));

  function newCharacter() {
    if (!body()) return;
    const was = work().name;
    begin('New character', Form.fresh(library, character().body));
    render();
    say('A new character. Undo brings back ' + was);
  }

  const saveBox = $('ch-save'), openBox = $('ch-open'), exportBox = $('ch-export');
  let busy = false;
  // One at a time, and what goes wrong is said.
  async function doing(what, fn, tell = say) {
    if (busy) return;
    busy = true;
    try { await fn(); } catch (err) { tell(what + ': ' + err.message, true); } finally { busy = false; }
  }
  const into = (project) => (project ? 'in the project ' + project : 'in the Characters folder');

  // Whether it was written: not when there is one of that name and it may stay.
  async function write(name, project, replace) {
    const own = now(), one = { ...own.character, name }, got = await kajiba.characters.save(project, one, replace);
    if (got.taken) {
      const yes = await KajibaProject.askReplace({ title: 'Replace ' + name + '?', text: `There is already a character called ${name} ${into(project)}.`, replaceTitle: 'Save this character over it', cancelTitle: 'Save nothing (Escape)' });
      return yes && write(name, project, true);
    }
    Object.assign(works.get(own.work), { name, project, saved: textOf(one) });
    render();
    say('Saved ' + name + ' ' + into(project));
    return true;
  }
  function save(asNew) {
    if (!body()) return;
    const own = work(), project = place();
    if (!asNew && own.project !== undefined && own.project === project) { doing('Could not save', () => write(own.name, project, true)); return; }
    $('ch-save-name').value = own.name;
    sayIn('ch-save-status', 'Saved ' + into(project));
    saveBox.showModal();
    $('ch-save-name').select();
  }
  function sayIn(id, text, error) { $(id).textContent = text; $(id).classList.toggle('error', !!error); }
  async function saveNamed() {
    const name = $('ch-save-name').value.trim();
    if (!name) { sayIn('ch-save-status', 'Give it a name', true); $('ch-save-name').focus(); return; }
    await doing('Could not save', async () => { if (await write(name, place(), false)) saveBox.close(); }, (text, error) => sayIn('ch-save-status', text, error));
  }
  $('ch-save-go').addEventListener('click', saveNamed);
  $('ch-save-name').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); saveNamed(); } });

  let opened = []; // the characters in the Open box: { character, canvas }
  const settleOpened = walk($('ch-open-list'), () => getComputedStyle($('ch-open-list')).gridTemplateColumns.split(' ').length);
  function openOne() {
    doing('Could not read the characters', async () => {
      const project = place(), got = JSON.parse(await kajiba.characters.saved(project));
      opened = got.characters.map((one) => {
        const canvas = el('canvas'), button = el('button', { className: 'ch-card', title: 'Open ' + one.name }, canvas, el('span', { textContent: one.name }));
        button.addEventListener('click', () => {
          openBox.close();
          begin('Open ' + one.name, one, { project });
          at = 0;
          render();
          say('Opened ' + one.name);
        });
        return { character: one, canvas, button };
      });
      $('ch-open-where').textContent = project ? 'Those in the project ' + project : 'Those in the Characters folder, where they are saved when no project is open';
      $('ch-open-list').replaceChildren(...(opened.length ? opened.map((o) => o.button) : [el('p', { className: 'ch-none', textContent: 'None saved here yet' })]));
      settleOpened();
      sayIn('ch-open-status', got.broken.length ? 'Could not read ' + got.broken.join('. ') : '', true);
      openBox.showModal();
      draw();
    });
  }

  // Export: the box says what will be written, and shows the sheet as it will be.
  let made = null; // what Export writes: { files, lost }, or null
  const ticks = () => [...$('ch-export-animations').querySelectorAll('input')];
  function openExport() {
    if (!body()) return;
    const own = body(), one = character();
    refill($('ch-export-animations'), Object.entries(own.animations).map(([id, a]) => {
      const late = Form.lacking(library, one, id).map((slot) => Form.partOf(library, one, slot).name);
      const box = el('input', { type: 'checkbox', checked: !late.length, disabled: late.length > 0, value: id }), said = late.length ? `${a.name}: not drawn for ${late.join(', ')} yet` : a.name;
      box.dataset.late = late.length ? '1' : '';
      box.addEventListener('change', renderExport);
      return el('label', { className: 'check', title: late.length ? 'Take it off or hide it to export ' + a.name : 'Export ' + a.name }, box, el('span', { textContent: said }));
    }));
    const full = Object.entries(own.animations).filter(([id]) => !Form.lacking(library, one, id).length).map(([id, a]) => ({ id, ms: a.ms, sheet: sheetOf(one, id) }));
    if (full.length && full.every((a) => a.sheet)) $('ch-export-cell').value = String(Export.smallest(full));
    sayIn('ch-export-status', '');
    exportBox.showModal();
    renderExport();
  }
  function renderExport() {
    const own = body(), one = character(), kind = $('ch-export-for').value, rpg = kind === 'rpg', size = Number($('ch-export-cell').value);
    for (const box of ticks()) {
      box.disabled = rpg || !!box.dataset.late;
      if (rpg) box.checked = ['stand', 'walk'].includes(box.value) && !box.dataset.late;
    }
    $('ch-export-sheet').disabled = rpg;
    const ids = ticks().filter((b) => b.checked).map((b) => b.value), parts = !rpg && $('ch-export-sheet').value === 'parts';
    made = null;
    let why = !ids.length ? 'Choose an animation to export' : rpg && !Export.canRpg(ids) ? 'RPG Maker needs Stand and Walk' : '';
    if (!why) {
      const asked = ask(one), figures = ids.map((id) => Form.dress(library, one, id, asked.of));
      if (figures.some((f) => !f) || asked.waiting) why = 'Reading its pictures';
      else {
        const animations = ids.map((id, i) => ({ id, ms: Form.times(one, own, id), sheet: Stack.stack(figures[i].body, figures[i].worn) }));
        const pieces = parts ? Export.gather(figures.map((f) => Stack.pieces(f.body, f.worn)), animations) : null;
        made = Export.files({ name: Values.baseName(work().name + '.png'), kind, size, animations, bodyWalk: rpg ? asked.of(null).walk.sheet : null, pieces });
        const sheet = rpg ? made.files[0].sheet : Export.lay(animations, size).sheet, canvas = $('ch-export-picture'), sheets = made.files.filter((f) => f.sheet).length;
        canvas.width = sheet.width;
        canvas.height = sheet.height;
        canvas.getContext('2d').putImageData(new ImageData(sheet.data, sheet.width, sheet.height), 0, 0);
        $('ch-export-size').textContent = `${sheets > 1 ? sheets + ' sheets of ' : ''}${sheet.width} × ${sheet.height} pixels` + (made.lost ? `. ${made.lost} pixels do not fit in the cell and are cut off` : '');
      }
    }
    $('ch-export-picture').hidden = !made;
    $('ch-export-size').classList.toggle('ch-warn', !!why || !!made.lost);
    if (why) $('ch-export-size').textContent = why;
    $('ch-export-go').disabled = !made;
  }
  for (const id of ['ch-export-for', 'ch-export-cell', 'ch-export-sheet']) $(id).addEventListener('change', renderExport);
  const png = (sheet) => new Promise((done, fail) => canvasOf(sheet).toBlob(async (blob) => (blob ? done(new Uint8Array(await blob.arrayBuffer())) : fail(new Error('The sheet could not be made'))), 'image/png'));
  $('ch-export-go').addEventListener('click', () => doing('Could not export', async () => {
    const { files } = made, project = place(), base = Values.baseName(work().name + '.png');
    let folder;
    if (project) folder = await kajiba.projects.exportFolder(project, 'bloom', base, 'sprites');
    else {
      const chosen = await kajiba.files.chooseFolder({ title: 'Export ' + work().name + ' into', kind: 'sprites' });
      if (!chosen) return sayIn('ch-export-status', 'Nothing was exported');
      folder = await kajiba.files.numberedFolder(chosen, base);
    }
    for (const file of files) await kajiba.files.writeNew(folder, file.name, file.sheet ? await png(file.sheet) : new TextEncoder().encode(file.text));
    exportBox.close();
    return say(`Exported ${files.length} ${files.length === 1 ? 'file' : 'files'} to ${folder}`);
  }, (text, error) => sayIn('ch-export-status', text, error)));

  for (const [box, cancel] of [[saveBox, 'ch-save-cancel'], [openBox, 'ch-open-cancel'], [exportBox, 'ch-export-cancel']]) {
    $(cancel).addEventListener('click', () => box.close());
    box.addEventListener('keydown', (ev) => ev.stopPropagation()); // the page's keys do nothing behind it
  }

  const COMMANDS = { newCharacter, openFile: openOne, saveProject: () => save(false), saveProjectAs: () => save(true), export: openExport, undo, redo };
  for (const [id, act] of [['new', 'newCharacter'], ['open', 'openFile'], ['save', 'saveProject'], ['save-as', 'saveProjectAs'], ['export', 'export'], ['undo', 'undo'], ['redo', 'redo']]) $('btn-char-' + id).addEventListener('click', () => COMMANDS[act]());
  window.addEventListener('keydown', (ev) => {
    if (!shown || !read || document.querySelector('dialog[open]')) return;
    const act = Keys.action(BLOOM_KEYS, ev);
    if (act === 'openProject') { ev.preventDefault(); $('btn-project-open').click(); return; } // Edit's, as from the menu
    if (!Object.hasOwn(COMMANDS, act)) return;
    if ((act === 'undo' || act === 'redo') && ev.target instanceof HTMLInputElement && ev.target.type === 'text') return; // the box's own
    ev.preventDefault();
    if (ev.target instanceof HTMLInputElement) ev.target.blur(); // a time half typed counts
    COMMANDS[act]();
  });

  // --- The library, and the mode --------------------------------------------------------------------------------------------

  let broken = '', reading = 0;
  async function readLibrary() {
    const turn = ++reading;
    let got;
    try {
      got = JSON.parse(await kajiba.characters.library());
    } catch (err) {
      say('Could not read the Characters folder: ' + err.message, true);
      return;
    }
    if (turn !== reading) return;
    library = got;
    store = new Map();
    cardsOf = '';
    if (!read) {
      read = true;
      restore();
      if (!now()) begin('', Form.fresh(library, library.bodies.length ? library.bodies[0].id : 'human'));
    } else if (!body() && library.bodies.length && !changed() && work().project === undefined) begin('', Form.fresh(library, library.bodies[0].id)); // the folder has just been chosen
    if (got.broken.join() !== broken && got.broken.length) say('Could not read ' + got.broken.join('. '), true);
    broken = got.broken.join();
    render();
  }
  // Where a project was saved is another place once the projects folder is another (shared/session.js MOVED).
  window.addEventListener(window.Session.MOVED, () => { for (const one of works.values()) if (one.project) one.project = undefined; });
  // The Characters folder may have been changed in Settings. (A dialog's close does not bubble.)
  document.addEventListener('close', (ev) => { if (shown && ev.target.id === 'kajiba-settings') readLibrary(); }, true);

  window.BloomCharacters = {
    // Called by setMode (src/generate.js). The library is read each time the mode is chosen: parts may have been added.
    show(on) {
      if (on === shown) return;
      shown = on;
      for (const id of ['ch-left', 'ch-stage', 'ch-right', 'char-name']) $(id).hidden = !on;
      if (on) { showLine(); readLibrary(); } else clearTimeout(timer);
    },
    // For tests: whether everything the character wears has been read and drawn.
    settled: () => read && !due && !loading(character()),
    character: () => (read ? { ...character(), name: work().name } : null),
  };
  window.BloomCharacters.show(document.body.dataset.mode === 'characters');
})();
