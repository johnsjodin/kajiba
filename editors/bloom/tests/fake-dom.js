'use strict';
// A stand-in for the browser, just large enough to run src/app.js in node
// tests: elements with values, states and listeners, built from the ids in
// index.html, and canvases that keep pixels only for copying and for pixel
// data put and read back (see context below). It tells which layers exist,
// which one is active, what the undo history holds, which buttons are disabled,
// what the status line says, and whether a layer's pixels are the ones that
// were opened, changed or put back. It cannot tell what a brush stroke, a
// rotation or a blend looks like. Kajiba's side (window.kajiba: dialogs, the
// disk, the projects folder) and the project box are stand-ins too
// (fakeKajiba, `project`), and a picture file is bytes that hold its pixels
// (encodePicture), so what is saved in a project can be opened again.
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

function event(type, props) {
  return {
    type,
    target: null,
    defaultPrevented: false,
    stopped: false,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this.stopped = true; },
    stopImmediatePropagation() { this.stopped = true; },
    ...(props || {}),
  };
}

// The colour a decoded picture has at x, y in this stand-in: every pixel its
// own, fully opaque, so a test can tell where a pixel came from.
function patternAt(x, y) {
  return [(x * 7 + y * 3) % 256, (x * 5 + y * 11) % 256, (x + y * 2) % 256, 255];
}

