// Pure layer stack: the document is a size and a list of layers, bottom first.
// The pixels live elsewhere, keyed by layer id. No browser APIs, so the same
// file runs in the page (classic script) and in node tests. Functions never
// change their input.
//
// A document is { width, height, layers, active, nextId }.
// A layer is { id, name, visible, opacity (0 to 1), blend (a canvas composite mode) }.
(function (root) {
  'use strict';

  const BLEND_MODES = [
    'source-over', 'multiply', 'screen', 'overlay', 'soft-light', 'hard-light',
    'darken', 'lighten', 'color-dodge', 'color-burn', 'difference', 'exclusion',
    'hue', 'saturation', 'color', 'luminosity',
  ];
  const MAX_SIDE = 8192;
  const MAX_NAME = 60;

  function validSize(width, height) {
    return Number.isInteger(width) && Number.isInteger(height)
      && width >= 1 && height >= 1 && width <= MAX_SIDE && height <= MAX_SIDE;
  }

  // What counts as an invisible character is decided in values.js, which the
  // page loads first (in node it is fetched here).
  const Values = root.Values || require('./values.js');

  // The text with no control characters and single spaces, by whole characters.
  const cleanChars = (text) => Array.from(String(text === undefined || text === null ? '' : text)
    .replace(/./gsu, (ch) => (Values.invisible(ch.codePointAt(0)) ? ' ' : ch))
    .replace(/\s+/g, ' ')
    .trim());

  // A layer name fit to show: no control characters, single spaces, not too long.
  // Cut by whole characters, so that an emoji at the end is not cut in half.
  function cleanName(text, fallback) {
    return cleanChars(text).slice(0, MAX_NAME).join('').trim() || fallback;
  }

  // The same name for a line of text (the status line): with "…" where it was cut short,
  // so a cut name does not read as a wrong one (UX review 2026-11-23, L13).
  function shownName(text, fallback) {
    const name = cleanName(text, fallback);
    return cleanChars(text).length > MAX_NAME ? name + '…' : name;
  }

  // The layer `base` with the usable parts of `props` laid over it.
  function withProps(base, props) {
    const out = { ...base };
    if (!props || typeof props !== 'object') return out;
    if ('name' in props) out.name = cleanName(props.name, base.name);
    if ('visible' in props) out.visible = !!props.visible;
    if ('opacity' in props) {
      const v = Number(props.opacity);
      if (Number.isFinite(v)) out.opacity = Math.min(1, Math.max(0, v));
    }
    if ('blend' in props && BLEND_MODES.includes(props.blend)) out.blend = props.blend;
    return out;
  }

  function create(width, height) {
    if (!validSize(width, height)) throw new RangeError('The image size must be 1 to ' + MAX_SIDE + ' pixels a side');
    return { width, height, layers: [], active: null, nextId: 1 };
  }

  function indexOf(doc, id) {
    return doc.layers.findIndex((layer) => layer.id === id);
  }

  function get(doc, id) {
    return doc.layers.find((layer) => layer.id === id) || null;
  }

  function activeLayer(doc) {
    return get(doc, doc.active);
  }

  // Adds a layer above the active one (or on top) and makes it active. Its id is
  // the returned document's `active`.
  function add(doc, props) {
    const id = doc.nextId;
    const layer = withProps({ id, name: 'Layer ' + id, visible: true, opacity: 1, blend: 'source-over' }, props);
    const at = indexOf(doc, doc.active);
    const layers = doc.layers.slice();
    layers.splice(at >= 0 ? at + 1 : layers.length, 0, layer);
    return { ...doc, layers, active: id, nextId: id + 1 };
  }

  // Removes a layer; the last one stays. The layer below becomes active.
  function remove(doc, id) {
    const at = indexOf(doc, id);
    if (at < 0 || doc.layers.length <= 1) return doc;
    const layers = doc.layers.filter((layer) => layer.id !== id);
    const active = doc.active === id ? layers[Math.max(0, at - 1)].id : doc.active;
    return { ...doc, layers, active };
  }

  // Adds a copy above the layer and makes it active; its id is `active`.
  function duplicate(doc, id) {
    const at = indexOf(doc, id);
    if (at < 0) return doc;
    const source = doc.layers[at];
    const copy = { ...source, id: doc.nextId, name: cleanName(source.name + ' copy', source.name) };
    const layers = doc.layers.slice();
    layers.splice(at + 1, 0, copy);
    return { ...doc, layers, active: copy.id, nextId: doc.nextId + 1 };
  }

  // Moves a layer `delta` places up the stack (negative: down), stopping at the ends.
  function move(doc, id, delta) {
    const from = indexOf(doc, id);
    const step = Math.round(Number(delta)) || 0;
    if (from < 0) return doc;
    const to = Math.min(doc.layers.length - 1, Math.max(0, from + step));
    if (to === from) return doc;
    const layers = doc.layers.slice();
    const [layer] = layers.splice(from, 1);
    layers.splice(to, 0, layer);
    return { ...doc, layers };
  }

  function set(doc, id, props) {
    const at = indexOf(doc, id);
    if (at < 0) return doc;
    const layers = doc.layers.slice();
    layers[at] = withProps(layers[at], props);
    return { ...doc, layers };
  }

  function setActive(doc, id) {
    return indexOf(doc, id) < 0 ? doc : { ...doc, active: id };
  }

  // Takes the layer out and names the one below it as the receiver of its
  // pixels: { doc, upper, lower }. Null when there is no layer below.
  function mergeDown(doc, id) {
    const at = indexOf(doc, id);
    if (at <= 0) return null;
    const lower = doc.layers[at - 1].id;
    return { doc: { ...doc, layers: doc.layers.filter((layer) => layer.id !== id), active: lower }, upper: id, lower };
  }

  // One new, plain layer in place of them all; its id is `active`.
  function flatten(doc, name) {
    const id = doc.nextId;
    const layer = { id, name: cleanName(name, 'Flattened'), visible: true, opacity: 1, blend: 'source-over' };
    return { ...doc, layers: [layer], active: id, nextId: id + 1 };
  }

  function resize(doc, width, height) {
    if (!validSize(width, height)) throw new RangeError('The image size must be 1 to ' + MAX_SIDE + ' pixels a side');
    return { ...doc, width, height };
  }

  const api = {
    BLEND_MODES, MAX_SIDE, validSize, cleanName, shownName, create, indexOf, get, activeLayer,
    add, remove, duplicate, move, set, setActive, mergeDown, flatten, resize,
  };
  root.Layers = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