// A drawing context that keeps real pixels for the few things the tests need
// to see: pixel data put and read back, one canvas copied onto another (also
// shifted by whole pixels), a decoded picture drawn in, and an outline of
// straight lines filled (hard-edged, opaque white). Other shapes, scaling,
// turning, blur and opacity draw nothing here (every other call works and
// does nothing).
function context(canvas) {
  const pixels = () => {
    const n = canvas.width * canvas.height * 4;
    if (!canvas.px || canvas.px.length !== n) canvas.px = new Uint8ClampedArray(n);
    return canvas.px;
  };
  const imageData = (w, h) => ({ data: new Uint8ClampedArray(Math.max(0, w * h * 4)), width: w, height: h });
  const saved = [];
  let shift = { x: 0, y: 0 };   // the whole-pixel part of the transform; turning and scaling are not kept
  let outline = [];             // the path so far, as lists of points
  const real = {
    globalCompositeOperation: 'source-over',
    save() { saved.push({ mode: real.globalCompositeOperation, shift }); },
    restore() {
      if (!saved.length) return;
      const was = saved.pop();
      real.globalCompositeOperation = was.mode;
      shift = was.shift;
    },
    setTransform(a, b, c, d, e, f) {
      shift = a === 1 && b === 0 && c === 0 && d === 1 ? { x: Math.round(e), y: Math.round(f) } : { x: 0, y: 0 };
    },
    beginPath() { outline = []; },
    moveTo(x, y) { outline.push([{ x, y }]); },
    lineTo(x, y) { if (outline.length) outline[outline.length - 1].push({ x, y }); },
    closePath() {},
    // Fills the outline with opaque white where a pixel's centre is inside it (even-odd).
    fill() {
      const rings = outline.filter((ring) => ring.length >= 3);
      if (!rings.length) return;
      const px = pixels();
      const inside = (x, y) => {
        let hit = false;
        for (const ring of rings) {
          for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const p = ring[i];
            const q = ring[j];
            if ((p.y > y) !== (q.y > y) && x < ((q.x - p.x) * (y - p.y)) / (q.y - p.y) + p.x) hit = !hit;
          }
        }
        return hit;
      };
      const xs = rings.flat().map((p) => p.x);
      const ys = rings.flat().map((p) => p.y);
      for (let y = Math.max(0, Math.floor(Math.min(...ys))); y < Math.min(canvas.height, Math.ceil(Math.max(...ys))); y++) {
        for (let x = Math.max(0, Math.floor(Math.min(...xs))); x < Math.min(canvas.width, Math.ceil(Math.max(...xs))); x++) {
          if (inside(x + 0.5, y + 0.5)) px.fill(255, (y * canvas.width + x) * 4, (y * canvas.width + x) * 4 + 4);
        }
      }
    },
    createImageData: imageData,
    createRadialGradient: () => ({ addColorStop() {} }),
    createLinearGradient: () => ({ addColorStop() {} }),
    createPattern: () => ({}),
    getImageData(x, y, w, h) {
      const out = imageData(w, h);
      const px = pixels();
      for (let j = 0; j < h; j++) {
        for (let i = 0; i < w; i++) {
          const sx = x + i;
          const sy = y + j;
          if (sx < 0 || sy < 0 || sx >= canvas.width || sy >= canvas.height) continue;
          out.data.set(px.subarray((sy * canvas.width + sx) * 4, (sy * canvas.width + sx) * 4 + 4), (j * w + i) * 4);
        }
      }
      return out;
    },
    putImageData(image, dx, dy) {
      const px = pixels();
      for (let j = 0; j < image.height; j++) {
        for (let i = 0; i < image.width; i++) {
          const tx = dx + i;
          const ty = dy + j;
          if (tx < 0 || ty < 0 || tx >= canvas.width || ty >= canvas.height) continue;
          const p = image.data.subarray((j * image.width + i) * 4, (j * image.width + i) * 4 + 4);
          // As on a real canvas, a fully transparent pixel keeps no colour.
          if (p[3] === 0) px.fill(0, (ty * canvas.width + tx) * 4, (ty * canvas.width + tx) * 4 + 4);
          else px.set(p, (ty * canvas.width + tx) * 4);
        }
      }
    },
    clearRect(x, y, w, h) {
      const px = pixels();
      for (let j = Math.max(0, y); j < Math.min(canvas.height, y + h); j++) {
        for (let i = Math.max(0, x); i < Math.min(canvas.width, x + w); i++) px.fill(0, (j * canvas.width + i) * 4, (j * canvas.width + i) * 4 + 4);
      }
    },
    // source-over copies the pixels that are not transparent, 'copy' replaces
    // everything, 'destination-out' clears where the source is not transparent,
    // 'destination-in' keeps only where it is not.
    drawImage(source, dx = 0, dy = 0, dw) {
      if (dw !== undefined) return; // scaled: not kept track of
      const px = pixels();
      const mode = real.globalCompositeOperation;
      const from = typeof source.getContext === 'function' ? source.getContext('2d').getImageData(0, 0, source.width, source.height).data : null;
      if (mode === 'copy') px.fill(0);
      const kept = mode === 'destination-in' ? new Uint8Array(canvas.width * canvas.height) : null;
      for (let j = 0; j < source.height; j++) {
        for (let i = 0; i < source.width; i++) {
          const tx = Math.round(dx) + shift.x + i;
          const ty = Math.round(dy) + shift.y + j;
          if (tx < 0 || ty < 0 || tx >= canvas.width || ty >= canvas.height) continue;
          const p = from ? from.subarray((j * source.width + i) * 4, (j * source.width + i) * 4 + 4) : (source.at || patternAt)(i, j);
          if (p[3] === 0) continue;
          if (kept) kept[ty * canvas.width + tx] = 1;
          else if (mode === 'destination-out') px.fill(0, (ty * canvas.width + tx) * 4, (ty * canvas.width + tx) * 4 + 4);
          else px.set(p, (ty * canvas.width + tx) * 4);
        }
      }
      if (kept) {
        for (let k = 0; k < kept.length; k++) if (!kept[k]) px.fill(0, k * 4, k * 4 + 4);
      }
    },
  };
  // What this stand-in does not keep track of is a no-op, but only for names a
  // real 2D context has: a misspelled call or setting in app.js is an error here.
  const known = (key) => typeof key === 'symbol' || CONTEXT_2D.has(key);
  return new Proxy(real, {
    get: (target, key) => {
      if (key in target) return target[key];
      if (!known(key)) throw new TypeError('A 2D canvas context has no ' + String(key));
      return () => undefined;
    },
    set: (target, key, value) => {
      if (!(key in target) && !known(key)) throw new TypeError('A 2D canvas context has no ' + String(key));
      target[key] = value;
      return true;
    },
  });
}

// A picture file in this stand-in: not a PNG, but bytes that hold the size and
// every pixel as they are (a 16 byte head, then RGBA), so that a canvas written
// out and read back in has the same pixels. `at` gives the pixel at x, y.
const HEAD = 'FAKEIMG1';
function encodePicture(width, height, at) {
  const bytes = new Uint8Array(16 + width * height * 4);
  bytes.set(Buffer.from(HEAD), 0);
  new DataView(bytes.buffer).setUint32(8, width, true);
  new DataView(bytes.buffer).setUint32(12, height, true);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) bytes.set(at(x, y), 16 + (y * width + x) * 4);
  return bytes;
}
function decodePicture(bytes) {
  if (bytes.length < 16 || Buffer.from(bytes.subarray(0, 8)).toString() !== HEAD) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(8, true);
  const height = view.getUint32(12, true);
  if (bytes.length !== 16 + width * height * 4) return null;
  const px = bytes.slice(16);
  return { width, height, at: (x, y) => px.subarray((y * width + x) * 4, (y * width + x) * 4 + 4) };
}

// Blob and File as the page has them: bytes and a type (and a File's name).
class Blob {
  constructor(parts, options) {
    const chunks = (parts || []).map((part) => (part instanceof Blob ? part.bytes : part instanceof ArrayBuffer ? new Uint8Array(part) : part instanceof Uint8Array ? part : Buffer.from(String(part))));
    this.bytes = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
    let at = 0;
    for (const c of chunks) {
      this.bytes.set(c, at);
      at += c.length;
    }
    this.type = (options && options.type) || '';
    this.size = this.bytes.length;
  }
  async arrayBuffer() { return this.bytes.slice().buffer; }
}
class File extends Blob {
  constructor(parts, name, options) {
    super(parts, options);
    this.name = name;
  }
}

// A stand-in for Kajiba's main process as the page reaches it (window.kajiba,
// main/preload.js): the same calls with the same answers, on a disk kept in
// memory. Paths use /, and the projects folder is /projects. A name that is
// taken (whatever its case, as on Windows) gets a number, as main/files.js gives
// it. `answers` are what the dialogs say: `open` (paths on the disk), `folder`
// and `save` (a path); null is Cancel. `calls` lists every call by name.
// `failWrite(name)` may return a message for a write that fails.
function fakeKajiba() {
  const Files = require('../../../main/files.js');
  const Projects = require('../../../main/projects.js');
  const disk = new Map(); // lower-case path -> { path, bytes }
  const answers = { open: null, folder: null, save: null };
  const calls = [];
  const copy = (data) => (typeof data === 'string' ? new Uint8Array(Buffer.from(data)) : new Uint8Array(data));
  const put = (where, data) => disk.set(where.toLowerCase(), { path: where, bytes: copy(data) });
  const get = (where) => (disk.get(where.toLowerCase()) || {}).bytes || null;
  const join = (...parts) => parts.join('/');
  const last = (where) => where.split('/').pop();
  const inFolder = (dir) => [...disk.values()].filter((f) => f.path.slice(0, f.path.lastIndexOf('/')).toLowerCase() === dir.toLowerCase());
  const editorDir = (name, editor) => join('/projects', name, Projects.folderOf(editor));
  const kajiba = { disk, answers, calls, failWrite: () => null, put, get, files: {}, projects: {} };
  const call = (group, name, fn) => {
    kajiba[group][name] = async (...args) => {
      calls.push(group + '.' + name);
      return fn(...args);
    };
  };
  function writeNew(dir, name, data) {
    const clean = Files.safeName(name);
    if (!clean) throw new Error('"' + name + '" is not a name a file can have');
    const failed = kajiba.failWrite(clean);
    if (failed) throw new Error(failed);
    for (let n = 1; n <= Files.MAX_NUMBER; n++) {
      const candidate = Files.numbered(clean, n);
      if (!get(join(dir, candidate))) {
        put(join(dir, candidate), data);
        return candidate;
      }
    }
    throw new Error('Every name from ' + clean + ' to ' + Files.numbered(clean, Files.MAX_NUMBER) + ' is taken in ' + dir);
  }
  call('files', 'open', () => (answers.open || []).map((where) => ({ path: where, name: last(where), data: copy(get(where)) })));
  call('files', 'saveAs', (options) => {
    if (!answers.save) return null;
    put(answers.save, options.data);
    return answers.save;
  });
  call('files', 'chooseFolder', () => answers.folder);
  call('files', 'writeNew', writeNew);
  call('files', 'dropped', (file) => file.path || null);
  call('projects', 'load', (name, editor) => {
    const bytes = get(join(editorDir(name, editor), 'project.json'));
    return bytes ? Buffer.from(bytes).toString() : null; // the page reads it, as from main/projects.js
  });
  // As main/projects.js gives it: each project, and the editors with a project.json in it (order is not kept).
  call('projects', 'list', () => {
    const names = new Set([...disk.values()].map((f) => f.path.split('/')).filter((p) => p[1] === 'projects' && p.length > 3).map((p) => p[2]));
    return [...names].map((name) => ({ name, modified: 0, editors: Object.keys(Projects.FOLDERS).filter((editor) => get(join(editorDir(name, editor), 'project.json'))) }));
  });
  call('projects', 'save', (name, editor, data) => { put(join(editorDir(name, editor), 'project.json'), JSON.stringify(data, null, 2)); return true; });
  call('projects', 'writeFile', (name, editor, rel, data) => {
    const failed = kajiba.failWrite(rel);
    if (failed) throw new Error(failed);
    put(join(editorDir(name, editor), rel), data);
    return true;
  });
  call('projects', 'readFile', (name, editor, rel) => {
    const bytes = get(join(editorDir(name, editor), rel));
    if (!bytes) throw new Error('ENOENT: no such file or directory, open \'' + rel + '\'');
    return copy(bytes);
  });
  call('projects', 'prune', (name, editor, folder, keep) => {
    const kept = new Set(keep.map((n) => n.toLowerCase()));
    const removed = [];
    for (const file of inFolder(join(editorDir(name, editor), folder))) {
      if (!kept.has(last(file.path).toLowerCase())) {
        disk.delete(file.path.toLowerCase());
        removed.push(last(file.path));
      }
    }
    return removed;
  });
  call('projects', 'export', (name, editor, fileName, data) => writeNew(editorDir(name, editor), fileName, data));
  // As main/output.js saveEdited, in one folder: the next number among the pictures there.
  call('files', 'savePicture', (data) => {
    const failed = kajiba.failWrite('edit.png');
    if (failed) throw new Error(failed);
    const dir = kajiba.pictures;
    return join(dir, writeNew(dir, String(inFolder(dir).length).padStart(5, '0') + '-edit.png', data));
  });
  kajiba.pictures = '/pictures/2026-12-14';
  // The names of the files in a folder, for the tests.
  kajiba.list = (dir) => inFolder(dir).map((f) => last(f.path)).sort();
  return kajiba;
}

// The members of CanvasRenderingContext2D (Chromium).
const CONTEXT_2D = new Set([
  'canvas', 'globalAlpha', 'globalCompositeOperation', 'filter', 'imageSmoothingEnabled', 'imageSmoothingQuality',
  'strokeStyle', 'fillStyle', 'shadowOffsetX', 'shadowOffsetY', 'shadowBlur', 'shadowColor',
  'lineWidth', 'lineCap', 'lineJoin', 'miterLimit', 'lineDashOffset',
  'font', 'textAlign', 'textBaseline', 'direction', 'fontKerning', 'fontStretch', 'fontVariantCaps', 'letterSpacing',
  'textRendering', 'wordSpacing',
  'save', 'restore', 'reset', 'isContextLost', 'getContextAttributes',
  'scale', 'rotate', 'translate', 'transform', 'setTransform', 'getTransform', 'resetTransform',
  'createLinearGradient', 'createRadialGradient', 'createConicGradient', 'createPattern',
  'clearRect', 'fillRect', 'strokeRect',
  'beginPath', 'closePath', 'moveTo', 'lineTo', 'quadraticCurveTo', 'bezierCurveTo', 'arcTo', 'rect', 'roundRect', 'arc', 'ellipse',
  'fill', 'stroke', 'clip', 'isPointInPath', 'isPointInStroke', 'drawFocusIfNeeded',
  'fillText', 'strokeText', 'measureText', 'drawImage', 'createImageData', 'getImageData', 'putImageData',
  'setLineDash', 'getLineDash',
]);

function create() {
  const windowListeners = { capture: {}, bubble: {} };
  const doc = { activeElement: null, body: null, querySelector: () => null }; // asked only whether a dialog is open: none here
  const blobs = { type: null };

  class Element {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.id = '';
      this.type = '';
      this.disabled = false;
      this.hidden = false;
      this.checked = false;
      this.title = '';
      this.className = '';
      this.dataset = {};
      this.style = {};
      this.children = [];
      this.parent = null;
      this.listeners = {};
      this.attributes = {};
      this.text = '';
      this.val = '';
      this.clientWidth = 0;
      this.clientHeight = 0;
      const self = this;
      this.classList = {
        has: (name) => self.className.split(' ').includes(name),
        contains(name) { return this.has(name); },
        add(name) { if (!this.has(name)) self.className = (self.className + ' ' + name).trim(); },
        remove(name) { self.className = self.className.split(' ').filter((n) => n && n !== name).join(' '); },
        toggle(name, on) { if (on === undefined ? !this.has(name) : on) this.add(name); else this.remove(name); },
      };
    }

    // Like the real thing, a box hands its value back as text.
    get value() { return this.val; }
    set value(v) { this.val = String(v); }

    get textContent() { return this.text + this.children.map((c) => c.textContent).join(''); }
    set textContent(v) {
      for (const child of this.children) child.parent = null;
      this.children = [];
      this.text = String(v);
    }

    get options() { return this.children; }

    append(...nodes) { for (const node of nodes) this.appendChild(node); }
    appendChild(node) { node.parent = this; this.children.push(node); return node; }
    contains(node) {
      for (let n = node; n; n = n.parent) if (n === this) return true;
      return false;
    }
    closest(selector) {
      const tags = selector.split(',').map((s) => s.trim().toUpperCase());
      for (let n = this; n; n = n.parent) if (tags.includes(n.tagName)) return n;
      return null;
    }

    // Only the simple selectors the app asks about: '#id' or a tag name.
    matches(selector) {
      return selector.split(',').map((s) => s.trim()).some((s) => (s[0] === '#' ? this.id === s.slice(1) : this.tagName === s.toUpperCase()));
    }

    setAttribute(name, value) { this.attributes[name] = String(value); }
    getAttribute(name) { return name in this.attributes ? this.attributes[name] : null; }
    removeAttribute(name) { delete this.attributes[name]; }

    addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
    dispatchEvent(ev) {
      if (!ev.target) ev.target = this;
      for (const fn of windowListeners.capture[ev.type] || []) fn(ev);
      if (!ev.stopped) for (const fn of this.listeners[ev.type] || []) fn(ev);
      if (!ev.stopped) for (const fn of windowListeners.bubble[ev.type] || []) fn(ev);
      return !ev.defaultPrevented;
    }

    // A click the way a person makes one: a disabled control ignores it, and a
    // checkbox flips and reports the change.
    click() {
      if (this.disabled) return;
      if (this.type === 'checkbox') {
        this.checked = !this.checked;
        this.dispatchEvent(event('change'));
      } else {
        this.dispatchEvent(event('click'));
      }
    }

    focus() { doc.activeElement = this; }
    blur() {
      if (doc.activeElement !== this) return;
      doc.activeElement = doc.body;
      this.dispatchEvent(event('blur'));
    }

    getBoundingClientRect() { return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight }; }
    setPointerCapture() {}
  }

  class HTMLElement extends Element {}
  class HTMLInputElement extends HTMLElement {}
  class HTMLSelectElement extends HTMLElement {}
  class HTMLButtonElement extends HTMLElement {}
  class HTMLCanvasElement extends HTMLElement {
    constructor(tag) {
      super(tag);
      this.w = 300;
      this.h = 150;
      this.px = null;
      this.ctx = null;
    }
    // Setting a side clears the canvas, as in the browser.
    get width() { return this.w; }
    set width(v) { this.w = v; this.px = null; }
    get height() { return this.h; }
    set height(v) { this.h = v; this.px = null; }
    getContext() { return (this.ctx = this.ctx || context(this)); }
    // The canvas as a picture file (see encodePicture). A browser that cannot
    // write a format hands back a PNG instead: a test sets blobs.type to say so.
    toBlob(done, mime) {
      const px = this.px;
      const w = this.width;
      const bytes = encodePicture(w, this.height, (x, y) => (px ? px.subarray((y * w + x) * 4, (y * w + x) * 4 + 4) : [0, 0, 0, 0]));
      done(new Blob([bytes], { type: blobs.type || mime || 'image/png' }));
    }
  }

  const classes = { input: HTMLInputElement, select: HTMLSelectElement, button: HTMLButtonElement, canvas: HTMLCanvasElement };
  const make = (tag) => new (classes[tag.toLowerCase()] || HTMLElement)(tag);

  // Every element in index.html that has an id, with the attributes the app reads.
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const byId = new Map();
  const attr = (tagText, name) => {
    const m = new RegExp('\\s' + name + '="([^"]*)"').exec(tagText);
    return m ? m[1] : null;
  };
  for (const m of html.matchAll(/<(\w+)\b([^>]*\sid="([^"]+)"[^>]*)>/g)) {
    const el = make(m[1]);
    el.id = m[3];
    el.type = attr(m[2], 'type') || (m[1] === 'button' ? 'button' : '');
    el.inputMode = attr(m[2], 'inputmode') || '';
    el.val = attr(m[2], 'value') || '';
    el.checked = /\schecked\b/.test(m[2]);
    el.hidden = /\shidden\b/.test(m[2]);
    el.title = attr(m[2], 'title') || '';
    // A button's own words, as the page shows them (the tool groups take their name from them).
    if (m[1] === 'button') el.text = (/^([^<]*)/.exec(html.slice(m.index + m[0].length)) || ['', ''])[1].trim();
    el.open = /\sopen\b/.test(m[2]);
    for (const d of m[2].matchAll(/\sdata-([\w-]+)="([^"]*)"/g)) el.dataset[d[1].replace(/-(\w)/g, (_, c) => c.toUpperCase())] = d[2];
    if (m[1] === 'select') {
      const block = html.slice(m.index, html.indexOf('</select>', m.index));
      const picked = /<option value="([^"]*)" selected/.exec(block) || /<option value="([^"]*)"/.exec(block);
      el.val = picked ? picked[1] : '';
    }
    byId.set(el.id, el);
  }
  doc.body = make('body');
  doc.activeElement = doc.body;
  byId.get('view-wrap').clientWidth = 800;
  byId.get('view-wrap').clientHeight = 600;
  // The curve box: 255 wide and high inside its 7 pixel padding, so that one
  // screen pixel is one step of the curve.
  byId.get('curve').clientWidth = 269;
  byId.get('curve').clientHeight = 269;

  doc.getElementById = (id) => {
    if (!byId.has(id)) throw new Error('index.html has no element with id ' + id);
    return byId.get(id);
  };
  doc.createElement = make;

  const frames = [];
  const win = {
    devicePixelRatio: 1,
    getSelection: () => '',
    addEventListener(type, fn, capture) {
      const set = capture ? windowListeners.capture : windowListeners.bubble;
      (set[type] = set[type] || []).push(fn);
    },
    dispatchEvent(ev) {
      if (!ev.target) ev.target = doc.body;
      for (const fn of windowListeners.capture[ev.type] || []) fn(ev);
      if (!ev.stopped) for (const fn of windowListeners.bubble[ev.type] || []) fn(ev);
      return !ev.defaultPrevented;
    },
  };

  const clipboard = { written: [] };
  const kajiba = fakeKajiba();
  win.kajiba = kajiba;
  // The questions the replace box (KajibaProject.askReplace) was asked, by title, and what it answers.
  const confirms = { asked: [], answer: true };
  // shared/project-ui.js: the page's project (`current`, in the address there),
  // and the project box, which gives the next of `choices` (null: Cancel) and
  // keeps what it was asked with in `asked`.
  const project = { current: null, choices: [], asked: [] };
  const KajibaProject = {
    current: () => project.current,
    setCurrent: (name) => { project.current = name || null; },
    showIn: (node) => {
      const label = require('../../../shared/session.js').projectLabel(project.current);
      node.textContent = label.text;
      node.title = label.title;
      node.classList.toggle('none', label.none);
    },
    choose: async (options) => {
      project.asked.push(options);
      return project.choices.length ? project.choices.shift() : null;
    },
    askReplace: async (options) => {
      confirms.asked.push(options.title);
      return confirms.answer;
    },
    load: async (name, editor) => require('../../../shared/session.js').parsed(await kajiba.projects.load(name, editor), name),
  };
  // shared/leave.js: here only its safety net, beforeunload, which stops an unload while there
  // is work to lose. Its box, the link and the window's close are tried in the real app
  // (tests/leave.e2e.test.js).
  const KajibaLeave = {
    attach({ unsaved }) {
      win.addEventListener('beforeunload', (ev) => {
        if (!unsaved()) return;
        ev.preventDefault();
        ev.returnValue = '';
      });
    },
  };

  // shared/recover.js: no copy is kept here, and none is opened. The real app's are tried in tests/recovery.e2e.test.js.
  const KajibaRecover = { attach: () => ({ soon: async () => {}, adopted() {}, end: async () => {}, gone() {} }), asked: () => null };

  // Workers that run src/filters-worker.js itself, in this thread. By default
  // an answer comes at once, inside postMessage; with `workers.hold` the
  // messages wait in `workers.queue` until `workers.release()`, so that a test
  // can change a setting while a run is under way. Messages are copied (and
  // their transfer lists detached) as between real threads. With
  // `workers.broken` no worker can be started.
  const workers = { hold: false, queue: [], started: 0, stopped: 0, broken: false, crash: false };
  workers.release = () => {
    while (workers.queue.length) workers.queue.shift()();
  };
  class Worker {
    constructor(url) {
      if (url !== 'src/filters-worker.js') throw new Error('no such worker script: ' + url);
      if (workers.broken) throw new Error('workers are not allowed here');
      workers.started++;
      this.dead = false;
      this.onmessage = null;
      this.onerror = null;
      const self = {
        onmessage: null,
        postMessage: (data, transfer) => {
          const copy = structuredClone(data, { transfer: transfer || [] });
          if (!this.dead && this.onmessage) this.onmessage({ data: copy });
        },
      };
      this.inside = self;
      const importScripts = (...names) => {
        for (const name of names) require(path.join(ROOT, 'src', name)); // each sets its global, as in a worker
      };
      new Function('self', 'importScripts', fs.readFileSync(path.join(ROOT, url), 'utf8'))(self, importScripts);
    }
    // With `workers.crash` a run breaks the worker down, as a script error or running out of memory would.
    postMessage(data, transfer) {
      const copy = structuredClone(data, { transfer: transfer || [] });
      const run = () => {
        if (this.dead) return;
        if (workers.crash && copy.type === 'run') {
          if (this.onerror) this.onerror({ message: 'the worker broke down', preventDefault() {} });
          return;
        }
        this.inside.onmessage({ data: copy });
      };
      if (workers.hold) workers.queue.push(run);
      else run();
    }
    terminate() {
      if (!this.dead) workers.stopped++;
      this.dead = true;
    }
  }

  const globals = {
    window: win,
    document: doc,
    navigator: { clipboard: { write: async (items) => { clipboard.written.push(items); }, read: async () => [] } },
    requestAnimationFrame: (fn) => frames.push(fn),
    ResizeObserver: class { observe() {} },
    ClipboardItem: class { constructor(parts) { this.parts = parts; } },
    // A "file" here is { name, type, width, height }, or { broken: true }. With
    // `at`, a function of x, y giving [r, g, b, a], it is that picture; without,
    // every pixel has a colour of its own (patternAt).
    // A Blob is decoded from its bytes (see encodePicture); bytes that are no picture cannot be.
    createImageBitmap: async (file) => {
      if (file.broken) throw new Error('cannot decode');
      if (file instanceof Blob) {
        const picture = decodePicture(file.bytes);
        if (!picture) throw new Error('cannot decode');
        return { ...picture, close() {} };
      }
      return { width: file.width, height: file.height, at: file.at, close() {} };
    },
    setTimeout: () => 0,
    Worker,
    Blob,
    File,
    // SHA-256 as the page's crypto.subtle gives it, but answered at once (node's
    // own runs on another thread, and the tests count turns, not time).
    crypto: {
      subtle: {
        digest: async (name, data) => {
          if (name !== 'SHA-256') throw new Error('only SHA-256 here');
          const hash = require('node:crypto').createHash('sha256').update(data).digest();
          return hash.buffer.slice(hash.byteOffset, hash.byteOffset + hash.length);
        },
      },
    },
    KajibaProject,
    KajibaLeave,
    KajibaRecover,
    Element, HTMLElement, HTMLInputElement, HTMLSelectElement, HTMLButtonElement,
  };

  return {
    globals,
    $: doc.getElementById,
    document: doc,
    window: win,
    clipboard,
    blobs,
    workers,
    kajiba,
    confirms,
    project,
    event,
    // Runs what the app queued for the next frame (the redraw of the view).
    flush() { while (frames.length) frames.shift()(0); },
  };
}

// Starts the app in a fresh stand-in browser and returns handles to it.
// `setup` gets the stand-in browser before the app starts (to put something in
// its storage, say, or to take its Worker away). `replace` swaps scripts the
// page loads for others ({ Work: { ...Work, LIMIT: 1000 } }).
function boot(setup, replace) {
  const dom = create();
  if (setup) setup(dom);
  const keys = require('../src/keys.js');
  // The scripts in the order index.html loads them.
  const core = {
    Keys: require('../../../shared/keys.js'),
    Session: require('../../../shared/session.js'),
    KajibaPrints: require('../../../shared/prints.js'),
    NumberBox: require('../../../shared/number-box.js'),
    Values: require('../src/values.js'),
    Layers: require('../src/layers.js'),
    Geom: require('../src/geom.js'),
    Undo: require('../src/undo.js'),
    Adjust: require('../src/adjust.js'),
    Select: require('../src/select.js'),
    Matte: require('../src/matte.js'),
    Filters: require('../src/filters.js'),
    Work: require('../src/work.js'),
    Batch: require('../src/batch.js'),
    Mask: require('../src/mask.js'),
    BloomProject: require('../src/project.js'),
    BloomCopies: require('../src/copies.js'),
    BLOOM_KEYS: keys.BLOOM_KEYS,
    BloomKeys: keys,
    ...(replace || {}),
  };
  const scope = { ...dom.globals, ...core };
  const source = fs.readFileSync(path.join(ROOT, 'src', 'app.js'), 'utf8');
  new Function(...Object.keys(scope), source)(...Object.values(scope));
  dom.flush();
  return { ...dom, app: dom.window.ImageEditor, core };
}

module.exports = { boot, event, patternAt, encodePicture, decodePicture };
